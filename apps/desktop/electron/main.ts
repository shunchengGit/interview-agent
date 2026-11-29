import { app, desktopCapturer, Menu, session as electronSession, shell } from "electron"
import fs from "node:fs"
import path from "node:path"
import { registerIpc } from "./ipc"
import { Logger, type LogLevel } from "./services/logger"
import { captureScreen } from "./services/capture"
import { ChatService } from "./services/chat"
import { Llm } from "./services/llm"
import { MeetingStore } from "./services/meetings"
import { RecordingSession } from "./services/session"
import { AsrModel } from "./services/asrModel"
import { RefineModels } from "./services/refine"
import { SettingsStore } from "./services/settings"
import { setLocale } from "../shared/i18n"
import { keychainBox } from "./services/secretBox"
import { ShortcutManager } from "./shortcuts"
import { MenuBar } from "./menuBar"
import { AppWindow } from "./windows/AppWindow"
import { AccountService, DEFAULT_API_URL } from "./services/account"
import { BillingService } from "./services/billing"
import { InterviewController } from "./services/interview"
import { LanServer } from "./services/lanServer"
import { registerAppIpc } from "./ipc/app"
import { ScriptedAsrSocket } from "./services/scriptedAsr"

if (!app.requestSingleInstanceLock()) {
  app.quit()
} else {
  bootstrap()
}

function bootstrap(): void {
  app.commandLine.appendSwitch("disable-background-timer-throttling")
  process.on("uncaughtException", (err) => console.error("[main] uncaught:", err))
  process.on("unhandledRejection", (reason) => console.error("[main] unhandled rejection:", reason))

  const userData = app.getPath("userData")
  // Read .env from userData (written by scripts/start-dev.sh or manually) so a packaged app launched from
  // Finder can still point at a local relay without inheriting shell env vars.
  try {
    for (const line of fs.readFileSync(path.join(userData, ".env"), "utf8").split("\n")) {
      const m = line.match(/^(\w+)=(.*)$/)
      if (m && !process.env[m[1]]) process.env[m[1]] = m[2]
    }
  } catch { /* no .env, fine */ }
  const logger = new Logger(path.join(userData, "logs", "meetingly.log"), (process.env.IGPT_LOG_LEVEL as LogLevel) || "info")
  captureConsole(logger)
  logger.info("app", "starting", { version: app.getVersion(), platform: process.platform, electron: process.versions.electron, packaged: app.isPackaged })

  const settings = new SettingsStore(path.join(userData, "settings.json"), {
    version: app.getVersion(),
    platform: process.platform,
    locale: app.getLocale()
  })
  setLocale(settings.uiLocale())
  const box = keychainBox()
  const apiUrl = (process.env.IA_API_URL || DEFAULT_API_URL).replace(/\/+$/, "")
  const relayUrl = (process.env.IA_RELAY_URL || apiUrl.replace(/\/api$/, "/relay")).replace(/\/+$/, "")
  const account = new AccountService({ apiUrl, file: path.join(userData, "session.bin"), box, deviceLabel: `${process.platform} ${app.getVersion()}` })
  const billing = new BillingService(account)
  const llm = new Llm(settings, relayUrl, () => account.accessToken())
  const meetings = new MeetingStore(path.join(userData, "meetings.json"))
  const modelDir = process.env.MEETINGLY_MODEL_DIR || path.join(userData, "models")
  const asrModel = new AsrModel(modelDir)
  const refineModels = new RefineModels(modelDir)
  const session = new RecordingSession({
    settings,
    meetings,
    asrModel,
    refine: (language) => refineModels.forLanguage(language),
    ...(process.env.IA_FAKE_ASR && !app.isPackaged ? { createSocket: () => new ScriptedAsrSocket() } : {}),
  })

  const appWindow = new AppWindow(path.join(__dirname, "preload.js"))
  const chat = new ChatService({
    settings,
    llm,
    session,
    capture: captureScreen,
    // interview-agent: the app window is content-protected, no need to hide for capture.
    hideForCapture: () => () => {},
    canAutoAnswer: () => account.get().status === "signed-in"
  })
  const interview = new InterviewController({ billing, session, chat, settings, meetings, log: (level, msg, data) => logger[level]("interview", msg, data) })
  const lanServer = new LanServer()

  // Wire LAN server to interview events
  interview.on("state", () => lanServer.pushState())
  interview.on("finished", () => lanServer.stopSoon(4000))
  chat.on("message", (m) => lanServer.pushAnswer(m))
  chat.on("chunk", (c) => lanServer.pushChunk(c.id, c.text))
  chat.on("busy", (b) => lanServer.pushBusy(b))
  chat.on("cleared", () => lanServer.pushCleared())
  session.on("transcript", (ev) => lanServer.pushTranscriptEvent(ev))
  appWindow.onVisibility(() => lanServer.pushState())

  const shortcuts = new ShortcutManager({ settings, session, chat, showApp: () => appWindow.show() })
  const menuBar = new MenuBar({
    show: (page) => { appWindow.show(); if (page) appWindow.send("app:navigate", { page: page.name, id: "id" in page ? page.id : undefined }) },
    toggleWindow: () => appWindow.toggle(),
    endInterview: () => void interview.end().catch(() => {}),
    screenshot: () => void chat.screenshot().catch(() => {}),
    openLogs: () => shell.showItemInFolder(logger.file)
  })

  /** The menu bar shows the running interview's role; keep it in step with billing and session state. */
  const syncMenuBar = () => {
    const b = billing.get()
    const active = b.status === "active" || interview.view().starting
    if (!active) { menuBar.setInterview(null); return }
    menuBar.setInterview({
      role: interview.view().setup?.role ?? "面试",
      elapsed: billing.liveElapsedSeconds(),
      recording: session.state().status === "recording"
    })
  }
  billing.on("state", syncMenuBar)
  interview.on("state", syncMenuBar)
  session.on("state", syncMenuBar)
  const syncMenuMeetings = () => menuBar.setMeetings(meetings.list())
  meetings.on("changed", syncMenuMeetings)
  meetings.on("changed-quiet", syncMenuMeetings)

  let lastShortcuts = JSON.stringify(settings.get().shortcuts)
  const applySettings = () => {
    const s = settings.get()
    setLocale(settings.uiLocale())
    appWindow.setStealth(s.stealth)
    appWindow.setOpacity(s.opacity)
    if (app.isPackaged) app.setLoginItemSettings({ openAtLogin: s.autoLaunch })
    const serialized = JSON.stringify(s.shortcuts)
    if (serialized !== lastShortcuts) {
      lastShortcuts = serialized
      shortcuts.register()
    }
  }

  app.whenReady().then(() => {
    installSystemAudioHandler()
    installAppMenu(appWindow)
    registerIpc({ settings, session, chat, meetings, logger, appWindow, asrModel, refineModels, lanServer, interview })
    registerAppIpc({ appWindow, account, billing, interview, meetings, apiUrl })
    instrument({ logger, settings, session, chat, appWindow })
    applySettings()
    settings.onChange(applySettings)
    settings.onChange(() => session.syncEngine())
    void account.restore().then(async (s) => {
      logger.info("account", `restore ${s.status}`)
      // An interview the server still counts as open (quit mid-interview, a crash) is ended now, so the next
      // one can start. Nothing is charged beyond the minute it stopped hearing from us.
      if (s.status === "signed-in") {
        const me = await account.refreshMe().catch(() => null)
        if (me?.openInterview?.status === "active") {
          await billing.closeStale().catch(() => {})
          appWindow.send("app:toast", "检测到上次未结束的面试，已自动结束")
        }
      }
    })
    appWindow.show()
    if (process.env.IA_SNAPSHOT && !app.isPackaged) void runSnapshots(appWindow, process.env.IA_SNAPSHOT, process.env.IA_SNAPSHOT_SCRIPT ?? "")
    shortcuts.register()
    menuBar.start()
    syncMenuBar()
    syncMenuMeetings()

    const prefetchRefine = () => {
      const s = settings.get()
      if (s.transcriptionEngine === "local" && asrModel.isReady()) refineModels.prefetch(s.audioLanguage)
    }
    settings.onChange(prefetchRefine)
    if (settings.get().transcriptionEngine === "local" && !asrModel.isReady()) {
      let last = -10
      asrModel.on("progress", (p: number) => {
        if (p >= last + 10) { last = p; logger.info("asr", `model download ${p}%`) }
      })
      void asrModel.ensure().then(() => { logger.info("asr", "model ready"); prefetchRefine() },
        (err) => logger.warn("asr", "model download failed", err))
    } else {
      prefetchRefine()
    }
  })

  app.on("second-instance", () => appWindow.show())
  app.on("activate", () => appWindow.show())
  app.on("before-quit", () => { appWindow.quitting = true })
  app.on("window-all-closed", () => {
    if (process.platform !== "darwin") app.quit()
  })
  app.on("will-quit", () => {
    logger.info("app", "quitting")
    shortcuts.unregister()
    void interview.end()
  })
}

/** Development only: screenshots of the app window for visual checks. */
async function runSnapshots(appWindow: AppWindow, dir: string, script: string): Promise<void> {
  const { ipcMain } = await import("electron")
  fs.mkdirSync(dir, { recursive: true })
  let win = appWindow.get()
  for (let i = 0; i < 50 && !win; i++) { await new Promise((r) => setTimeout(r, 100)); win = appWindow.get() }
  if (!win) return app.exit(1)
  await new Promise<void>((r) => (win!.webContents.isLoading() ? win!.webContents.once("did-finish-load", () => r()) : r()))
  ipcMain.handle("ia:snap", async (_e, name: string) => {
    const img = await win!.webContents.capturePage()
    fs.writeFileSync(path.join(dir, `${String(name).replace(/[^a-z0-9-]/gi, "")}.png`), img.toPNG())
    return true
  })
  try {
    const result = await win.webContents.executeJavaScript(`(async () => { const __snap = (n) => window.__iaSnap(n); const out = await (async () => { ${script} })(); return JSON.stringify(out ?? null) })()`)
    console.log("[snapshot] done", result)
  } catch (err) {
    console.error("[snapshot] script failed:", (err as Error).message)
  }
  appWindow.quitting = true
  app.exit(0)
}

function captureConsole(logger: Logger): void {
  const scopeOf = (args: unknown[]): { scope: string; message: string } => {
    const first = typeof args[0] === "string" ? args[0] : ""
    const match = first.match(/^\[([a-z-]+)\]\s*(.*)$/i)
    const rest = args.slice(1).map((a) => (a instanceof Error ? `${a.name}: ${a.message}` : typeof a === "string" ? a : safeJson(a)))
    if (match) return { scope: match[1], message: [match[2], ...rest].filter(Boolean).join(" ") }
    return { scope: "main", message: [first || safeJson(args[0]), ...rest].filter(Boolean).join(" ") }
  }
  for (const level of ["log", "info", "warn", "error"] as const) {
    const original = console[level].bind(console)
    console[level] = (...args: unknown[]) => {
      const { scope, message } = scopeOf(args)
      logger[level === "log" ? "info" : level](scope, message)
      original(...args)
    }
  }
}

interface InstrumentDeps {
  logger: Logger
  settings: SettingsStore
  session: RecordingSession
  chat: ChatService
  appWindow: AppWindow
}

function instrument({ logger, settings, session, chat, appWindow }: InstrumentDeps): void {
  let lastStatus = ""
  session.on("state", (state) => {
    if (state.status === lastStatus) return
    lastStatus = state.status
    logger.info("session", `status ${state.status}`, {
      connected: state.connected,
      source: state.audioSource,
      device: state.audioDeviceId || "default",
      notice: state.notice
    })
  })
  session.on("utterance", (u) => logger.info("session", "utterance", { speaker: u.speaker, chars: u.text.length }))
  chat.on("message", (m) => logger.info("chat", `${m.role}/${m.kind}`, { chars: m.text.length }))
  chat.on("busy", (busy) => logger.debug("chat", `busy ${busy}`))
  settings.onChange((s) =>
    logger.info("settings", "changed", {
      source: s.audioSource,
      device: s.audioDeviceId || "default",
      autoAnswer: s.autoAnswer,
      answerLength: s.answerLength,
      audioLanguage: s.audioLanguage,
      outputLanguage: s.outputLanguage,
      stealth: s.stealth
    })
  )

  const win = appWindow.get()
  if (win) {
    win.webContents.on("console-message", (event) => {
      const line = `${event.message} (${path.basename(event.sourceId)}:${event.lineNumber})`
      if (event.level === "error") logger.error("renderer:app", line)
      else if (event.level === "warning") logger.warn("renderer:app", line)
      else if (/\[(audio|session|chat)\]/.test(event.message)) logger.info("renderer:app", event.message)
    })
    win.webContents.on("render-process-gone", (_e, details) => logger.error("renderer:app", "process gone", details))
  }
}

function safeJson(value: unknown): string {
  try { return JSON.stringify(value) ?? String(value) }
  catch { return String(value) }
}

let screenPermissionRequested = false

function installSystemAudioHandler(): void {
  electronSession.defaultSession.setDisplayMediaRequestHandler(
    (request, callback) => {
      // First time: use the system picker so macOS shows the screen-recording permission dialog.
      // This makes the app appear in System Settings > Privacy > Screen Recording.
      // After permission is granted, use the frame directly (no picker) for a seamless experience.
      if (!screenPermissionRequested && process.platform === "darwin") {
        screenPermissionRequested = true
        desktopCapturer
          .getSources({ types: ["screen"], thumbnailSize: { width: 1, height: 1 } })
          .then((sources) => {
            if (sources.length > 0) callback({ video: sources[0]!, audio: "loopback" })
            else callback({})
          })
          .catch((err) => { console.warn("[audio] display media request failed:", err); callback({}) })
        return
      }
      const frame = request.frame && !request.frame.isDestroyed?.() ? request.frame : null
      if (frame) {
        callback({ video: frame, audio: "loopback" })
        return
      }
      desktopCapturer
        .getSources({ types: ["screen"], thumbnailSize: { width: 1, height: 1 } })
        .then((sources) => callback(sources.length ? { video: sources[0]!, audio: "loopback" } : {}))
        .catch((err) => { console.warn("[audio] display media request failed:", err); callback({}) })
    },
    { useSystemPicker: false }
  )
}

/** macOS app menu: the standard About / Preferences / Quit, plus app-specific actions. */
function installAppMenu(appWindow: AppWindow): void {
  if (process.platform !== "darwin") return
  const template: Electron.MenuItemConstructorOptions[] = [
    {
      label: "面试助手",
      submenu: [
        { label: "关于面试助手", role: "about" },
        { type: "separator" },
        { label: "设置…", accelerator: "Command+,", click: () => { appWindow.show(); appWindow.send("app:navigate", { page: "account" }) } },
        { type: "separator" },
        { label: "隐藏面试助手", role: "hide" },
        { label: "隐藏其他", role: "hideOthers" },
        { label: "显示全部", role: "unhide" },
        { type: "separator" },
        { label: "退出面试助手", role: "quit" }
      ]
    },
    {
      label: "编辑",
      submenu: [
        { label: "撤销", role: "undo" },
        { label: "重做", role: "redo" },
        { type: "separator" },
        { label: "剪切", role: "cut" },
        { label: "复制", role: "copy" },
        { label: "粘贴", role: "paste" },
        { label: "全选", role: "selectAll" }
      ]
    },
    {
      label: "窗口",
      submenu: [
        { label: "最小化", role: "minimize" },
        { label: "缩放", role: "zoom" },
        { type: "separator" },
        { label: "前置全部窗口", role: "front" }
      ]
    }
  ]
  Menu.setApplicationMenu(Menu.buildFromTemplate(template))
}
