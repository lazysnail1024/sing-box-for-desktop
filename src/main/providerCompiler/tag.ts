import { ProviderCompileError } from "./errors"

export function makeProviderTag(provider: string, displayName: string): string {
  const normalizedProvider = provider.trim()
  const normalizedName = displayName.trim()
  if (!normalizedProvider) {
    throw new ProviderCompileError("INVALID_PROVIDER_NAME", "provider name must not be empty", {
      phase: "source"
    })
  }
  if (!normalizedName) {
    throw new ProviderCompileError("INVALID_NODE_NAME", "provider node name must not be empty", {
      provider: normalizedProvider,
      phase: "materialize"
    })
  }
  return `${normalizedProvider} / ${normalizedName}`
}
