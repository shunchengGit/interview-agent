import { hash, verify } from "@node-rs/argon2"
import type { RowDataPacket, ResultSetHeader } from "mysql2/promise"
import { dbNow, tx, type Db } from "./db.js"
import { ApiError, endInterview } from "./interviews.js"
import { ACCESS_TTL_S, hashToken, newRefreshToken, REFRESH_TTL_S, signAccess } from "./tokens.js"

// Brute-force limits: per username and per IP, 5 failures in 15 minutes locks for 15 minutes.
const MAX_FAILURES = 5
const WINDOW_S = 15 * 60
const LOCK_S = 15 * 60

export interface Session {
  accessToken: string
  accessExpiresIn: number
  refreshToken: string
  user: { id: number; username: string }
}

const USERNAME = /^[A-Za-z0-9_.-]{3,32}$/

export async function createUser(db: Db, username: string, password: string, actor: string): Promise<number> {
  if (!USERNAME.test(username)) throw new ApiError(400, "bad_username", "账号只能包含字母、数字、下划线、点和短横线，3–32 位")
  if (password.length < 8) throw new ApiError(400, "weak_password", "密码至少 8 位")
  const passwordHash = await hash(password)
  try {
    return await tx(db, async (c) => {
      const [res] = await c.query<ResultSetHeader>("INSERT INTO users (username, password_hash) VALUES (?, ?)", [username, passwordHash])
      await c.query("INSERT INTO audit_log (actor, action, target) VALUES (?, 'user.create', ?)", [actor, String(res.insertId)])
      return res.insertId
    })
  } catch (err) {
    if ((err as { code?: string }).code === "ER_DUP_ENTRY") throw new ApiError(409, "username_taken", "账号已存在")
    throw err
  }
}

async function lockedOut(db: Db, scopes: string[]): Promise<boolean> {
  const [rows] = await db.query<RowDataPacket[]>(
    "SELECT 1 FROM login_attempts WHERE scope IN (?) AND locked_until > UTC_TIMESTAMP(3) LIMIT 1", [scopes])
  return rows.length > 0
}

async function recordFailure(db: Db, scopes: string[]): Promise<void> {
  for (const scope of scopes) {
    await db.query(
      `INSERT INTO login_attempts (scope, failures, window_start) VALUES (?, 1, UTC_TIMESTAMP(3))
       ON DUPLICATE KEY UPDATE
         failures = IF(window_start < UTC_TIMESTAMP(3) - INTERVAL ? SECOND, 1, failures + 1),
         window_start = IF(window_start < UTC_TIMESTAMP(3) - INTERVAL ? SECOND, UTC_TIMESTAMP(3), window_start),
         locked_until = IF(IF(window_start < UTC_TIMESTAMP(3) - INTERVAL ? SECOND, 1, failures + 1) >= ?,
                           UTC_TIMESTAMP(3) + INTERVAL ? SECOND, locked_until)`,
      [scope, WINDOW_S, WINDOW_S, WINDOW_S, MAX_FAILURES, LOCK_S])
  }
}

// A real argon2 hash of a random password, verified when the user doesn't exist, so the response time
// doesn't reveal which usernames exist.
let decoyHash: Promise<string> | null = null
const decoy = () => (decoyHash ??= hash(newRefreshToken()))

/**
 * Username + password → a new device session. One device per account: signing in revokes the others
 * and ends an interview still open on them.
 */
export async function login(db: Db, secret: string, username: string, password: string, ip: string, label = ""): Promise<Session> {
  const scopes = [`u:${username.toLowerCase()}`, `ip:${ip}`]
  if (await lockedOut(db, scopes)) throw new ApiError(429, "too_many_attempts", "尝试次数过多，请 15 分钟后再试")

  const [rows] = await db.query<RowDataPacket[]>("SELECT id, username, password_hash, status FROM users WHERE username = ?", [username])
  const u = rows[0]
  const ok = u ? await verify(String(u.password_hash), password) : (await verify(await decoy(), password), false)
  if (!u || !ok) {
    await recordFailure(db, scopes)
    throw new ApiError(401, "bad_credentials", "账号或密码错误")
  }
  if (u.status !== "active") throw new ApiError(403, "account_disabled", "账号已停用，请联系管理员")
  await db.query("DELETE FROM login_attempts WHERE scope = ?", [scopes[0]])

  const userId = Number(u.id)
  const [open] = await db.query<RowDataPacket[]>("SELECT id FROM interviews WHERE user_id = ? AND status <> 'ended'", [userId])
  for (const r of open) await endInterview(db, userId, Number(r.id), "logout")

  const refresh = newRefreshToken()
  const deviceId = await tx(db, async (c) => {
    await c.query("UPDATE devices SET revoked_at = UTC_TIMESTAMP(3) WHERE user_id = ? AND revoked_at IS NULL", [userId])
    const [res] = await c.query<ResultSetHeader>(
      "INSERT INTO devices (user_id, refresh_token_hash, label, refresh_expires_at) VALUES (?, ?, ?, UTC_TIMESTAMP(3) + INTERVAL ? SECOND)",
      [userId, hashToken(refresh), label.slice(0, 64), REFRESH_TTL_S])
    return res.insertId
  })
  return session(secret, userId, String(u.username), deviceId, refresh)
}

function session(secret: string, userId: number, username: string, deviceId: number, refresh: string): Session {
  return {
    accessToken: signAccess({ sub: userId, dev: deviceId, exp: Math.floor(Date.now() / 1000) + ACCESS_TTL_S }, secret),
    accessExpiresIn: ACCESS_TTL_S,
    refreshToken: refresh,
    user: { id: userId, username }
  }
}

/** Trade a refresh token for a new pair. The old refresh token stops working (rotation). */
export async function refresh(db: Db, secret: string, refreshToken: string): Promise<Session> {
  return tx(db, async (c) => {
    const [rows] = await c.query<RowDataPacket[]>(
      `SELECT d.id, d.user_id, u.username, u.status FROM devices d JOIN users u ON u.id = d.user_id
       WHERE d.refresh_token_hash = ? AND d.revoked_at IS NULL AND d.refresh_expires_at > UTC_TIMESTAMP(3) FOR UPDATE`,
      [hashToken(refreshToken)])
    const d = rows[0]
    if (!d) throw new ApiError(401, "session_expired", "登录已过期，请重新登录")
    if (d.status !== "active") throw new ApiError(403, "account_disabled", "账号已停用，请联系管理员")
    const next = newRefreshToken()
    await c.query("UPDATE devices SET refresh_token_hash = ?, last_seen_at = UTC_TIMESTAMP(3) WHERE id = ?", [hashToken(next), d.id])
    return session(secret, Number(d.user_id), String(d.username), Number(d.id), next)
  })
}

export async function logout(db: Db, userId: number, deviceId: number): Promise<void> {
  const [open] = await db.query<RowDataPacket[]>("SELECT id FROM interviews WHERE user_id = ? AND device_id = ? AND status <> 'ended'", [userId, deviceId])
  for (const r of open) await endInterview(db, userId, Number(r.id), "logout")
  await db.query("UPDATE devices SET revoked_at = UTC_TIMESTAMP(3) WHERE id = ? AND user_id = ?", [deviceId, userId])
}

/** An access token is only valid while its device has not been revoked (signed out or replaced). */
export async function deviceActive(db: Db, userId: number, deviceId: number): Promise<boolean> {
  const [rows] = await db.query<RowDataPacket[]>(
    "SELECT 1 FROM devices d JOIN users u ON u.id = d.user_id WHERE d.id = ? AND d.user_id = ? AND d.revoked_at IS NULL AND u.status = 'active'",
    [deviceId, userId])
  return rows.length > 0
}

export async function me(db: Db, userId: number) {
  const [rows] = await db.query<RowDataPacket[]>("SELECT id, username, balance_fen FROM users WHERE id = ?", [userId])
  const u = rows[0]
  if (!u) throw new ApiError(404, "user_not_found", "账号不存在")
  const [open] = await db.query<RowDataPacket[]>("SELECT id, status FROM interviews WHERE user_id = ? AND status <> 'ended'", [userId])
  return { id: Number(u.id), username: String(u.username), balanceFen: Number(u.balance_fen), openInterview: open[0] ? { id: Number(open[0].id), status: String(open[0].status) } : null }
}

/** Admin top-up. `idempotencyKey` makes a retried or double-clicked request apply once. */
export async function topUp(db: Db, userId: number, amountFen: number, idempotencyKey: string, actor: string, note = "") {
  if (!Number.isInteger(amountFen) || amountFen <= 0 || amountFen > 10_000_000) throw new ApiError(400, "bad_amount", "金额无效")
  if (!idempotencyKey || idempotencyKey.length > 64) throw new ApiError(400, "bad_idempotency_key", "缺少幂等键")
  return tx(db, async (c) => {
    const [dup] = await c.query<RowDataPacket[]>("SELECT balance_after_fen FROM ledger WHERE user_id = ? AND idempotency_key = ?", [userId, idempotencyKey])
    if (dup[0]) return { balanceFen: Number(dup[0].balance_after_fen), duplicate: true }
    const [rows] = await c.query<RowDataPacket[]>("SELECT balance_fen FROM users WHERE id = ? FOR UPDATE", [userId])
    if (!rows[0]) throw new ApiError(404, "user_not_found", "账号不存在")
    const after = Number(rows[0].balance_fen) + amountFen
    await c.query("UPDATE users SET balance_fen = ? WHERE id = ?", [after, userId])
    await c.query(
      "INSERT INTO ledger (user_id, amount_fen, balance_after_fen, kind, idempotency_key, note) VALUES (?, ?, ?, 'topup', ?, ?)",
      [userId, amountFen, after, idempotencyKey, note.slice(0, 255)])
    await c.query("INSERT INTO audit_log (actor, action, target, detail) VALUES (?, 'user.topup', ?, JSON_OBJECT('amount_fen', ?, 'key', ?))",
      [actor, String(userId), amountFen, idempotencyKey])
    return { balanceFen: after, duplicate: false }
  })
}

export { dbNow }
