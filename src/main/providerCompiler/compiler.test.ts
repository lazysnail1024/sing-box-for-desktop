import assert from "node:assert/strict"
import { mkdtemp, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import test from "node:test"

import { compileSourceConfiguration } from "./compiler"

const source = `{
  x_proxy_providers: {
    airport: {
      type: "http",
      url: "https://example.test/sub",
      interval: "6h",
      filter: "HK",
    },
  },
  outbounds: [
    { type: "direct", tag: "direct" },
    {
      type: "selector",
      tag: "select",
      outbounds: ["direct"],
      x_provider: { use: ["airport"] },
    },
  ],
}`

const validRemote = `{
  outbounds: [
    { type: "vless", tag: "HK 01", server: "hk.example", server_port: 443 },
    { type: "vless", tag: "US 01", server: "us.example", server_port: 443 },
  ],
}`

test("compiles, checks and commits a provider configuration", async (t) => {
  const cacheRoot = await temporaryCache(t)
  const checked: string[] = []
  const result = await compileSourceConfiguration(source, {
    cacheRoot,
    userAgent: "test",
    fetchImplementation: async () =>
      new Response(validRemote, { status: 200, headers: { ETag: '"v1"' } }),
    now: () => 1_000,
    checkConfig: (content) => {
      checked.push(content)
    }
  })
  assert.equal(result.extended, true)
  assert.equal(result.providers[0]?.nodeCount, 1)
  assert.equal(result.providers[0]?.nextRefreshAt, 21_601_000)
  assert.equal(result.nextRefreshAt, 21_601_000)
  assert.equal(checked.length, 1)
  assert.equal(result.content.includes("x_proxy_providers"), false)
  assert.match(result.content, /airport \/ HK 01/)

  const offline = await compileSourceConfiguration(source, {
    cacheRoot,
    userAgent: "test",
    fetchImplementation: async () => {
      throw new Error("offline")
    },
    checkConfig: () => {}
  })
  assert.equal(offline.providers[0]?.source, "cache-fallback")
  assert.equal(offline.warnings[0]?.code, "PROVIDER_CACHE_FALLBACK")
})

test("does not commit a parse-invalid update and falls back to cache", async (t) => {
  const cacheRoot = await temporaryCache(t)
  await compileSourceConfiguration(source, options(cacheRoot, validRemote))
  const result = await compileSourceConfiguration(source, options(cacheRoot, "not a provider"))
  assert.equal(result.providers[0]?.source, "cache-fallback")
  assert.match(result.content, /airport \/ HK 01/)
})

test("retries the full materialization with cache when core check rejects an update", async (t) => {
  const cacheRoot = await temporaryCache(t)
  await compileSourceConfiguration(source, options(cacheRoot, validRemote))
  const changed = validRemote.replace("hk.example", "rejected.example")
  let checks = 0
  const result = await compileSourceConfiguration(source, {
    ...options(cacheRoot, changed),
    checkConfig: (content) => {
      checks += 1
      if (content.includes("rejected.example")) {
        throw new Error("core rejected update")
      }
    }
  })
  assert.equal(checks, 2)
  assert.equal(result.providers[0]?.source, "cache-fallback")
  assert.equal(result.content.includes("rejected.example"), false)
})

test("passes ordinary sing-box configuration through unchanged", async (t) => {
  const cacheRoot = await temporaryCache(t)
  const ordinary = '{ outbounds: [{ type: "direct", tag: "direct" }] }'
  let checked = ""
  const result = await compileSourceConfiguration(ordinary, {
    cacheRoot,
    userAgent: "test",
    checkConfig: (content) => {
      checked = content
    }
  })
  assert.equal(result.extended, false)
  assert.equal(result.content, ordinary)
  assert.equal(checked, ordinary)
})

test("strips an explicitly empty provider declaration instead of passing it to core", async (t) => {
  const cacheRoot = await temporaryCache(t)
  const result = await compileSourceConfiguration('{ x_proxy_providers: {}, log: {} }', {
    cacheRoot,
    userAgent: "test",
    checkConfig: () => {}
  })
  assert.equal(result.extended, true)
  assert.equal(result.content.includes("x_proxy_providers"), false)
})

function options(cacheRoot: string, responseContent: string) {
  return {
    cacheRoot,
    userAgent: "test",
    fetchImplementation: async () => new Response(responseContent, { status: 200 }),
    checkConfig: () => {}
  }
}

async function temporaryCache(t: test.TestContext): Promise<string> {
  const directory = await mkdtemp(join(tmpdir(), "sing-box-compiler-"))
  t.after(() => rm(directory, { recursive: true, force: true }))
  return directory
}
