import type { JsonObject } from "./types"

const FILTER_VALUE_SCHEMA: JsonObject = {
  anyOf: [
    { type: "string" },
    { type: "array", items: { type: "string" } }
  ]
}

const GROUP_PROVIDER_SCHEMA: JsonObject = {
  type: "object",
  additionalProperties: false,
  required: ["use"],
  properties: {
    use: { type: "array", minItems: 1, items: { type: "string", minLength: 1 } },
    filter: FILTER_VALUE_SCHEMA,
    exclude_filter: FILTER_VALUE_SCHEMA,
    exclude_type: FILTER_VALUE_SCHEMA,
    on_empty: { const: "error" }
  }
}

const PROVIDERS_SCHEMA: JsonObject = {
  type: "object",
  additionalProperties: {
    type: "object",
    additionalProperties: false,
    required: ["type", "url"],
    properties: {
      type: { const: "http" },
      url: { type: "string", pattern: "^https?://" },
      format: { enum: ["auto", "sing-box", "base64-uri-list", "uri-list"] },
      interval: { anyOf: [{ type: "integer", minimum: 1 }, { type: "string" }] },
      strict: { type: "boolean" },
      header: {
        type: "object",
        additionalProperties: {
          anyOf: [
            { type: "string" },
            { type: "array", minItems: 1, items: { type: "string" } }
          ]
        }
      },
      filter: FILTER_VALUE_SCHEMA,
      exclude_filter: FILTER_VALUE_SCHEMA,
      exclude_type: FILTER_VALUE_SCHEMA,
      override: {
        type: "object",
        additionalProperties: false,
        properties: {
          additional_prefix: { type: "string" },
          additional_suffix: { type: "string" },
          proxy_name: {
            type: "array",
            items: {
              type: "object",
              additionalProperties: false,
              required: ["pattern", "target"],
              properties: { pattern: { type: "string" }, target: { type: "string" } }
            }
          },
          skip_cert_verify: { type: "boolean" },
          dialer_proxy: { type: "string" },
          interface_name: { type: "string" },
          routing_mark: { type: "integer", minimum: 0 },
          tcp_fast_open: { type: "boolean" },
          tcp_multi_path: { type: "boolean" },
          udp: { type: "boolean" }
        }
      }
    }
  }
}

export function injectProviderSchema(content: string): string {
  const schema = JSON.parse(content) as unknown
  if (!isJsonObject(schema)) {
    throw new Error("official configuration schema is not an object")
  }
  const rootProperties = isJsonObject(schema.properties) ? schema.properties : {}
  schema.properties = rootProperties
  rootProperties.x_proxy_providers = PROVIDERS_SCHEMA
  injectGroupBranches(schema, new Set())
  return JSON.stringify(schema)
}

function injectGroupBranches(value: unknown, visited: Set<object>): void {
  if (Array.isArray(value)) {
    value.forEach((entry) => injectGroupBranches(entry, visited))
    return
  }
  if (!isJsonObject(value) || visited.has(value)) {
    return
  }
  visited.add(value)
  if (isGroupBranch(value)) {
    const properties = isJsonObject(value.properties) ? value.properties : {}
    value.properties = properties
    properties.x_provider = GROUP_PROVIDER_SCHEMA
  }
  Object.values(value).forEach((entry) => injectGroupBranches(entry, visited))
}

function isGroupBranch(value: JsonObject): boolean {
  if (!isJsonObject(value.properties) || !isJsonObject(value.properties.type)) {
    return false
  }
  const typeSchema = value.properties.type
  return (
    typeSchema.const === "selector" ||
    (Array.isArray(typeSchema.enum) &&
      typeSchema.enum.some((entry) => entry === "selector" || entry === "urltest")) ||
    typeSchema.const === "urltest"
  )
}

function isJsonObject(value: unknown): value is JsonObject {
  return typeof value === "object" && value !== null && !Array.isArray(value)
}
