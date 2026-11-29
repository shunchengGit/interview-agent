import { EventEmitter } from "node:events"
import { HEARTBEAT_INTERVAL_S, type Interview } from "../../../../packages/contract/src/index"
import { NO_BILLING, type BillingState } from "../../shared/account"
import { ApiRequestError, type AccountService } from "./account"

/**
 * The billed side of an interview: start (charges minute 1), a heartbeat every 30 s, end.
 * The server's clock decides; this only reports what it says. When a heartbeat comes back ended
 * (balance ran out, or the server stopped hearing from us), "ended" fires and the caller stops recording.
 *
 * Events: "state" (BillingState), "ended" (BillingState)
 */

const NOTICES: Record<string, string> = {
  balance: "余额已用完，面试已结束。请联系管理员充值后再开始。",
  heartbeat_timeout: "与服务器的连接中断，面试已结束。",
  logout: "账号在其他设备登录，面试已结束。",
  admin: "面试已被管理员结束。"
}

export class BillingService extends EventEmitter {
  private state: BillingState = { ...NO_BILLING }
  private timer: NodeJS.Timeout | null = null
  /** Local clock anchor for the running interview: when the last server number arrived, and when it started. */
  private markedAt = 0
  private startedAt: number | null = null

  constructor(private readonly account: AccountService, private readonly intervalMs = HEARTBEAT_INTERVAL_S * 1000) { super() }

  get(): BillingState { return { ...this.state } }

  /**
   * Start billing. When the server still has an interview open for this account (the app was quit mid-interview,
   * or a crash), it is ended first: nothing was recorded here, so that interview is charged up to the minute it
   * stopped hearing from us, and the new one starts clean.
   */
  async start(): Promise<BillingState> {
    if (this.state.status === "active") return this.get()
    let iv: Interview
    try {
      iv = await this.account.authed<Interview>("POST", "/v1/interviews")
    } catch (err) {
      if (!(err instanceof ApiRequestError) || err.code !== "interview_in_progress") throw err
      await this.closeStale()
      iv = await this.account.authed<Interview>("POST", "/v1/interviews")
    }
    this.apply(iv)
    this.timer = setInterval(() => void this.beat(), this.intervalMs)
    return this.get()
  }

  /** End whatever the server still counts as open for this account. */
  async closeStale(): Promise<void> {
    const open = (await this.account.refreshMe()).openInterview
    if (!open || open.status !== "active") return
    try { await this.account.authed("POST", `/v1/interviews/${open.id}/end`) }
    catch (err) { console.warn("[billing] could not end the stale interview:", (err as Error).message) }
  }

  /** Stop billing. Safe to call when nothing is running. */
  async end(): Promise<BillingState> {
    this.stopTimer()
    const id = this.state.interviewId
    if (this.state.status === "active" && id != null) {
      try { this.apply(await this.account.authed<Interview>("POST", `/v1/interviews/${id}/end`)) }
      catch (err) {
        // The server ends it on its own after 90 s without a heartbeat; nothing more is charged meanwhile
        // beyond the minute in progress.
        console.warn("[billing] end failed:", (err as Error).message)
        this.set({ status: "ended", endReason: "user" })
      }
    }
    return this.get()
  }

  /** Back to idle for the next interview. */
  reset(): void {
    this.stopTimer()
    this.set({ ...NO_BILLING })
  }

  /** Seconds since billing started, counted locally between heartbeats (the server's number is up to 30 s old). */
  liveElapsedSeconds(): number {
    if (this.state.status !== "active" || !this.startedAt) return this.state.elapsedSeconds
    return this.state.elapsedSeconds + Math.floor((Date.now() - this.markedAt) / 1000)
  }

  private async beat(): Promise<void> {
    const id = this.state.interviewId
    if (this.state.status !== "active" || id == null) return
    try {
      const iv = await this.account.authed<Interview>("POST", `/v1/interviews/${id}/heartbeat`)
      this.apply(iv)
      console.info("[billing] heartbeat", { id, elapsed: iv.elapsedSeconds, billed: iv.billedMinutes, cost: iv.costFen, balance: iv.balanceFen })
    } catch (err) {
      // A missed heartbeat is retried on the next tick; the server allows 90 s of silence.
      if (err instanceof ApiRequestError && (err.status === 401 || err.status === 404)) this.serverEnded("heartbeat_timeout")
      else console.warn("[billing] heartbeat failed:", (err as Error).message)
    }
  }

  private apply(iv: Interview) {
    const wasActive = this.state.status === "active"
    this.state = {
      ...this.state,
      status: iv.status, interviewId: iv.id, elapsedSeconds: iv.elapsedSeconds, billedMinutes: iv.billedMinutes,
      costFen: iv.costFen, balanceFen: iv.balanceFen, endReason: iv.endReason
    }
    // Anchor the local clock to the server's number at the moment it arrived.
    if (iv.status === "active") {
      this.markedAt = Date.now()
      this.startedAt ??= this.markedAt - iv.elapsedSeconds * 1000
    } else {
      this.startedAt = null
    }
    this.emit("state", this.get())
    this.account.noteBalance(iv.balanceFen)
    if (wasActive && iv.status === "ended" && iv.endReason !== "user") this.serverEnded(iv.endReason ?? "admin")
  }

  private serverEnded(reason: string) {
    this.stopTimer()
    this.set({ status: "ended", endReason: reason, notice: NOTICES[reason] ?? "面试已结束。" })
    this.emit("ended", this.get())
  }

  private stopTimer() { if (this.timer) { clearInterval(this.timer); this.timer = null } }
  private set(patch: Partial<BillingState>) {
    this.state = { ...this.state, ...patch }
    this.emit("state", this.get())
  }
}
