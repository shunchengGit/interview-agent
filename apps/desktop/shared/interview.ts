import type { BillingState } from "./account"
import type { SessionState } from "./types"

/** What the user filled in on the new-interview page. */
export interface InterviewSetup {
  role: string
  jd: string
  resume: string
}

/** Everything the interview page needs to render. */
export interface InterviewView {
  setup: InterviewSetup | null
  billing: BillingState
  session: SessionState
  /** Billing or recording is starting. */
  starting: boolean
  /**
   * The interview that just ended, whichever way it ended (the window's button, the menu bar, the server):
   * the saved meeting's id, or null when nothing was heard. Set once per ending; the app window leaves the
   * live page on it, so every path lands on the same screen. Cleared when the next interview starts.
   */
  finished: { meetingId: string | null } | null
}

/** One row of the device check. */
export type CheckStatus = "idle" | "running" | "ok" | "warn" | "fail"
