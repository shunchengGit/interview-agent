/**
 * Account and billing state seen by the renderer. The main process owns the tokens; the renderer
 * never sees an access or refresh token.
 */

export type AccountStatus = "signed-out" | "signing-in" | "signed-in"

export interface AccountState {
  status: AccountStatus
  username: string | null
  balanceFen: number | null
  minutesLeft: number | null
  priceFenPerMinute: number
  /** Last sign-in or refresh error, worded for the user. */
  error: string | null
}

export type BillingStatus = "idle" | "active" | "ended"

/** The billed interview, as the server reports it. */
export interface BillingState {
  status: BillingStatus
  interviewId: number | null
  elapsedSeconds: number
  billedMinutes: number
  costFen: number
  balanceFen: number | null
  /** Why it ended: user | heartbeat_timeout | balance | logout | admin. */
  endReason: string | null
  /** Shown when the server ended it (balance ran out, connection lost). */
  notice: string | null
}

export const NO_BILLING: BillingState = {
  status: "idle", interviewId: null, elapsedSeconds: 0, billedMinutes: 0, costFen: 0, balanceFen: null, endReason: null, notice: null
}
