import { hash, verify } from "@node-rs/argon2"
import { tx, type Db } from "./db.js"
import { ApiError, endInterview } from "./interviews.js"
import { ACCESS_TTL_S, hashToken, newRefreshToken, REFRESH_TTL_S, signAccess } from "./tokens.js"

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

export async function createUser(db: Db, username: string, password: string, actor: string, priceFenPerMin: number | null = null): Promise<number> {
  if (!USERNAME.test(username)) throw new ApiError(400, "bad_username", "账号只能包含字母、数字、下划线、点和短横线，3–32 位")
  if (password.length < 8) throw new ApiError(400, "weak_password", "密码至少 8 位")
  if (priceFenPerMin !== null && (!Number.isInteger(priceFenPerMin) || priceFenPerMin <= 0 || priceFenPerMin > 100_000)) {
    throw new ApiError(400, "bad_price", "单价无效")
  }
  const passwordHash = await hash(password)
  try {
    return tx(db, (c) => {
      const info = c.prepare("INSERT INTO users (username, password_hash, price_fen_per_min) VALUES (?, ?, ?)").run(username, passwordHash, priceFenPerMin)
      c.prepare("INSERT INTO audit_log (actor, action, target, detail) VALUES (?, 'user.create', ?, ?)").run(actor, String(info.lastInsertRowid), priceFenPerMin === null ? null : JSON.stringify({ price_fen_per_min: priceFenPerMin }))
      return Number(info.lastInsertRowid)
    })
  } catch (err) {
    if ((err as { code?: string }).code === "SQLITE_CONSTRAINT_UNIQUE") throw new ApiError(409, "username_taken", "账号已存在")
    throw err
  }
}

function lockedOut(db: Db, scopes: string[]): boolean {
  const now = new Date().toISOString()
  const placeholders = scopes.map(() => "?").join(",")
  const row = db.prepare(`SELECT 1 FROM login_attempts WHERE scope IN (${placeholders}) AND locked_until > ? LIMIT 1`).get(...scopes, now)
  return !!row
}

function recordFailure(db: Db, scopes: string[]): void {
  const now = new Date()
  const windowStart = new Date(now.getTime() - WINDOW_S * 1000).toISOString()
  const lockUntil = new Date(now.getTime() + LOCK_S * 1000).toISOString()
  const nowIso = now.toISOString()
  for (const scope of scopes) {
    const existing = db.prepare("SELECT failures, window_start FROM login_attempts WHERE scope = ?").get(scope) as { failures: number; window_start: string } | undefined
    if (!existing || existing.window_start < windowStart) {
      db.prepare("INSERT INTO login_attempts (scope, failures, window_start, locked_until) VALUES (?, 1, ?, NULL) ON CONFLICT(scope) DO UPDATE SET failures = 1, window_start = ?, locked_until = NULL")
        .run(scope, nowIso, nowIso)
    } else {
      const failures = existing.failures + 1
      db.prepare("UPDATE login_attempts SET failures = ?, locked_until = ? WHERE scope = ?")
        .run(failures, failures >= MAX_FAILURES ? lockUntil : null, scope)
    }
  }
}

let decoyHash: string | null = null
const decoy = async () => (decoyHash ??= await hash(newRefreshToken()))

export async function login(db: Db, secret: string, username: string, password: string, ip: string, label = ""): Promise<Session> {
  const scopes = [`u:${username.toLowerCase()}`, `ip:${ip}`]
  if (lockedOut(db, scopes)) throw new ApiError(429, "too_many_attempts", "尝试次数过多，请 15 分钟后再试")

  const u = db.prepare("SELECT id, username, password_hash, status FROM users WHERE username = ?").get(username) as { id: number; username: string; password_hash: string; status: string } | undefined
  const ok = u ? await verify(u.password_hash, password) : (await verify(await decoy(), password), false)
  if (!u || !ok) {
    recordFailure(db, scopes)
    throw new ApiError(401, "bad_credentials", "账号或密码错误")
  }
  if (u.status !== "active") throw new ApiError(403, "account_disabled", "账号已停用，请联系管理员")
  db.prepare("DELETE FROM login_attempts WHERE scope = ?").run(scopes[0]!)

  const userId = Number(u.id)
  const open = db.prepare("SELECT id FROM interviews WHERE user_id = ? AND status = 'active'").all(userId) as Array<{ id: number }>
  for (const r of open) endInterview(db, userId, r.id, "logout")

  const refresh = newRefreshToken()
  const now = new Date()
  const expiresAt = new Date(now.getTime() + REFRESH_TTL_S * 1000).toISOString()
  const deviceId = tx(db, (c) => {
    c.prepare("UPDATE devices SET revoked_at = ? WHERE user_id = ? AND revoked_at IS NULL").run(now.toISOString(), userId)
    const info = c.prepare("INSERT INTO devices (user_id, refresh_token_hash, label, refresh_expires_at) VALUES (?, ?, ?, ?)")
      .run(userId, hashToken(refresh), label.slice(0, 64), expiresAt)
    return Number(info.lastInsertRowid)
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

export function refresh(db: Db, secret: string, refreshToken: string): Session {
  return tx(db, (c) => {
    const now = new Date().toISOString()
    const d = c.prepare(
      `SELECT d.id, d.user_id, u.username, u.status FROM devices d JOIN users u ON u.id = d.user_id
       WHERE d.refresh_token_hash = ? AND d.revoked_at IS NULL AND d.refresh_expires_at > ?`)
      .get(hashToken(refreshToken), now) as { id: number; user_id: number; username: string; status: string } | undefined
    if (!d) throw new ApiError(401, "session_expired", "登录已过期，请重新登录")
    if (d.status !== "active") throw new ApiError(403, "account_disabled", "账号已停用，请联系管理员")
    const next = newRefreshToken()
    c.prepare("UPDATE devices SET refresh_token_hash = ?, last_seen_at = ? WHERE id = ?").run(hashToken(next), now, d.id)
    return session(secret, Number(d.user_id), String(d.username), Number(d.id), next)
  })
}

export function logout(db: Db, userId: number, deviceId: number): void {
  const open = db.prepare("SELECT id FROM interviews WHERE user_id = ? AND device_id = ? AND status = 'active'").all(userId, deviceId) as Array<{ id: number }>
  for (const r of open) endInterview(db, userId, r.id, "logout")
  db.prepare("UPDATE devices SET revoked_at = ? WHERE id = ? AND user_id = ?").run(new Date().toISOString(), deviceId, userId)
}

export function deviceActive(db: Db, userId: number, deviceId: number): boolean {
  const row = db.prepare(
    "SELECT 1 FROM devices d JOIN users u ON u.id = d.user_id WHERE d.id = ? AND d.user_id = ? AND d.revoked_at IS NULL AND u.status = 'active'")
    .get(deviceId, userId)
  return !!row
}

export function me(db: Db, userId: number) {
  const u = db.prepare("SELECT id, username, balance_fen, price_fen_per_min FROM users WHERE id = ?").get(userId) as { id: number; username: string; balance_fen: number; price_fen_per_min: number | null } | undefined
  if (!u) throw new ApiError(404, "user_not_found", "账号不存在")
  const open = db.prepare("SELECT id, status FROM interviews WHERE user_id = ? AND status = 'active'").get(userId) as { id: number; status: string } | undefined
  return {
    id: Number(u.id),
    username: String(u.username),
    balanceFen: Number(u.balance_fen),
    priceFenPerMin: u.price_fen_per_min == null ? null : Number(u.price_fen_per_min),
    openInterview: open ? { id: Number(open.id), status: String(open.status) } : null
  }
}

export function setUserPrice(db: Db, userId: number, priceFenPerMin: number | null, actor: string) {
  if (priceFenPerMin !== null && (!Number.isInteger(priceFenPerMin) || priceFenPerMin <= 0 || priceFenPerMin > 100_000)) {
    throw new ApiError(400, "bad_price", "单价无效")
  }
  return tx(db, (c) => {
    const u = c.prepare("SELECT id FROM users WHERE id = ?").get(userId)
    if (!u) throw new ApiError(404, "user_not_found", "账号不存在")
    c.prepare("UPDATE users SET price_fen_per_min = ? WHERE id = ?").run(priceFenPerMin, userId)
    c.prepare("INSERT INTO audit_log (actor, action, target, detail) VALUES (?, 'user.price', ?, ?)")
      .run(actor, String(userId), JSON.stringify({ price_fen_per_min: priceFenPerMin }))
    return { id: userId, priceFenPerMinute: priceFenPerMin }
  })
}

export function topUp(db: Db, userId: number, amountFen: number, idempotencyKey: string, actor: string, note = "") {
  if (!Number.isInteger(amountFen) || amountFen <= 0 || amountFen > 10_000_000) throw new ApiError(400, "bad_amount", "金额无效")
  if (!idempotencyKey || idempotencyKey.length > 64) throw new ApiError(400, "bad_idempotency_key", "缺少幂等键")
  return tx(db, (c) => {
    const dup = c.prepare("SELECT balance_after_fen FROM ledger WHERE user_id = ? AND idempotency_key = ?").get(userId, idempotencyKey) as { balance_after_fen: number } | undefined
    if (dup) return { balanceFen: Number(dup.balance_after_fen), duplicate: true }
    const u = c.prepare("SELECT balance_fen FROM users WHERE id = ?").get(userId) as { balance_fen: number } | undefined
    if (!u) throw new ApiError(404, "user_not_found", "账号不存在")
    const after = Number(u.balance_fen) + amountFen
    c.prepare("UPDATE users SET balance_fen = ? WHERE id = ?").run(after, userId)
    c.prepare("INSERT INTO ledger (user_id, amount_fen, balance_after_fen, kind, idempotency_key, note) VALUES (?, ?, ?, 'topup', ?, ?)")
      .run(userId, amountFen, after, idempotencyKey, note.slice(0, 255))
    c.prepare("INSERT INTO audit_log (actor, action, target, detail) VALUES (?, 'user.topup', ?, ?)")
      .run(actor, String(userId), JSON.stringify({ amount_fen: amountFen, key: idempotencyKey }))
    return { balanceFen: after, duplicate: false }
  })
}
