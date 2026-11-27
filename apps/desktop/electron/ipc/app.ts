import { ipcMain, type IpcMainInvokeEvent } from "electron"
import type { InvokeChannel, InvokeMap } from "../../shared/ipc"
import type { AccountService } from "../services/account"
import type { BillingService } from "../services/billing"
import type { InterviewController } from "../services/interview"
import type { MeetingStore } from "../services/meetings"
import { trustedFrame } from "./guard"
import type { AppWindow } from "../windows/AppWindow"

/**
 * IPC for interview-agent's own window: account, interview, history, device check.
 * Only the app window may call these.
 */

interface Deps {
  appWindow: AppWindow
  account: AccountService
  billing: BillingService
  interview: InterviewController
  meetings: MeetingStore
  apiUrl: string
}

type Handler<K extends InvokeChannel> = (event: IpcMainInvokeEvent, ...args: Parameters<InvokeMap[K]>) => ReturnType<InvokeMap[K]> | Promise<ReturnType<InvokeMap[K]>>

export function registerAppIpc({ appWindow, account, billing, interview, meetings, apiUrl }: Deps): void {
  const handle = <K extends InvokeChannel>(channel: K, fn: Handler<K>) => {
    ipcMain.handle(channel, async (event, ...args) => {
      try {
        if (!trustedFrame(appWindow.owns(event.sender), event.senderFrame, event.sender.mainFrame)) throw new Error("Untrusted IPC sender")
        return await fn(event, ...(args as Parameters<InvokeMap[K]>))
      } catch (err) {
        // The message reaches the user as is (api messages are already worded for them).
        const message = err instanceof Error ? err.message : String(err)
        console.error(`[ipc] ${channel}: ${message}`)
        throw new Error(message)
      }
    })
  }

  handle("account:state", () => account.get())
  handle("account:login", (_e, input) => {
    if (!input || typeof input.username !== "string" || typeof input.password !== "string") throw new Error("请输入账号和密码")
    return account.login(input.username.slice(0, 32), input.password.slice(0, 128))
  })
  handle("account:logout", async () => {
    await interview.abort()
    return account.logout()
  })
  handle("account:refresh", async () => {
    await account.refreshMe()
    return account.get()
  })

  handle("interview:state", () => interview.view())
  handle("interview:start", (_e, setup) => {
    const clean = (v: unknown, max: number) => (typeof v === "string" ? v.trim().slice(0, max) : "")
    const s = { role: clean(setup?.role, 40), jd: clean(setup?.jd, 8000), resume: clean(setup?.resume, 12000) }
    if (!s.role || !s.jd || !s.resume) throw new Error("请填写岗位、职位描述和简历")
    return interview.start(s)
  })
  handle("interview:end", () => interview.end())

  handle("meetings:list", () => meetings.list())
  handle("meetings:delete", (_e, id) => typeof id === "string" && meetings.delete(id))

  handle("health:check", async () => {
    const t0 = Date.now()
    try {
      const res = await fetch(`${apiUrl}/v1/health`, { signal: AbortSignal.timeout(5000) })
      if (!res.ok) return { ok: false, latencyMs: null, error: `服务异常（${res.status}）` }
      return { ok: true, latencyMs: Date.now() - t0, error: null }
    } catch {
      return { ok: false, latencyMs: null, error: "无法连接服务，请检查网络" }
    }
  })

  handle("app:compact", (_e, on) => appWindow.setCompact(Boolean(on)))

  account.on("state", (s) => appWindow.send("account:state", s))
  billing.on("state", (s) => appWindow.send("billing:state", s))
  interview.on("state", (v) => appWindow.send("interview:state", v))
  meetings.on("changed", () => appWindow.send("meetings:changed", undefined))
}
