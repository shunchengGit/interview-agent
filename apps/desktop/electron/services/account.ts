import { EventEmitter } from "node:events"
import fs from "node:fs"
import type { ApiErrorBody, Me, Session } from "../../../../packages/contract/src/index"
import type { AccountState } from "../../shared/account"
import type { SecretBox } from "./ownKey"

/**
 * Sign-in and the account's balance. Talks to services/api (or services/mock in development).
 *
 * Tokens stay in the main process. The refresh token is sealed with the OS keychain (SecretBox) and
 * written to disk so the user stays signed in across restarts; the access token lives only in memory.
 *
 * Events: "state" (AccountState)
 */

export const DEFAULT_API_URL = "http://127.0.0.1:8787"

export class ApiRequestError extends Error {
  readonly status: number
  readonly code: string
  constructor(status: number, code: string, message: string) { super(message); this.status = status; this.code = code }
}

interface Deps {
  apiUrl: string
  /** Where the sealed refresh token is kept. */
  file: string
  box: SecretBox
  fetch?: typeof fetch
  deviceLabel?: string
}

const NETWORK_ERROR = "无法连接服务，请检查网络后重试"

export class AccountService extends EventEmitter {
  private session: Session | null = null
  private accessExpiresAt = 0
  private refreshing: Promise<void> | null = null
  private state: AccountState = { status: "signed-out", username: null, balanceFen: null, minutesLeft: null, priceFenPerMinute: 10, error: null }

  constructor(private readonly deps: Deps) { super() }

  get(): AccountState { return { ...this.state } }
  apiUrl(): string { return this.deps.apiUrl }

  /** On launch: sign back in with the saved refresh token, if there is one. */
  async restore(): Promise<AccountState> {
    const saved = this.readRefresh()
    if (!saved) return this.get()
    this.set({ status: "signing-in", error: null })
    try {
      await this.useRefresh(saved)
      await this.refreshMe()
    } catch (err) {
      // An expired or revoked token means signed out; a network error keeps the token for the next launch.
      if (err instanceof ApiRequestError && err.status === 401) this.clearRefresh()
      this.session = null
      this.set({ status: "signed-out", username: null, balanceFen: null, minutesLeft: null, error: err instanceof ApiRequestError && err.status !== 401 ? err.message : null })
    }
    return this.get()
  }

  async login(username: string, password: string): Promise<AccountState> {
    this.set({ status: "signing-in", error: null })
    try {
      const s = await this.request<Session>("POST", "/v1/auth/login", { body: { username: username.trim(), password, device: this.deps.deviceLabel ?? "" } })
      this.adopt(s)
      await this.refreshMe()
    } catch (err) {
      this.session = null
      this.set({ status: "signed-out", error: describe(err) })
    }
    return this.get()
  }

  async logout(): Promise<AccountState> {
    try { if (this.session) await this.authed("POST", "/v1/auth/logout") } catch { /* signing out locally anyway */ }
    this.session = null
    this.clearRefresh()
    this.set({ status: "signed-out", username: null, balanceFen: null, minutesLeft: null, error: null })
    return this.get()
  }

  async refreshMe(): Promise<Me> {
    const me = await this.authed<Me>("GET", "/v1/me")
    this.set({ status: "signed-in", username: me.username, balanceFen: me.balanceFen, minutesLeft: me.minutesLeft, priceFenPerMinute: me.priceFenPerMinute, error: null })
    return me
  }

  /** Update the shown balance from a billing response without another round trip. */
  noteBalance(balanceFen: number): void {
    this.set({ balanceFen, minutesLeft: Math.floor(balanceFen / this.state.priceFenPerMinute) })
  }

  /** A valid access token, refreshed first when it is about to expire. For relay requests. */
  async accessToken(): Promise<string> {
    if (!this.session) throw new ApiRequestError(401, "unauthorized", "请先登录")
    if (Date.now() > this.accessExpiresAt - 60_000) await this.refreshNow()
    return this.session!.accessToken
  }

  /** An authenticated api call. A 401 refreshes once and retries; a second 401 signs out. */
  async authed<T>(method: string, path: string, body?: unknown): Promise<T> {
    const token = await this.accessToken()
    try {
      return await this.request<T>(method, path, { token, body })
    } catch (err) {
      if (!(err instanceof ApiRequestError) || err.status !== 401) throw err
      await this.refreshNow()
      try {
        return await this.request<T>(method, path, { token: this.session!.accessToken, body })
      } catch (again) {
        if (again instanceof ApiRequestError && again.status === 401) await this.expire()
        throw again
      }
    }
  }

  private async refreshNow(): Promise<void> {
    if (!this.session) throw new ApiRequestError(401, "unauthorized", "请先登录")
    // Concurrent callers share one refresh: refresh tokens rotate, so a second request would fail.
    this.refreshing ??= this.useRefresh(this.session.refreshToken).catch(async (err) => {
      if (err instanceof ApiRequestError && err.status === 401) await this.expire()
      throw err
    }).finally(() => { this.refreshing = null })
    await this.refreshing
  }

  private async useRefresh(refreshToken: string): Promise<void> {
    this.adopt(await this.request<Session>("POST", "/v1/auth/refresh", { body: { refreshToken } }))
  }

  private adopt(s: Session) {
    this.session = s
    this.accessExpiresAt = Date.now() + s.accessExpiresIn * 1000
    this.writeRefresh(s.refreshToken)
  }

  private async expire() {
    this.session = null
    this.clearRefresh()
    this.set({ status: "signed-out", username: null, balanceFen: null, minutesLeft: null, error: "登录已过期，请重新登录" })
  }

  private async request<T>(method: string, path: string, opts: { token?: string; body?: unknown } = {}): Promise<T> {
    const f = this.deps.fetch ?? fetch
    let res: Response
    try {
      res = await f(this.deps.apiUrl + path, {
        method,
        headers: { "content-type": "application/json", ...(opts.token ? { authorization: `Bearer ${opts.token}` } : {}) },
        body: opts.body === undefined ? undefined : JSON.stringify(opts.body),
        signal: AbortSignal.timeout(10_000)
      })
    } catch {
      throw new ApiRequestError(0, "network", NETWORK_ERROR)
    }
    const text = await res.text()
    const json = text ? safeJson(text) : {}
    if (!res.ok) {
      const e = (json as ApiErrorBody | null)?.error
      throw new ApiRequestError(res.status, e?.code ?? "internal", e?.message ?? "服务暂时不可用")
    }
    return json as T
  }

  // ---------------------------------------------------------------- refresh token on disk, sealed

  private readRefresh(): string | null {
    try {
      const stored = fs.readFileSync(this.deps.file, "utf8").trim()
      return stored ? this.deps.box.decrypt(stored) : null
    } catch { return null }
  }
  private writeRefresh(token: string) {
    try {
      fs.writeFileSync(this.deps.file, this.deps.box.encrypt(token), { mode: 0o600 })
    } catch (err) {
      // Keychain unavailable: stay signed in for this run only.
      console.warn("[account] could not save the sign-in:", (err as Error).message)
    }
  }
  private clearRefresh() { try { fs.rmSync(this.deps.file, { force: true }) } catch {} }

  private set(patch: Partial<AccountState>) {
    this.state = { ...this.state, ...patch }
    this.emit("state", this.get())
  }
}

function safeJson(s: string): unknown { try { return JSON.parse(s) } catch { return null } }
export function describe(err: unknown): string {
  return err instanceof ApiRequestError ? err.message : NETWORK_ERROR
}
