import type { RowDataPacket, ResultSetHeader } from "mysql2/promise"
import { dbNow, tx, type Db, type Tx } from "./db.js"
import { elapsedSeconds, HEARTBEAT_TIMEOUT_S, planCharge, PRICE_FEN_PER_MIN, type Status } from "./billing.js"

export class ApiError extends Error {
  constructor(readonly status: number, readonly code: string, message: string) { super(message) }
}

interface Row extends RowDataPacket {
  id: number; user_id: number; device_id: number; status: Status
  started_at: Date; last_heartbeat_at: Date; billed_minutes: number; price_fen_per_min: number
  ended_at: Date | null; end_reason: string | null
}

export interface InterviewView {
  id: number
  status: Status
  /** Seconds since start (frozen once ended). */
  elapsedSeconds: number
  billedMinutes: number
  costFen: number
  balanceFen: number
  /** user | heartbeat_timeout | balance | logout | admin, once ended. */
  endReason: string | null
}

// ------------------------------------------------------------------ helpers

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

async function charge(c: Tx, r: Row, minutes: number, balanceFen: number): Promise<number> {
  if (minutes <= 0) return balanceFen
  const amount = minutes * r.price_fen_per_min
  const after = balanceFen - amount
  await c.query("UPDATE users SET balance_fen = ? WHERE id = ?", [after, r.user_id])
  await c.query(
    "INSERT INTO ledger (user_id, amount_fen, balance_after_fen, kind, interview_id, note) VALUES (?, ?, ?, 'charge', ?, ?)",
    [r.user_id, -amount, after, r.id, `${minutes} 分钟`])
  r.billed_minutes += minutes
  return after
}

function view(r: Row, balanceFen: number, now: Date): InterviewView {
  return {
    id: Number(r.id),
    status: r.status,
    elapsedSeconds: elapsedSeconds(r.started_at, r.ended_at ?? now),
    billedMinutes: r.billed_minutes,
    costFen: r.billed_minutes * r.price_fen_per_min,
    balanceFen,
    endReason: r.end_reason
  }
}

async function persist(c: Tx, r: Row): Promise<void> {
  await c.query(
    "UPDATE interviews SET status = ?, last_heartbeat_at = ?, billed_minutes = ?, ended_at = ?, end_reason = ? WHERE id = ?",
    [r.status, r.last_heartbeat_at, r.billed_minutes, r.ended_at, r.end_reason, r.id])
}

function close(r: Row, at: Date, reason: string): void {
  r.status = "ended"; r.ended_at = at; r.end_reason = reason
}

/**
 * Bring a running interview up to `now`: end it if the client went silent, otherwise charge every minute
 * that has become due. If the balance runs out, it ends at the end of the last paid minute. Mutates `r`.
 */
async function settle(c: Tx, r: Row, balanceFen: number, now: Date): Promise<number> {
  if (r.status === "ended") return balanceFen

  // Silent client: bill up to the last heartbeat at most; it was gone after that.
  const silent = elapsedSeconds(r.last_heartbeat_at, now) > HEARTBEAT_TIMEOUT_S
  const until = silent ? r.last_heartbeat_at : now

  const plan = planCharge(r.billed_minutes, elapsedSeconds(r.started_at, until), balanceFen, r.price_fen_per_min)
  balanceFen = await charge(c, r, plan.charge, balanceFen)

  if (plan.shortfall) {
    // Out of money: the interview ran exactly as long as was paid for, and no longer.
    close(r, new Date(r.started_at.getTime() + r.billed_minutes * 60_000), "balance")
  } else if (silent) {
    close(r, r.last_heartbeat_at, "heartbeat_timeout")
  }
  await persist(c, r)
  return balanceFen
}

// ------------------------------------------------------------------ public operations

export async function startInterview(db: Db, userId: number, deviceId: number): Promise<InterviewView> {
  return tx(db, async (c) => {
    const u = await lockUser(c, userId)
    if (u.status !== "active") throw new ApiError(403, "account_disabled", "账号已停用，请联系管理员")
    const now = await dbNow(c)

    // A running interview that has gone silent is closed first; a live one blocks a second start.
    const [open] = await c.query<Row[]>("SELECT * FROM interviews WHERE user_id = ? AND status = 'active' FOR UPDATE", [userId])
    let balance = u.balanceFen
    for (const r of open) {
      balance = await settle(c, r, balance, now)
      if (r.status !== "ended") throw new ApiError(409, "interview_in_progress", "已有面试正在进行")
    }
    if (balance < PRICE_FEN_PER_MIN) throw new ApiError(402, "insufficient_balance", "余额不足 1 分钟，请联系管理员充值")

    const [res] = await c.query<ResultSetHeader>(
      `INSERT INTO interviews (user_id, device_id, status, started_at, last_heartbeat_at, price_fen_per_min)
       VALUES (?, ?, 'active', ?, ?, ?)`, [userId, deviceId, now, now, PRICE_FEN_PER_MIN])
    const r = await lockInterview(c, userId, res.insertId)
    balance = await settle(c, r, balance, now)          // minute 1, charged up front
    return view(r, balance, now)
  })
}

export async function heartbeat(db: Db, userId: number, id: number): Promise<InterviewView> {
  return tx(db, async (c) => {
    const u = await lockUser(c, userId)
    const r = await lockInterview(c, userId, id)
    const now = await dbNow(c)
    const balance = await settle(c, r, u.balanceFen, now)
    if (r.status === "active") { r.last_heartbeat_at = now; await persist(c, r) }
    return view(r, balance, now)
  })
}

export async function endInterview(db: Db, userId: number, id: number, reason = "user"): Promise<InterviewView> {
  return tx(db, async (c) => {
    const u = await lockUser(c, userId)
    const r = await lockInterview(c, userId, id)
    const now = await dbNow(c)
    const balance = await settle(c, r, u.balanceFen, now)
    // Ending inside a minute that is already paid costs nothing more; no partial-minute refund.
    if (r.status === "active") { close(r, now, reason); await persist(c, r) }
    return view(r, balance, now)
  })
}

/** What relay needs per request: may this user's call go to a model right now? */
export async function entitlement(db: Db, userId: number): Promise<{ active: boolean; interviewId: number | null }> {
  return tx(db, async (c) => {
    const u = await lockUser(c, userId)
    if (u.status !== "active") return { active: false, interviewId: null }
    const [rows] = await c.query<Row[]>("SELECT * FROM interviews WHERE user_id = ? AND status = 'active' FOR UPDATE", [userId])
    const r = rows[0]
    if (!r) return { active: false, interviewId: null }
    await settle(c, r, u.balanceFen, await dbNow(c))
    // Only a running interview may use the model.
    return { active: r.status === "active", interviewId: Number(r.id) }
  })
}

/** End running interviews whose client stopped sending heartbeats. Run on a timer. */
export async function sweepStale(db: Db): Promise<number> {
  const [rows] = await db.query<RowDataPacket[]>(
    "SELECT id, user_id FROM interviews WHERE status = 'active' AND last_heartbeat_at < UTC_TIMESTAMP(3) - INTERVAL ? SECOND",
    [HEARTBEAT_TIMEOUT_S])
  for (const row of rows) {
    await tx(db, async (c) => {
      const u = await lockUser(c, Number(row.user_id))
      const r = await lockInterview(c, Number(row.user_id), Number(row.id))
      await settle(c, r, u.balanceFen, await dbNow(c))
    })
  }
  return rows.length
}
