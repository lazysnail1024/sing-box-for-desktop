import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { dirname, join } from "node:path"
import test from "node:test"
import { fileURLToPath } from "node:url"

import { decodeBase64Text } from "./base64"
import { detectProviderPayload } from "./formatDetector"

const fixtures = join(dirname(fileURLToPath(import.meta.url)), "__fixtures__")

test("detects a complete sing-box JSON5 config", () => {
  const content = readFileSync(join(fixtures, "sing-box-config.json5"), "utf8")
  const result = detectProviderPayload(content)
  assert.equal(result.kind, "sing-box-config")
  assert.equal(result.source, "plain")
  assert.equal(result.outbounds?.length, 2)
})

test("detects a standalone outbound array", () => {
  const content = readFileSync(join(fixtures, "outbounds.json"), "utf8")
  const result = detectProviderPayload(content)
  assert.equal(result.kind, "sing-box-outbounds")
  assert.equal(result.outbounds?.[0]?.tag, "node-a")
})

test("does not reinterpret structurally invalid JSON as Base64", () => {
  assert.throws(
    () => detectProviderPayload('{ value: "vless://example" }'),
    /does not contain a valid outbounds array/
  )
})

test("detects Base64-encoded sing-box JSON", () => {
  const encoded = Buffer.from('{"outbounds":[{"type":"vless","tag":"encoded"}]}').toString(
    "base64"
  )
  const result = detectProviderPayload(encoded)
  assert.equal(result.kind, "sing-box-config")
  assert.equal(result.source, "base64")
  assert.equal(result.outbounds?.[0]?.tag, "encoded")
})

test("detects standard and URL-safe Base64 URI lists with omitted padding and whitespace", () => {
  const uri = readFileSync(join(fixtures, "vless-reality.txt"), "utf8").trim()
  const standard = Buffer.from(uri).toString("base64")
  const wrapped = `${standard.slice(0, 20)}\r\n${standard.slice(20)}`
  assert.equal(detectProviderPayload(wrapped).source, "base64")

  const urlSafe = standard.replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "")
  const result = detectProviderPayload(urlSafe)
  assert.equal(result.kind, "uri-list")
  assert.deepEqual(result.entries, [uri])
})

test("detects an unencoded URI list", () => {
  const uri = readFileSync(join(fixtures, "vless-reality.txt"), "utf8").trim()
  const result = detectProviderPayload(`\ufeff\r\n${uri}\r\n`)
  assert.equal(result.kind, "uri-list")
  assert.equal(result.source, "plain")
})

test("rejects Base64 that decodes to invalid UTF-8", () => {
  assert.throws(() => decodeBase64Text(Buffer.from([0xff]).toString("base64")), /valid UTF-8/)
})

test("forced formats do not fall back to another representation", () => {
  const uri = readFileSync(join(fixtures, "vless-reality.txt"), "utf8").trim()
  assert.throws(() => detectProviderPayload(uri, "sing-box"), /invalid sing-box JSON/)
  assert.throws(() => detectProviderPayload(uri, "base64-uri-list"), /Base64/)
})
