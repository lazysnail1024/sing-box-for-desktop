import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { dirname, join } from "node:path"
import test from "node:test"
import { fileURLToPath } from "node:url"

import { parseVlessUri } from "./vless"

const fixtures = join(dirname(dirname(fileURLToPath(import.meta.url))), "__fixtures__")
const realityUri = readFileSync(join(fixtures, "vless-reality.txt"), "utf8").trim()

test("converts a raw TCP REALITY Vision VLESS URI", () => {
  const result = parseVlessUri(realityUri)
  assert.deepEqual(result, {
    outbound: {
      type: "vless",
      tag: "🇭🇰 香港 01",
      server: "edge.example.com",
      server_port: 26321,
      uuid: "11111111-2222-3333-4444-555555555555",
      flow: "xtls-rprx-vision",
      tls: {
        enabled: true,
        server_name: "www.lufthansa.com",
        insecure: false,
        utls: { enabled: true, fingerprint: "chrome" },
        reality: {
          enabled: true,
          public_key: "McGrejExamplePublicKeyForTestsOnly",
          short_id: "9a17a7ed"
        }
      }
    },
    warnings: []
  })
  assert.equal("transport" in result.outbound, false)
  assert.equal("network" in result.outbound, false)
})

test("uses host and port when the fragment is empty", () => {
  const result = parseVlessUri(
    "vless://11111111-2222-3333-4444-555555555555@example.com:443?security=tls"
  )
  assert.equal(result.outbound.tag, "example.com:443")
})

test("validates UUID, port, REALITY parameters, short ID and transport", () => {
  assert.throws(() => parseVlessUri("vless://bad@example.com:443"), /UUID is invalid/)
  assert.throws(
    () => parseVlessUri("vless://11111111-2222-3333-4444-555555555555@example.com"),
    /port is required/
  )
  assert.throws(
    () =>
      parseVlessUri(
        "vless://11111111-2222-3333-4444-555555555555@example.com:443?security=reality&pbk=key"
      ),
    /requires parameter "sni"/
  )
  assert.throws(
    () =>
      parseVlessUri(
        "vless://11111111-2222-3333-4444-555555555555@example.com:443?security=reality&sni=example.com"
      ),
    /requires parameter "pbk"/
  )
  assert.throws(
    () =>
      parseVlessUri(
        "vless://11111111-2222-3333-4444-555555555555@example.com:443?security=reality&sni=example.com&pbk=key&sid=not-hex"
      ),
    /short ID/
  )
  assert.throws(
    () =>
      parseVlessUri(
        "vless://11111111-2222-3333-4444-555555555555@example.com:443?type=ws"
      ),
    /unsupported VLESS transport/
  )
})

test("rejects duplicate security parameters", () => {
  assert.throws(
    () =>
      parseVlessUri(
        "vless://11111111-2222-3333-4444-555555555555@example.com:443?security=tls&security=reality"
      ),
    /must not be repeated/
  )
})

test("strict mode rejects unknown parameters and non-strict mode warns", () => {
  const uri =
    "vless://11111111-2222-3333-4444-555555555555@example.com:443?unknown=value"
  assert.throws(() => parseVlessUri(uri), /unknown VLESS parameter/)
  const result = parseVlessUri(uri, { strict: false, provider: "airport", entryIndex: 7 })
  assert.equal(result.warnings.length, 1)
  assert.equal(result.warnings[0]?.context?.provider, "airport")
  assert.equal(result.warnings[0]?.context?.entryIndex, 7)
})

test("maps ALPN and packet encoding using current sing-box field names", () => {
  const result = parseVlessUri(
    "vless://11111111-2222-3333-4444-555555555555@example.com:443?security=tls&alpn=h2%2Chttp%2F1.1&packetEncoding=xudp"
  )
  assert.equal(result.outbound.packet_encoding, "xudp")
  assert.deepEqual(result.outbound.tls, {
    enabled: true,
    alpn: ["h2", "http/1.1"]
  })
})
