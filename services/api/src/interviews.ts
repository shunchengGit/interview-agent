import { dbNow, tx, type Db } from "./db.js"
import { elapsedSeconds, HEARTBEAT_TIMEOUT_S, planCharge, PRICE_FEN_PER_MIN, type Status } from "./billing.js"

export class ApiError extends Error {
  constructor(readonly status: number, readonly code: string, message: string) { super(message) }
}

interface Row {
  id: number; user_id: number; device_id: number; status: Status
  started_at: string; last_heartbeat_at: string; billed_minutes: number; price_fen_per_min: number
  ended_at: string | null; end_reason: string | null
}

export interface InterviewView {
  id: number
  status: Status
  elapsedSeconds: number
  billedMinutes: number
  costFen: number
  balanceFen: number
  endReason: string | null
}

// ------------------------------------------------------------------ helpers

function lockUser(c: Db, userId: number): { balanceFen: number; status: string; priceFenPerMin: number | null } {
  const u = c.prepare("SELECT balance_fen, status, price_fen_per_min FROM users WHERE id = ?").get(userId) as { balance_fen: number; status: string; price_fen_per_min: number | null } | undefined
  if (!u) throw new ApiError(404, "user_not_found", "账号不存在")
  return {
    balanceFen: Number(u.balance_fen),
    status: String(u.status),
    priceFenPerMin: u.price_fen_per_min == null ? null : Number(u.price_fen_per_min)
  }
}

function lockInterview(c: Db, userId: number, id: number): Row {
  const r = c.prepare("SELECT * FROM interviews WHERE id = ? AND user_id = ?").get(id, userId) as Row | undefined
  if (!r) throw new ApiError(404, "interview_not_found", "面试不存在")
  return r
}

function charge(c: Db, r: Row, minutes: number, balanceFen: number): number {
  if (minutes <= 0) return balanceFen
  const amount = minutes * r.price_fen_per_min
  const after = balanceFen - amount
  c.prepare("UPDATE users SET balance_fen = ? WHERE id = ?").run(after, r.user_id)
  c.prepare("INSERT INTO ledger (user_id, amount_fen, balance_after_fen, kind, interview_id, note) VALUES (?, ?, ?, 'charge', ?, ?)")
    .run(r.user_id, -amount, after, r.id, `${minutes} 分钟`)
  r.billed_minutes += minutes
  return after
}

function view(r: Row, balanceFen: number, now: Date): InterviewView {
  return {
    id: Number(r.id),
    status: r.status,
    elapsedSeconds: elapsedSeconds(new Date(r.started_at), r.ended_at ? new Date(r.ended_at) : now),
    billedMinutes: r.billed_minutes,
    costFen: r.billed_minutes * r.price_fen_per_min,
    balanceFen,
    endReason: r.end_reason
  }
}

function persist(c: Db, r: Row): void {
  c.prepare("UPDATE interviews SET status = ?, last_heartbeat_at = ?, billed_minutes = ?, ended_at = ?, end_reason = ? WHERE id = ?")
    .run(r.status, r.last_heartbeat_at, r.billed_minutes, r.ended_at, r.end_reason, r.id)
}

function close(r: Row, at: Date, reason: string): void {
  r.status = "ended"; r.ended_at = at.toISOString(); r.end_reason = reason
}

function settle(c: Db, r: Row, balanceFen: number, now: Date): number {
  if (r.status === "ended") return balanceFen

  const startedAt = new Date(r.started_at)
  const lastHb = new Date(r.last_heartbeat_at)
  const silent = elapsedSeconds(lastHb, now) > HEARTBEAT_TIMEOUT_S
  const until = silent ? lastHb : now

  const plan = planCharge(r.billed_minutes, elapsedSeconds(startedAt, until), balanceFen, r.price_fen_per_min)
  balanceFen = charge(c, r, plan.charge, balanceFen)

  if (plan.shortfall) {
    close(r, new Date(startedAt.getTime() + r.billed_minutes * 60_000), "balance")
  } else if (silent) {
    close(r, lastHb, "heartbeat_timeout")
  }
  persist(c, r)
  return balanceFen
}

// ------------------------------------------------------------------ public operations

export function startInterview(db: Db, userId: number, deviceId: number, defaultPriceFenPerMin = PRICE_FEN_PER_MIN): InterviewView {
  return tx(db, (c) => {
    const u = lockUser(c, userId)
    if (u.status !== "active") throw new ApiError(403, "account_disabled", "账号已停用，请联系管理员")
    const effectivePrice = u.priceFenPerMin ?? defaultPriceFenPerMin
    const now = dbNow(c)

    const open = c.prepare("SELECT * FROM interviews WHERE user_id = ? AND status = 'active'").all(userId) as unknown as Row[]
    let balance = u.balanceFen
    for (const r of open) {
      balance = settle(c, r, balance, now)
      if (r.status !== "ended") throw new ApiError(409, "interview_in_progress", "已有面试正在进行")
    }
    if (balance < effectivePrice) throw new ApiError(402, "insufficient_balance", "余额不足 1 分钟，请联系管理员充值")

    const nowIso = now.toISOString()
    const info = c.prepare(
      `INSERT INTO interviews (user_id, device_id, status, started_at, last_heartbeat_at, price_fen_per_min)
       VALUES (?, ?, 'active', ?, ?, ?)`).run(userId, deviceId, nowIso, nowIso, effectivePrice)
    const r = lockInterview(c, userId, Number(info.lastInsertRowid))
    balance = settle(c, r, balance, now)
    return view(r, balance, now)
  })
}

export function heartbeat(db: Db, userId: number, id: number): InterviewView {
  return tx(db, (c) => {
    const u = lockUser(c, userId)
    const r = lockInterview(c, userId, id)
    const now = dbNow(c)
    const balance = settle(c, r, u.balanceFen, now)
    if (r.status === "active") { r.last_heartbeat_at = now.toISOString(); persist(c, r) }
    return view(r, balance, now)
  })
}

export function endInterview(db: Db, userId: number, id: number, reason = "user"): InterviewView {
  return tx(db, (c) => {
    const u = lockUser(c, userId)
    const r = lockInterview(c, userId, id)
    const now = dbNow(c)
    const balance = settle(c, r, u.balanceFen, now)
    if (r.status === "active") { close(r, now, reason); persist(c, r) }
    return view(r, balance, now)
  })
}

export function entitlement(db: Db, userId: number): { active: boolean; interviewId: number | null } {
  return tx(db, (c) => {
    const u = lockUser(c, userId)
    if (u.status !== "active") return { active: false, interviewId: null }
    const r = c.prepare("SELECT * FROM interviews WHERE user_id = ? AND status = 'active'").get(userId) as Row | undefined
    if (!r) return { active: false, interviewId: null }
    settle(c, r, u.balanceFen, dbNow(c))
    return { active: r.status === "active", interviewId: Number(r.id) }
  })
}

export function sweepStale(db: Db): number {
  const cutoff = new Date(Date.now() - HEARTBEAT_TIMEOUT_S * 1000).toISOString()
  const rows = db.prepare("SELECT id, user_id FROM interviews WHERE status = 'active' AND last_heartbeat_at < ?").all(cutoff) as Array<{ id: number; user_id: number }>
  for (const row of rows) {
    tx(db, (c) => {
      const u = lockUser(c, row.user_id)
      const r = lockInterview(c, row.user_id, row.id)
      settle(c, r, u.balanceFen, dbNow(c))
    })
  }
  return rows.length
}
