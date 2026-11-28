import { useCallback, useEffect, useRef, useState } from "react"
import type { EventChannel, EventMap } from "@shared/ipc"
import type { SessionState, SettingsView } from "@shared/types"
import { api } from "./api"

/** Subscribe to a main-process event for the lifetime of the component. */
export function useEvent<K extends EventChannel>(channel: K, handler: (payload: EventMap[K]) => void): void {
  const ref = useRef(handler)
  ref.current = handler
  useEffect(() => api.on(channel, (payload) => ref.current(payload)), [channel])
}

export function useSettings(): [SettingsView | null, (patch: Partial<SettingsView>) => Promise<void>] {
  const [settings, setSettings] = useState<SettingsView | null>(null)
  useEffect(() => {
    void api.invoke("settings:get").then(setSettings)
  }, [])
  useEvent("settings:changed", setSettings)
  const update = useCallback(async (patch: Partial<SettingsView>) => {
    const { version, platform, shortcutConflicts, cloud, ...rest } = patch
    void version, platform, shortcutConflicts, cloud
    setSettings(await api.invoke("settings:update", rest))
  }, [])
  return [settings, update]
}

const IDLE: SessionState = { status: "idle", startedAt: null, notice: null, connected: false, audioSource: "both", audioDeviceId: "" }

export function useSessionState(): SessionState {
  const [state, setState] = useState<SessionState>(IDLE)
  useEffect(() => {
    void api.invoke("session:state").then(setState)
  }, [])
  useEvent("session:state", setState)
  return state
}

/** mm:ss elapsed since `since`, ticking once a second. */
export function useElapsed(since: number | null): string {
  const [now, setNow] = useState(Date.now())
  useEffect(() => {
    if (!since) return
    const id = setInterval(() => setNow(Date.now()), 1000)
    return () => clearInterval(id)
  }, [since])
  if (!since) return "00:00"
  const total = Math.max(0, Math.floor((now - since) / 1000))
  const m = Math.floor(total / 60)
  const s = total % 60
  return `${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}`
}
