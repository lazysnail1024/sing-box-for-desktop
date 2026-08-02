import { ProviderCompileError } from "../errors"
import type {
  CompileWarning,
  JsonObject,
  ParsedVlessOutbound,
  ParseVlessOptions
} from "../types"

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const SHORT_ID_PATTERN = /^[0-9a-f]{0,16}$/i
const SUPPORTED_FLOWS = new Set(["", "xtls-rprx-vision"])
const SUPPORTED_FINGERPRINTS = new Set([
  "chrome_psk",
  "chrome_psk_shuffle",
  "chrome_padding_psk_shuffle",
  "chrome_pq",
  "chrome_pq_psk",
  "chrome",
  "firefox",
  "edge",
  "safari",
  "360",
  "qq",
  "ios",
  "android",
  "random",
  "randomized"
])
const SUPPORTED_PACKET_ENCODINGS = new Set(["", "packetaddr", "xudp"])
const KNOWN_PARAMETERS = new Set([
  "type",
  "encryption",
  "host",
  "path",
  "headerType",
  "quicSecurity",
  "serviceName",
  "security",
  "flow",
  "fp",
  "insecure",
  "sni",
  "pbk",
  "sid",
  "alpn",
  "packetEncoding"
])

export function parseVlessUri(
  input: string,
  options: ParseVlessOptions = {}
): ParsedVlessOutbound {
  const context = {
    phase: "parse" as const,
    provider: options.provider,
    entryIndex: options.entryIndex
  }
  let url: URL
  try {
    url = new URL(input)
  } catch (error) {
    throw new ProviderCompileError("INVALID_VLESS_URI", "invalid VLESS URI", context, {
      cause: error
    })
  }
  if (url.protocol.toLowerCase() !== "vless:") {
    throw new ProviderCompileError("INVALID_VLESS_URI", "URI scheme must be vless", context)
  }
  if (url.password) {
    throw new ProviderCompileError("INVALID_VLESS_URI", "VLESS URI must not contain a password", context)
  }

  const uuid = decodeComponent(url.username, "UUID", context)
  if (!UUID_PATTERN.test(uuid)) {
    throw new ProviderCompileError("INVALID_VLESS_UUID", "VLESS UUID is invalid", context)
  }
  const server = normalizeHostname(url.hostname)
  if (!server) {
    throw new ProviderCompileError("INVALID_VLESS_SERVER", "VLESS server is required", context)
  }
  if (!/^\d+$/.test(url.port)) {
    throw new ProviderCompileError("INVALID_VLESS_PORT", "VLESS port is required", context)
  }
  const serverPort = Number(url.port)
  if (!Number.isInteger(serverPort) || serverPort < 1 || serverPort > 65535) {
    throw new ProviderCompileError("INVALID_VLESS_PORT", "VLESS port must be between 1 and 65535", context)
  }

  const warnings = collectUnknownParameterWarnings(url.searchParams, options, context)
  rejectDuplicateParameters(url.searchParams, context)

  const transportType = getParameter(url.searchParams, "type").toLowerCase()
  if (transportType !== "" && transportType !== "tcp") {
    throw new ProviderCompileError(
      "UNSUPPORTED_VLESS_TRANSPORT",
      `unsupported VLESS transport ${JSON.stringify(transportType)}`,
      context
    )
  }
  const headerType = getParameter(url.searchParams, "headerType").toLowerCase()
  if (headerType !== "" && headerType !== "none") {
    throw new ProviderCompileError(
      "UNSUPPORTED_VLESS_HEADER",
      `unsupported TCP header type ${JSON.stringify(headerType)}`,
      context
    )
  }
  for (const parameter of ["host", "path", "serviceName"] as const) {
    if (getParameter(url.searchParams, parameter) !== "") {
      throw new ProviderCompileError(
        "INCOMPATIBLE_VLESS_PARAMETER",
        `parameter ${JSON.stringify(parameter)} is not compatible with raw TCP transport`,
        context
      )
    }
  }
  const quicSecurity = getParameter(url.searchParams, "quicSecurity").toLowerCase()
  if (quicSecurity !== "" && quicSecurity !== "none") {
    throw new ProviderCompileError(
      "INCOMPATIBLE_VLESS_PARAMETER",
      'parameter "quicSecurity" is not compatible with raw TCP transport',
      context
    )
  }

  const encryption = getParameter(url.searchParams, "encryption").toLowerCase()
  if (encryption !== "" && encryption !== "none") {
    throw new ProviderCompileError(
      "UNSUPPORTED_VLESS_ENCRYPTION",
      `unsupported VLESS encryption ${JSON.stringify(encryption)}`,
      context
    )
  }

  const flow = getParameter(url.searchParams, "flow")
  if (!SUPPORTED_FLOWS.has(flow)) {
    throw new ProviderCompileError(
      "UNSUPPORTED_VLESS_FLOW",
      `unsupported VLESS flow ${JSON.stringify(flow)}`,
      context
    )
  }
  const packetEncoding = getParameter(url.searchParams, "packetEncoding").toLowerCase()
  if (!SUPPORTED_PACKET_ENCODINGS.has(packetEncoding)) {
    throw new ProviderCompileError(
      "UNSUPPORTED_PACKET_ENCODING",
      `unsupported packet encoding ${JSON.stringify(packetEncoding)}`,
      context
    )
  }

  const security = getParameter(url.searchParams, "security").toLowerCase()
  if (security !== "" && security !== "none" && security !== "tls" && security !== "reality") {
    throw new ProviderCompileError(
      "UNSUPPORTED_VLESS_SECURITY",
      `unsupported VLESS security ${JSON.stringify(security)}`,
      context
    )
  }

  const name = decodeFragment(url.hash, server, serverPort, context)
  const outbound: JsonObject = {
    type: "vless",
    tag: name,
    server,
    server_port: serverPort,
    uuid
  }
  if (flow) {
    outbound.flow = flow
  }
  if (packetEncoding) {
    outbound.packet_encoding = packetEncoding
  }

  const tls = buildTlsOptions(url.searchParams, security, context)
  if (tls) {
    outbound.tls = tls
  }
  return { outbound, warnings }
}

function buildTlsOptions(
  parameters: URLSearchParams,
  security: string,
  context: { phase: "parse"; provider?: string; entryIndex?: number }
): JsonObject | undefined {
  const serverName = getParameter(parameters, "sni")
  const publicKey = getParameter(parameters, "pbk")
  const shortId = getParameter(parameters, "sid")
  const fingerprint = getParameter(parameters, "fp").toLowerCase()
  const alpnValue = getParameter(parameters, "alpn")
  const insecureValue = getParameter(parameters, "insecure")

  if (security !== "tls" && security !== "reality") {
    if (serverName || publicKey || shortId || fingerprint || alpnValue || parseBoolean(insecureValue, context)) {
      throw new ProviderCompileError(
        "INCOMPATIBLE_VLESS_TLS_PARAMETERS",
        "TLS parameters require security=tls or security=reality",
        context
      )
    }
    return undefined
  }

  if (fingerprint && !SUPPORTED_FINGERPRINTS.has(fingerprint)) {
    throw new ProviderCompileError(
      "UNSUPPORTED_UTLS_FINGERPRINT",
      `unsupported uTLS fingerprint ${JSON.stringify(fingerprint)}`,
      context
    )
  }
  if (!SHORT_ID_PATTERN.test(shortId)) {
    throw new ProviderCompileError(
      "INVALID_REALITY_SHORT_ID",
      "REALITY short ID must contain at most 16 hexadecimal characters",
      context
    )
  }
  if (security === "reality" && !serverName) {
    throw new ProviderCompileError("MISSING_REALITY_SNI", 'REALITY requires parameter "sni"', context)
  }
  if (security === "reality" && !publicKey) {
    throw new ProviderCompileError("MISSING_REALITY_PUBLIC_KEY", 'REALITY requires parameter "pbk"', context)
  }
  if (security === "tls" && (publicKey || shortId)) {
    throw new ProviderCompileError(
      "INCOMPATIBLE_REALITY_PARAMETERS",
      'parameters "pbk" and "sid" require security=reality',
      context
    )
  }

  const tls: JsonObject = { enabled: true }
  if (serverName) {
    tls.server_name = serverName
  }
  if (insecureValue !== "") {
    tls.insecure = parseBoolean(insecureValue, context)
  }
  if (alpnValue) {
    const alpn = alpnValue
      .split(",")
      .map((value) => value.trim())
      .filter(Boolean)
    if (alpn.length > 0) {
      tls.alpn = alpn
    }
  }
  if (fingerprint) {
    tls.utls = { enabled: true, fingerprint }
  }
  if (security === "reality") {
    const reality: JsonObject = { enabled: true, public_key: publicKey }
    if (shortId) {
      reality.short_id = shortId
    }
    tls.reality = reality
  }
  return tls
}

function collectUnknownParameterWarnings(
  parameters: URLSearchParams,
  options: ParseVlessOptions,
  context: { phase: "parse"; provider?: string; entryIndex?: number }
): CompileWarning[] {
  const unknown = [...new Set(parameters.keys())].filter((name) => !KNOWN_PARAMETERS.has(name))
  if (unknown.length > 0 && options.strict !== false) {
    throw new ProviderCompileError(
      "UNKNOWN_VLESS_PARAMETER",
      `unknown VLESS parameter${unknown.length > 1 ? "s" : ""}: ${unknown
        .map((name) => JSON.stringify(name))
        .join(", ")}`,
      context
    )
  }
  return unknown.map((name) => ({
    code: "UNKNOWN_VLESS_PARAMETER",
    message: `ignored unknown VLESS parameter ${JSON.stringify(name)}`,
    context
  }))
}

function rejectDuplicateParameters(
  parameters: URLSearchParams,
  context: { phase: "parse"; provider?: string; entryIndex?: number }
): void {
  for (const name of KNOWN_PARAMETERS) {
    if (parameters.getAll(name).length > 1) {
      throw new ProviderCompileError(
        "DUPLICATE_VLESS_PARAMETER",
        `VLESS parameter ${JSON.stringify(name)} must not be repeated`,
        context
      )
    }
  }
}

function getParameter(parameters: URLSearchParams, name: string): string {
  return parameters.get(name)?.trim() ?? ""
}

function parseBoolean(
  value: string,
  context: { phase: "parse"; provider?: string; entryIndex?: number }
): boolean {
  switch (value.toLowerCase()) {
    case "":
    case "0":
    case "false":
      return false
    case "1":
    case "true":
      return true
    default:
      throw new ProviderCompileError(
        "INVALID_VLESS_BOOLEAN",
        `invalid boolean value ${JSON.stringify(value)} for parameter "insecure"`,
        context
      )
  }
}

function decodeComponent(
  value: string,
  label: string,
  context: { phase: "parse"; provider?: string; entryIndex?: number }
): string {
  try {
    return decodeURIComponent(value)
  } catch (error) {
    throw new ProviderCompileError(
      "INVALID_VLESS_ENCODING",
      `${label} contains invalid percent encoding`,
      context,
      { cause: error }
    )
  }
}

function decodeFragment(
  hash: string,
  server: string,
  port: number,
  context: { phase: "parse"; provider?: string; entryIndex?: number }
): string {
  if (!hash) {
    return `${server}:${port}`
  }
  const name = decodeComponent(hash.slice(1), "VLESS fragment", context).trim()
  return name || `${server}:${port}`
}

function normalizeHostname(hostname: string): string {
  if (hostname.startsWith("[") && hostname.endsWith("]")) {
    return hostname.slice(1, -1)
  }
  return hostname
}
