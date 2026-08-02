import { ProviderCompileError } from "./errors"

export function parseUriList(content: string): string[] {
  const entries = stripBom(content)
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line.length > 0)

  if (entries.length === 0) {
    throw new ProviderCompileError("EMPTY_URI_LIST", "URI list does not contain any entries", {
      phase: "parse"
    })
  }

  for (const [index, entry] of entries.entries()) {
    const scheme = /^([A-Za-z][A-Za-z0-9+.-]*):\/\//.exec(entry)?.[1]
    if (!scheme) {
      throw new ProviderCompileError(
        "INVALID_URI_ENTRY",
        "entry is not an absolute proxy URI",
        { phase: "parse", entryIndex: index + 1 }
      )
    }
    if (scheme.toLowerCase() !== "vless") {
      throw new ProviderCompileError(
        "UNSUPPORTED_URI_SCHEME",
        `unsupported proxy URI scheme ${JSON.stringify(scheme.toLowerCase())}`,
        { phase: "parse", entryIndex: index + 1 }
      )
    }
  }
  return entries
}

function stripBom(content: string): string {
  return content.charCodeAt(0) === 0xfeff ? content.slice(1) : content
}
