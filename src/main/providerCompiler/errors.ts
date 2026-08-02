import type { ProviderCompileErrorContext } from "./types"

export class ProviderCompileError extends Error {
  readonly code: string
  readonly context: ProviderCompileErrorContext

  constructor(
    code: string,
    message: string,
    context: ProviderCompileErrorContext,
    options?: ErrorOptions
  ) {
    super(formatProviderError(message, context), options)
    this.name = "ProviderCompileError"
    this.code = code
    this.context = context
  }
}

function formatProviderError(message: string, context: ProviderCompileErrorContext): string {
  const parts: string[] = []
  if (context.provider) {
    parts.push(`proxy-provider[${context.provider}]`)
  }
  if (context.entryIndex !== undefined) {
    parts.push(`entry[${context.entryIndex}]`)
  }
  if (context.nodeName) {
    parts.push(JSON.stringify(context.nodeName))
  }
  return parts.length === 0 ? message : `${parts.join(" ")}: ${message}`
}

export function asErrorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}
