import { app, Menu, nativeImage, Tray, type MenuItemConstructorOptions } from "electron"
import path from "node:path"
import type { Meeting } from "../shared/types"

export interface TrayDeps {
  /** Open the main window, on a page: the new-interview form or a saved interview. */
  show: (page?: { name: "new" } | { name: "record"; id: string }) => void
  /** Show the main window when hidden, hide it when shown. */
  toggleWindow: () => void
  /** End the interview in progress (no-op when none). */
  endInterview: () => void
  /** Take a screenshot and answer what is on it (no-op outside an interview). */
  screenshot: () => void
  /** Reveal the log file. */
  openLogs: () => void
}

/** What the interview is doing right now, for the menu's status line. */
export interface TrayInterview {
  role: string
  /** Seconds since billing started. */
  elapsed: number
  /** Ready to hear (the speech engine loaded); false while it starts. */
  recording: boolean
}

/** The interviews the menu lists, newest first. */
export type TrayMeetings = Pick<Meeting, "id" | "title">[]

/**
 * The menu bar icon (macOS status item; Windows: notification area). Shown always, so the user can start
 * an interview or get back to the window without hunting for it in the Dock, and during an interview it
 * carries the time, the charge and the two things one does mid-interview (end, screenshot).
 */
export class MenuBar {
  private tray: Tray | null = null
  private interview: TrayInterview | null = null
  private meetings: TrayMeetings = []

  constructor(private readonly deps: TrayDeps) {}

  start(): void {
    if (this.tray) return
    const icon = this.icon()
    if (!icon) {
      console.warn("[menu-bar] icon not found; the menu bar icon is not shown")
      return
    }
    const tray = new Tray(icon)
    this.tray = tray
    // No click handler and no rebuild on hover: on macOS a left click opens the context menu on its own, and
    // rebuilding the menu while it opens (mouse-enter) makes the click land on a stale item. The menu is
    // rebuilt by syncMenuBar every second during an interview, which keeps the time current anyway.
    this.refresh()
  }

  setInterview(state: TrayInterview | null): void {
    // The menu's structure depends only on whether there is an interview and whether it records;
    // the clock goes into the title, so a tick alone must not rebuild the menu.
    const before = this.signature()
    this.interview = state
    if (before !== this.signature()) this.refresh()
    else this.refreshTitle()
  }

  setMeetings(meetings: TrayMeetings): void {
    const before = this.signature()
    this.meetings = meetings
    if (before !== this.signature()) this.refresh()
  }

  destroy(): void {
    this.tray?.destroy()
    this.tray = null
  }

  private icon(): Electron.NativeImage | null {
    const file = app.isPackaged
      ? path.join(process.resourcesPath, "tray.png")
      : path.join(app.getAppPath(), "build", "tray.png")
    const img = nativeImage.createFromPath(file)
    if (img.isEmpty()) return null
    // tray.png is 22x22 and tray@2x.png 44x44 next to it: Electron picks the retina one by name. A template
    // image follows the menu bar's color (light or dark) and the pressed state.
    img.setTemplateImage(true)
    return img
  }

  /** What the menu's structure depends on. */
  private signature(): string {
    const iv = this.interview
    return `${iv ? `1:${iv.role}:${iv.recording}` : "0"}|${this.meetings.map((m) => m.id).join(",")}`
  }

  /** The tooltip on hover. No title next to the icon. */
  private refreshTitle(): void {
    if (!this.tray) return
    this.tray.setTitle("")
    this.tray.setToolTip(this.interview ? `${this.interview.role}${this.interview.recording ? "" : " · 准备中"}` : "面试助手")
  }

  /**
   * Rebuild the menu. Not while it may be open: a rebuilt menu drops the click in flight. Only the
   * structure triggers this (interview started or ended, the list of interviews changed), never the clock.
   */
  private refresh(): void {
    if (!this.tray) return
    this.refreshTitle()
    const iv = this.interview

    const template: MenuItemConstructorOptions[] = []
    if (iv) {
      template.push(
        { label: `${iv.role}${iv.recording ? "" : "  ·  准备中"}`, enabled: false },
        { type: "separator" },
        { label: "截图回答", click: () => this.deps.screenshot() },
        { label: "结束面试", click: () => this.deps.endInterview() },
        { type: "separator" }
      )
    }
    if (this.meetings.length) {
      template.push({ label: "最近面试", enabled: false })
      for (const m of this.meetings.slice(0, 5)) {
        const label = m.title.length > 30 ? `${m.title.slice(0, 27)}…` : m.title
        template.push({ label: `  ${label}`, click: () => this.deps.show({ name: "record", id: m.id }) })
      }
      template.push({ type: "separator" })
    }
    template.push(
      { label: "新建面试", click: () => this.deps.show({ name: "new" }) },
      { label: "打开 / 隐藏面试助手", click: () => this.deps.toggleWindow() },
      { type: "separator" },
      { label: "查看日志", click: () => this.deps.openLogs() },
      { label: "退出面试助手", click: () => app.quit() }
    )
    this.tray.setContextMenu(Menu.buildFromTemplate(template))
  }
}
