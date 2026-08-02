import { join } from "node:path"

import {
  loadProviderContent,
  ProviderCacheStore,
  validateLoadedProviderContent
} from "./cache"
import { asErrorMessage } from "./errors"
import { semanticHash, stableJsonStringify } from "./hash"
import { materializeProviderPayload, materializeSourceConfig } from "./materialize"
import { parseSourceConfig } from "./sourceConfig"
import type {
  CompileResult,
  CompileWarning,
  HttpProviderDefinition,
  LoadedProviderContent,
  MaterializedProvider
} from "./types"

export interface CompileSourceOptions {
  cacheRoot: string
  userAgent: string
  checkConfig: (content: string) => void | Promise<void>
  fetchImplementation?: typeof fetch
  now?: () => number
}

interface CompiledProviderState {
  definition: HttpProviderDefinition
  loaded: LoadedProviderContent
  materialized: MaterializedProvider
}

export async function compileSourceConfiguration(
  sourceContent: string,
  options: CompileSourceOptions
): Promise<CompileResult> {
  const parsed = parseSourceConfig(sourceContent)
  const extended =
    Object.hasOwn(parsed.config, "x_proxy_providers") || containsProviderReference(parsed.config)
  if (!extended) {
    await options.checkConfig(sourceContent)
    return {
      content: sourceContent,
      semanticHash: semanticHash(parsed.config),
      providers: [],
      warnings: [],
      extended: false
    }
  }

  const cache = new ProviderCacheStore(join(options.cacheRoot, "provider-cache"))
  const loadedProviders = await mapConcurrent(parsed.providers, 4, async (definition) =>
    loadProviderContent(definition, cache, {
      userAgent: options.userAgent,
      fetchImplementation: options.fetchImplementation,
      now: options.now
    })
  )
  const states = await Promise.all(
    parsed.providers.map(async (definition, index): Promise<CompiledProviderState> => {
      const validated = await validateLoadedProviderContent(loadedProviders[index]!, (content) =>
        materializeProviderPayload(definition.name, content, definition)
      )
      return { definition, loaded: validated.loaded, materialized: validated.value }
    })
  )

  let compiled: { content: string; hash: string }
  try {
    compiled = await materializeAndCheck(parsed.config, states, options.checkConfig)
  } catch (error) {
    const fallbackStates = await fallbackNetworkStates(states, error)
    if (!fallbackStates) {
      throw error
    }
    compiled = await materializeAndCheck(parsed.config, fallbackStates, options.checkConfig)
    states.splice(0, states.length, ...fallbackStates)
  }

  await Promise.all(
    states
      .map((state) => state.loaded.pendingWrite)
      .filter((write) => write !== undefined)
      .map((write) => cache.commit(write))
  )

  const warnings = states.flatMap((state) => [
    ...state.materialized.warnings,
    ...fallbackWarning(state)
  ])
  const reports = states.map((state) => {
    const fetchedAt =
      state.loaded.pendingWrite?.metadata.fetchedAt ?? state.loaded.cache?.metadata.fetchedAt
    return {
      name: state.definition.name,
      nodeCount: state.materialized.nodes.length,
      source: state.loaded.source,
      nextRefreshAt:
        fetchedAt !== undefined && state.definition.intervalMs !== undefined
          ? fetchedAt + state.definition.intervalMs
          : undefined
    }
  })
  const refreshTimes = reports
    .map((report) => report.nextRefreshAt)
    .filter((value) => value !== undefined)

  return {
    content: compiled.content,
    semanticHash: compiled.hash,
    providers: reports,
    warnings,
    nextRefreshAt: refreshTimes.length > 0 ? Math.min(...refreshTimes) : undefined,
    extended: true
  }
}

async function materializeAndCheck(
  sourceConfig: Record<string, unknown>,
  states: readonly CompiledProviderState[],
  checkConfig: (content: string) => void | Promise<void>
): Promise<{ content: string; hash: string }> {
  const materialized = materializeSourceConfig(
    sourceConfig,
    states.map((state) => state.materialized)
  )
  const content = stableJsonStringify(materialized)
  await checkConfig(content)
  return { content, hash: semanticHash(materialized) }
}

async function fallbackNetworkStates(
  states: readonly CompiledProviderState[],
  error: unknown
): Promise<CompiledProviderState[] | undefined> {
  if (!states.some((state) => state.loaded.source === "network" && state.loaded.cache)) {
    return undefined
  }
  return await Promise.all(
    states.map(async (state) => {
      if (state.loaded.source !== "network" || !state.loaded.cache) {
        return state
      }
      return {
        definition: state.definition,
        loaded: {
          key: state.loaded.key,
          content: state.loaded.cache.content,
          cache: state.loaded.cache,
          source: "cache-fallback" as const,
          fallbackError: error
        },
        materialized: materializeProviderPayload(
          state.definition.name,
          state.loaded.cache.content,
          state.definition
        )
      }
    })
  )
}

function fallbackWarning(state: CompiledProviderState): CompileWarning[] {
  if (state.loaded.source !== "cache-fallback") {
    return []
  }
  return [
    {
      code: "PROVIDER_CACHE_FALLBACK",
      message: `used the last successful cache: ${asErrorMessage(state.loaded.fallbackError)}`,
      context: { provider: state.definition.name, phase: "fetch" }
    }
  ]
}

function containsProviderReference(value: unknown): boolean {
  if (Array.isArray(value)) {
    return value.some(containsProviderReference)
  }
  if (typeof value !== "object" || value === null) {
    return false
  }
  const object = value as Record<string, unknown>
  return Object.hasOwn(object, "x_provider") || Object.values(object).some(containsProviderReference)
}

async function mapConcurrent<Input, Output>(
  inputs: readonly Input[],
  concurrency: number,
  operation: (input: Input, index: number) => Promise<Output>
): Promise<Output[]> {
  const results = new Array<Output>(inputs.length)
  let nextIndex = 0
  const workers = Array.from({ length: Math.min(concurrency, inputs.length) }, async () => {
    for (;;) {
      const index = nextIndex
      nextIndex += 1
      if (index >= inputs.length) {
        return
      }
      results[index] = await operation(inputs[index]!, index)
    }
  })
  await Promise.all(workers)
  return results
}
