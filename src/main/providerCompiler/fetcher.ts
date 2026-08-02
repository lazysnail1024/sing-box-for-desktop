import { ProviderCompileError } from "./errors"
import type {
  HttpProviderDefinition,
  ProviderFetchResult,
  ProviderFetchValidators
} from "./types"

const DEFAULT_TIMEOUT_MS = 30_000
const DEFAULT_MAXIMUM_BYTES = 16 * 1024 * 1024
const DEFAULT_MAXIMUM_ERROR_BYTES = 64 * 1024
const DEFAULT_MAXIMUM_REDIRECTS = 5
const REDIRECT_STATUSES = new Set([301, 302, 303, 307, 308])

export interface FetchProviderOptions {
  userAgent: string
  validators?: ProviderFetchValidators
  timeoutMs?: number
  maximumBytes?: number
  maximumErrorBytes?: number
  maximumRedirects?: number
  fetchImplementation?: typeof fetch
  now?: () => number
}

export async function fetchProviderContent(
  provider: HttpProviderDefinition,
  options: FetchProviderOptions
): Promise<ProviderFetchResult> {
  const fetchImplementation = options.fetchImplementation ?? fetch
  const headers = buildHeaders(provider, options)
  let requestUrl = urlWithoutUserInfo(provider.url, headers)
  const maximumRedirects = options.maximumRedirects ?? DEFAULT_MAXIMUM_REDIRECTS

  for (let redirectCount = 0; ; redirectCount += 1) {
    let response: Response
    try {
      response = await fetchImplementation(requestUrl, {
        headers,
        redirect: "manual",
        signal: AbortSignal.timeout(options.timeoutMs ?? DEFAULT_TIMEOUT_MS)
      })
    } catch (error) {
      throw new ProviderCompileError(
        "PROVIDER_FETCH_FAILED",
        `provider request failed: ${safeNetworkError(error)}`,
        { provider: provider.name, phase: "fetch" },
        { cause: error }
      )
    }

    if (REDIRECT_STATUSES.has(response.status)) {
      if (redirectCount >= maximumRedirects) {
        await response.body?.cancel().catch(() => {})
        throw fetchError(provider.name, `provider request exceeded ${maximumRedirects} redirects`)
      }
      const location = response.headers.get("location")
      if (!location) {
        await response.body?.cancel().catch(() => {})
        throw fetchError(provider.name, `HTTP ${response.status} redirect has no Location header`)
      }
      const redirected = new URL(location, requestUrl)
      if (redirected.protocol !== "http:" && redirected.protocol !== "https:") {
        await response.body?.cancel().catch(() => {})
        throw fetchError(provider.name, "provider redirect must use HTTP or HTTPS")
      }
      if (redirected.origin !== requestUrl.origin) {
        headers.delete("Authorization")
      }
      redirected.username = ""
      redirected.password = ""
      requestUrl = redirected
      await response.body?.cancel().catch(() => {})
      continue
    }

    const fetchedAt = (options.now ?? Date.now)()
    if (response.status === 304) {
      await response.body?.cancel().catch(() => {})
      return {
        status: "not-modified",
        etag: response.headers.get("etag") ?? options.validators?.etag,
        lastModified:
          response.headers.get("last-modified") ?? options.validators?.lastModified,
        fetchedAt
      }
    }
    if (response.status !== 200) {
      const status = response.statusText
        ? `${response.status} ${response.statusText}`
        : String(response.status)
      let body: string
      try {
        body = await readLimitedResponse(
          response,
          options.maximumErrorBytes ?? DEFAULT_MAXIMUM_ERROR_BYTES
        )
      } catch (error) {
        body = error instanceof Error ? error.message : String(error)
      }
      throw fetchError(provider.name, `HTTP ${status}: ${body}`)
    }

    return {
      status: "modified",
      content: await readLimitedResponse(
        response,
        options.maximumBytes ?? DEFAULT_MAXIMUM_BYTES
      ),
      etag: response.headers.get("etag") ?? undefined,
      lastModified: response.headers.get("last-modified") ?? undefined,
      fetchedAt
    }
  }
}

export async function readLimitedResponse(response: Response, maximumBytes: number): Promise<string> {
  const declaredLength = Number(response.headers.get("content-length"))
  if (Number.isFinite(declaredLength) && declaredLength > maximumBytes) {
    await response.body?.cancel().catch(() => {})
    throw new Error(`response exceeds ${maximumBytes} bytes`)
  }
  if (response.body === null) {
    return ""
  }
  const reader = response.body.getReader()
  const chunks: Buffer[] = []
  let totalLength = 0
  for (;;) {
    const result = await reader.read()
    if (result.done) {
      break
    }
    totalLength += result.value.byteLength
    if (totalLength > maximumBytes) {
      await reader.cancel()
      throw new Error(`response exceeds ${maximumBytes} bytes`)
    }
    chunks.push(Buffer.from(result.value))
  }
  return Buffer.concat(chunks, totalLength).toString("utf8")
}

function buildHeaders(provider: HttpProviderDefinition, options: FetchProviderOptions): Headers {
  const headers = new Headers({ "User-Agent": options.userAgent })
  const requestUrl = new URL(provider.url)
  if (requestUrl.username || requestUrl.password) {
    const credentials = `${decodeURIComponent(requestUrl.username)}:${decodeURIComponent(requestUrl.password)}`
    headers.set("Authorization", `Basic ${Buffer.from(credentials).toString("base64")}`)
  }
  for (const [name, values] of Object.entries(provider.headers)) {
    headers.delete(name)
    for (const value of values) {
      headers.append(name, value)
    }
  }
  if (options.validators?.etag) {
    headers.set("If-None-Match", options.validators.etag)
  }
  if (options.validators?.lastModified) {
    headers.set("If-Modified-Since", options.validators.lastModified)
  }
  return headers
}

function urlWithoutUserInfo(value: string, headers: Headers): URL {
  const url = new URL(value)
  if (!headers.has("Authorization") && (url.username || url.password)) {
    throw new Error("provider URL credentials could not be converted to Authorization")
  }
  url.username = ""
  url.password = ""
  return url
}

function safeNetworkError(error: unknown): string {
  if (error instanceof DOMException && error.name === "TimeoutError") {
    return "request timed out"
  }
  if (error instanceof Error) {
    return error.name === "AbortError" ? "request timed out" : error.message
  }
  return String(error)
}

function fetchError(provider: string, message: string): ProviderCompileError {
  return new ProviderCompileError("PROVIDER_FETCH_FAILED", message, {
    provider,
    phase: "fetch"
  })
}
