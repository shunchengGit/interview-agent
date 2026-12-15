import Fastify, { type FastifyInstance, type FastifyReply, type FastifyRequest } from "fastify"
import { tx, type Db } from "./db.js"
import type { Config } from "./config.js"
import { ApiError, endInterview, entitlement, heartbeat, startInterview } from "./interviews.js"
import { createUser, deviceActive, login, logout, me, refresh, setUserPrice, topUp } from "./accounts.js"
import { PRICE_FEN_PER_MIN } from "./billing.js"
import { secretEquals, verifyAccess } from "./tokens.js"

declare module "fastify" {
  interface FastifyRequest { auth?: { userId: number; deviceId: number } }
}

const bearer = (req: FastifyRequest) => {
  const h = req.headers.authorization ?? ""
  return h.startsWith("Bearer ") ? h.slice(7).trim() : ""
}

export function buildApp(db: Db, cfg: Pick<Config, "tokenSecret" | "internalToken" | "adminToken"> & { priceFenPerMin?: number }): FastifyInstance {
  const priceFenPerMin = cfg.priceFenPerMin ?? PRICE_FEN_PER_MIN
  // trustProxy: behind nginx, req.ip is the client's address (needed for per-IP login limits).
  const app = Fastify({ logger: false, trustProxy: true, bodyLimit: 64 * 1024 })

  // Request logging: method, path, status, latency. Skips /health to avoid noise.
  app.addHook("onResponse", (req, reply, done) => {
    if (req.url !== "/health") {
      console.log(`[api] ${req.method} ${req.url} ${reply.statusCode} ${reply.elapsedTime.toFixed(0)}ms`)
    }
    done()
  })

  app.setErrorHandler((err, _req, reply) => {
    if (err instanceof ApiError) return reply.status(err.status).send({ error: { code: err.code, message: err.message } })
    if ((err as { validation?: unknown }).validation) return reply.status(400).send({ error: { code: "bad_request", message: "请求格式错误" } })
    // Never leak internals; log server-side only.
    console.error("[api]", err)
    return reply.status(500).send({ error: { code: "internal", message: "服务暂时不可用" } })
  })

  /** Client routes: a valid access token whose device is still signed in. */
  async function requireUser(req: FastifyRequest, reply: FastifyReply) {
    const claims = verifyAccess(bearer(req), cfg.tokenSecret)
    if (!claims || !(await deviceActive(db, claims.sub, claims.dev))) {
      return reply.status(401).send({ error: { code: "unauthorized", message: "登录已过期，请重新登录" } })
    }
    req.auth = { userId: claims.sub, deviceId: claims.dev }
  }
  const requireSecret = (secret: string, header: string) => async (req: FastifyRequest, reply: FastifyReply) => {
    if (!secretEquals(req.headers[header] as string | undefined, secret)) return reply.status(401).send({ error: { code: "unauthorized", message: "unauthorized" } })
  }

  const idParam = { type: "object", required: ["id"], properties: { id: { type: "integer", minimum: 1 } } } as const
  const uid = (req: FastifyRequest) => req.auth!.userId

  app.get("/health", async () => ({ ok: true }))

  // ------------------------------------------------------------ client: auth
  app.post("/v1/auth/login", {
    schema: { body: { type: "object", required: ["username", "password"], additionalProperties: false,
      properties: { username: { type: "string", minLength: 1, maxLength: 32 }, password: { type: "string", minLength: 1, maxLength: 128 }, device: { type: "string", maxLength: 64 } } } }
  }, async (req) => {
    const b = req.body as { username: string; password: string; device?: string }
    return await login(db, cfg.tokenSecret, b.username.trim(), b.password, req.ip, b.device ?? "")
  })

  app.post("/v1/auth/refresh", {
    schema: { body: { type: "object", required: ["refreshToken"], additionalProperties: false, properties: { refreshToken: { type: "string", minLength: 20, maxLength: 128 } } } }
  }, async (req) => refresh(db, cfg.tokenSecret, (req.body as { refreshToken: string }).refreshToken))

  app.get("/v1/me", { preHandler: requireUser }, async (req) => {
    const { priceFenPerMin: userPrice, ...m } = await me(db, uid(req))
    const effectivePrice = userPrice ?? priceFenPerMin
    return { ...m, priceFenPerMinute: effectivePrice, minutesLeft: Math.floor(m.balanceFen / effectivePrice) }
  })

  // ------------------------------------------------------------ client: interviews
  app.post("/v1/interviews", { preHandler: requireUser }, async (req, reply) => reply.status(201).send(await startInterview(db, uid(req), req.auth!.deviceId, priceFenPerMin)))
  app.post("/v1/interviews/:id/heartbeat", { preHandler: requireUser, schema: { params: idParam } }, async (req) => heartbeat(db, uid(req), (req.params as { id: number }).id))
  app.post("/v1/interviews/:id/end", { preHandler: requireUser, schema: { params: idParam } }, async (req) => endInterview(db, uid(req), (req.params as { id: number }).id))

  // ------------------------------------------------------------ relay (internal network only)
  app.get("/internal/entitlement", { preHandler: requireSecret(cfg.internalToken, "x-internal-token") }, async (req, reply) => {
    const claims = verifyAccess(bearer(req), cfg.tokenSecret)
    if (!claims || !(await deviceActive(db, claims.sub, claims.dev))) return reply.status(401).send({ error: { code: "unauthorized", message: "unauthorized" } })
    return { userId: claims.sub, ...(await entitlement(db, claims.sub)) }
  })

  /**
   * Usage counters the relay pushes every few minutes (and at midnight UTC): cumulative per user for the day.
   * Keys are "u:<userId>". Cost tracking only — never touches balances.
   */
  app.post("/internal/usage", {
    preHandler: requireSecret(cfg.internalToken, "x-internal-token"),
    schema: { body: { type: "object", required: ["day", "keys"], additionalProperties: false,
      properties: { day: { type: "string", maxLength: 10 }, keys: { type: "object" } } } }
  }, async (req) => {
    const { day, keys } = req.body as { day: string; keys: Record<string, Record<string, number>> }
    if (!/^\d{4}-\d{2}-\d{2}$/.test(day)) throw new ApiError(400, "bad_request", "day must be YYYY-MM-DD")
    const stmt = db.prepare(
      `INSERT INTO usage_daily (day, user_id, requests, tokens, updated_at) VALUES (?, ?, ?, ?, ?)
       ON CONFLICT(day, user_id) DO UPDATE SET
         requests = MAX(requests, excluded.requests),
         tokens = MAX(tokens, excluded.tokens),
         updated_at = excluded.updated_at`)
    const now = new Date().toISOString()
    let rows = 0
    tx(db, (c) => {
      for (const [key, counters] of Object.entries(keys)) {
        const m = /^u:(\d+)$/.exec(key)
        if (!m) continue
        const uid = Number(m[1])
        const requests = Math.max(0, Math.floor(Number(counters.requests) || 0))
        const tokens = Math.max(0, Math.floor(Number(counters.tokens) || 0))
        stmt.run(day, uid, requests, tokens, now)
        rows++
      }
    })
    return { ok: true, rows }
  })

  // ------------------------------------------------------------ admin (temporary shared secret; replace with real admin auth + 2FA)
  const admin = requireSecret(cfg.adminToken, "x-admin-token")
  app.post("/admin/users", {
    preHandler: admin,
    schema: { body: { type: "object", required: ["username", "password"], additionalProperties: false,
      properties: { username: { type: "string" }, password: { type: "string", maxLength: 128 }, priceFenPerMinute: { type: ["integer", "null"] } } } }
  }, async (req, reply) => {
    const b = req.body as { username: string; password: string; priceFenPerMinute?: number | null }
    return reply.status(201).send({ id: await createUser(db, b.username.trim(), b.password, "admin", b.priceFenPerMinute ?? null) })
  })
  app.patch("/admin/users/:id/price", {
    preHandler: admin,
    schema: { params: idParam, body: { type: "object", required: ["priceFenPerMinute"], additionalProperties: false,
      properties: { priceFenPerMinute: { type: ["integer", "null"] } } } }
  }, async (req) => {
    const b = req.body as { priceFenPerMinute: number | null }
    return setUserPrice(db, (req.params as { id: number }).id, b.priceFenPerMinute, "admin")
  })
  app.post("/admin/users/:id/topups", {
    preHandler: admin,
    schema: { params: idParam, body: { type: "object", required: ["amountFen", "idempotencyKey"], additionalProperties: false,
      properties: { amountFen: { type: "integer" }, idempotencyKey: { type: "string" }, note: { type: "string", maxLength: 255 } } } }
  }, async (req) => {
    const b = req.body as { amountFen: number; idempotencyKey: string; note?: string }
    return topUp(db, (req.params as { id: number }).id, b.amountFen, b.idempotencyKey, "admin", b.note ?? "")
  })

  return app
}
