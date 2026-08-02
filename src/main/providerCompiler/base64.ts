import { ProviderCompileError } from "./errors"

export function isStrictBase64Encoding(input: string): boolean {
  try {
    decodeBase64Bytes(input)
    return true
  } catch {
    return false
  }
}

export function decodeBase64Text(input: string): string {
  const bytes = decodeBase64Bytes(input)
  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(bytes)
  } catch (error) {
    throw new ProviderCompileError(
      "INVALID_BASE64_UTF8",
      "Base64 payload is not valid UTF-8",
      { phase: "detect" },
      { cause: error }
    )
  }
}

function decodeBase64Bytes(input: string): Uint8Array {
  const compact = input.replace(/\s+/g, "")
  if (compact.length === 0) {
    throw invalidBase64("Base64 payload is empty")
  }
  if (!/^[A-Za-z0-9+/_-]*={0,2}$/.test(compact)) {
    throw invalidBase64("Base64 payload contains invalid characters or padding")
  }
  if (/[+\/]/.test(compact) && /[-_]/.test(compact)) {
    throw invalidBase64("Base64 payload mixes standard and URL-safe alphabets")
  }

  const firstPadding = compact.indexOf("=")
  const unpadded = firstPadding === -1 ? compact : compact.slice(0, firstPadding)
  if (firstPadding !== -1 && compact.length % 4 !== 0) {
    throw invalidBase64("Padded Base64 payload length must be divisible by four")
  }
  if (unpadded.length % 4 === 1) {
    throw invalidBase64("Base64 payload has an impossible length")
  }

  const normalizedUnpadded = unpadded.replace(/-/g, "+").replace(/_/g, "/")
  const paddingLength = (4 - (normalizedUnpadded.length % 4)) % 4
  const normalized = normalizedUnpadded + "=".repeat(paddingLength)
  const bytes = Buffer.from(normalized, "base64")
  const canonical = bytes.toString("base64").replace(/=+$/, "")
  if (canonical !== normalizedUnpadded) {
    throw invalidBase64("Base64 payload is not canonically encoded")
  }
  return bytes
}

function invalidBase64(message: string): ProviderCompileError {
  return new ProviderCompileError("INVALID_BASE64", message, { phase: "detect" })
}
