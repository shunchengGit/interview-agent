import { useCallback, useEffect, useRef, useState } from "react"
import type { AccountState } from "@shared/account"
import type { InterviewView } from "@shared/interview"
import type { Meeting } from "@shared/types"
import { api } from "@/lib/api"
import { useEvent } from "@/lib/hooks"

export function useAccount(): AccountState | null {
  const [s, set] = useState<AccountState | null>(null)
  useEffect(() => { void api.invoke("account:state").then(set) }, [])
  useEvent("account:state", set)
  return s
}

export function useInterview(): InterviewView | null {
  const [v, set] = useState<InterviewView | null>(null)
  useEffect(() => { void api.invoke("interview:state").then(set) }, [])
  useEvent("interview:state", set)
  // Billing ticks more often than the combined view; keep it fresh.
  useEvent("billing:state", (billing) => set((cur) => (cur ? { ...cur, billing } : cur)))
  useEvent("session:state", (session) => set((cur) => (cur ? { ...cur, session } : cur)))
  return v
}

export function useMeetings(): [Meeting[], () => void] {
  const [list, set] = useState<Meeting[]>([])
  const reload = useCallback(() => { void api.invoke("meetings:list").then(set) }, [])
  useEffect(reload, [reload])
  useEvent("meetings:changed", reload)
  return [list, reload]
}

/** A transient message at the bottom of the window. */
export function useToast(): [string | null, (text: string) => void] {
  const [text, set] = useState<string | null>(null)
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null)
  const show = useCallback((t: string) => {
    set(t)
    if (timer.current) clearTimeout(timer.current)
    timer.current = setTimeout(() => set(null), 1800)
  }, [])
  return [text, show]
}

/** Seconds since `since`, ticking every second. */
export function useSecondsSince(since: number | null): number {
  const [, tick] = useState(0)
  useEffect(() => {
    if (since == null) return
    const id = setInterval(() => tick((n) => n + 1), 1000)
    return () => clearInterval(id)
  }, [since])
  return since == null ? 0 : Math.max(0, Math.floor((Date.now() - since) / 1000))
}

/**
 * Interview seconds that keep ticking between heartbeats: the server reports elapsed time every 30 s,
 * and the clock runs locally from that report until the next one.
 */
export function useLiveElapsed(status: string | undefined, reported: number): number {
  const [anchor, setAnchor] = useState<{ at: number; base: number } | null>(null)
  useEffect(() => {
    setAnchor(status === "active" ? { at: Date.now(), base: reported } : null)
  }, [status, reported])
  const since = useSecondsSince(anchor?.at ?? null)
  return anchor ? anchor.base + since : reported
}

/** The message from an IPC rejection, without Electron's "Error invoking remote method" prefix. */
export function errorText(err: unknown): string {
  const m = err instanceof Error ? err.message : String(err)
  return m.replace(/^Error invoking remote method '[^']+': (Error: )?/, "")
}
