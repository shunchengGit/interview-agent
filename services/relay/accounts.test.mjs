import { test } from "node:test"
import assert from "node:assert/strict"
import { Entitlement } from "./accounts.mjs"

function fakeService(responses) {
  const calls = []
  const fetch = async (url, init) => {
    calls.push({ url, auth: init.headers.Authorization, internal: init.headers["X-Internal-Token"] })
    const next = responses.shift()
    if (next instanceof Error) throw next
    return { status: next.status, json: async () => next.body }
  }
  return { fetch, calls }
}

const API = "http://127.0.0.1:9999"
const TOKEN = "test-internal-token"

test("active interview resolves to userId", async () => {
  let t = 0
  const svc = fakeService([{ status: 200, body: { userId: 42, active: true, interviewId: 7 } }])
  const e = new Entitlement({ baseUrl: API, internalToken: TOKEN, fetch: svc.fetch, now: () => t })
  const result = await e.resolve("tok")
  assert.deepEqual(result, { ok: true, userId: "42", interviewId: 7 })
  // Cached: second call within TTL does not hit the api
  await e.resolve("tok")
  assert.equal(svc.calls.length, 1)
  assert.equal(svc.calls[0].auth, "Bearer tok")
  assert.equal(svc.calls[0].internal, TOKEN)
  assert.match(svc.calls[0].url, /\/internal\/entitlement$/)
})

test("inactive (no interview / balance exhausted) returns no_active_interview", async () => {
  const svc = fakeService([{ status: 200, body: { userId: 42, active: false, interviewId: null } }])
  const e = new Entitlement({ baseUrl: API, internalToken: TOKEN, fetch: svc.fetch })
  const result = await e.resolve("tok")
  assert.equal(result.ok, false)
  assert.equal(result.code, "no_active_interview")
})

test("401 from api means unauthorized (token expired)", async () => {
  const svc = fakeService([{ status: 401, body: {} }])
  const e = new Entitlement({ baseUrl: API, internalToken: TOKEN, fetch: svc.fetch })
  const result = await e.resolve("bad-tok")
  assert.equal(result.ok, false)
  assert.equal(result.code, "unauthorized")
})

test("cached positive result expires after TTL", async () => {
  let t = 0
  const svc = fakeService([
    { status: 200, body: { userId: 1, active: true, interviewId: 1 } },
    { status: 200, body: { userId: 1, active: false, interviewId: null } }
  ])
  const e = new Entitlement({ baseUrl: API, internalToken: TOKEN, fetch: svc.fetch, now: () => t, ttlMs: 30_000 })
  assert.equal((await e.resolve("tok")).ok, true)
  t += 31_000
  assert.equal((await e.resolve("tok")).ok, false)
  assert.equal(svc.calls.length, 2)
})

test("refusals are cached briefly (errorTtlMs)", async () => {
  let t = 0
  const svc = fakeService([
    { status: 401, body: {} },
    { status: 200, body: { userId: 1, active: true, interviewId: 1 } }
  ])
  const e = new Entitlement({ baseUrl: API, internalToken: TOKEN, fetch: svc.fetch, now: () => t, errorTtlMs: 2_000 })
  await e.resolve("bad")
  await e.resolve("bad")
  assert.equal(svc.calls.length, 1)
  t += 2_001
  assert.equal((await e.resolve("bad")).ok, true)
})

test("stale positive used during api outage; throws when nothing cached", async () => {
  let t = 0
  const svc = fakeService([
    { status: 200, body: { userId: 1, active: true, interviewId: 1 } },
    new Error("ECONNREFUSED"),
    new Error("ECONNREFUSED")
  ])
  const e = new Entitlement({ baseUrl: API, internalToken: TOKEN, fetch: svc.fetch, now: () => t, ttlMs: 1000, staleTtlMs: 5000 })
  await e.resolve("tok")
  t += 2000
  assert.equal((await e.resolve("tok")).ok, true) // stale positive
  await assert.rejects(() => e.resolve("other"))
})

test("stale positive does not outlast staleTtlMs", async () => {
  let t = 0
  const svc = fakeService([
    { status: 200, body: { userId: 1, active: true, interviewId: 1 } },
    new Error("offline"),
    new Error("offline")
  ])
  const e = new Entitlement({ baseUrl: API, internalToken: TOKEN, fetch: svc.fetch, now: () => t, ttlMs: 1000, staleTtlMs: 1000 })
  await e.resolve("tok")
  t = 1500
  assert.equal((await e.resolve("tok")).ok, true)
  t = 2001
  await assert.rejects(() => e.resolve("tok"))
})
