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

  constructor(private readonly account: AccountService, private readonly intervalMs = HEARTBEAT_INTERVAL_S * 1000) { super() }

  get(): BillingState { return { ...this.state } }

  async start(): Promise<BillingState> {
    if (this.state.status === "active") return this.get()
    const iv = await this.account.authed<Interview>("POST", "/v1/interviews")
    this.apply(iv)
    this.timer = setInterval(() => void this.beat(), this.intervalMs)
    return this.get()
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

  private async beat(): Promise<void> {
    const id = this.state.interviewId
    if (this.state.status !== "active" || id == null) return
    try {
      this.apply(await this.account.authed<Interview>("POST", `/v1/interviews/${id}/heartbeat`))
    } catch (err) {
      // A missed heartbeat is retried on the next tick; the server allows 90 s of silence.
      if (err instanceof ApiRequestError && (err.status === 401 || err.status === 404)) this.serverEnded("heartbeat_timeout")
      else console.warn("[billing] heartbeat failed:", (err as Error).message)
    }
  }

  private apply(iv: Interview) {
    const wasActive = this.state.status === "active"
    this.set({
      status: iv.status, interviewId: iv.id, elapsedSeconds: iv.elapsedSeconds, billedMinutes: iv.billedMinutes,
      costFen: iv.costFen, balanceFen: iv.balanceFen, endReason: iv.endReason
    })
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
