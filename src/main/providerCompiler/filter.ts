import { ProviderCompileError } from "./errors"
import type {
  FilterExpressionValue,
  NativeOutboundCandidate,
  ProviderFilterOptions
} from "./types"

export function filterProviderCandidates(
  candidates: readonly NativeOutboundCandidate[],
  options: ProviderFilterOptions,
  provider?: string
): NativeOutboundCandidate[] {
  const excludedTypes = new Set(
    splitExpressions(options.exclude_type).flatMap((value) =>
      value
        .split("|")
        .map((type) => type.trim().toLowerCase())
        .filter(Boolean)
    )
  )
  const excludePatterns = compilePatterns(options.exclude_filter, provider)
  const includePatterns = compilePatterns(options.filter, provider)

  return candidates.filter((candidate) => {
    if (excludedTypes.has(candidate.type.toLowerCase())) {
      return false
    }
    if (excludePatterns.some((pattern) => pattern.test(candidate.displayName))) {
      return false
    }
    return includePatterns.length === 0 || includePatterns.some((pattern) => pattern.test(candidate.displayName))
  })
}

export function compileProviderRegex(expression: string, provider?: string): RegExp {
  let source = expression.trim()
  let flags = ""
  if (source.startsWith("(?i)")) {
    source = source.slice(4)
    flags = "i"
  }
  const unsupportedFlag = /^\(\?[A-Za-z-]+\)/.exec(source)?.[0]
  if (unsupportedFlag) {
    throw new ProviderCompileError(
      "UNSUPPORTED_REGEX_FLAG",
      `unsupported inline regular expression flag ${JSON.stringify(unsupportedFlag)}`,
      { provider, phase: "filter" }
    )
  }
  try {
    return new RegExp(source, flags)
  } catch (error) {
    throw new ProviderCompileError(
      "INVALID_FILTER_REGEX",
      `invalid filter regular expression ${JSON.stringify(expression)}`,
      { provider, phase: "filter" },
      { cause: error }
    )
  }
}

export function splitExpressions(value: FilterExpressionValue | undefined): string[] {
  const values = Array.isArray(value) ? value : value === undefined ? [] : [value]
  return values.flatMap((entry) => entry.split("`")).map((entry) => entry.trim()).filter(Boolean)
}

function compilePatterns(value: FilterExpressionValue | undefined, provider?: string): RegExp[] {
  return splitExpressions(value).map((expression) => compileProviderRegex(expression, provider))
}
