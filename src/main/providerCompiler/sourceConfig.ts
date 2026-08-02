import JSON5 from "json5"

import { ProviderCompileError } from "./errors"
import type {
  FilterExpressionValue,
  HttpProviderDefinition,
  JsonObject,
  ParsedSourceConfig,
  ProviderSourceFormat
} from "./types"

const PROVIDER_KEYS = new Set([
  "type",
  "url",
  "format",
  "interval",
  "strict",
  "header",
  "filter",
  "exclude_filter",
  "exclude_type",
  "override"
])
const SOURCE_FORMATS = new Set<ProviderSourceFormat>([
  "auto",
  "sing-box",
  "base64-uri-list",
  "uri-list"
])
const DURATION_UNITS: Record<string, number> = {
  s: 1_000,
  m: 60_000,
  h: 3_600_000,
  d: 86_400_000
}

export function parseSourceConfig(content: string): ParsedSourceConfig {
  let parsed: unknown
  try {
    parsed = JSON5.parse(stripBom(content)) as unknown
  } catch (error) {
    throw new ProviderCompileError(
      "INVALID_SOURCE_CONFIG",
      "source config is not valid JSON/JSON5",
      { phase: "source" },
      { cause: error }
    )
  }
  if (!isJsonObject(parsed)) {
    throw new ProviderCompileError("INVALID_SOURCE_CONFIG", "source config must be an object", {
      phase: "source"
    })
  }
  if (parsed.x_proxy_providers === undefined) {
    return { config: parsed, providers: [] }
  }
  if (!isJsonObject(parsed.x_proxy_providers)) {
    throw sourceError("x_proxy_providers must be an object")
  }

  const providers = Object.entries(parsed.x_proxy_providers).map(([name, value]) =>
    parseProviderDefinition(name, value)
  )
  return { config: parsed, providers }
}

function parseProviderDefinition(name: string, value: unknown): HttpProviderDefinition {
  if (!name.trim()) {
    throw sourceError("provider name must not be empty", name)
  }
  if (!isJsonObject(value)) {
    throw sourceError("provider definition must be an object", name)
  }
  const unknown = Object.keys(value).filter((key) => !PROVIDER_KEYS.has(key))
  if (unknown.length > 0) {
    throw sourceError(`provider contains unsupported field ${JSON.stringify(unknown[0])}`, name)
  }
  if (value.type !== "http") {
    throw sourceError('provider type must be "http"', name)
  }
  if (typeof value.url !== "string") {
    throw sourceError("provider URL must be a string", name)
  }
  let url: URL
  try {
    url = new URL(value.url)
  } catch (error) {
    throw new ProviderCompileError(
      "INVALID_PROVIDER_URL",
      "provider URL is invalid",
      { provider: name, phase: "source" },
      { cause: error }
    )
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") {
    throw sourceError("provider URL must use HTTP or HTTPS", name)
  }

  const format = value.format === undefined ? "auto" : value.format
  if (typeof format !== "string" || !SOURCE_FORMATS.has(format as ProviderSourceFormat)) {
    throw sourceError(
      'provider format must be "auto", "sing-box", "base64-uri-list", or "uri-list"',
      name
    )
  }
  if (value.strict !== undefined && typeof value.strict !== "boolean") {
    throw sourceError("provider strict must be a boolean", name)
  }

  return {
    name,
    type: "http",
    url: value.url,
    format: format as ProviderSourceFormat,
    strict: value.strict === undefined ? true : value.strict,
    intervalMs: parseInterval(value.interval, name),
    headers: parseHeaders(value.header, name),
    filter: parseFilterValue(value.filter, "filter", name),
    exclude_filter: parseFilterValue(value.exclude_filter, "exclude_filter", name),
    exclude_type: parseFilterValue(value.exclude_type, "exclude_type", name),
    override: value.override as HttpProviderDefinition["override"]
  }
}

function parseInterval(value: unknown, provider: string): number | undefined {
  if (value === undefined) {
    return undefined
  }
  if (typeof value === "number" && Number.isSafeInteger(value) && value > 0) {
    return value * 1_000
  }
  if (typeof value === "string") {
    const match = /^(\d+)([smhd])$/.exec(value.trim().toLowerCase())
    if (match) {
      const amount = Number(match[1])
      const result = amount * DURATION_UNITS[match[2]!]!
      if (amount > 0 && Number.isSafeInteger(result)) {
        return result
      }
    }
  }
  throw sourceError("provider interval must be positive seconds or a duration such as 30m, 6h, or 1d", provider)
}

function parseHeaders(value: unknown, provider: string): Record<string, string[]> {
  if (value === undefined) {
    return {}
  }
  if (!isJsonObject(value)) {
    throw sourceError("provider header must be an object", provider)
  }
  const headers: Record<string, string[]> = {}
  for (const [name, headerValue] of Object.entries(value)) {
    if (!name.trim()) {
      throw sourceError("provider header name must not be empty", provider)
    }
    const values = typeof headerValue === "string" ? [headerValue] : headerValue
    if (!Array.isArray(values) || values.length === 0 || !values.every((item) => typeof item === "string")) {
      throw sourceError(
        `provider header ${JSON.stringify(name)} must be a string or non-empty string array`,
        provider
      )
    }
    if (values.some((item) => /[\r\n]/.test(item))) {
      throw sourceError(`provider header ${JSON.stringify(name)} contains a newline`, provider)
    }
    headers[name] = values
  }
  return headers
}

function parseFilterValue(
  value: unknown,
  field: string,
  provider: string
): FilterExpressionValue | undefined {
  if (
    value === undefined ||
    typeof value === "string" ||
    (Array.isArray(value) && value.every((entry) => typeof entry === "string"))
  ) {
    return value as FilterExpressionValue | undefined
  }
  throw sourceError(`provider ${field} must be a string or string array`, provider)
}

function sourceError(message: string, provider?: string): ProviderCompileError {
  return new ProviderCompileError("INVALID_PROVIDER_SOURCE", message, {
    provider,
    phase: "source"
  })
}

function stripBom(content: string): string {
  return content.charCodeAt(0) === 0xfeff ? content.slice(1) : content
}

function isJsonObject(value: unknown): value is JsonObject {
  return typeof value === "object" && value !== null && !Array.isArray(value)
}
