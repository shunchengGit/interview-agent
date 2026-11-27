import { BrowserWindow, screen, type WebContents } from "electron"
import path from "node:path"
import type { EventChannel, EventMap } from "../../shared/ipc"
import { APP_COMPACT, WINDOW_SPECS } from "./config"

/**
 * interview-agent's main window: a normal, decorated app window with the sidebar and pages.
 *
 * Unlike Meetingly's toolbar and panel, it is in the Dock and the window switcher, takes focus like any
 * app, and is never hidden from screen capture. Compact mode shrinks it to a small always-on-top window
 * that shows only the answers, for use next to the meeting app.
 */
export class AppWindow {
  private win: BrowserWindow | null = null
  private normalBounds: Electron.Rectangle | null = null
  quitting = false

  constructor(private readonly preloadPath: string, private readonly onCreated?: (contents: WebContents) => void) {}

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

  send<K extends EventChannel>(channel: K, payload: EventMap[K]): void {
    const win = this.get()
    if (win) win.webContents.send(channel, payload)
  }

  setCompact(on: boolean): void {
    const win = this.get()
    if (!win) return
    const spec = WINDOW_SPECS.app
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
    const spec = WINDOW_SPECS.app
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
    // Never navigate away or open popups from the renderer.
    win.webContents.setWindowOpenHandler(() => ({ action: "deny" }))
    win.webContents.on("will-navigate", (e) => e.preventDefault())
    win.once("ready-to-show", () => win.show())
    // Closing the window hides it; the app keeps running in the tray until Quit.
    win.on("close", (e) => {
      if (this.quitting) return
      e.preventDefault()
      win.hide()
    })
    win.on("closed", () => { if (this.win === win) this.win = null })

    const devUrl = process.env.VITE_DEV_SERVER_URL
    if (devUrl) void win.loadURL(`${devUrl}#/app`)
    else void win.loadFile(path.join(__dirname, "../dist/index.html"), { hash: "/app" })

    this.win = win
    this.onCreated?.(win.webContents)
    return win
  }
}
