import assert from "node:assert/strict"
import test from "node:test"

import {
  extractNativeOutboundCandidates,
  materializeNativeOutbounds
} from "./nativeOutbounds"

test("extracts proxy outbounds, excludes controls and preserves unknown fields", () => {
  const result = extractNativeOutboundCandidates(
    [
      { type: "direct", tag: "direct" },
      { type: "selector", tag: "remote-group", outbounds: ["future"] },
      { type: "future-protocol", tag: "future", future_option: { enabled: true } }
    ],
    "airport"
  )
  assert.equal(result.candidates.length, 1)
  assert.deepEqual(result.candidates[0]?.outbound.future_option, { enabled: true })
  assert.deepEqual([...result.remoteGroupTags], ["remote-group"])
})

test("keeps the first duplicate tag and emits a warning", () => {
  const result = extractNativeOutboundCandidates(
    [
      { type: "vless", tag: "same", server: "first.example" },
      { type: "vless", tag: "same", server: "second.example" }
    ],
    "airport"
  )
  assert.equal(result.candidates.length, 1)
  assert.equal(result.candidates[0]?.outbound.server, "first.example")
  assert.equal(result.warnings[0]?.code, "DUPLICATE_OUTBOUND_TAG")
})

test("namespaces tags and imports filtered detour dependencies as hidden nodes", () => {
  const extracted = extractNativeOutboundCandidates(
    [
      { type: "vless", tag: "visible", detour: "support" },
      { type: "socks", tag: "support", server: "127.0.0.1", server_port: 1080 },
      { type: "trojan", tag: "not-selected" }
    ],
    "airport"
  )
  const result = materializeNativeOutbounds(extracted.candidates, {
    provider: "airport",
    selectedOriginalTags: new Set(["visible"]),
    remoteGroupTags: extracted.remoteGroupTags
  })
  assert.deepEqual(result.selectableTags, ["airport / visible"])
  assert.deepEqual(
    result.outbounds.map((outbound) => outbound.tag),
    ["airport / visible", "airport / support"]
  )
  assert.equal(result.outbounds[0]?.detour, "airport / support")
})

test("rejects detours to remote groups", () => {
  const extracted = extractNativeOutboundCandidates(
    [
      { type: "vless", tag: "node", detour: "remote-group" },
      { type: "selector", tag: "remote-group", outbounds: ["node"] }
    ],
    "airport"
  )
  assert.throws(
    () =>
      materializeNativeOutbounds(extracted.candidates, {
        provider: "airport",
        remoteGroupTags: extracted.remoteGroupTags
      }),
    /unsupported remote selector\/urltest/
  )
})

test("reports a complete detour cycle", () => {
  const extracted = extractNativeOutboundCandidates(
    [
      { type: "vless", tag: "a", detour: "b" },
      { type: "vless", tag: "b", detour: "c" },
      { type: "vless", tag: "c", detour: "a" }
    ],
    "airport"
  )
  assert.throws(
    () => materializeNativeOutbounds(extracted.candidates, { provider: "airport" }),
    /a -> b -> c -> a/
  )
})

test("rejects collisions with local tags and override-created duplicate names", () => {
  const extracted = extractNativeOutboundCandidates(
    [
      { type: "vless", tag: "a" },
      { type: "vless", tag: "b" }
    ],
    "airport"
  )
  assert.throws(
    () =>
      materializeNativeOutbounds(extracted.candidates, {
        provider: "airport",
        localTags: new Set(["airport / a"])
      }),
    /conflicts with local tag/
  )

  extracted.candidates[1]!.displayName = "a"
  assert.throws(
    () => materializeNativeOutbounds(extracted.candidates, { provider: "airport" }),
    /multiple provider nodes generate tag/
  )
})
