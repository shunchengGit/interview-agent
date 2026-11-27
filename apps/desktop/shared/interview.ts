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
}

/** One row of the device check. */
export type CheckStatus = "idle" | "running" | "ok" | "warn" | "fail"
