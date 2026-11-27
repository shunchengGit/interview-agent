import type { RowDataPacket, ResultSetHeader } from "mysql2/promise"
import { dbNow, tx, type Db, type Tx } from "./db.js"
import {
  activeSecondsAt, cappedActiveSeconds, HEARTBEAT_TIMEOUT_S, PAUSE_LIMIT_S, planCharge, PRICE_FEN_PER_MIN, type Status
} from "./billing.js"

export class ApiError extends Error {
  constructor(readonly status: number, readonly code: string, message: string) { super(message) }
}

interface Row extends RowDataPacket {
  id: number; user_id: number; device_id: number; status: Status
  started_at: Date; segment_started_at: Date | null; active_seconds: number; paused_at: Date | null
  last_heartbeat_at: Date; billed_minutes: number; price_fen_per_min: number; ended_at: Date | null; end_reason: string | null
}

export interface InterviewView {
  id: number
  status: Status
  activeSeconds: number
  billedMinutes: number
  costFen: number
  balanceFen: number
  /** While paused: seconds until the interview is ended automatically. */
  pauseRemainingSeconds: number | null
  endReason: string | null
}

// ------------------------------------------------------------------ locking helpers

/** Lock the user row first, always. Every money change goes through this lock, so it serializes per user. */
async function lockUser(c: Tx, userId: number): Promise<{ balanceFen: number; status: string }> {
  const [rows] = await c.query<RowDataPacket[]>("SELECT balance_fen, status FROM users WHERE id = ? FOR UPDATE", [userId])
  const u = rows[0]
  if (!u) throw new ApiError(404, "user_not_found", "账号不存在")
  return { balanceFen: Number(u.balance_fen), status: String(u.status) }
}

async function lockInterview(c: Tx, userId: number, id: number): Promise<Row> {
  const [rows] = await c.query<Row[]>("SELECT * FROM interviews WHERE id = ? AND user_id = ? FOR UPDATE", [id, userId])
  const r = rows[0]
  if (!r) throw new ApiError(404, "interview_not_found", "面试不存在")
  return r
}

async function charge(c: Tx, userId: number, interviewId: number, minutes: number, priceFen: number, balanceFen: number): Promise<number> {
  if (minutes <= 0) return balanceFen
  const amount = minutes * priceFen
  const after = balanceFen - amount
  await c.query("UPDATE users SET balance_fen = ? WHERE id = ?", [after, userId])
  await c.query(
    "INSERT INTO ledger (user_id, amount_fen, balance_after_fen, kind, interview_id, note) VALUES (?, ?, ?, 'charge', ?, ?)",
    [userId, -amount, after, interviewId, `${minutes} 分钟`])
  return after
}

function view(r: Row, balanceFen: number, now: Date): InterviewView {
  const paused = r.status === "paused" || r.status === "paused_balance"
  const pausedFor = paused && r.paused_at ? Math.floor((now.getTime() - r.paused_at.getTime()) / 1000) : 0
  return {
    id: Number(r.id),
    status: r.status,
    activeSeconds: activeSecondsAt({ status: r.status, activeSeconds: r.active_seconds, segmentStartedAt: r.segment_started_at }, now),
    billedMinutes: r.billed_minutes,
    costFen: r.billed_minutes * r.price_fen_per_min,
    balanceFen,
    pauseRemainingSeconds: paused ? Math.max(0, PAUSE_LIMIT_S - pausedFor) : null,
    endReason: r.end_reason
  }
}

/**
 * Bring an open interview up to `now`: close it if heartbeats or the pause limit ran out, otherwise charge
 * every minute that has become due, pausing for balance if the money runs out. Mutates `r`.
 */
async function settle(c: Tx, r: Row, balanceFen: number, now: Date): Promise<number> {
  if (r.status === "ended") return balanceFen

  const silentFor = (now.getTime() - r.last_heartbeat_at.getTime()) / 1000
  if (silentFor > HEARTBEAT_TIMEOUT_S) {
    // Bill up to the last heartbeat at most: the client was gone after that.
    balanceFen = await chargeDue(c, r, balanceFen, new Date(Math.min(now.getTime(), r.last_heartbeat_at.getTime())))
    return close(c, r, balanceFen, r.last_heartbeat_at, "heartbeat_timeout")
  }
  if ((r.status === "paused" || r.status === "paused_balance") && r.paused_at && (now.getTime() - r.paused_at.getTime()) / 1000 > PAUSE_LIMIT_S) {
    return close(c, r, balanceFen, now, "pause_timeout")
  }
  if (r.status === "active") balanceFen = await chargeDue(c, r, balanceFen, now)
  return balanceFen
}

async function chargeDue(c: Tx, r: Row, balanceFen: number, at: Date): Promise<number> {
  if (r.status !== "active") return balanceFen
  const active = activeSecondsAt({ status: r.status, activeSeconds: r.active_seconds, segmentStartedAt: r.segment_started_at }, at)
  const plan = planCharge(r.billed_minutes, active, balanceFen, r.price_fen_per_min)
  balanceFen = await charge(c, r.user_id, r.id, plan.charge, r.price_fen_per_min, balanceFen)
  r.billed_minutes += plan.charge
  if (plan.shortfall) {
    // Freeze active time at what was paid for; the gap until now is not free time.
    r.active_seconds = cappedActiveSeconds(active, r.billed_minutes)
    r.segment_started_at = null
    r.status = "paused_balance"
    r.paused_at = at
  }
  await persist(c, r)
  return balanceFen
}

async function close(c: Tx, r: Row, balanceFen: number, at: Date, reason: string): Promise<number> {
  if (r.status === "active") {
    r.active_seconds = cappedActiveSeconds(activeSecondsAt({ status: r.status, activeSeconds: r.active_seconds, segmentStartedAt: r.segment_started_at }, at), r.billed_minutes)
  }
  r.status = "ended"; r.segment_started_at = null; r.ended_at = at; r.end_reason = reason; r.paused_at = null
  await persist(c, r)
  return balanceFen
}

async function persist(c: Tx, r: Row): Promise<void> {
  await c.query(
    `UPDATE interviews SET status = ?, segment_started_at = ?, active_seconds = ?, paused_at = ?, billed_minutes = ?,
       last_heartbeat_at = ?, ended_at = ?, end_reason = ? WHERE id = ?`,
    [r.status, r.segment_started_at, r.active_seconds, r.paused_at, r.billed_minutes, r.last_heartbeat_at, r.ended_at, r.end_reason, r.id])
}

// ------------------------------------------------------------------ public operations

export async function startInterview(db: Db, userId: number, deviceId: number): Promise<InterviewView> {
  return tx(db, async (c) => {
    const u = await lockUser(c, userId)
    if (u.status !== "active") throw new ApiError(403, "account_disabled", "账号已停用，请联系管理员")
    const now = await dbNow(c)

    // An open interview that has gone silent is closed first; a live one blocks a second start.
    const [open] = await c.query<Row[]>("SELECT * FROM interviews WHERE user_id = ? AND status <> 'ended' FOR UPDATE", [userId])
    let balance = u.balanceFen
    for (const r of open) {
      balance = await settle(c, r, balance, now)
      if (r.status !== "ended") throw new ApiError(409, "interview_in_progress", "已有面试正在进行")
    }
    if (balance < PRICE_FEN_PER_MIN) throw new ApiError(402, "insufficient_balance", "余额不足 1 分钟，请联系管理员充值")

    const [res] = await c.query<ResultSetHeader>(
      `INSERT INTO interviews (user_id, device_id, status, started_at, segment_started_at, last_heartbeat_at, price_fen_per_min)
       VALUES (?, ?, 'active', ?, ?, ?, ?)`, [userId, deviceId, now, now, now, PRICE_FEN_PER_MIN])
    const r = await lockInterview(c, userId, res.insertId)
    balance = await chargeDue(c, r, balance, now)          // minute 1, charged up front
    return view(r, balance, now)
  })
}

export async function heartbeat(db: Db, userId: number, id: number): Promise<InterviewView> {
  return tx(db, async (c) => {
    const u = await lockUser(c, userId)
    const r = await lockInterview(c, userId, id)
    const now = await dbNow(c)
    let balance = await settle(c, r, u.balanceFen, now)
    if (r.status !== "ended") {
      r.last_heartbeat_at = now
      // Paused for balance and the admin has since topped up: resume on its own.
      if (r.status === "paused_balance" && balance >= r.price_fen_per_min) balance = await resumeRow(c, r, balance, now)
      await persist(c, r)
    }
    return view(r, balance, now)
  })
}

export async function pauseInterview(db: Db, userId: number, id: number): Promise<InterviewView> {
  return tx(db, async (c) => {
    const u = await lockUser(c, userId)
    const r = await lockInterview(c, userId, id)
    const now = await dbNow(c)
    const balance = await settle(c, r, u.balanceFen, now)
    if (r.status === "ended") throw new ApiError(409, "interview_ended", "面试已结束")
    if (r.status === "active") {
      // Fold the open segment into active time. Its minute is already paid and is kept, not refunded.
      r.active_seconds = activeSecondsAt({ status: r.status, activeSeconds: r.active_seconds, segmentStartedAt: r.segment_started_at }, now)
      r.segment_started_at = null; r.status = "paused"; r.paused_at = now
    }
    r.last_heartbeat_at = now
    await persist(c, r)
    return view(r, balance, now)
  })
}

async function resumeRow(c: Tx, r: Row, balance: number, now: Date): Promise<number> {
  r.status = "active"; r.segment_started_at = now; r.paused_at = null; r.last_heartbeat_at = now
  return chargeDue(c, r, balance, now)   // charges only if resuming crosses into an unpaid minute
}

export async function resumeInterview(db: Db, userId: number, id: number): Promise<InterviewView> {
  return tx(db, async (c) => {
    const u = await lockUser(c, userId)
    const r = await lockInterview(c, userId, id)
    const now = await dbNow(c)
    let balance = await settle(c, r, u.balanceFen, now)
    if (r.status === "ended") throw new ApiError(409, "interview_ended", "面试已结束")
    if (r.status !== "active") {
      const unpaid = Math.floor(r.active_seconds / 60) + 1 > r.billed_minutes
      if (unpaid && balance < r.price_fen_per_min) throw new ApiError(402, "insufficient_balance", "余额不足 1 分钟，请联系管理员充值")
      balance = await resumeRow(c, r, balance, now)
    }
    return view(r, balance, now)
  })
}

export async function endInterview(db: Db, userId: number, id: number, reason = "user"): Promise<InterviewView> {
  return tx(db, async (c) => {
    const u = await lockUser(c, userId)
    const r = await lockInterview(c, userId, id)
    const now = await dbNow(c)
    let balance = await settle(c, r, u.balanceFen, now)
    if (r.status !== "ended") {
      // Ending inside a minute that is already paid costs nothing more; no partial-minute refund.
      balance = await close(c, r, balance, now, reason)
    }
    return view(r, balance, now)
  })
}

/** What relay needs per request: may this user's call go to a model right now? */
export async function entitlement(db: Db, userId: number): Promise<{ active: boolean; interviewId: number | null }> {
  return tx(db, async (c) => {
    const u = await lockUser(c, userId)
    if (u.status !== "active") return { active: false, interviewId: null }
    const [rows] = await c.query<Row[]>("SELECT * FROM interviews WHERE user_id = ? AND status <> 'ended' FOR UPDATE", [userId])
    const r = rows[0]
    if (!r) return { active: false, interviewId: null }
    const now = await dbNow(c)
    await settle(c, r, u.balanceFen, now)
    // Only a running interview may use the model. Paused or ended: refused.
    return { active: r.status === "active", interviewId: Number(r.id) }
  })
}

/** Close open interviews whose client stopped sending heartbeats. Run on a timer. */
export async function sweepStale(db: Db): Promise<number> {
  const [rows] = await db.query<RowDataPacket[]>(
    `SELECT id, user_id FROM interviews WHERE status <> 'ended'
       AND (last_heartbeat_at < UTC_TIMESTAMP(3) - INTERVAL ? SECOND
            OR (paused_at IS NOT NULL AND paused_at < UTC_TIMESTAMP(3) - INTERVAL ? SECOND))`,
    [HEARTBEAT_TIMEOUT_S, PAUSE_LIMIT_S])
  for (const row of rows) {
    await tx(db, async (c) => {
      const u = await lockUser(c, Number(row.user_id))
      const r = await lockInterview(c, Number(row.user_id), Number(row.id))
      await settle(c, r, u.balanceFen, await dbNow(c))
    })
  }
  return rows.length
}
