import { globalShortcut } from "electron"
import type { ShortcutAction, Shortcuts } from "../shared/types"
import type { ChatService } from "./services/chat"
import type { RecordingSession } from "./services/session"
import type { SettingsStore } from "./services/settings"
import { copyFocusedSelection } from "./copy"
import { isCopyChord } from "./copy-menu"

interface Deps {
  settings: SettingsStore
  session: RecordingSession
  chat: ChatService
  /** Bring the app window to the front. */
  showApp: () => void
}

/**
 * Global shortcuts for interview-agent. Only screenshot and listen are wired;
 * Meetingly's toolbar/panel actions are gone.
 */
export class ShortcutManager {
  private readonly actions: Record<ShortcutAction, () => void>

  constructor(private readonly deps: Deps) {
    const { session, chat, showApp } = deps
    this.actions = {
      showToolbar: () => showApp(),
      toggleAll: () => showApp(),
      chat: () => showApp(),
      dashboard: () => {},
      screenshot: () => {
        showApp()
        void chat.screenshot().catch(() => {})
      },
      listen: () => {
        const { status } = session.state()
        if (status === "idle") { showApp(); void session.start().catch(() => {}) }
        else if (status === "recording") session.pause()
        else if (status === "paused") session.resume()
      },
      moveLeft: () => {},
      moveRight: () => {},
      moveUp: () => {},
      moveDown: () => {}
    }
  }

  register(): ShortcutAction[] {
    globalShortcut.unregisterAll()
    const shortcuts = this.deps.settings.get().shortcuts
    const failed: ShortcutAction[] = []
    for (const action of Object.keys(this.actions) as ShortcutAction[]) {
      const accelerator = shortcuts[action]?.trim()
      if (!accelerator) continue
      let ok = false
      try {
        const run = this.actions[action]
        const handler = isCopyChord(accelerator) ? () => void copyFocusedSelection().then((copied) => copied || run()) : run
        ok = globalShortcut.register(accelerator, handler)
      } catch { ok = false }
      if (!ok) {
        failed.push(action)
        console.warn(`[shortcuts] could not register ${action} = ${accelerator}`)
      }
    }
    this.deps.settings.setShortcutConflicts(failed)
    return failed
  }

  unregister(): void {
    globalShortcut.unregisterAll()
  }
}

export function isValidAccelerator(value: string): boolean {
  const parts = value.split("+").map((p) => p.trim()).filter(Boolean)
  if (parts.length < 2) return false
  const modifiers = new Set(["CommandOrControl", "Command", "Control", "Ctrl", "Cmd", "Alt", "Option", "Shift", "Super", "Meta"])
  const key = parts[parts.length - 1]
  return parts.slice(0, -1).every((p) => modifiers.has(p)) && !modifiers.has(key) && key.length > 0
}

export type { Shortcuts }
