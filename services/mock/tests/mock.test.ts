import { test } from "node:test"
import assert from "node:assert/strict"
import type { AddressInfo } from "node:net"
import { createMockServer } from "../src/server.ts"

async function withServer(opts: Parameters<typeof createMockServer>[0], fn: (base: string) => Promise<void>) {
  const server = createMockServer({ latencyMs: 0, tokenDelayMs: 0, ...opts })
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r))
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
  try { await fn(base) } finally { server.close() }
}

async function call(base: string, method: string, path: string, opts: { token?: string; body?: unknown; headers?: Record<string, string> } = {}) {
  const res = await fetch(base + path, {
    method,
    headers: { "content-type": "application/json", ...(opts.token ? { authorization: `Bearer ${opts.token}` } : {}), ...opts.headers },
    body: opts.body === undefined ? undefined : JSON.stringify(opts.body)
  })
  const text = await res.text()
  return { status: res.status, body: text.startsWith("data:") ? text : JSON.parse(text) }
}

const login = async (base: string, username = "demo") =>
  (await call(base, "POST", "/v1/auth/login", { body: { username, password: "123456" } })).body.accessToken as string

test("login: right and wrong password, disabled account", async () => withServer({}, async (base) => {
  assert.equal((await call(base, "POST", "/v1/auth/login", { body: { username: "demo", password: "nope" } })).body.error.code, "bad_credentials")
  assert.equal((await call(base, "POST", "/v1/auth/login", { body: { username: "disabled", password: "123456" } })).body.error.code, "account_disabled")
  const s = await call(base, "POST", "/v1/auth/login", { body: { username: "demo", password: "123456" } })
  assert.equal(s.status, 200)
  assert.equal(s.body.user.username, "demo")
}))

test("refresh rotates the token", async () => withServer({}, async (base) => {
  const s = (await call(base, "POST", "/v1/auth/login", { body: { username: "demo", password: "123456" } })).body
  assert.equal((await call(base, "POST", "/v1/auth/refresh", { body: { refreshToken: s.refreshToken } })).status, 200)
  assert.equal((await call(base, "POST", "/v1/auth/refresh", { body: { refreshToken: s.refreshToken } })).status, 401)
}))

test("me requires a token", async () => withServer({}, async (base) => {
  assert.equal((await call(base, "GET", "/v1/me")).status, 401)
  const me = (await call(base, "GET", "/v1/me", { token: await login(base) })).body
  assert.deepEqual([me.balanceFen, me.minutesLeft, me.openInterview], [2000, 200, null])
}))

test("start charges minute 1; one interview at a time; empty account refused", async () => withServer({}, async (base) => {
  const t = await login(base)
  const iv = await call(base, "POST", "/v1/interviews", { token: t })
  assert.equal(iv.status, 201)
  assert.deepEqual([iv.body.billedMinutes, iv.body.balanceFen], [1, 1990])
  assert.equal((await call(base, "POST", "/v1/interviews", { token: t })).body.error.code, "interview_in_progress")
  assert.equal((await call(base, "POST", "/v1/interviews", { token: await login(base, "empty") })).body.error.code, "insufficient_balance")
}))

test("sped-up clock: the low account runs out and ends at the last paid minute", async () => {
  let real = 1_000_000
  const { MockState } = await import("../src/state.ts")
  const s = new MockState(1, () => real)
  const session = s.login("low", "123456")
  const userId = s.authenticate(`Bearer ${session.accessToken}`)
  const iv = s.start(userId)
  assert.equal(iv.balanceFen, 15)
  real += 61_000; assert.equal(s.heartbeat(userId, iv.id).billedMinutes, 2)
  real += 61_000
  const done = s.heartbeat(userId, iv.id)
  assert.deepEqual([done.status, done.endReason, done.billedMinutes, done.balanceFen, done.elapsedSeconds], ["ended", "balance", 2, 5, 120])
})

test("relay refuses without a running interview, streams with one", async () => withServer({}, async (base) => {
  const t = await login(base)
  const ask = (task: string, content: string) => call(base, "POST", "/v1/chat/completions", {
    token: t, headers: { "X-Interview-Task": task }, body: { model: "x", stream: true, messages: [{ role: "user", content }] }
  })
  assert.equal((await ask("answer", "hi")).body.error.code, "no_active_interview")
  await call(base, "POST", "/v1/interviews", { token: t })
  const streamed = (await ask("auto", 'Heard in the meeting: "你简历里提到 Redis，缓存击穿怎么处理？"')).body as string
  const text = streamed.split("\n").filter((l) => l.startsWith("data: {")).map((l) => JSON.parse(l.slice(6)).choices[0].delta.content ?? "").join("")
  assert.match(text, /互斥锁/)
  assert.ok(streamed.trimEnd().endsWith("data: [DONE]"))
}))

test("auto task skips small talk", async () => withServer({}, async (base) => {
  const t = await login(base)
  await call(base, "POST", "/v1/interviews", { token: t })
  const r = await call(base, "POST", "/v1/chat/completions", {
    token: t, headers: { "X-Interview-Task": "auto" }, body: { model: "x", messages: [{ role: "user", content: 'Heard in the meeting: "好的"' }] }
  })
  assert.equal(r.body.choices[0].message.content, "[no-answer]")
}))

test("top-up lets an empty account start", async () => withServer({}, async (base) => {
  const t = await login(base, "empty")
  assert.equal((await call(base, "POST", "/mock/topup", { body: { username: "empty", amountFen: 100 } })).body.balanceFen, 100)
  assert.equal((await call(base, "POST", "/v1/interviews", { token: t })).status, 201)
}))
