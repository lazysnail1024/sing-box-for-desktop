import { createHash } from "node:crypto"

export function stableJsonStringify(value: unknown): string {
  return `${JSON.stringify(sortJsonValue(value), undefined, 2)}\n`
}

export function semanticHash(value: unknown): string {
  return createHash("sha256").update(stableJsonStringify(value)).digest("hex")
}

function sortJsonValue(value: unknown): unknown {
  if (Array.isArray(value)) {
    return value.map(sortJsonValue)
  }
  if (typeof value !== "object" || value === null) {
    return value
  }
  return Object.fromEntries(
    Object.entries(value as Record<string, unknown>)
      .sort(([left], [right]) => left.localeCompare(right))
      .map(([key, entry]) => [key, sortJsonValue(entry)])
  )
}
