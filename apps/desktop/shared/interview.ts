import type { SessionState } from "./types"

export type InterviewStatus = "idle" | "active" | "ended"

/** Local interview timer and lifecycle state (standalone, no billing or server). */
export interface InterviewTimerState {
  status: InterviewStatus
  startedAt: number | null
  elapsedSeconds: number
  /** Why it ended: user | abort */
  endReason: string | null
}

export const IDLE_TIMER: InterviewTimerState = {
  status: "idle",
  startedAt: null,
  elapsedSeconds: 0,
  endReason: null
}

/** What the user filled in on the new-interview page. */
export interface InterviewSetup {
  role: string
  jd: string
  resume: string
}

/** Everything the interview page needs to render. */
export interface InterviewView {
  setup: InterviewSetup | null
  timer: InterviewTimerState
  session: SessionState
  /** Recording / speech engine is starting. */
  starting: boolean
  /**
   * The interview that just ended, whichever way it ended (the window's button, the menu bar, LAN panel):
   * the saved meeting's id, or null when nothing was heard. Set once per ending; the app window leaves the
   * live page on it, so every path lands on the same screen. Cleared when the next interview starts.
   */
  finished: { meetingId: string | null } | null
}

/** One row of the device check. */
export type CheckStatus = "idle" | "running" | "ok" | "warn" | "fail"
