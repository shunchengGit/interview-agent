import { app, ipcMain, shell, systemPreferences, type IpcMainInvokeEvent } from "electron"
import type { InvokeChannel, InvokeMap } from "../../shared/ipc"
import type { ChatService } from "../services/chat"
import type { Logger } from "../services/logger"
import type { MeetingStore } from "../services/meetings"
import type { RecordingSession } from "../services/session"
import type { SettingsStore } from "../services/settings"
import type { AsrModel } from "../services/asrModel"
import type { RefineModels } from "../services/refine"
import type { LanServer } from "../services/lanServer"
import type { InterviewController } from "../services/interview"
import { rendererSettingsPatch, trustedFrame } from "./guard"
import type { AppWindow } from "../windows/AppWindow"

export interface IpcDeps {
  settings: SettingsStore
  session: RecordingSession
  chat: ChatService
  meetings: MeetingStore
  logger: Logger
  appWindow: AppWindow
  asrModel: AsrModel
  refineModels: RefineModels
  lanServer: LanServer
  interview: InterviewController
}

type Handler<K extends InvokeChannel> = (
  event: IpcMainInvokeEvent,
  ...args: Parameters<InvokeMap[K]>
) => ReturnType<InvokeMap[K]> | Promise<ReturnType<InvokeMap[K]>>

/** Typed `ipcMain.handle`. Only the app window may call. */
function registerHandler<K extends InvokeChannel>(channel: K, fn: Handler<K>, appWindow: AppWindow): void {
  ipcMain.handle(channel, async (event, ...args) => {
    try {
      if (!trustedFrame(appWindow.owns(event.sender), event.senderFrame, event.sender.mainFrame)) {
        throw new Error("Untrusted IPC sender")
      }
      return await fn(event, ...(args as Parameters<InvokeMap[K]>))
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err)
      if (channel !== "session:audio") console.error(`[ipc] ${channel}: ${message}`)
      throw new Error(message)
    }
  })
}

export function registerIpc(deps: IpcDeps): void {
  const { settings, session, chat, meetings, logger, appWindow, asrModel, refineModels, lanServer, interview } = deps
  const handle = <K extends InvokeChannel>(channel: K, fn: Handler<K>) => registerHandler(channel, fn, appWindow)
  /** Broadcast to the app window. */
  const send = <K extends import("../../shared/ipc").EventChannel>(channel: K, payload: import("../../shared/ipc").EventMap[K]) => appWindow.send(channel, payload)

  // Settings
  handle("settings:get", () => settings.view())
  handle("settings:update", (_e, patch) => {
    settings.update(rendererSettingsPatch(patch))
    return settings.view()
  })

  // The on-device speech engine, for the device check: the model files are large and downloaded once,
  // so the check reports whether they are here instead of assuming.
  handle("asr:status", () => ({
    main: asrModel.isReady() ? ("ready" as const) : ("missing" as const),
    mainProgress: asrModel.progress,
    refine: refineModels.statusFor(settings.get().audioLanguage)
  }))

  // Screen recording permission (macOS): needed for screenshot answers.
  handle("screen:status", async () => {
    if (process.platform !== "darwin") return "granted" as const
    const status = systemPreferences.getMediaAccessStatus("screen")
    if (status === "granted") return "granted" as const
    if (status === "denied" || status === "restricted") return "denied" as const
    return "not-determined" as const
  })

  // Request screen recording permission: the renderer calls getDisplayMedia which triggers
  // the system screen-picker dialog. Granting it adds the app to the Screen Recording list.
  handle("screen:request", async () => {
    if (process.platform !== "darwin") return "granted" as const
    const status = systemPreferences.getMediaAccessStatus("screen")
    if (status === "granted") return "granted" as const
    if (status === "denied" || status === "restricted") return "denied" as const
    // The renderer will call getDisplayMedia; we just return the current status.
    // The actual permission grant happens when the user interacts with the system picker.
    return "not-determined" as const
  })

  // Open System Settings directly to the screen recording privacy pane (fallback).
  handle("screen:open-settings", () => {
    if (process.platform === "darwin") {
      shell.openExternal("x-apple.systempreferences:com.apple.preference.security?Privacy_ScreenCapture")
    }
  })

  // LAN sharing: start/stop the HTTP server for phone/tablet access.
  handle("lan:start", () => lanServer.start({
    onCommand: async (cmd, payload) => {
      if (cmd === "end") {
        await interview.end().catch(() => {})
        return { ok: true }
      }
      if (cmd === "toggle-window") {
        appWindow.toggle()
        lanServer.pushState()
        return { ok: true }
      }
      if (cmd === "screenshot") {
        if (session.state().status !== "recording") return { ok: false, status: 409, error: "当前未在录音，无法截图" }
        if (chat.isBusy) return { ok: false, status: 409, error: "AI 正在生成回答，请稍候" }
        void chat.screenshot().catch(() => {})
        return { ok: true }
      }
      if (cmd === "answer-last") {
        if (session.state().status !== "recording") return { ok: false, status: 409, error: "当前未在录音" }
        if (chat.isBusy) return { ok: false, status: 409, error: "AI 正在生成回答，请稍候" }
        if (!session.getLastUtterance()) return { ok: false, status: 409, error: "暂无可回答的语音内容" }
        void chat.answerLast().catch(() => {})
        return { ok: true }
      }
      if (cmd === "ask") {
        const text = payload?.text?.trim()
        if (!text) return { ok: false, status: 400, error: "请输入追问内容" }
        if (chat.isBusy) return { ok: false, status: 409, error: "AI 正在生成回答，请稍候" }
        void chat.send(text).catch(() => {})
        return { ok: true }
      }
      return { ok: false, status: 400, error: "未知指令" }
    },
    getView: () => interview.view(),
    getHistory: () => chat.getHistory(),
    getSegments: () => session.transcriptSegments(),
    isWindowVisible: () => appWindow.isVisible(),
    isBusy: () => chat.isBusy
  }))
  handle("lan:stop", () => lanServer.stop())
  handle("lan:url", () => lanServer.url())
  handle("lan:urls", () => lanServer.urls())

  // App
  handle("app:quit", () => app.quit())
  handle("app:open-logs", () => shell.showItemInFolder(logger.file))
  handle("app:log", (_e, entry) => logger[entry.level]?.(`ui:${entry.scope}`, entry.message, entry.data))

  // Recording session
  handle("session:state", () => session.state())
  handle("session:start", () => session.start())
  handle("session:pause", () => session.pause())
  handle("session:resume", () => session.resume())
  handle("session:finish", () => session.finish())
  handle("session:cancel", () => session.cancel())
  handle("session:audio", (_e, pcm16) => session.sendAudio(pcm16))
  handle("session:transcript", () => session.transcriptText())
  handle("session:segments", () => session.transcriptSegments())
  handle("session:last-utterance", () => session.getLastUtterance())

  // Chat
  handle("chat:history", () => chat.getHistory())
  handle("chat:send", (_e, text) => { void chat.send(text) })
  handle("chat:answer-last", () => chat.answerLast())
  handle("chat:clear", () => chat.clear())
  handle("chat:screenshot", (_e, prompt) => chat.screenshot(prompt))

  // Push events to the app window.
  session.on("state", (state) => send("session:state", state))
  session.on("transcript", (event) => send("session:transcript", event))
  session.on("utterance", (utterance) => {
    send("session:utterance", utterance)
    void chat.autoAnswer(utterance)
  })
  chat.on("message", (message) => send("chat:message", message))
  chat.on("chunk", (chunk) => send("chat:chunk", chunk))
  chat.on("busy", (busy) => send("chat:busy", busy))
  chat.on("cleared", () => send("chat:cleared", undefined))
  meetings.on("changed", () => send("meetings:changed", undefined))
  meetings.on("changed-quiet", () => send("meetings:changed", undefined))
  settings.onChange(() => {
    send("settings:changed", settings.view())
    send("session:state", session.state())
  })
  settings.on("conflicts", () => send("settings:changed", settings.view()))
}
