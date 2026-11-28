import http from "node:http"
import { pathToFileURL } from "node:url"
import { RELAY_TASK_HEADER, SKIP_TOKEN, type RelayTask } from "../../../packages/contract/src/index.ts"
import { pickAnswer, SMALL_TALK, VISION_REPLY } from "./answers.ts"
import { ApiError, MockState } from "./state.ts"

/**
 * One process plays both servers:
 *   /v1/auth/*, /v1/me, /v1/interviews*, /v1/health   → api
 *   /v1/chat/completions                              → relay (OpenAI-compatible, streams)
 *   /mock/*                                           → dev-only controls (top up)
 *
 * Env: PORT (default 8787), MOCK_SPEED (billing clock multiplier, default 1), MOCK_LATENCY_MS (default 600).
 */

const MAX_BODY = 2 * 1024 * 1024   // screenshots ride inside chat requests

export interface MockOptions { speed?: number; latencyMs?: number; tokenDelayMs?: number }

export function createMockServer(opts: MockOptions = {}): http.Server {
  const state = new MockState(opts.speed ?? 1)
  const latency = opts.latencyMs ?? 600
  const tokenDelay = opts.tokenDelayMs ?? 18

  return http.createServer(async (req, res) => {
    const url = new URL(req.url ?? "/", "http://mock")
    const route = `${req.method} ${url.pathname.replace(/\/\d+(?=\/|$)/g, "/:id")}`
    const id = Number(url.pathname.match(/\/(\d+)(?:\/|$)/)?.[1])
    try {
      const body = req.method === "POST" ? await readJson(req) : {}
      const user = () => state.authenticate(req.headers.authorization)
      switch (route) {
        case "GET /v1/health": return send(res, 200, { ok: true, version: "mock-0.1.0" })

        case "POST /v1/auth/login": return send(res, 200, state.login(str(body.username), str(body.password)))
        case "POST /v1/auth/refresh": return send(res, 200, state.refreshSession(str(body.refreshToken)))
        case "POST /v1/auth/logout": state.logout(req.headers.authorization); return send(res, 200, { ok: true })
        case "GET /v1/me": return send(res, 200, state.me(user()))

        case "POST /v1/interviews": return send(res, 201, state.start(user()))
        case "POST /v1/interviews/:id/heartbeat": return send(res, 200, state.heartbeat(user(), id))
        case "POST /v1/interviews/:id/end": return send(res, 200, state.end(user(), id))

        case "POST /v1/chat/completions": return await completions(req, res, body, state, latency, tokenDelay)

        // For a real relay pointed at the mock (development with a real model): the same shape as
        // services/api's /internal/entitlement, with a fixed internal token.
        case "GET /internal/entitlement": {
          if (req.headers["x-internal-token"] !== "mock-internal-token") return send(res, 401, { error: { code: "unauthorized", message: "unauthorized" } })
          const userId = state.authenticate(req.headers.authorization)
          const iv = state.activeInterview(userId)
          return send(res, 200, { userId, active: iv !== null, interviewId: iv })
        }

        case "POST /mock/topup": return send(res, 200, { balanceFen: state.topUp(str(body.username), Number(body.amountFen)) })
        case "POST /internal/usage": return send(res, 200, { ok: true })
        default: return send(res, 404, { error: { code: "bad_request", message: "Not found" } })
      }
    } catch (err) {
      if (err instanceof ApiError) return send(res, err.status, { error: { code: err.code, message: err.message } })
      console.error("[mock]", err)
      return send(res, 500, { error: { code: "internal", message: "服务暂时不可用" } })
    }
  })
}

/** OpenAI-compatible chat completion with a canned reply, streamed token by token like a real model. */
async function completions(req: http.IncomingMessage, res: http.ServerResponse, body: Record<string, unknown>, state: MockState, latency: number, tokenDelay: number) {
  const userId = state.authenticate(req.headers.authorization)
  if (state.activeInterview(userId) == null) throw new ApiError(403, "no_active_interview", "请先开始面试")

  const task = (req.headers[RELAY_TASK_HEADER.toLowerCase()] as RelayTask | undefined) ?? "answer"
  const messages = Array.isArray(body.messages) ? body.messages as Array<{ role: string; content: unknown }> : []
  const last = messages.filter((m) => m.role === "user").at(-1)
  const text = typeof last?.content === "string" ? last.content
    : Array.isArray(last?.content) ? (last.content as Array<{ type: string; text?: string }>).map((p) => p.text ?? "").join(" ") : ""
  const heard = text.match(/Heard in the meeting: "([^"]*)"/)?.[1] ?? text

  let reply: string
  if (task === "vision") reply = VISION_REPLY
  else if (task === "auto" && SMALL_TALK.test(heard.trim())) reply = SKIP_TOKEN
  else reply = pickAnswer(heard)

  await sleep(task === "vision" ? latency * 2 : latency)
  const created = Math.floor(Date.now() / 1000)
  const base = { id: `mock-${created}`, object: "chat.completion.chunk", created, model: "mock" }
  const usage = { prompt_tokens: 0, completion_tokens: reply.length, total_tokens: reply.length }

  if (!body.stream) {
    return send(res, 200, { ...base, object: "chat.completion", choices: [{ index: 0, message: { role: "assistant", content: reply }, finish_reason: "stop" }], usage })
  }
  res.writeHead(200, { "content-type": "text/event-stream", "cache-control": "no-cache", connection: "keep-alive" })
  let closed = false
  req.on("close", () => { closed = true })
  for (const piece of chunks(reply)) {
    if (closed) return
    res.write(`data: ${JSON.stringify({ ...base, choices: [{ index: 0, delta: { content: piece }, finish_reason: null }] })}\n\n`)
    await sleep(tokenDelay)
  }
  res.write(`data: ${JSON.stringify({ ...base, choices: [{ index: 0, delta: {}, finish_reason: "stop" }], usage })}\n\n`)
  res.end("data: [DONE]\n\n")
}

/** Split into small pieces the way a tokenizer would (2–3 characters). */
function* chunks(s: string) {
  for (let i = 0; i < s.length; i += 2 + (i % 2)) yield s.slice(i, i + 2 + (i % 2))
}

function readJson(req: http.IncomingMessage): Promise<Record<string, unknown>> {
  return new Promise((resolve, reject) => {
    let size = 0; const parts: Buffer[] = []
    req.on("data", (c: Buffer) => {
      size += c.length
      if (size > MAX_BODY) { reject(new ApiError(413, "bad_request", "请求太大")); req.destroy(); return }
      parts.push(c)
    })
    req.on("end", () => {
      if (!size) return resolve({})
      try { resolve(JSON.parse(Buffer.concat(parts).toString("utf8"))) } catch { reject(new ApiError(400, "bad_request", "请求格式错误")) }
    })
    req.on("error", reject)
  })
}

const str = (v: unknown) => (typeof v === "string" ? v : "")
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))
function send(res: http.ServerResponse, status: number, body: unknown) {
  res.writeHead(status, { "content-type": "application/json; charset=utf-8" })
  res.end(JSON.stringify(body))
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  const port = Number(process.env.PORT ?? 8787)
  const speed = Number(process.env.MOCK_SPEED ?? 1)
  createMockServer({ speed, latencyMs: Number(process.env.MOCK_LATENCY_MS ?? 600) })
    // Localhost only: the mock has fixed demo passwords.
    .listen(port, "127.0.0.1", () => {
      console.log(`[mock] api + relay on http://127.0.0.1:${port}  (billing clock x${speed})`)
      console.log("[mock] accounts: demo / low / empty / disabled, password 123456")
    })
}
