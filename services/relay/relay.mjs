// interview-agent relay. The desktop app never sees provider keys; it talks to this service with the
// user's access token and a per-install device id. The api holds the interview state and balance;
// this relay checks entitlement before forwarding to the upstream model gateway.
//
// Endpoints
//   GET  /health                      liveness, version, model config
//   POST /v1/chat/completions         OpenAI-compatible, streamed or not, forwarded to the upstream gateway
//
// Request headers from the app: Authorization: Bearer <access-token>, X-Device-Id, X-Interview-Task.
//
// Env (see relay.env.example): API_URL, INTERNAL_TOKEN, UPSTREAM_BASE_URL, UPSTREAM_API_KEY, HOST, PORT,
//   TRUST_PROXY, TLS_CERT/TLS_KEY, DEFAULT_MODEL, MODEL_<TASK>, FALLBACK_MODEL, CLAUDE_BASE_URL/CLAUDE_API_KEY,
//   MAX_TOKENS, REQUESTS_PER_DAY, RPM_PER_IP, RPM_PER_USER, MAX_CONCURRENT, MAX_TOKENS_PER_INTERVIEW,
//   MAX_BODY_BYTES, REASONING_EFFORT.

import fs from "node:fs"
import http from "node:http"
import https from "node:https"
import path from "node:path"
import { once } from "node:events"
import { Entitlement } from "./accounts.mjs"
import { ReplyWatcher } from "./answers.mjs"
import { modelConfig, modelsFor, upstreamFor } from "./models.mjs"
import { Quotas } from "./quotas.mjs"
import { clientLifetime } from "./client-lifetime.mjs"

const env = process.env
const PORT = Number(env.PORT ?? 8090)
const HOST = env.HOST ?? "127.0.0.1"
const TRUST_PROXY = env.TRUST_PROXY === "1"
const API_URL = (env.API_URL ?? "http://127.0.0.1:8080").replace(/\/+$/, "")
const INTERNAL_TOKEN = required("INTERNAL_TOKEN")
const UPSTREAM_BASE_URL = (env.UPSTREAM_BASE_URL ?? "https://claudeshop.store/v1").replace(/\/+$/, "")
const UPSTREAM_API_KEY = (env.UPSTREAM_API_KEY ?? env.OPENROUTER_API_KEY ?? "").trim() || required("UPSTREAM_API_KEY")
const CLAUDE_BASE_URL = (env.CLAUDE_BASE_URL ?? "").trim().replace(/\/+$/, "")
const CLAUDE_API_KEY = (env.CLAUDE_API_KEY ?? "").trim()
const UPSTREAMS = {
  main: { base: UPSTREAM_BASE_URL, key: UPSTREAM_API_KEY },
  claude: CLAUDE_BASE_URL && CLAUDE_API_KEY ? { base: CLAUDE_BASE_URL, key: CLAUDE_API_KEY } : null
}
const MODELS = modelConfig(env)
const REQUESTS_PER_DAY = Number(env.CHAT_PER_DAY ?? 2000)
const MAX_TOKENS = Number(env.MAX_TOKENS ?? 4096)
const REASONING_EFFORT = (env.REASONING_EFFORT ?? "low").trim()
const MAX_BODY_BYTES = Number(env.MAX_BODY_BYTES ?? 6 * 1024 * 1024)
const MAX_CONCURRENT = Number(env.MAX_CONCURRENT ?? 4)
// Fair use beyond the daily cap: a script must not hammer the model, and a runaway auto-answer loop must not
// burn a whole interview's balance in a minute.
const RPM_PER_USER = Number(env.RPM_PER_USER ?? 60)
const MAX_TOKENS_PER_INTERVIEW = Number(env.MAX_TOKENS_PER_INTERVIEW ?? 200_000)
const VERSION = JSON.parse(fs.readFileSync(new URL("./package.json", import.meta.url), "utf8")).version

const quotas = new Quotas({
  file: env.USAGE_FILE ?? "/var/lib/interview-relay/usage.json",
  requestsPerMinutePerIp: Number(env.RPM_PER_IP ?? 60),
  onRollover: (day, keys) => pushUsage({ day, keys })
})
const entitlement = new Entitlement({ baseUrl: API_URL, internalToken: INTERNAL_TOKEN })

/** Sliding one-minute window per user, for RPM_PER_USER. */
const userHits = new Map()
function allowUserRequest(key) {
  const t = Date.now()
  const hits = (userHits.get(key) ?? []).filter((x) => t - x < 60_000)
  const ok = hits.length < RPM_PER_USER
  if (ok) hits.push(t)
  userHits.set(key, hits)
  if (userHits.size > 20_000) {
    for (const [k, v] of userHits) if (!v.length || t - v[v.length - 1] >= 60_000) userHits.delete(k)
  }
  return ok
}

/** Tokens spent per interview, for MAX_TOKENS_PER_INTERVIEW (in memory: a restart just resets the meter). */
const interviewTokens = new Map()

// Usage counters go to the api every few minutes and on day rollover (cost accounting, TODO section 6).
async function pushUsage(snapshot) {
  if (!Object.keys(snapshot.keys).length) return true
  try {
    const res = await fetch(`${API_URL}/internal/usage`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-Internal-Token": INTERNAL_TOKEN },
      body: JSON.stringify(snapshot),
      signal: AbortSignal.timeout(10_000)
    })
    if (!res.ok) console.warn(`[relay] usage push: HTTP ${res.status}`)
    await res.body?.cancel().catch(() => {})
    return res.ok
  } catch (err) {
    console.warn("[relay] usage push failed:", err.message)
    return false
  }
}
setInterval(() => void pushUsage(quotas.snapshot()), 5 * 60_000).unref()

// ---------------------------------------------------------------------------

const server = createServer(async (req, res) => {
  const url = new URL(req.url, "http://relay")
  try {
    if (req.method === "GET" && url.pathname === "/health") {
      return json(res, 200, { ok: true, version: VERSION, models: MODELS })
    }
    const ip = clientIp(req)
    if (!quotas.allowRequest(ip)) return error(res, 429, "rate_limited", "请求过于频繁，请稍候")

    if (url.pathname === "/v1/chat/completions" && req.method === "POST") return await chatCompletions(req, res, ip)
    json(res, 404, { error: { code: "not_found", message: "Not found" } })
  } catch (err) {
    console.error(`[relay] ${req.method} ${url.pathname}:`, err.message)
    if (!res.headersSent) json(res, 500, { error: { code: "internal", message: "服务暂时不可用" } })
    else res.end()
  }
})

server.listen(PORT, HOST, () => {
  console.log(`[relay] v${VERSION} listening on ${HOST}:${PORT}, models: ${JSON.stringify(MODELS)}`)
})

for (const sig of ["SIGINT", "SIGTERM"]) {
  process.on(sig, () => {
    quotas.flush()
    server.close(() => process.exit(0))
    setTimeout(() => process.exit(0), 2000).unref()
  })
}

// ---------------------------------------------------------------------------

async function chatCompletions(req, res, ip) {
  const t0 = Date.now()
  // 1. Authenticate: the access token in the Authorization header.
  const auth = extractToken(req)
  if (!auth) return error(res, 401, "unauthorized", "缺少登录凭证")

  // 2. Entitlement: a running interview with sufficient balance.
  let who
  try {
    who = await entitlement.resolve(auth)
  } catch {
    return error(res, 503, "internal", "账号服务暂时不可用，请稍候重试")
  }
  if (!who.ok) {
    const code = who.code === "unauthorized" ? "unauthorized" : "no_active_interview"
    const status = who.code === "unauthorized" ? 401 : 403
    const message = who.code === "unauthorized" ? "登录已过期，请重新登录" : "没有进行中的面试或余额不足"
    return error(res, status, code, message)
  }

  const key = `u:${who.userId}`
  const task = String(req.headers["x-interview-task"] ?? "").trim()
  if (!task) return error(res, 400, "bad_request", "缺少任务类型")

  // 3. Body validation.
  const raw = await readBody(req, MAX_BODY_BYTES)
  let body
  try { body = JSON.parse(raw) }
  catch { return error(res, 400, "bad_request", "请求格式错误") }
  if (!body || !Array.isArray(body.messages) || body.messages.length === 0) {
    return error(res, 400, "bad_request", "messages required")
  }

  // 4. Fair-use caps.
  const used = quotas.used(key)
  if (used.requests >= REQUESTS_PER_DAY) return error(res, 429, "rate_limited", "今日调用次数已达上限")
  if (quotas.inFlight(key) >= MAX_CONCURRENT) return error(res, 429, "rate_limited", "同时请求过多，请稍候")
  if (!allowUserRequest(key)) return error(res, 429, "rate_limited", "请求过于频繁，请稍候")
  const interviewId = who.interviewId ?? null
  if (interviewId != null && (interviewTokens.get(interviewId) ?? 0) >= MAX_TOKENS_PER_INTERVIEW) {
    return error(res, 429, "rate_limited", "本场面试的模型用量已达上限")
  }

  // 5. Build forwarded request.
  const requested = Number(body.max_completion_tokens ?? body.max_tokens)
  const forwarded = {
    messages: body.messages,
    stream: Boolean(body.stream),
    max_completion_tokens: Math.min(Number.isFinite(requested) && requested > 0 ? Math.max(1, Math.floor(requested)) : MAX_TOKENS, MAX_TOKENS),
    ...(REASONING_EFFORT ? { reasoning_effort: REASONING_EFFORT } : {}),
    ...(body.stream ? { stream_options: { include_usage: true } } : {})
  }
  const models = modelsFor(MODELS, task)

  // 6. Forward to upstream.
  quotas.begin(key)
  const client = clientLifetime(res)
  let watcher = null
  let upstreamOk = false
  try {
    let upstream = null
    let served = ""
    for (const [i, model] of models.entries()) {
      const last = i === models.length - 1
      try {
        const up = upstreamFor(model, UPSTREAMS)
        upstream = await fetch(`${up.base}/chat/completions`, {
          method: "POST",
          headers: { Authorization: `Bearer ${up.key}`, "Content-Type": "application/json" },
          body: JSON.stringify({ model, ...forwarded }),
          signal: AbortSignal.any([client.signal, AbortSignal.timeout(120_000)])
        })
      } catch (err) {
        if (client.signal.aborted) throw err
        if (last) throw err
        console.warn(`[relay] ${model} unreachable (${task}), trying ${models[i + 1]}: ${err.message}`)
        continue
      }
      served = model
      if (upstream.ok || last) break
      const detail = (await upstream.text().catch(() => "")).slice(0, 200)
      console.warn(`[relay] ${model} answered ${upstream.status} (${task}), trying ${models[i + 1]}: ${detail}`)
    }

    upstreamOk = upstream.ok
    res.writeHead(upstream.status, {
      "Content-Type": upstream.headers.get("content-type") ?? "application/json",
      "Cache-Control": "no-store",
      "X-Interview-Model": served
    })
    if (!upstream.body) return res.end()
    watcher = upstream.ok ? new ReplyWatcher(Boolean(body.stream)) : null
    const decoder = new TextDecoder()
    const reader = upstream.body.getReader()
    for (;;) {
      const { done, value } = await reader.read()
      if (done) break
      watcher?.push(decoder.decode(value, { stream: true }))
      if (!res.write(value)) await once(res, "drain", { signal: client.signal })
    }
    res.end()
  } finally {
    client.dispose()
    quotas.end(key)
    quotas.add(key, "requests")
    const spent = upstreamOk && watcher ? watcher.tokens() : 0
    if (upstreamOk && watcher) {
      quotas.add(key, "tokens", spent)
      if (interviewId != null) {
        interviewTokens.set(interviewId, (interviewTokens.get(interviewId) ?? 0) + spent)
        // Guard against the map growing forever across long uptimes; the meter is a safety net, not a ledger.
        if (interviewTokens.size > 10_000) interviewTokens.clear()
      }
    }
    console.log(`[relay] ${task} ${key} → ${upstream?.status ?? "err"} model=${served} tokens=${spent} ms=${Date.now() - t0}`)
  }
}

// ---------------------------------------------------------------------------

function extractToken(req) {
  const h = req.headers.authorization ?? ""
  if (h.startsWith("Bearer ")) return h.slice(7).trim()
  return ""
}

function error(res, status, code, message) {
  json(res, status, { error: { code, message } })
}

function clientIp(req) {
  if (TRUST_PROXY) {
    const real = req.headers["x-real-ip"] || String(req.headers["x-forwarded-for"] ?? "").split(",")[0].trim()
    if (real) return real
  }
  return req.socket.remoteAddress ?? "unknown"
}

function createServer(handler) {
  if (env.TLS_CERT && env.TLS_KEY) {
    const options = { cert: fs.readFileSync(env.TLS_CERT), key: fs.readFileSync(env.TLS_KEY) }
    const srv = https.createServer(options, handler)
    setInterval(() => {
      try {
        srv.setSecureContext({ cert: fs.readFileSync(env.TLS_CERT), key: fs.readFileSync(env.TLS_KEY) })
      } catch (err) {
        console.warn("[relay] cert reload failed:", err.message)
      }
    }, 6 * 3600 * 1000).unref()
    return srv
  }
  console.warn("[relay] TLS_CERT/TLS_KEY not set, serving plain HTTP (dev only)")
  return http.createServer(handler)
}

function readBody(req, limit) {
  return new Promise((resolve, reject) => {
    const chunks = []
    let size = 0
    req.on("data", (c) => {
      size += c.length
      if (size > limit) { reject(new Error("Body too large")); req.destroy(); return }
      chunks.push(c)
    })
    req.on("end", () => resolve(Buffer.concat(chunks).toString("utf8")))
    req.on("error", reject)
  })
}

function json(res, status, payload) {
  res.writeHead(status, { "Content-Type": "application/json", "Cache-Control": "no-store" })
  res.end(JSON.stringify(payload))
}

function required(name) {
  const v = env[name]
  if (!v) { console.error(`[relay] ${name} is required`); process.exit(1) }
  return v.trim()
}

export { path }
