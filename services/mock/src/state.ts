import { randomBytes } from "node:crypto"
import type { EndReason, Interview, Me, Session } from "../../../packages/contract/src/index.ts"

/**
 * In-memory fake backend. Same rules as services/api (charge minute 1 on start, each started minute
 * after, end when the balance runs out, end after silence), so the client meets realistic behavior.
 * Everything resets when the process restarts.
 *
 * MOCK_SPEED speeds up the clock for billing (e.g. 30 → a "minute" passes every 2 real seconds),
 * so running out of balance can be demoed without waiting.
 */

export const PRICE_FEN_PER_MIN = 10
const HEARTBEAT_TIMEOUT_S = 90
const ACCESS_TTL_S = 15 * 60

export class ApiError extends Error {
  readonly status: number
  readonly code: string
  constructor(status: number, code: string, message: string) { super(message); this.status = status; this.code = code }
}

interface User { id: number; username: string; password: string; balanceFen: number; disabled: boolean }
interface Iv {
  id: number; userId: number; status: "active" | "ended"; startedAt: number; lastHeartbeatAt: number
  billedMinutes: number; endedAt: number | null; endReason: EndReason | null
}

export class MockState {
  private users = new Map<string, User>()
  private access = new Map<string, { userId: number; exp: number }>()
  private refresh = new Map<string, number>()
  private interviews = new Map<number, Iv>()
  private nextIv = 1

  private readonly speed: number
  private readonly realNow: () => number

  constructor(speed = 1, realNow: () => number = () => Date.now()) {
    this.speed = speed
    this.realNow = realNow
    // Fixed demo accounts. Passwords are plain here on purpose: this is a mock.
    this.addUser("demo", "123456", 2000)        // ¥20.00
    this.addUser("low", "123456", 25)           // two and a half minutes: runs out fast
    this.addUser("empty", "123456", 0)          // cannot start
    this.addUser("disabled", "123456", 2000, true)
  }

  /** The billing clock, sped up by MOCK_SPEED. */
  private now(): number {
    return this.realNow() * this.speed
  }

  private addUser(username: string, password: string, balanceFen: number, disabled = false) {
    this.users.set(username, { id: this.users.size + 1, username, password, balanceFen, disabled })
  }

  private byId(id: number): User {
    const u = [...this.users.values()].find((x) => x.id === id)
    if (!u) throw new ApiError(404, "unauthorized", "账号不存在")
    return u
  }

  // ---------------------------------------------------------------- auth

  login(username: string, password: string): Session {
    const u = this.users.get(username.trim())
    if (!u || u.password !== password) throw new ApiError(401, "bad_credentials", "账号或密码错误")
    if (u.disabled) throw new ApiError(403, "account_disabled", "账号已停用，请联系管理员")
    // One device per account: a new sign-in ends an interview left running.
    for (const iv of this.interviews.values()) if (iv.userId === u.id && iv.status === "active") this.close(iv, this.now(), "logout")
    return this.issue(u)
  }

  private issue(u: User): Session {
    const accessToken = "mock_at_" + randomBytes(12).toString("hex")
    const refreshToken = "mock_rt_" + randomBytes(16).toString("hex")
    this.access.set(accessToken, { userId: u.id, exp: this.realNow() + ACCESS_TTL_S * 1000 })
    this.refresh.set(refreshToken, u.id)
    return { accessToken, accessExpiresIn: ACCESS_TTL_S, refreshToken, user: { id: u.id, username: u.username } }
  }

  refreshSession(token: string): Session {
    const userId = this.refresh.get(token)
    if (!userId) throw new ApiError(401, "session_expired", "登录已过期，请重新登录")
    this.refresh.delete(token)                 // rotation: the old one stops working
    return this.issue(this.byId(userId))
  }

  /** User id for a valid access token, or a 401. */
  authenticate(authorization: string | undefined): number {
    const token = authorization?.startsWith("Bearer ") ? authorization.slice(7).trim() : ""
    const a = this.access.get(token)
    if (!a || a.exp < this.realNow()) throw new ApiError(401, "unauthorized", "登录已过期，请重新登录")
    return a.userId
  }

  logout(authorization: string | undefined): void {
    const userId = this.authenticate(authorization)
    for (const iv of this.interviews.values()) if (iv.userId === userId && iv.status === "active") this.close(iv, this.now(), "logout")
    this.access.delete(authorization!.slice(7).trim())
  }

  me(userId: number): Me {
    const u = this.byId(userId)
    const open = [...this.interviews.values()].find((iv) => iv.userId === userId && this.settle(iv).status === "active")
    return {
      id: u.id, username: u.username, balanceFen: u.balanceFen, priceFenPerMinute: PRICE_FEN_PER_MIN,
      minutesLeft: Math.floor(u.balanceFen / PRICE_FEN_PER_MIN),
      openInterview: open ? { id: open.id, status: open.status } : null
    }
  }

  // ---------------------------------------------------------------- interviews

  start(userId: number): Interview {
    const u = this.byId(userId)
    if (u.disabled) throw new ApiError(403, "account_disabled", "账号已停用，请联系管理员")
    for (const iv of this.interviews.values()) {
      if (iv.userId === userId && this.settle(iv).status === "active") throw new ApiError(409, "interview_in_progress", "已有面试正在进行")
    }
    if (u.balanceFen < PRICE_FEN_PER_MIN) throw new ApiError(402, "insufficient_balance", "余额不足 1 分钟，请联系管理员充值")
    const t = this.now()
    const iv: Iv = { id: this.nextIv++, userId, status: "active", startedAt: t, lastHeartbeatAt: t, billedMinutes: 0, endedAt: null, endReason: null }
    this.interviews.set(iv.id, iv)
    this.settle(iv)                            // minute 1
    return this.view(iv)
  }

  heartbeat(userId: number, id: number): Interview {
    const iv = this.own(userId, id)
    this.settle(iv)
    if (iv.status === "active") iv.lastHeartbeatAt = this.now()
    return this.view(iv)
  }

  end(userId: number, id: number): Interview {
    const iv = this.own(userId, id)
    this.settle(iv)
    if (iv.status === "active") this.close(iv, this.now(), "user")
    return this.view(iv)
  }

  /** Relay: may this account call the model right now? */
  activeInterview(userId: number): number | null {
    const iv = [...this.interviews.values()].find((x) => x.userId === userId && this.settle(x).status === "active")
    return iv ? iv.id : null
  }

  private own(userId: number, id: number): Iv {
    const iv = this.interviews.get(id)
    if (!iv || iv.userId !== userId) throw new ApiError(404, "interview_not_found", "面试不存在")
    return iv
  }

  /** Charge every started minute; end on silence or when the money runs out. */
  private settle(iv: Iv): Iv {
    if (iv.status === "ended") return iv
    const u = this.byId(iv.userId)
    const t = this.now()
    const silent = (t - iv.lastHeartbeatAt) / 1000 > HEARTBEAT_TIMEOUT_S * this.speed
    const until = silent ? iv.lastHeartbeatAt : t
    const due = Math.floor((until - iv.startedAt) / 60_000) + 1
    while (iv.billedMinutes < due) {
      if (u.balanceFen < PRICE_FEN_PER_MIN) {
        this.close(iv, iv.startedAt + iv.billedMinutes * 60_000, "balance")
        return iv
      }
      u.balanceFen -= PRICE_FEN_PER_MIN
      iv.billedMinutes++
    }
    if (silent) this.close(iv, iv.lastHeartbeatAt, "heartbeat_timeout")
    return iv
  }

  private close(iv: Iv, at: number, reason: EndReason) {
    iv.status = "ended"; iv.endedAt = at; iv.endReason = reason
  }

  private view(iv: Iv): Interview {
    return {
      id: iv.id, status: iv.status,
      elapsedSeconds: Math.max(0, Math.floor(((iv.endedAt ?? this.now()) - iv.startedAt) / 1000)),
      billedMinutes: iv.billedMinutes, costFen: iv.billedMinutes * PRICE_FEN_PER_MIN,
      balanceFen: this.byId(iv.userId).balanceFen, endReason: iv.endReason
    }
  }

  // ---------------------------------------------------------------- dev controls

  /** POST /mock/topup — stand-in for the admin console. */
  topUp(username: string, amountFen: number): number {
    const u = this.users.get(username)
    if (!u) throw new ApiError(404, "bad_request", "账号不存在")
    if (!Number.isInteger(amountFen) || amountFen <= 0) throw new ApiError(400, "bad_request", "金额无效")
    u.balanceFen += amountFen
    return u.balanceFen
  }
}
