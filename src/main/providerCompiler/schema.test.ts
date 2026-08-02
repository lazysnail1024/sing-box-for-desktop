import assert from "node:assert/strict"
import test from "node:test"

import { injectProviderSchema } from "./schema"

test("injects root providers and selector/urltest references without fixed definition paths", () => {
  const official = JSON.stringify({
    type: "object",
    properties: { outbounds: { $ref: "#/$defs/outbounds" } },
    $defs: {
      outbounds: {
        anyOf: [
          { properties: { type: { const: "selector" }, tag: { type: "string" } } },
          { properties: { type: { const: "urltest" }, tag: { type: "string" } } },
          { properties: { type: { const: "vless" }, tag: { type: "string" } } }
        ]
      }
    }
  })
  const injected = JSON.parse(injectProviderSchema(official))
  assert.equal(injected.properties.x_proxy_providers.type, "object")
  assert.equal(injected.$defs.outbounds.anyOf[0].properties.x_provider.type, "object")
  assert.equal(injected.$defs.outbounds.anyOf[1].properties.x_provider.type, "object")
  assert.equal(injected.$defs.outbounds.anyOf[2].properties.x_provider, undefined)
})
