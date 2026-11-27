/**
 * The API contract between the desktop client and the servers.
 *
 * One file, imported by the client, the mock server and (later) services/api and services/relay,
 * so a change to a request or response is a compile error everywhere it matters.
 *
 * Two servers, two base URLs:
 *   api    — accounts, balance, interviews (billing). Base: /v1
 *   relay  — the model gateway, OpenAI-compatible. Base: /v1 on the relay host.
 * In development the mock server answers both on one port.
 *
 * Money is integer fen (1 yuan = 100 fen). Times are ISO-8601 UTC strings.
 */

// ------------------------------------------------------------------ common

/** Every non-2xx response has this body. `message` is safe to show to the user as is. */
export interface ApiErrorBody {
  error: { code: ErrorCode; message: string }
}

export type ErrorCode =
  | "bad_request"
  | "unauthorized"          // missing, expired or revoked access token → refresh, then sign in again
  | "session_expired"       // refresh token no longer valid → sign in again
  | "bad_credentials"
  | "too_many_attempts"
  | "account_disabled"
  | "insufficient_balance"  // 402
  | "interview_in_progress" // 409
  | "interview_not_found"
  | "no_active_interview"   // relay: model calls need a running interview
  | "rate_limited"
  | "internal"

// ------------------------------------------------------------------ auth

/** POST /v1/auth/login */
export interface LoginRequest {
  username: string
  password: string
  /** Free text shown in the admin console, e.g. "MacBook Pro". */
  device?: string
}

/** POST /v1/auth/login, POST /v1/auth/refresh */
export interface Session {
  accessToken: string
  /** Seconds until the access token expires. Refresh a little before. */
  accessExpiresIn: number
  refreshToken: string
  user: { id: number; username: string }
}

/** POST /v1/auth/refresh */
export interface RefreshRequest {
  refreshToken: string
}

// POST /v1/auth/logout → 200 { ok: true }

// ------------------------------------------------------------------ account

/** GET /v1/me */
export interface Me {
  id: number
  username: string
  balanceFen: number
  priceFenPerMinute: number
  /** floor(balanceFen / priceFenPerMinute) */
  minutesLeft: number
  /** The interview still running for this account, if any (e.g. after the app was restarted). */
  openInterview: { id: number; status: InterviewStatus } | null
}

// ------------------------------------------------------------------ interviews (billing only)

export type InterviewStatus = "active" | "ended"
export type EndReason = "user" | "heartbeat_timeout" | "balance" | "logout" | "admin"

/**
 * POST /v1/interviews                 start; charges minute 1. 402 insufficient_balance, 409 interview_in_progress
 * POST /v1/interviews/:id/heartbeat   every 30 s; charges each newly started minute
 * POST /v1/interviews/:id/end         stop billing
 *
 * The server's clock decides. If a heartbeat comes back `ended` (balance ran out, or the server
 * stopped hearing from this client), the client must stop the interview.
 */
export interface Interview {
  id: number
  status: InterviewStatus
  elapsedSeconds: number
  billedMinutes: number
  costFen: number
  balanceFen: number
  endReason: EndReason | null
}

export const HEARTBEAT_INTERVAL_S = 30

// ------------------------------------------------------------------ device check

/**
 * GET /v1/health → service reachability for the device-check step. No auth.
 * The client measures latency itself around this call.
 */
export interface Health {
  ok: true
  /** Server version, for support. */
  version: string
}

// ------------------------------------------------------------------ relay (model gateway)

/**
 * POST /v1/chat/completions on the relay — OpenAI wire format, streamed or not.
 * Headers:
 *   Authorization: Bearer <accessToken from /v1/auth/login>
 *   X-Interview-Task: one of RelayTask
 * The relay refuses with 403 no_active_interview unless the account has a running interview.
 *
 * Task "auto": the model replies with exactly SKIP_TOKEN when what was heard needs no answer
 * (small talk, a statement). The client shows nothing for those.
 */
export type RelayTask = "auto" | "answer" | "vision"
export const SKIP_TOKEN = "[no-answer]"
export const RELAY_TASK_HEADER = "X-Interview-Task"
