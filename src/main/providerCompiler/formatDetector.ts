import JSON5 from "json5"

import { decodeBase64Text, isStrictBase64Encoding } from "./base64"
import { asErrorMessage, ProviderCompileError } from "./errors"
import type {
  DetectedProviderPayload,
  JsonObject,
  ProviderSourceFormat
} from "./types"
import { parseUriList } from "./uriList"

export function detectProviderPayload(
  content: string,
  format: ProviderSourceFormat = "auto"
): DetectedProviderPayload {
  const normalized = normalizeText(content)
  if (normalized.length === 0) {
    throw new ProviderCompileError("EMPTY_PROVIDER_PAYLOAD", "provider payload is empty", {
      phase: "detect"
    })
  }

  switch (format) {
    case "sing-box":
      return detectSingBox(normalized, "plain")
    case "base64-uri-list":
      return {
        kind: "uri-list",
        source: "base64",
        entries: parseUriList(decodeBase64Text(normalized))
      }
    case "uri-list":
      return { kind: "uri-list", source: "plain", entries: parseUriList(normalized) }
    case "auto":
      return detectAutomatically(normalized)
  }
}

function detectAutomatically(content: string): DetectedProviderPayload {
  const plainJson = tryParseJson(content)
  if (plainJson.ok) {
    return classifyJson(plainJson.value, "plain")
  }

  if (isStrictBase64Encoding(content)) {
    const decoded = normalizeText(decodeBase64Text(content))
    const decodedJson = tryParseJson(decoded)
    if (decodedJson.ok) {
      return classifyJson(decodedJson.value, "base64")
    }
    try {
      return { kind: "uri-list", source: "base64", entries: parseUriList(decoded) }
    } catch (error) {
      throw new ProviderCompileError(
        "UNRECOGNIZED_PROVIDER_PAYLOAD",
        `Base64 payload is neither sing-box JSON nor a supported URI list: ${asErrorMessage(error)}`,
        { phase: "detect" },
        { cause: error }
      )
    }
  }

  try {
    return { kind: "uri-list", source: "plain", entries: parseUriList(content) }
  } catch (error) {
    throw new ProviderCompileError(
      "UNRECOGNIZED_PROVIDER_PAYLOAD",
      `payload is neither sing-box JSON, strict Base64, nor a supported URI list: ${asErrorMessage(error)}`,
      { phase: "detect" },
      { cause: error }
    )
  }
}

function detectSingBox(content: string, source: "plain" | "base64"): DetectedProviderPayload {
  const parsed = tryParseJson(content)
  if (!parsed.ok) {
    throw new ProviderCompileError(
      "INVALID_SING_BOX_JSON",
      `invalid sing-box JSON/JSON5: ${asErrorMessage(parsed.error)}`,
      { phase: "detect" },
      { cause: parsed.error }
    )
  }
  return classifyJson(parsed.value, source)
}

function classifyJson(value: unknown, source: "plain" | "base64"): DetectedProviderPayload {
  if (Array.isArray(value)) {
    if (!value.every(isJsonObject)) {
      throw invalidOutboundStructure("sing-box outbound array contains a non-object entry")
    }
    return { kind: "sing-box-outbounds", source, outbounds: value }
  }

  if (isJsonObject(value) && Array.isArray(value.outbounds)) {
    if (!value.outbounds.every(isJsonObject)) {
      throw invalidOutboundStructure("sing-box config outbounds contains a non-object entry")
    }
    return { kind: "sing-box-config", source, outbounds: value.outbounds }
  }

  throw invalidOutboundStructure("JSON payload does not contain a valid outbounds array")
}

function tryParseJson(
  content: string
): { ok: true; value: unknown } | { ok: false; error: unknown } {
  try {
    return { ok: true, value: JSON5.parse(content) as unknown }
  } catch (error) {
    return { ok: false, error }
  }
}

function normalizeText(content: string): string {
  const withoutBom = content.charCodeAt(0) === 0xfeff ? content.slice(1) : content
  return withoutBom.trim()
}

function isJsonObject(value: unknown): value is JsonObject {
  return typeof value === "object" && value !== null && !Array.isArray(value)
}

function invalidOutboundStructure(message: string): ProviderCompileError {
  return new ProviderCompileError("INVALID_OUTBOUND_STRUCTURE", message, { phase: "detect" })
}
