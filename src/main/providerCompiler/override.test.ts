import assert from "node:assert/strict"
import test from "node:test"

import { applyProviderOverride } from "./override"
import type { NativeOutboundCandidate } from "./types"

test("applies Mihomo proxy-name replacements before prefix and suffix", () => {
  const [result] = applyProviderOverride(
    [node("IPLC-HK 2倍", { tls: { enabled: true } })],
    {
      proxy_name: [{ pattern: "IPLC-(.*?) 2倍", target: "iplc x2 $1" }],
      additional_prefix: "机场A | ",
      additional_suffix: " | premium"
    },
    "airport"
  )
  assert.equal(result?.displayName, "机场A | iplc x2 HK | premium")
})

test("maps the supported override subset to sing-box fields", () => {
  const [result] = applyProviderOverride(
    [node("HK", { tls: { enabled: true, insecure: false } })],
    {
      skip_cert_verify: true,
      dialer_proxy: "support",
      interface_name: "Ethernet",
      routing_mark: 233,
      tcp_fast_open: true,
      tcp_multi_path: false,
      udp: false
    },
    "airport"
  )
  assert.deepEqual(result?.outbound, {
    type: "vless",
    tag: "HK",
    tls: { enabled: true, insecure: true },
    detour: "support",
    bind_interface: "Ethernet",
    routing_mark: 233,
    tcp_fast_open: true,
    tcp_multi_path: false,
    network: "tcp"
  })
})

test("does not synthesize TLS for skip_cert_verify on a plain node", () => {
  const [result] = applyProviderOverride([node("plain")], { skip_cert_verify: true }, "airport")
  assert.equal("tls" in result!.outbound, false)
})

test("rejects unsupported or malformed overrides", () => {
  assert.throws(
    () => applyProviderOverride([node("HK")], { unsupported: true }, "airport"),
    /unsupported override field/
  )
  assert.throws(
    () => applyProviderOverride([node("HK")], { proxy_name: [{ pattern: "HK" }] }, "airport"),
    /pattern.*target/
  )
})

function node(name: string, extra: Record<string, unknown> = {}): NativeOutboundCandidate {
  return {
    originalTag: name,
    displayName: name,
    type: "vless",
    outbound: { type: "vless", tag: name, ...extra }
  }
}
