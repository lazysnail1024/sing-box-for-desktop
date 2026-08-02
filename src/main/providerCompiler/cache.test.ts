import assert from "node:assert/strict"
import { createHash } from "node:crypto"
import { mkdtemp, readFile, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import test from "node:test"

import {
  loadProviderContent,
  ProviderCacheStore,
  validateLoadedProviderContent
} from "./cache"
import type { HttpProviderDefinition } from "./types"

test("commits and reads content without exposing URL or headers in its path", async (t) => {
  const root = await mkdtemp(join(tmpdir(), "sing-box-provider-cache-"))
  t.after(() => rm(root, { recursive: true, force: true }))
  const cache = new ProviderCacheStore(root)
  const provider = definition()
  const key = cache.key(provider)
  assert.match(key, /^[0-9a-f]{64}$/)
  assert.equal(key.includes("secret"), false)

  await cache.commit({
    key,
    content: "cached content",
    metadata: {
      version: 1,
      fetchedAt: 10,
      contentSha256: sha256("cached content"),
      format: "auto",
      etag: '"v1"'
    }
  })
  const cached = await cache.read(key)
  assert.equal(cached?.content, "cached content")
  const metadataText = await readFile(join(root, key, "metadata.json"), "utf8")
  assert.equal(metadataText.includes("secret"), false)
})

test("keeps a new response staged and falls back to the last valid cache", async (t) => {
  const root = await mkdtemp(join(tmpdir(), "sing-box-provider-cache-"))
  t.after(() => rm(root, { recursive: true, force: true }))
  const cache = new ProviderCacheStore(root)
  const provider = definition()
  const key = cache.key(provider)
  const oldWrite = {
    key,
    content: "old valid",
    metadata: {
      version: 1 as const,
      fetchedAt: 1,
      contentSha256: sha256("old valid"),
      format: "auto" as const,
      etag: '"old"'
    }
  }
  await cache.commit(oldWrite)

  const loaded = await loadProviderContent(provider, cache, {
    userAgent: "test",
    fetchImplementation: async () =>
      new Response("new invalid", { status: 200, headers: { ETag: '"new"' } }),
    now: () => 2
  })
  assert.equal(loaded.source, "network")
  assert.equal(loaded.pendingWrite?.content, "new invalid")
  assert.equal((await cache.read(key))?.content, "old valid")

  const validated = await validateLoadedProviderContent(loaded, (content) => {
    if (content.includes("invalid")) {
      throw new Error("invalid provider")
    }
    return content.toUpperCase()
  })
  assert.equal(validated.loaded.source, "cache-fallback")
  assert.equal(validated.value, "OLD VALID")
  assert.equal(validated.loaded.pendingWrite, undefined)
})

test("deduplicates concurrent in-flight requests", async (t) => {
  const root = await mkdtemp(join(tmpdir(), "sing-box-provider-cache-"))
  t.after(() => rm(root, { recursive: true, force: true }))
  const cache = new ProviderCacheStore(root)
  const provider = definition()
  let requests = 0
  const fetchImplementation: typeof fetch = async () => {
    requests += 1
    await new Promise((resolve) => setTimeout(resolve, 20))
    return new Response("content", { status: 200 })
  }
  const options = { userAgent: "test", fetchImplementation }
  const [first, second] = await Promise.all([
    loadProviderContent(provider, cache, options),
    loadProviderContent(provider, cache, options)
  ])
  assert.equal(requests, 1)
  assert.equal(first.content, second.content)
})

test("stages refreshed metadata after HTTP 304", async (t) => {
  const root = await mkdtemp(join(tmpdir(), "sing-box-provider-cache-"))
  t.after(() => rm(root, { recursive: true, force: true }))
  const cache = new ProviderCacheStore(root)
  const provider = definition()
  const key = cache.key(provider)
  await cache.commit({
    key,
    content: "unchanged",
    metadata: {
      version: 1,
      fetchedAt: 1,
      contentSha256: sha256("unchanged"),
      format: "auto",
      etag: '"v1"'
    }
  })
  const loaded = await loadProviderContent(provider, cache, {
    userAgent: "test",
    fetchImplementation: async () => new Response(null, { status: 304 }),
    now: () => 100
  })
  assert.equal(loaded.source, "cache-not-modified")
  assert.equal(loaded.pendingWrite?.metadata.fetchedAt, 100)
  assert.equal((await cache.read(key))?.metadata.fetchedAt, 1)
})

function definition(): HttpProviderDefinition {
  return {
    name: "airport",
    type: "http",
    url: "https://example.test/sub?token=secret",
    format: "auto",
    strict: true,
    headers: { Authorization: ["Bearer secret"] }
  }
}

function sha256(content: string): string {
  return createHash("sha256").update(content).digest("hex")
}
