import { ProviderCompileError } from "./errors"
import { makeProviderTag } from "./tag"
import type {
  CompileWarning,
  ExtractNativeOutboundsResult,
  JsonObject,
  MaterializeNativeOutboundsResult,
  NativeOutboundCandidate
} from "./types"

const EXCLUDED_OUTBOUND_TYPES = new Set([
  "direct",
  "block",
  "dns",
  "bridge",
  "selector",
  "urltest"
])
const REMOTE_GROUP_TYPES = new Set(["selector", "urltest"])

export function extractNativeOutboundCandidates(
  remoteOutbounds: readonly JsonObject[],
  provider: string
): ExtractNativeOutboundsResult {
  const candidates: NativeOutboundCandidate[] = []
  const remoteGroupTags = new Set<string>()
  const seenTags = new Set<string>()
  const warnings: CompileWarning[] = []

  for (const [index, value] of remoteOutbounds.entries()) {
    const type = readRequiredString(value, "type", provider, index + 1)
    const rawTag = typeof value.tag === "string" ? value.tag.trim() : ""

    if (REMOTE_GROUP_TYPES.has(type) && rawTag) {
      remoteGroupTags.add(rawTag)
    }
    if (EXCLUDED_OUTBOUND_TYPES.has(type)) {
      continue
    }
    if (!rawTag) {
      throw new ProviderCompileError(
        "MISSING_OUTBOUND_TAG",
        "remote outbound must have an explicit non-empty tag",
        { provider, phase: "parse", entryIndex: index + 1 }
      )
    }
    if (seenTags.has(rawTag)) {
      warnings.push({
        code: "DUPLICATE_OUTBOUND_TAG",
        message: `ignored duplicate remote outbound tag ${JSON.stringify(rawTag)}`,
        context: { provider, phase: "parse", entryIndex: index + 1, nodeName: rawTag }
      })
      continue
    }
    seenTags.add(rawTag)
    candidates.push({
      originalTag: rawTag,
      displayName: rawTag,
      type,
      outbound: structuredClone(value)
    })
  }

  return { candidates, remoteGroupTags, warnings }
}

export function materializeNativeOutbounds(
  candidates: readonly NativeOutboundCandidate[],
  options: {
    provider: string
    selectedOriginalTags?: ReadonlySet<string>
    remoteGroupTags?: ReadonlySet<string>
    localTags?: ReadonlySet<string>
  }
): MaterializeNativeOutboundsResult {
  const candidateByTag = new Map(candidates.map((candidate) => [candidate.originalTag, candidate]))
  const selected = options.selectedOriginalTags ?? new Set(candidateByTag.keys())
  const included = new Set<string>()
  const visiting: string[] = []

  const includeWithDependencies = (originalTag: string): void => {
    if (included.has(originalTag)) {
      return
    }
    const cycleIndex = visiting.indexOf(originalTag)
    if (cycleIndex !== -1) {
      const chain = [...visiting.slice(cycleIndex), originalTag]
      throw new ProviderCompileError(
        "OUTBOUND_DETOUR_CYCLE",
        `remote outbound detour cycle: ${chain.join(" -> ")}`,
        { provider: options.provider, phase: "materialize", nodeName: originalTag }
      )
    }
    const candidate = candidateByTag.get(originalTag)
    if (!candidate) {
      throw new ProviderCompileError(
        "UNKNOWN_SELECTED_OUTBOUND",
        `selected remote outbound ${JSON.stringify(originalTag)} does not exist`,
        { provider: options.provider, phase: "materialize", nodeName: originalTag }
      )
    }

    visiting.push(originalTag)
    const detour = readOptionalString(candidate.outbound.detour)
    if (detour) {
      if (options.remoteGroupTags?.has(detour)) {
        throw new ProviderCompileError(
          "UNSUPPORTED_REMOTE_GROUP_DETOUR",
          `detour references unsupported remote selector/urltest ${JSON.stringify(detour)}`,
          { provider: options.provider, phase: "materialize", nodeName: originalTag }
        )
      }
      if (candidateByTag.has(detour)) {
        includeWithDependencies(detour)
      }
    }
    visiting.pop()
    included.add(originalTag)
  }

  for (const originalTag of selected) {
    includeWithDependencies(originalTag)
  }

  const generatedTagByOriginal = new Map<string, string>()
  const generatedTags = new Set<string>()
  for (const candidate of candidates) {
    if (!included.has(candidate.originalTag)) {
      continue
    }
    const generatedTag = makeProviderTag(options.provider, candidate.displayName)
    if (generatedTags.has(generatedTag)) {
      throw new ProviderCompileError(
        "DUPLICATE_GENERATED_TAG",
        `multiple provider nodes generate tag ${JSON.stringify(generatedTag)}`,
        { provider: options.provider, phase: "materialize", nodeName: candidate.displayName }
      )
    }
    if (options.localTags?.has(generatedTag)) {
      throw new ProviderCompileError(
        "OUTBOUND_TAG_CONFLICT",
        `generated outbound tag conflicts with local tag ${JSON.stringify(generatedTag)}`,
        { provider: options.provider, phase: "materialize", nodeName: candidate.displayName }
      )
    }
    generatedTags.add(generatedTag)
    generatedTagByOriginal.set(candidate.originalTag, generatedTag)
  }

  const outbounds: JsonObject[] = []
  for (const candidate of candidates) {
    if (!included.has(candidate.originalTag)) {
      continue
    }
    const outbound = structuredClone(candidate.outbound)
    outbound.tag = generatedTagByOriginal.get(candidate.originalTag)
    const detour = readOptionalString(outbound.detour)
    if (detour && generatedTagByOriginal.has(detour)) {
      outbound.detour = generatedTagByOriginal.get(detour)
    }
    outbounds.push(outbound)
  }

  return {
    outbounds,
    selectableTags: candidates
      .filter((candidate) => selected.has(candidate.originalTag))
      .map((candidate) => generatedTagByOriginal.get(candidate.originalTag)!)
  }
}

function readRequiredString(
  value: JsonObject,
  key: string,
  provider: string,
  entryIndex: number
): string {
  const result = typeof value[key] === "string" ? value[key].trim() : ""
  if (!result) {
    throw new ProviderCompileError(
      "MISSING_OUTBOUND_TYPE",
      `remote outbound must have a non-empty ${JSON.stringify(key)}`,
      { provider, phase: "parse", entryIndex }
    )
  }
  return result.toLowerCase()
}

function readOptionalString(value: unknown): string {
  return typeof value === "string" ? value.trim() : ""
}
