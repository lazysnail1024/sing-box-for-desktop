const UUID_PATTERN = /\b[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\b/gi

export function redactSensitiveText(message: string): string {
  return message
    .replace(/(https?:\/\/)([^\s/@]+@)?([^\s?#]+)(?:[?#][^\s]*)?/gi, "$1$3")
    .replace(
      /(authorization|proxy-authorization|cookie)\s*[:=]\s*[^\r\n,;]+/gi,
      "$1: [redacted]"
    )
    .replace(UUID_PATTERN, "[redacted-uuid]")
}
