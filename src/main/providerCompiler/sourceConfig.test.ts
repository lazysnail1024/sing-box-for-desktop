import assert from "node:assert/strict"
import test from "node:test"

import { semanticHash, stableJsonStringify } from "./hash"
import { parseSourceConfig } from "./sourceConfig"

test("parses and normalizes HTTP provider definitions", () => {
  const result = parseSourceConfig(`{
    x_proxy_providers: {
      airport: {
        type: "http",
        url: "https://example.test/sub?token=secret",
        format: "auto",
        interval: "6h",
        strict: false,
        header: { "User-Agent": ["sing-box/test"], Accept: "application/json" },
        filter: "HK",
        override: { additional_prefix: "A | " },
      },
    },
  }`)
  assert.deepEqual(result.providers[0], {
    name: "airport",
    type: "http",
    url: "https://example.test/sub?token=secret",
    format: "auto",
    strict: false,
    intervalMs: 21_600_000,
    headers: { "User-Agent": ["sing-box/test"], Accept: ["application/json"] },
    filter: "HK",
    exclude_filter: undefined,
    exclude_type: undefined,
    override: { additional_prefix: "A | " }
  })
})

test("treats numeric intervals as seconds and defaults strict to true", () => {
  const result = parseSourceConfig(`{
    x_proxy_providers: {
      airport: { type: "http", url: "http://localhost/sub", interval: 300 },
    },
  }`)
  assert.equal(result.providers[0]?.intervalMs, 300_000)
  assert.equal(result.providers[0]?.strict, true)
})

test("keeps ordinary sing-box configs provider-free", () => {
  const result = parseSourceConfig('{ outbounds: [{ type: "direct", tag: "direct" }] }')
  assert.equal(result.providers.length, 0)
})

test("rejects invalid provider protocols, fields, intervals and headers", () => {
  assert.throws(
    () =>
      parseSourceConfig(
        '{ x_proxy_providers: { bad: { type: "http", url: "file:///tmp/sub" } } }'
      ),
    /HTTP or HTTPS/
  )
  assert.throws(
    () =>
      parseSourceConfig(
        '{ x_proxy_providers: { bad: { type: "http", url: "https://example.test", unknown: 1 } } }'
      ),
    /unsupported field/
  )
  assert.throws(
    () =>
      parseSourceConfig(
        '{ x_proxy_providers: { bad: { type: "http", url: "https://example.test", interval: "0h" } } }'
      ),
    /interval/
  )
  assert.throws(
    () =>
      parseSourceConfig(
        '{ x_proxy_providers: { bad: { type: "http", url: "https://example.test", header: { X: "bad\\nvalue" } } } }'
      ),
    /newline/
  )
})

test("stable JSON and semantic hash ignore object property order but preserve array order", () => {
  const left = { z: 1, nested: { b: 2, a: 1 }, list: [2, 1] }
  const right = { list: [2, 1], nested: { a: 1, b: 2 }, z: 1 }
  assert.equal(stableJsonStringify(left), stableJsonStringify(right))
  assert.equal(semanticHash(left), semanticHash(right))
  assert.notEqual(semanticHash(left), semanticHash({ ...right, list: [1, 2] }))
})
