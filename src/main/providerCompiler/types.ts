export type JsonObject = Record<string, unknown>

export type ProviderSourceFormat = "auto" | "sing-box" | "base64-uri-list" | "uri-list"

export type DetectedPayloadKind = "sing-box-config" | "sing-box-outbounds" | "uri-list"

export type DetectedPayloadSource = "plain" | "base64"

export interface DetectedProviderPayload {
  kind: DetectedPayloadKind
  source: DetectedPayloadSource
  outbounds?: JsonObject[]
  entries?: string[]
}

export type ProviderCompilePhase =
  | "source"
  | "fetch"
  | "detect"
  | "parse"
  | "filter"
  | "override"
  | "materialize"
  | "check"

export interface ProviderCompileErrorContext {
  provider?: string
  phase: ProviderCompilePhase
  entryIndex?: number
  nodeName?: string
}

export interface CompileWarning {
  code: string
  message: string
  context?: Omit<ProviderCompileErrorContext, "phase"> & {
    phase?: ProviderCompilePhase
  }
}

export interface ParseVlessOptions {
  strict?: boolean
  provider?: string
  entryIndex?: number
}

export interface ParsedVlessOutbound {
  outbound: JsonObject
  warnings: CompileWarning[]
}

export interface NativeOutboundCandidate {
  originalTag: string
  displayName: string
  type: string
  outbound: JsonObject
}

export interface ExtractNativeOutboundsResult {
  candidates: NativeOutboundCandidate[]
  remoteGroupTags: Set<string>
  warnings: CompileWarning[]
}

export interface MaterializeNativeOutboundsResult {
  outbounds: JsonObject[]
  selectableTags: string[]
}

export type FilterExpressionValue = string | string[]

export interface ProviderFilterOptions {
  filter?: FilterExpressionValue
  exclude_filter?: FilterExpressionValue
  exclude_type?: FilterExpressionValue
}

export interface ProxyNameReplacement {
  pattern: string
  target: string
}

export interface ProviderOverrideOptions {
  additional_prefix?: string
  additional_suffix?: string
  proxy_name?: ProxyNameReplacement[]
  skip_cert_verify?: boolean
  dialer_proxy?: string
  interface_name?: string
  routing_mark?: number
  tcp_fast_open?: boolean
  tcp_multi_path?: boolean
  udp?: boolean
}

export interface ProviderPayloadOptions extends ProviderFilterOptions {
  format?: ProviderSourceFormat
  strict?: boolean
  override?: ProviderOverrideOptions
}

export interface MaterializedProviderNode {
  tag: string
  displayName: string
  type: string
}

export interface MaterializedProvider {
  name: string
  outbounds: JsonObject[]
  nodes: MaterializedProviderNode[]
  warnings: CompileWarning[]
}

export interface HttpProviderDefinition extends ProviderPayloadOptions {
  name: string
  type: "http"
  url: string
  intervalMs?: number
  headers: Record<string, string[]>
}

export interface ParsedSourceConfig {
  config: JsonObject
  providers: HttpProviderDefinition[]
}

export interface ProviderFetchValidators {
  etag?: string
  lastModified?: string
}

export interface ProviderFetchResult extends ProviderFetchValidators {
  status: "modified" | "not-modified"
  content?: string
  fetchedAt: number
}

export interface ProviderCacheMetadata extends ProviderFetchValidators {
  version: 1
  fetchedAt: number
  contentSha256: string
  format: ProviderSourceFormat
}

export interface CachedProviderContent {
  content: string
  metadata: ProviderCacheMetadata
}

export interface PendingProviderCacheWrite extends CachedProviderContent {
  key: string
}

export interface LoadedProviderContent {
  key: string
  content: string
  cache?: CachedProviderContent
  pendingWrite?: PendingProviderCacheWrite
  source: "network" | "cache-not-modified" | "cache-fallback"
  fallbackError?: unknown
}

export interface ProviderCompileReport {
  name: string
  nodeCount: number
  source: LoadedProviderContent["source"]
  nextRefreshAt?: number
}

export interface CompileResult {
  content: string
  semanticHash: string
  providers: ProviderCompileReport[]
  warnings: CompileWarning[]
  nextRefreshAt?: number
  extended: boolean
}
