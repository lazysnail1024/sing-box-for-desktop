import assert from "node:assert/strict"
import test from "node:test"

import { filterProviderCandidates } from "./filter"
import type { NativeOutboundCandidate } from "./types"

const candidates: NativeOutboundCandidate[] = [
  node("HK 01", "vless"),
  node("Hong Kong 02", "trojan"),
  node("US Test", "vless"),
  node("套餐到期", "http")
]

test("applies exclude type, exclude regex and include regex in order", () => {
  const result = filterProviderCandidates(candidates, {
    exclude_type: "HTTP|socks5",
    exclude_filter: ["测试", "Test"],
    filter: ["HK", "Hong Kong"]
  })
  assert.deepEqual(
    result.map((candidate) => candidate.originalTag),
    ["HK 01", "Hong Kong 02"]
  )
})

test("supports backtick-separated OR expressions and leading (?i)", () => {
  const result = filterProviderCandidates(candidates, { filter: "(?i)^hk`(?i)hong kong" })
  assert.deepEqual(
    result.map((candidate) => candidate.originalTag),
    ["HK 01", "Hong Kong 02"]
  )
})

test("rejects unsupported inline flags and invalid expressions", () => {
  assert.throws(() => filterProviderCandidates(candidates, { filter: "(?m)^HK" }), /inline/)
  assert.throws(() => filterProviderCandidates(candidates, { filter: "[" }), /invalid filter/)
})

function node(name: string, type: string): NativeOutboundCandidate {
  return { originalTag: name, displayName: name, type, outbound: { type, tag: name } }
}
