import assert from "node:assert/strict"
import { once } from "node:events"
import { readFileSync } from "node:fs"
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises"
import { createServer } from "node:http"
import { tmpdir } from "node:os"
import { join, resolve } from "node:path"

import { sync as spawnSync } from "cross-spawn"

import { compileSourceConfiguration } from "../src/main/providerCompiler/compiler"
import { findBoxDirectory } from "./sing-box"
import { readGoVersion } from "./version"

const vlessUri =
  "vless://11111111-2222-3333-4444-555555555555@edge.example.com:26321" +
  "?type=tcp&encryption=none&security=reality&flow=xtls-rprx-vision" +
  "&fp=chrome&insecure=0&sni=www.example.com" +
  "&pbk=AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA&sid=9a17a7ed" +
  "#HK%20Reality"
const providerPayload = Buffer.from(vlessUri, "utf8").toString("base64")
const singBoxDirectory = findBoxDirectory()
const windowsBuildTags = readFileSync(
  join(singBoxDirectory, "release", "DEFAULT_BUILD_TAGS_WINDOWS"),
  "utf8"
).trim()
const temporaryDirectory = await mkdtemp(join(tmpdir(), "sing-box-provider-core-"))
const server = createServer((_request, response) => {
  response.writeHead(200, {
    "Content-Type": "text/plain; charset=utf-8",
    ETag: '"acceptance-v1"'
  })
  response.end(providerPayload)
})

function withAcceptanceProviderUrl(source: string, providerUrl: string): string {
  const configuration = JSON.parse(source) as {
    x_proxy_providers?: Record<string, { type?: string; url?: string }>
  }
  const httpProviders = Object.values(configuration.x_proxy_providers ?? {}).filter(
    (provider) => provider.type === "http",
  )
  assert.equal(httpProviders.length, 1, "template must contain exactly one HTTP provider")
  httpProviders[0].url = providerUrl
  return JSON.stringify(configuration)
}

try {
  server.listen(0, "127.0.0.1")
  await once(server, "listening")
  const address = server.address()
  assert(address !== null && typeof address === "object")
  const providerUrl = `http://127.0.0.1:${address.port}/subscription`
  const templatePath = process.argv.slice(2).find((argument) => argument !== "--")
  const source = templatePath
    ? withAcceptanceProviderUrl(await readFile(resolve(templatePath), "utf8"), providerUrl)
    : JSON.stringify({
        x_proxy_providers: {
          airport: {
            type: "http",
            url: providerUrl,
            format: "auto",
            filter: "HK",
            interval: "1h"
          }
        },
        outbounds: [
          { type: "direct", tag: "direct" },
          {
            type: "selector",
            tag: "proxy",
            outbounds: ["direct"],
            x_provider: { use: ["airport"], on_empty: "error" }
          }
        ]
      })
  if (templatePath) {
    for (const forbiddenField of [
      "download_detour",
      "independent_cache",
      "store_rdrc",
      "auto_redirect",
      "netns",
      "gso",
      "inet4_address",
      "inet6_address",
      "route_address_set",
      "route_exclude_address_set",
      "include_uid",
      "exclude_uid",
      "include_package",
      "exclude_package",
      "include_mac_address",
      "exclude_mac_address"
    ]) {
      assert.equal(source.includes(`"${forbiddenField}"`), false, `forbidden field: ${forbiddenField}`)
    }
  }
  const options = {
    cacheRoot: temporaryDirectory,
    userAgent: "sing-box-provider-core-acceptance",
    checkConfig: checkWithCore
  }
  const online = await compileSourceConfiguration(source, options)
  assert.equal(online.providers[0]?.source, "network")
  assert.equal(online.providers[0]?.nodeCount, 1)
  assert.equal(online.content.includes("x_proxy_providers"), false)
  assert.match(online.content, /HK Reality/)

  server.close()
  await once(server, "close")
  const offline = await compileSourceConfiguration(source, options)
  assert.equal(offline.providers[0]?.source, "cache-fallback")
  assert.equal(offline.semanticHash, online.semanticHash)
  console.info("provider core acceptance passed: network compile, core check, cache fallback")
} finally {
  if (server.listening) {
    server.close()
    await once(server, "close")
  }
  await rm(temporaryDirectory, { recursive: true, force: true })
}

async function checkWithCore(content: string): Promise<void> {
  const configPath = join(temporaryDirectory, "compiled.json")
  await writeFile(configPath, content, { encoding: "utf8", mode: 0o600 })
  const result = spawnSync(
    "go",
    [
      "run",
      `-tags=${windowsBuildTags}`,
      "-ldflags=-checklinkname=0",
      "./cmd/sing-box",
      "check",
      "-c",
      configPath
    ],
    {
      cwd: singBoxDirectory,
      encoding: "utf8",
      env: { ...process.env, GOTOOLCHAIN: readGoVersion() }
    }
  )
  if (result.error) {
    throw result.error
  }
  if (result.status !== 0) {
    throw new Error(
      `sing-box check failed (${result.status ?? 1}): ${(result.stderr || result.stdout).trim()}`
    )
  }
}
