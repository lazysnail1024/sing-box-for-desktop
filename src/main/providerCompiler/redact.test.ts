import assert from "node:assert/strict"
import test from "node:test"

import { redactSensitiveText } from "./redact"

test("removes URL credentials, query tokens, fragments, authorization and UUIDs", () => {
  const result = redactSensitiveText(
    "GET https://user:pass@example.test/sub?token=secret#fragment " +
      "Authorization: Bearer bearer-secret, Cookie=session-secret; " +
      "11111111-2222-3333-4444-555555555555"
  )
  assert.equal(result.includes("user"), false)
  assert.equal(result.includes("secret"), false)
  assert.equal(result.includes("fragment"), false)
  assert.equal(result.includes("11111111"), false)
  assert.match(result, /https:\/\/example\.test\/sub/)
})
