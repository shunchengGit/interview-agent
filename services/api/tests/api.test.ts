import { afterAll, beforeEach, describe, expect, it } from "vitest"

import type { FastifyInstance } from "fastify"
import { buildApp } from "../src/app.js"
import { sweepStale } from "../src/interviews.js"
import { freshDb, hasDb, rewind, SECRETS } from "./helpers.js"
import type { Db } from "../src/db.js"

let db: Db
let app: FastifyInstance

const admin = { "x-admin-token": SECRETS.adminToken }
const auth = (token: string) => ({ authorization: `Bearer ${token}` })

async function call(method: "GET" | "POST" | "PATCH", url: string, opts: { headers?: Record<string, string>; body?: unknown } = {}) {
  const res = await app.inject({ method, url, headers: opts.headers, payload: opts.body as object | undefined })
  return { status: res.statusCode, body: res.json() as any }
}

/** A user with `fen` balance, signed in. Returns their access token and user id. */
async function userWith(fen: number, name = "alice") {
  const c = await call("POST", "/admin/users", { headers: admin, body: { username: name, password: "correct-horse" } })
  expect(c.status).toBe(201)
  if (fen > 0) {
    const t = await call("POST", `/admin/users/${c.body.id}/topups`, { headers: admin, body: { amountFen: fen, idempotencyKey: `seed-${name}` } })
    expect(t.status).toBe(200)
  }
  const s = await call("POST", "/v1/auth/login", { body: { username: name, password: "correct-horse" } })
  expect(s.status).toBe(200)
  return { token: s.body.accessToken as string, refresh: s.body.refreshToken as string, userId: c.body.id as number }
}

const balance = async (token: string) => (await call("GET", "/v1/me", { headers: auth(token) })).body.balanceFen as number

describe.skipIf(!hasDb)("api against SQLite", () => {
  beforeEach(async () => {
    await app?.close(); db?.close()
    db = freshDb()
    app = buildApp(db, { ...SECRETS, priceFenPerMin: 10 })
  })
  afterAll(async () => { await app?.close(); db?.close() })

  // ---------------------------------------------------------------- auth
  describe("login", () => {
    it("rejects a wrong password with a generic message", async () => {
      await userWith(0)
      const r = await call("POST", "/v1/auth/login", { body: { username: "alice", password: "wrong-password" } })
      expect(r.status).toBe(401)
      expect(r.body.error.message).toBe("账号或密码错误")
      const missing = await call("POST", "/v1/auth/login", { body: { username: "nobody", password: "wrong-password" } })
      expect(missing.body.error.message).toBe("账号或密码错误")
    })

    it("locks the account after 5 failures", async () => {
      await userWith(0)
      for (let i = 0; i < 5; i++) await call("POST", "/v1/auth/login", { body: { username: "alice", password: "nope-nope" } })
      const r = await call("POST", "/v1/auth/login", { body: { username: "alice", password: "correct-horse" } })
      expect(r.status).toBe(429)
    })

    it("signing in on a new device signs the old one out", async () => {
      const a = await userWith(0)
      const b = await call("POST", "/v1/auth/login", { body: { username: "alice", password: "correct-horse" } })
      expect((await call("GET", "/v1/me", { headers: auth(a.token) })).status).toBe(401)
      expect((await call("GET", "/v1/me", { headers: auth(b.body.accessToken) })).status).toBe(200)
    })

    it("rotates refresh tokens: the old one stops working", async () => {
      const a = await userWith(0)
      const r1 = await call("POST", "/v1/auth/refresh", { body: { refreshToken: a.refresh } })
      expect(r1.status).toBe(200)
      expect((await call("POST", "/v1/auth/refresh", { body: { refreshToken: a.refresh } })).status).toBe(401)
      expect((await call("POST", "/v1/auth/refresh", { body: { refreshToken: r1.body.refreshToken } })).status).toBe(200)
    })

  })

  // ---------------------------------------------------------------- billing
  describe("interview billing", () => {
    it("charges minute 1 on start and refuses with less than one minute of balance", async () => {
      const poor = await userWith(5, "poor")
      expect((await call("POST", "/v1/interviews", { headers: auth(poor.token) })).status).toBe(402)

      const a = await userWith(100)
      const s = await call("POST", "/v1/interviews", { headers: auth(a.token) })
      expect(s.status).toBe(201)
      expect(s.body).toMatchObject({ status: "active", billedMinutes: 1, balanceFen: 90 })
    })

    it("allows only one open interview per user", async () => {
      const a = await userWith(100)
      await call("POST", "/v1/interviews", { headers: auth(a.token) })
      expect((await call("POST", "/v1/interviews", { headers: auth(a.token) })).status).toBe(409)
    })

    it("charges each started minute on heartbeat, using server time", async () => {
      const a = await userWith(100)
      const id = (await call("POST", "/v1/interviews", { headers: auth(a.token) })).body.id
      rewind(db, id, 30)
      expect((await call("POST", `/v1/interviews/${id}/heartbeat`, { headers: auth(a.token) })).body).toMatchObject({ billedMinutes: 1, balanceFen: 90 })
      rewind(db, id, 50)      // 80s active → minute 2 due
      expect((await call("POST", `/v1/interviews/${id}/heartbeat`, { headers: auth(a.token) })).body).toMatchObject({ billedMinutes: 2, balanceFen: 80 })
    })

    it("ends at the last paid minute when the balance runs out, never going negative", async () => {
      const a = await userWith(20)  // two minutes
      const id = (await call("POST", "/v1/interviews", { headers: auth(a.token) })).body.id
      rewind(db, id, 150)     // 2.5 minutes in → 3 due, only 2 affordable
      const h = await call("POST", `/v1/interviews/${id}/heartbeat`, { headers: auth(a.token) })
      expect(h.body).toMatchObject({ status: "ended", endReason: "balance", billedMinutes: 2, costFen: 20, balanceFen: 0, elapsedSeconds: 120 })

      // The model is refused once it has ended.
      const ent = await call("GET", "/internal/entitlement", { headers: { ...auth(a.token), "x-internal-token": SECRETS.internalToken } })
      expect(ent.body).toMatchObject({ active: false })

      // After a top-up the user starts a new interview.
      await call("POST", `/admin/users/${a.userId}/topups`, { headers: admin, body: { amountFen: 50, idempotencyKey: "top-2" } })
      expect((await call("POST", "/v1/interviews", { headers: auth(a.token) })).body).toMatchObject({ status: "active", billedMinutes: 1, balanceFen: 40 })
    })

    it("ending stops billing and returns the final cost", async () => {
      const a = await userWith(100)
      const id = (await call("POST", "/v1/interviews", { headers: auth(a.token) })).body.id
      rewind(db, id, 70)
      const e = await call("POST", `/v1/interviews/${id}/end`, { headers: auth(a.token) })
      expect(e.body).toMatchObject({ status: "ended", billedMinutes: 2, costFen: 20, balanceFen: 80, endReason: "user" })
      // Ending again is harmless and charges nothing.
      expect((await call("POST", `/v1/interviews/${id}/end`, { headers: auth(a.token) })).body).toMatchObject({ status: "ended", billedMinutes: 2 })
      expect(await balance(a.token)).toBe(80)
    })

    it("closes an interview whose client stopped sending heartbeats, billing only up to the last one", async () => {
      const a = await userWith(100)
      const id = (await call("POST", "/v1/interviews", { headers: auth(a.token) })).body.id
      rewind(db, id, 600, { silent: true })   // no heartbeat for 10 minutes
      expect(await sweepStale(db)).toBe(1)
      const row = db.prepare("SELECT status, end_reason, billed_minutes FROM interviews WHERE id = ?").get(id) as any
      expect(row).toMatchObject({ status: "ended", end_reason: "heartbeat_timeout", billed_minutes: 1 })
      // The slot is free again.
      expect((await call("POST", "/v1/interviews", { headers: auth(a.token) })).status).toBe(201)
    })

    it("cannot touch another user's interview", async () => {
      const a = await userWith(100, "alice")
      const b = await userWith(100, "bob")
      const id = (await call("POST", "/v1/interviews", { headers: auth(a.token) })).body.id
      expect((await call("POST", `/v1/interviews/${id}/end`, { headers: auth(b.token) })).status).toBe(404)
    })

    it("concurrent heartbeats never double-charge", async () => {
      const a = await userWith(1000)
      const id = (await call("POST", "/v1/interviews", { headers: auth(a.token) })).body.id
      rewind(db, id, 65)      // minute 2 due exactly once
      await Promise.all(Array.from({ length: 8 }, () => call("POST", `/v1/interviews/${id}/heartbeat`, { headers: auth(a.token) })))
      const row = db.prepare("SELECT COUNT(*) AS n, SUM(amount_fen) AS total FROM ledger WHERE interview_id = ?").get(id) as any
      expect(row).toMatchObject({ n: 2, total: -20 })
      expect(await balance(a.token)).toBe(980)
    })
  })

  // ---------------------------------------------------------------- relay + admin
  describe("relay entitlement", () => {
    it("allows the model only during a running interview", async () => {
      const a = await userWith(100)
      const h = { ...auth(a.token), "x-internal-token": SECRETS.internalToken }
      expect((await call("GET", "/internal/entitlement", { headers: h })).body).toMatchObject({ active: false })
      const id = (await call("POST", "/v1/interviews", { headers: auth(a.token) })).body.id
      expect((await call("GET", "/internal/entitlement", { headers: h })).body).toMatchObject({ active: true, interviewId: id })
      await call("POST", `/v1/interviews/${id}/end`, { headers: auth(a.token) })
      expect((await call("GET", "/internal/entitlement", { headers: h })).body).toMatchObject({ active: false })
    })
    it("requires the internal token", async () => {
      const a = await userWith(100)
      expect((await call("GET", "/internal/entitlement", { headers: auth(a.token) })).status).toBe(401)
    })
  })

  describe("relay usage", () => {
    const h = { "x-internal-token": SECRETS.internalToken }
    it("stores the day's counters per user and never goes backwards", async () => {
      const a = await userWith(100)
      const day = "2026-11-28"
      expect((await call("POST", "/internal/usage", { headers: h, body: { day, keys: { [`u:${a.userId}`]: { requests: 5, tokens: 1200 } } } })).status).toBe(200)
      // A later push with lower numbers must not overwrite the max.
      await call("POST", "/internal/usage", { headers: h, body: { day, keys: { [`u:${a.userId}`]: { requests: 4, tokens: 900 } } } })
      const row = db.prepare("SELECT requests, tokens FROM usage_daily WHERE day = ? AND user_id = ?").get(day, a.userId) as { requests: number; tokens: number }
      expect(row).toMatchObject({ requests: 5, tokens: 1200 })
    })
    it("ignores keys that are not u:<id> and rejects a bad day", async () => {
      const r = await call("POST", "/internal/usage", { headers: h, body: { day: "2026-11-28", keys: { "ip:1.2.3.4": { requests: 1 }, [`u:1`]: { requests: 2 } } } })
      expect(r.body).toMatchObject({ ok: true, rows: 1 })
      expect((await call("POST", "/internal/usage", { headers: h, body: { day: "yesterday", keys: {} } })).status).toBe(400)
      expect((await call("POST", "/internal/usage", { body: { day: "2026-11-28", keys: {} } })).status).toBe(401)
    })
  })

  describe("admin top-up", () => {
    it("is idempotent and requires the admin token", async () => {
      const a = await userWith(0)
      const body = { amountFen: 500, idempotencyKey: "order-1" }
      expect((await call("POST", `/admin/users/${a.userId}/topups`, { body })).status).toBe(401)
      const r1 = await call("POST", `/admin/users/${a.userId}/topups`, { headers: admin, body })
      const r2 = await call("POST", `/admin/users/${a.userId}/topups`, { headers: admin, body })
      expect(r1.body).toMatchObject({ balanceFen: 500, duplicate: false })
      expect(r2.body).toMatchObject({ balanceFen: 500, duplicate: true })
      expect(await balance(a.token)).toBe(500)
    })
    it("rejects bad amounts", async () => {
      const a = await userWith(0)
      for (const amountFen of [0, -100, 1.5]) {
        expect((await call("POST", `/admin/users/${a.userId}/topups`, { headers: admin, body: { amountFen, idempotencyKey: `k${amountFen}` } })).status).toBe(400)
      }
    })
  })

  describe("default pricing", () => {
    it("defaults to 30 fen/min when priceFenPerMin is omitted", async () => {
      await app.close()
      app = buildApp(db, SECRETS)
      const a = await userWith(100)
      const me = await call("GET", "/v1/me", { headers: auth(a.token) })
      expect(me.body).toMatchObject({ priceFenPerMinute: 30, minutesLeft: 3 })
      const s = await call("POST", "/v1/interviews", { headers: auth(a.token) })
      expect(s.status).toBe(201)
      expect(s.body).toMatchObject({ status: "active", billedMinutes: 1, costFen: 30, balanceFen: 70 })
    })

    it("supports per-user priceFenPerMinute on create and update", async () => {
      await app.close()
      app = buildApp(db, SECRETS)
      const created = await call("POST", "/admin/users", { headers: admin, body: { username: "vip", password: "password123", priceFenPerMinute: 15 } })
      expect(created.status).toBe(201)
      const uid = created.body.id as number
      await call("POST", `/admin/users/${uid}/topups`, { headers: admin, body: { amountFen: 100, idempotencyKey: "vip-1" } })
      const tok = (await call("POST", "/v1/auth/login", { body: { username: "vip", password: "password123" } })).body.accessToken as string

      expect((await call("GET", "/v1/me", { headers: auth(tok) })).body).toMatchObject({ priceFenPerMinute: 15, minutesLeft: 6 })
      const s = await call("POST", "/v1/interviews", { headers: auth(tok) })
      expect(s.status).toBe(201)
      expect(s.body).toMatchObject({ billedMinutes: 1, costFen: 15, balanceFen: 85 })
      await call("POST", `/v1/interviews/${s.body.id}/end`, { headers: auth(tok) })

      // Update to 20 fen/min, then reset to null (falls back to server default 30)
      const p1 = await call("PATCH", `/admin/users/${uid}/price`, { headers: admin, body: { priceFenPerMinute: 20 } })
      expect(p1.status).toBe(200)
      expect(p1.body).toEqual({ id: uid, priceFenPerMinute: 20 })
      expect((await call("GET", "/v1/me", { headers: auth(tok) })).body).toMatchObject({ priceFenPerMinute: 20, minutesLeft: 4 })

      const p2 = await call("PATCH", `/admin/users/${uid}/price`, { headers: admin, body: { priceFenPerMinute: null } })
      expect(p2.status).toBe(200)
      expect((await call("GET", "/v1/me", { headers: auth(tok) })).body).toMatchObject({ priceFenPerMinute: 30, minutesLeft: 2 })
    })
  })
})
