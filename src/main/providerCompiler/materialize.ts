import { ProviderCompileError } from "./errors"
import { filterProviderCandidates } from "./filter"
import { detectProviderPayload } from "./formatDetector"
import {
  extractNativeOutboundCandidates,
  materializeNativeOutbounds
} from "./nativeOutbounds"
import { applyProviderOverride } from "./override"
import type {
  CompileWarning,
  JsonObject,
  MaterializedProvider,
  NativeOutboundCandidate,
  ProviderFilterOptions,
  ProviderPayloadOptions
} from "./types"
import { parseVlessUri } from "./uri/vless"

const GROUP_PROVIDER_KEYS = new Set([
  "use",
  "filter",
  "exclude_filter",
  "exclude_type",
  "on_empty"
])

export function materializeProviderPayload(
  name: string,
  content: string,
  options: ProviderPayloadOptions = {},
  localTags: ReadonlySet<string> = new Set()
): MaterializedProvider {
  const detected = detectProviderPayload(content, options.format ?? "auto")
  let candidates: NativeOutboundCandidate[]
  let remoteGroupTags: ReadonlySet<string> = new Set()
  const warnings: CompileWarning[] = []

  if (detected.kind === "uri-list") {
    const converted = detected.entries!.map((entry, index) =>
      parseVlessUri(entry, {
        strict: options.strict,
        provider: name,
        entryIndex: index + 1
      })
    )
    warnings.push(...converted.flatMap((result) => result.warnings))
    candidates = converted.map(({ outbound }) => {
      const originalTag = String(outbound.tag)
      return {
        originalTag,
        displayName: originalTag,
        type: String(outbound.type),
        outbound
      }
    })
    candidates = deduplicateCandidates(candidates, name, warnings)
  } else {
    const extracted = extractNativeOutboundCandidates(detected.outbounds!, name)
    candidates = extracted.candidates
    remoteGroupTags = extracted.remoteGroupTags
    warnings.push(...extracted.warnings)
  }

  const selected = filterProviderCandidates(candidates, options, name)
  const selectedOriginalTags = new Set(selected.map((candidate) => candidate.originalTag))
  const overridden = applyProviderOverride(candidates, options.override, name)
  const materialized = materializeNativeOutbounds(overridden, {
    provider: name,
    selectedOriginalTags,
    remoteGroupTags,
    localTags
  })
  const selectableCandidates = overridden.filter((candidate) =>
    selectedOriginalTags.has(candidate.originalTag)
  )

  return {
    name,
    outbounds: materialized.outbounds,
    nodes: selectableCandidates.map((candidate, index) => ({
      tag: materialized.selectableTags[index]!,
      displayName: candidate.displayName,
      type: candidate.type
    })),
    warnings
  }
}

export function materializeSourceConfig(
  sourceConfig: JsonObject,
  providers: readonly MaterializedProvider[]
): JsonObject {
  const config = structuredClone(sourceConfig)
  const localOutbounds = readObjectArray(config.outbounds, "outbounds")
  const localEndpoints = readObjectArray(config.endpoints, "endpoints")
  const usedTags = collectLocalTags([...localOutbounds, ...localEndpoints])

  const providerByName = new Map<string, MaterializedProvider>()
  for (const provider of providers) {
    if (providerByName.has(provider.name)) {
      throw new ProviderCompileError(
        "DUPLICATE_PROVIDER_NAME",
        `duplicate materialized provider ${JSON.stringify(provider.name)}`,
        { provider: provider.name, phase: "materialize" }
      )
    }
    providerByName.set(provider.name, provider)
    for (const outbound of provider.outbounds) {
      const tag = typeof outbound.tag === "string" ? outbound.tag : ""
      if (!tag) {
        throw new ProviderCompileError(
          "MISSING_GENERATED_TAG",
          "materialized provider outbound has no tag",
          { provider: provider.name, phase: "materialize" }
        )
      }
      if (usedTags.has(tag)) {
        throw new ProviderCompileError(
          "OUTBOUND_TAG_CONFLICT",
          `generated outbound tag conflicts with another tag ${JSON.stringify(tag)}`,
          { provider: provider.name, phase: "materialize", nodeName: tag }
        )
      }
      usedTags.add(tag)
    }
  }

  for (const [index, outbound] of localOutbounds.entries()) {
    expandGroupProvider(outbound, index + 1, providerByName)
  }
  config.outbounds = [...localOutbounds, ...providers.flatMap((provider) => provider.outbounds)]
  stripExtensionFields(config)
  return config
}

function expandGroupProvider(
  outbound: JsonObject,
  entryIndex: number,
  providers: ReadonlyMap<string, MaterializedProvider>
): void {
  if (outbound.x_provider === undefined) {
    return
  }
  const type = typeof outbound.type === "string" ? outbound.type : ""
  const groupTag = typeof outbound.tag === "string" ? outbound.tag : undefined
  if (type !== "selector" && type !== "urltest") {
    throw new ProviderCompileError(
      "INVALID_PROVIDER_GROUP",
      "x_provider is only allowed on selector and urltest outbounds",
      { phase: "materialize", entryIndex, nodeName: groupTag }
    )
  }
  if (!isJsonObject(outbound.x_provider)) {
    throw invalidGroup("x_provider must be an object", entryIndex, groupTag)
  }
  const groupProvider = outbound.x_provider
  const unknownKeys = Object.keys(groupProvider).filter((key) => !GROUP_PROVIDER_KEYS.has(key))
  if (unknownKeys.length > 0) {
    throw invalidGroup(
      `x_provider contains unsupported field ${JSON.stringify(unknownKeys[0])}`,
      entryIndex,
      groupTag
    )
  }
  if (!Array.isArray(groupProvider.use) || groupProvider.use.length === 0) {
    throw invalidGroup('x_provider field "use" must be a non-empty string array', entryIndex, groupTag)
  }
  if (!groupProvider.use.every((value) => typeof value === "string" && value.trim())) {
    throw invalidGroup('x_provider field "use" must be a non-empty string array', entryIndex, groupTag)
  }
  if (groupProvider.on_empty !== undefined && groupProvider.on_empty !== "error") {
    throw invalidGroup('x_provider field "on_empty" only supports "error"', entryIndex, groupTag)
  }

  const filterOptions: ProviderFilterOptions = {
    filter: readFilterValue(groupProvider.filter, "filter", entryIndex, groupTag),
    exclude_filter: readFilterValue(
      groupProvider.exclude_filter,
      "exclude_filter",
      entryIndex,
      groupTag
    ),
    exclude_type: readFilterValue(
      groupProvider.exclude_type,
      "exclude_type",
      entryIndex,
      groupTag
    )
  }
  const providerTags: string[] = []
  for (const providerNameValue of groupProvider.use) {
    const providerName = providerNameValue.trim()
    const provider = providers.get(providerName)
    if (!provider) {
      throw invalidGroup(
        `x_provider references unknown provider ${JSON.stringify(providerName)}`,
        entryIndex,
        groupTag
      )
    }
    const candidates = provider.nodes.map((node) => ({
      originalTag: node.tag,
      displayName: node.displayName,
      type: node.type,
      outbound: {}
    }))
    providerTags.push(
      ...filterProviderCandidates(candidates, filterOptions, providerName).map(
        (candidate) => candidate.originalTag
      )
    )
  }
  if (providerTags.length === 0) {
    throw invalidGroup("x_provider filters produced no proxy nodes", entryIndex, groupTag)
  }

  const staticTags = outbound.outbounds === undefined ? [] : readStringArray(outbound.outbounds, "outbounds")
  outbound.outbounds = [...new Set([...staticTags, ...providerTags])]
}

function deduplicateCandidates(
  candidates: readonly NativeOutboundCandidate[],
  provider: string,
  warnings: CompileWarning[]
): NativeOutboundCandidate[] {
  const seen = new Set<string>()
  return candidates.filter((candidate, index) => {
    if (seen.has(candidate.originalTag)) {
      warnings.push({
        code: "DUPLICATE_OUTBOUND_TAG",
        message: `ignored duplicate provider node name ${JSON.stringify(candidate.originalTag)}`,
        context: {
          provider,
          phase: "parse",
          entryIndex: index + 1,
          nodeName: candidate.originalTag
        }
      })
      return false
    }
    seen.add(candidate.originalTag)
    return true
  })
}

function collectLocalTags(entries: readonly JsonObject[]): Set<string> {
  const tags = new Set<string>()
  for (const entry of entries) {
    if (typeof entry.tag !== "string" || !entry.tag.trim()) {
      continue
    }
    if (tags.has(entry.tag)) {
      throw new ProviderCompileError(
        "DUPLICATE_LOCAL_TAG",
        `duplicate local outbound or endpoint tag ${JSON.stringify(entry.tag)}`,
        { phase: "materialize", nodeName: entry.tag }
      )
    }
    tags.add(entry.tag)
  }
  return tags
}

function stripExtensionFields(value: unknown): void {
  if (Array.isArray(value)) {
    value.forEach(stripExtensionFields)
    return
  }
  if (!isJsonObject(value)) {
    return
  }
  for (const key of Object.keys(value)) {
    if (key.startsWith("x_")) {
      delete value[key]
    } else {
      stripExtensionFields(value[key])
    }
  }
}

function readObjectArray(value: unknown, field: string): JsonObject[] {
  if (value === undefined) {
    return []
  }
  if (!Array.isArray(value) || !value.every(isJsonObject)) {
    throw new ProviderCompileError(
      "INVALID_SOURCE_CONFIG",
      `source config field ${JSON.stringify(field)} must be an object array`,
      { phase: "source" }
    )
  }
  return value
}

function readStringArray(value: unknown, field: string): string[] {
  if (!Array.isArray(value) || !value.every((entry) => typeof entry === "string")) {
    throw new ProviderCompileError(
      "INVALID_PROVIDER_GROUP",
      `group field ${JSON.stringify(field)} must be a string array`,
      { phase: "materialize" }
    )
  }
  return value
}

function readFilterValue(
  value: unknown,
  field: string,
  entryIndex: number,
  groupTag?: string
): string | string[] | undefined {
  if (
    value === undefined ||
    typeof value === "string" ||
    (Array.isArray(value) && value.every((entry) => typeof entry === "string"))
  ) {
    return value as string | string[] | undefined
  }
  throw invalidGroup(
    `x_provider field ${JSON.stringify(field)} must be a string or string array`,
    entryIndex,
    groupTag
  )
}

function invalidGroup(message: string, entryIndex: number, nodeName?: string): ProviderCompileError {
  return new ProviderCompileError("INVALID_PROVIDER_GROUP", message, {
    phase: "materialize",
    entryIndex,
    nodeName
  })
}

function isJsonObject(value: unknown): value is JsonObject {
  return typeof value === "object" && value !== null && !Array.isArray(value)
}
