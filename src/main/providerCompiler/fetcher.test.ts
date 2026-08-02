import assert from "node:assert/strict"
import { createServer, type RequestListener, type Server } from "node:http"
import test from "node:test"

import { fetchProviderContent } from "./fetcher"
import type { HttpProviderDefinition } from "./types"

test("fetches content and sends conditional validators and custom headers", async (t) => {
  let requestCount = 0
  const server = await listen((request, response) => {
    requestCount += 1
    assert.equal(request.headers["user-agent"], "custom-agent")
    assert.equal(request.headers["x-test"], "one, two")
    if (request.headers["if-none-match"] === '"v1"') {
      response.writeHead(304, { ETag: '"v1"' }).end()
    } else {
      response.writeHead(200, { ETag: '"v1"', "Last-Modified": "today" }).end("payload")
    }
  })
  t.after(() => close(server))
  const provider = definition(server, { "User-Agent": ["custom-agent"], "X-Test": ["one", "two"] })

  const first = await fetchProviderContent(provider, { userAgent: "default-agent", now: () => 10 })
  assert.deepEqual(first, {
    status: "modified",
    content: "payload",
    etag: '"v1"',
    lastModified: "today",
    fetchedAt: 10
  })
  const second = await fetchProviderContent(provider, {
    userAgent: "default-agent",
    validators: { etag: first.etag, lastModified: first.lastModified },
    now: () => 20
  })
  assert.equal(second.status, "not-modified")
  assert.equal(requestCount, 2)
})

test("removes Authorization on cross-origin redirects", async (t) => {
  const destination = await listen((request, response) => {
    assert.equal(request.headers.authorization, undefined)
    response.end("redirected")
  })
  const source = await listen((request, response) => {
    assert.match(request.headers.authorization ?? "", /^Basic /)
    response.writeHead(302, { Location: serverUrl(destination) }).end()
  })
  t.after(() => Promise.all([close(source), close(destination)]))
  const provider = definition(source)
  provider.url = provider.url.replace("http://", "http://user:password@")
  const result = await fetchProviderContent(provider, { userAgent: "test" })
  assert.equal(result.content, "redirected")
})

test("enforces body size, redirect and timeout limits", async (t) => {
  const oversized = await listen((_request, response) => {
    response.writeHead(200, { "Content-Length": "100" }).end("small")
  })
  const looping = await listen((_request, response) => {
    response.writeHead(302, { Location: "/loop" }).end()
  })
  const hanging = await listen(() => {})
  t.after(() => Promise.all([close(oversized), close(looping), close(hanging)]))

  await assert.rejects(
    fetchProviderContent(definition(oversized), { userAgent: "test", maximumBytes: 10 }),
    /exceeds 10 bytes/
  )
  await assert.rejects(
    fetchProviderContent(definition(looping), { userAgent: "test", maximumRedirects: 1 }),
    /exceeded 1 redirects/
  )
  await assert.rejects(
    fetchProviderContent(definition(hanging), { userAgent: "test", timeoutMs: 20 }),
    /timed out/
  )
})

function definition(server: Server, headers: Record<string, string[]> = {}): HttpProviderDefinition {
  return {
    name: "airport",
    type: "http",
    url: serverUrl(server),
    format: "auto",
    strict: true,
    headers
  }
}

function serverUrl(server: Server): string {
  const address = server.address()
  if (typeof address !== "object" || address === null) {
    throw new Error("server is not listening")
  }
  return `http://127.0.0.1:${address.port}/sub`
}

async function listen(handler: RequestListener): Promise<Server> {
  const server = createServer(handler)
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve))
  return server
}

async function close(server: Server): Promise<void> {
  await new Promise<void>((resolve, reject) =>
    server.close((error) => (error ? reject(error) : resolve()))
  )
}
