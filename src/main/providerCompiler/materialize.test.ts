import assert from "node:assert/strict"
import test from "node:test"

import { materializeProviderPayload, materializeSourceConfig } from "./materialize"

const remoteConfig = `{
  outbounds: [
    { type: "vless", tag: "HK 01", server: "hk.example", server_port: 443, detour: "support" },
    { type: "socks", tag: "support", server: "127.0.0.1", server_port: 1080 },
    { type: "vless", tag: "US 01", server: "us.example", server_port: 443 },
    { type: "direct", tag: "direct" },
  ],
  route: { final: "US 01" },
}`

test("materializes a provider through filtering, override, namespace and dependency closure", () => {
  const provider = materializeProviderPayload("airport", remoteConfig, {
    filter: "(?i)^HK",
    override: { additional_prefix: "机场A | " }
  })
  assert.deepEqual(
    provider.outbounds.map((outbound) => outbound.tag),
    ["airport / 机场A | HK 01", "airport / 机场A | support"]
  )
  assert.deepEqual(provider.nodes, [
    { tag: "airport / 机场A | HK 01", displayName: "机场A | HK 01", type: "vless" }
  ])
  assert.equal(provider.outbounds[0]?.detour, "airport / 机场A | support")
})

test("expands selector and urltest provider references and removes extension fields", () => {
  const provider = materializeProviderPayload("airport", remoteConfig, {
    filter: "HK|US",
    override: { additional_prefix: "机场A | " }
  })
  const result = materializeSourceConfig(
    {
      x_proxy_providers: { airport: { type: "http", url: "https://example.test/sub" } },
      outbounds: [
        { type: "direct", tag: "direct" },
        {
          type: "selector",
          tag: "HK select",
          outbounds: ["direct"],
          x_provider: { use: ["airport"], filter: "HK", on_empty: "error" }
        },
        {
          type: "urltest",
          tag: "all test",
          x_provider: { use: ["airport"], exclude_filter: "US" }
        }
      ]
    },
    [provider]
  )

  assert.equal("x_proxy_providers" in result, false)
  const outbounds = result.outbounds as Record<string, unknown>[]
  assert.deepEqual(outbounds[1]?.outbounds, ["direct", "airport / 机场A | HK 01"])
  assert.deepEqual(outbounds[2]?.outbounds, ["airport / 机场A | HK 01"])
  assert.equal("x_provider" in outbounds[1]!, false)
  assert.equal(outbounds.some((outbound) => outbound.tag === "airport / 机场A | support"), true)
})

test("rejects unknown providers, empty filters and invalid group placement", () => {
  const provider = materializeProviderPayload("airport", remoteConfig, { filter: "HK" })
  assert.throws(
    () =>
      materializeSourceConfig(
        {
          outbounds: [
            { type: "selector", tag: "bad", x_provider: { use: ["missing"] } }
          ]
        },
        [provider]
      ),
    /unknown provider/
  )
  assert.throws(
    () =>
      materializeSourceConfig(
        {
          outbounds: [
            {
              type: "selector",
              tag: "empty",
              x_provider: { use: ["airport"], filter: "Japan" }
            }
          ]
        },
        [provider]
      ),
    /produced no proxy nodes/
  )
  assert.throws(
    () =>
      materializeSourceConfig(
        { outbounds: [{ type: "vless", tag: "bad", x_provider: { use: ["airport"] } }] },
        [provider]
      ),
    /only allowed on selector and urltest/
  )
})

test("rejects generated tag collisions across local config and providers", () => {
  const provider = materializeProviderPayload("airport", remoteConfig, { filter: "HK" })
  assert.throws(
    () =>
      materializeSourceConfig(
        { outbounds: [{ type: "direct", tag: "airport / HK 01" }] },
        [provider]
      ),
    /conflicts with another tag/
  )
})
