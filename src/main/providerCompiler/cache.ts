import { createHash } from "node:crypto"
import { mkdir, readFile, rename, unlink, writeFile } from "node:fs/promises"
import { join } from "node:path"

import { fetchProviderContent, type FetchProviderOptions } from "./fetcher"
import type {
  CachedProviderContent,
  HttpProviderDefinition,
  LoadedProviderContent,
  PendingProviderCacheWrite,
  ProviderCacheMetadata
} from "./types"

const inFlightLoads = new Map<string, Promise<LoadedProviderContent>>()

export class ProviderCacheStore {
  constructor(private readonly rootDirectory: string) {}

  key(provider: HttpProviderDefinition): string {
    const normalizedHeaders = Object.entries(provider.headers)
      .map(([name, values]) => [name.toLowerCase(), [...values]] as const)
      .sort(([left], [right]) => left.localeCompare(right))
    const identity = JSON.stringify({
      url: new URL(provider.url).toString(),
      headers: normalizedHeaders,
      format: provider.format ?? "auto"
    })
    return createHash("sha256").update(identity).digest("hex")
  }

  async read(key: string): Promise<CachedProviderContent | undefined> {
    try {
      const directory = this.directory(key)
      const [content, metadataContent] = await Promise.all([
        readFile(join(directory, "content.txt"), "utf8"),
        readFile(join(directory, "metadata.json"), "utf8")
      ])
      const metadata = JSON.parse(metadataContent) as unknown
      if (!isValidMetadata(metadata)) {
        return undefined
      }
      if (sha256(content) !== metadata.contentSha256) {
        return undefined
      }
      return { content, metadata }
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ENOENT" || error instanceof SyntaxError) {
        return undefined
      }
      throw error
    }
  }

  async commit(write: PendingProviderCacheWrite): Promise<void> {
    const directory = this.directory(write.key)
    await mkdir(directory, { recursive: true, mode: 0o700 })
    const nonce = crypto.randomUUID()
    const contentTemporaryPath = join(directory, `content.${nonce}.tmp`)
    const metadataTemporaryPath = join(directory, `metadata.${nonce}.tmp`)
    try {
      await writeFile(contentTemporaryPath, write.content, { mode: 0o600 })
      await writeFile(metadataTemporaryPath, `${JSON.stringify(write.metadata, undefined, 2)}\n`, {
        mode: 0o600
      })
      await rename(contentTemporaryPath, join(directory, "content.txt"))
      await rename(metadataTemporaryPath, join(directory, "metadata.json"))
    } finally {
      await Promise.all([
        unlink(contentTemporaryPath).catch(() => {}),
        unlink(metadataTemporaryPath).catch(() => {})
      ])
    }
  }

  private directory(key: string): string {
    if (!/^[0-9a-f]{64}$/.test(key)) {
      throw new Error("invalid provider cache key")
    }
    return join(this.rootDirectory, key)
  }
}

export async function loadProviderContent(
  provider: HttpProviderDefinition,
  cache: ProviderCacheStore,
  options: FetchProviderOptions
): Promise<LoadedProviderContent> {
  const key = cache.key(provider)
  const existing = inFlightLoads.get(key)
  if (existing) {
    return await existing
  }
  const operation = loadProviderContentUnshared(provider, key, cache, options)
  inFlightLoads.set(key, operation)
  try {
    return await operation
  } finally {
    if (inFlightLoads.get(key) === operation) {
      inFlightLoads.delete(key)
    }
  }
}

export async function validateLoadedProviderContent<T>(
  loaded: LoadedProviderContent,
  validate: (content: string) => T | Promise<T>
): Promise<{ loaded: LoadedProviderContent; value: T }> {
  try {
    return { loaded, value: await validate(loaded.content) }
  } catch (error) {
    if (!loaded.cache || loaded.content === loaded.cache.content) {
      throw error
    }
    return {
      loaded: {
        key: loaded.key,
        content: loaded.cache.content,
        cache: loaded.cache,
        source: "cache-fallback",
        fallbackError: error
      },
      value: await validate(loaded.cache.content)
    }
  }
}

async function loadProviderContentUnshared(
  provider: HttpProviderDefinition,
  key: string,
  cache: ProviderCacheStore,
  options: FetchProviderOptions
): Promise<LoadedProviderContent> {
  const cached = await cache.read(key)
  try {
    const fetched = await fetchProviderContent(provider, {
      ...options,
      validators: cached?.metadata
    })
    if (fetched.status === "not-modified") {
      if (!cached) {
        throw new Error("provider returned HTTP 304 without an existing cache")
      }
      return {
        key,
        content: cached.content,
        cache: cached,
        source: "cache-not-modified",
        pendingWrite: {
          key,
          content: cached.content,
          metadata: {
            ...cached.metadata,
            fetchedAt: fetched.fetchedAt,
            etag: fetched.etag,
            lastModified: fetched.lastModified
          }
        }
      }
    }
    const content = fetched.content!
    return {
      key,
      content,
      cache: cached,
      source: "network",
      pendingWrite: {
        key,
        content,
        metadata: {
          version: 1,
          fetchedAt: fetched.fetchedAt,
          contentSha256: sha256(content),
          format: provider.format ?? "auto",
          etag: fetched.etag,
          lastModified: fetched.lastModified
        }
      }
    }
  } catch (error) {
    if (!cached) {
      throw error
    }
    return {
      key,
      content: cached.content,
      cache: cached,
      source: "cache-fallback",
      fallbackError: error
    }
  }
}

function sha256(content: string): string {
  return createHash("sha256").update(content).digest("hex")
}

function isValidMetadata(value: unknown): value is ProviderCacheMetadata {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    return false
  }
  const metadata = value as Record<string, unknown>
  return (
    metadata.version === 1 &&
    typeof metadata.fetchedAt === "number" &&
    Number.isFinite(metadata.fetchedAt) &&
    typeof metadata.contentSha256 === "string" &&
    /^[0-9a-f]{64}$/.test(metadata.contentSha256) &&
    typeof metadata.format === "string" &&
    (metadata.etag === undefined || typeof metadata.etag === "string") &&
    (metadata.lastModified === undefined || typeof metadata.lastModified === "string")
  )
}
