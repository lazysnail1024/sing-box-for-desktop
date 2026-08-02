import { ProviderCompileError } from "./errors"
import { compileProviderRegex } from "./filter"
import type {
  JsonObject,
  NativeOutboundCandidate,
  ProviderOverrideOptions,
  ProxyNameReplacement
} from "./types"

const SUPPORTED_OVERRIDE_KEYS = new Set<keyof ProviderOverrideOptions>([
  "additional_prefix",
  "additional_suffix",
  "proxy_name",
  "skip_cert_verify",
  "dialer_proxy",
  "interface_name",
  "routing_mark",
  "tcp_fast_open",
  "tcp_multi_path",
  "udp"
])

export function applyProviderOverride(
  candidates: readonly NativeOutboundCandidate[],
  rawOverride: unknown,
  provider: string
): NativeOutboundCandidate[] {
  const override = parseOverride(rawOverride, provider)
  const replacements = (override.proxy_name ?? []).map(({ pattern, target }) => ({
    pattern: compileProviderRegex(pattern, provider),
    target
  }))

  return candidates.map((candidate) => {
    const outbound = structuredClone(candidate.outbound)
    let displayName = candidate.displayName
    for (const replacement of replacements) {
      displayName = displayName.replace(replacement.pattern, replacement.target)
    }
    displayName = `${override.additional_prefix ?? ""}${displayName}${override.additional_suffix ?? ""}`

    if (override.skip_cert_verify !== undefined && isJsonObject(outbound.tls)) {
      outbound.tls.insecure = override.skip_cert_verify
    }
    if (override.dialer_proxy !== undefined) {
      outbound.detour = override.dialer_proxy
    }
    if (override.interface_name !== undefined) {
      outbound.bind_interface = override.interface_name
    }
    if (override.routing_mark !== undefined) {
      outbound.routing_mark = override.routing_mark
    }
    if (override.tcp_fast_open !== undefined) {
      outbound.tcp_fast_open = override.tcp_fast_open
    }
    if (override.tcp_multi_path !== undefined) {
      outbound.tcp_multi_path = override.tcp_multi_path
    }
    if (override.udp === false) {
      outbound.network = "tcp"
    }
    return { ...candidate, displayName, outbound }
  })
}

function parseOverride(rawOverride: unknown, provider: string): ProviderOverrideOptions {
  if (rawOverride === undefined) {
    return {}
  }
  if (!isJsonObject(rawOverride)) {
    throw invalidOverride(provider, "override must be an object")
  }
  for (const key of Object.keys(rawOverride)) {
    if (!SUPPORTED_OVERRIDE_KEYS.has(key as keyof ProviderOverrideOptions)) {
      throw invalidOverride(provider, `unsupported override field ${JSON.stringify(key)}`)
    }
  }

  const result: ProviderOverrideOptions = {}
  result.additional_prefix = optionalString(rawOverride, "additional_prefix", provider)
  result.additional_suffix = optionalString(rawOverride, "additional_suffix", provider)
  result.skip_cert_verify = optionalBoolean(rawOverride, "skip_cert_verify", provider)
  result.dialer_proxy = optionalString(rawOverride, "dialer_proxy", provider)
  result.interface_name = optionalString(rawOverride, "interface_name", provider)
  result.routing_mark = optionalInteger(rawOverride, "routing_mark", provider)
  result.tcp_fast_open = optionalBoolean(rawOverride, "tcp_fast_open", provider)
  result.tcp_multi_path = optionalBoolean(rawOverride, "tcp_multi_path", provider)
  result.udp = optionalBoolean(rawOverride, "udp", provider)

  if (rawOverride.proxy_name !== undefined) {
    if (!Array.isArray(rawOverride.proxy_name)) {
      throw invalidOverride(provider, 'override field "proxy_name" must be an array')
    }
    result.proxy_name = rawOverride.proxy_name.map((value, index) =>
      parseProxyNameReplacement(value, provider, index)
    )
  }
  return result
}

function parseProxyNameReplacement(
  value: unknown,
  provider: string,
  index: number
): ProxyNameReplacement {
  if (!isJsonObject(value) || typeof value.pattern !== "string" || typeof value.target !== "string") {
    throw invalidOverride(
      provider,
      `override proxy_name[${index}] must contain string fields "pattern" and "target"`
    )
  }
  const unknown = Object.keys(value).filter((key) => key !== "pattern" && key !== "target")
  if (unknown.length > 0) {
    throw invalidOverride(
      provider,
      `override proxy_name[${index}] contains unsupported field ${JSON.stringify(unknown[0])}`
    )
  }
  return { pattern: value.pattern, target: value.target }
}

function optionalString(
  value: JsonObject,
  key: keyof ProviderOverrideOptions,
  provider: string
): string | undefined {
  const field = value[key]
  if (field === undefined) {
    return undefined
  }
  if (typeof field !== "string") {
    throw invalidOverride(provider, `override field ${JSON.stringify(key)} must be a string`)
  }
  return field
}

function optionalBoolean(
  value: JsonObject,
  key: keyof ProviderOverrideOptions,
  provider: string
): boolean | undefined {
  const field = value[key]
  if (field === undefined) {
    return undefined
  }
  if (typeof field !== "boolean") {
    throw invalidOverride(provider, `override field ${JSON.stringify(key)} must be a boolean`)
  }
  return field
}

function optionalInteger(
  value: JsonObject,
  key: keyof ProviderOverrideOptions,
  provider: string
): number | undefined {
  const field = value[key]
  if (field === undefined) {
    return undefined
  }
  if (typeof field !== "number" || !Number.isSafeInteger(field) || field < 0) {
    throw invalidOverride(provider, `override field ${JSON.stringify(key)} must be a non-negative integer`)
  }
  return field
}

function invalidOverride(provider: string, message: string): ProviderCompileError {
  return new ProviderCompileError("INVALID_PROVIDER_OVERRIDE", message, {
    provider,
    phase: "override"
  })
}

function isJsonObject(value: unknown): value is JsonObject {
  return typeof value === "object" && value !== null && !Array.isArray(value)
}
