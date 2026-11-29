import { app, BrowserWindow, screen, type WebContents } from "electron"
import path from "node:path"
import type { EventChannel, EventMap } from "../../shared/ipc"
import { APP_COMPACT, WINDOW_SPEC } from "./config"

/**
 * interview-agent's main window: a normal, decorated app window with the sidebar and pages.
 *
 * Screen-share hiding (the stealth setting): other apps' captures and recordings
 * leave the window out, and Mission Control does not show it. Compact mode shrinks it to a small
 * always-on-top window that shows only the answers, for use next to the meeting app.
 */
export class AppWindow {
  private win: BrowserWindow | null = null
  private normalBounds: Electron.Rectangle | null = null
  /** Contents protected from screen capture. Mirrors the persisted stealth setting. */
  private stealth = true
  /** Window opacity while stealth is on (1 = solid). */
  private opacity = 1
  private visibilityListeners = new Set<() => void>()
  quitting = false

  constructor(private readonly preloadPath: string) {}

  onVisibility(listener: () => void): () => void {
    this.visibilityListeners.add(listener)
    return () => this.visibilityListeners.delete(listener)
  }

  private notifyVisibility(): void {
    for (const listener of this.visibilityListeners) listener()
  }

  get(): BrowserWindow | null {
    return this.win && !this.win.isDestroyed() ? this.win : null
  }

  owns(contents: WebContents): boolean {
    return this.get()?.webContents === contents
  }

  show(): void {
    const win = this.get() ?? this.create()
    if (win.isMinimized()) win.restore()
    win.show()
    win.focus()
  }

  /** Shown on screen (not hidden and not minimized). */
  isVisible(): boolean {
    const win = this.get()
    return Boolean(win && win.isVisible() && !win.isMinimized())
  }

  hide(): void {
    this.get()?.hide()
  }

  /** The menu bar's toggle: show and focus it, or hide it. */
  toggle(): void {
    if (this.isVisible()) {
      this.hide()
    } else {
      this.show()
      // Shown from the menu bar while another app is frontmost: macOS does not always order the window
      // front for a background process. Activate the app so the window actually comes up.
      app.focus({ steal: true })
    }
  }

  send<K extends EventChannel>(channel: K, payload: EventMap[K]): void {
    const win = this.get()
    if (win) win.webContents.send(channel, payload)
  }

  /**
   * Screen-share hiding: content protection keeps the window out of other apps' captures and recordings,
   * and on macOS Mission Control leaves it out too. Independent of opacity. Applies to the already created
   * window at once, and is kept for a window created later.
   */
  setStealth(enabled: boolean): void {
    this.stealth = enabled
    const win = this.get()
    if (win) this.applyStealth(win)
  }

  /** Window opacity, on its own (1 = solid). The user may want a see-through helper whether or not it is hidden from capture. */
  setOpacity(opacity: number): void {
    this.opacity = opacity
    const win = this.get()
    if (win) this.applyOpacity(win)
  }

  setCompact(on: boolean): void {
    const win = this.get()
    if (!win) return
    const spec = WINDOW_SPEC
    if (on) {
      if (!this.normalBounds) this.normalBounds = win.getBounds()
      win.setMinimumSize(APP_COMPACT.minWidth, APP_COMPACT.minHeight)
      const area = screen.getDisplayMatching(win.getBounds()).workArea
      // Top-right corner, clear of the meeting app's own controls.
      win.setBounds({ x: area.x + area.width - APP_COMPACT.width - 24, y: area.y + 48, width: APP_COMPACT.width, height: APP_COMPACT.height }, true)
      win.setAlwaysOnTop(true, "floating")
    } else {
      win.setAlwaysOnTop(false)
      win.setMinimumSize(spec.minWidth, spec.minHeight)
      if (this.normalBounds) win.setBounds(this.normalBounds, true)
      this.normalBounds = null
    }
  }

  private create(): BrowserWindow {
    const spec = WINDOW_SPEC
    const win = new BrowserWindow({
      width: spec.width,
      height: spec.height,
      minWidth: spec.minWidth,
      minHeight: spec.minHeight,
      show: false,
      title: "面试助手",
      titleBarStyle: process.platform === "darwin" ? "hiddenInset" : "default",
      trafficLightPosition: { x: 16, y: 18 },
      backgroundColor: "#dbe9f8",
      autoHideMenuBar: true,
      webPreferences: {
        preload: this.preloadPath,
        contextIsolation: true,
        nodeIntegration: false,
        sandbox: true,
        spellcheck: false,
        backgroundThrottling: false
      }
    })
    win.setMenuBarVisibility(false)
    // Before the first show, so the window never appears in a capture even briefly.
    this.applyStealth(win)
    this.applyOpacity(win)
    // Never navigate away or open popups from the renderer.
    win.webContents.setWindowOpenHandler(() => ({ action: "deny" }))
    win.webContents.on("will-navigate", (e) => e.preventDefault())
    win.once("ready-to-show", () => win.show())
    // Closing the window hides it; the app keeps running in the menu bar until Quit.
    win.on("close", (e) => {
      if (this.quitting) return
      e.preventDefault()
      win.hide()
    })
    win.on("show", () => this.notifyVisibility())
    win.on("hide", () => this.notifyVisibility())
    win.on("minimize", () => this.notifyVisibility())
    win.on("restore", () => this.notifyVisibility())
    win.on("closed", () => { if (this.win === win) this.win = null; this.notifyVisibility() })

    const devUrl = process.env.VITE_DEV_SERVER_URL
    if (devUrl) void win.loadURL(`${devUrl}#/app`)
    else void win.loadFile(path.join(__dirname, "../dist/index.html"), { hash: "/app" })

    this.win = win
    return win
  }

  private applyStealth(win: BrowserWindow): void {
    if (win.isDestroyed()) return
    win.setContentProtection(this.stealth)
    if (process.platform === "darwin") win.setHiddenInMissionControl(this.stealth)
    console.info("[window]", `stealth ${this.stealth ? "on" : "off"}`)
  }

  private applyOpacity(win: BrowserWindow): void {
    if (win.isDestroyed()) return
    // Some Linux window managers cannot do opacity; the setting then has no effect there, silently.
    try { win.setOpacity(this.opacity) } catch { /* unsupported on this platform */ }
  }
}
