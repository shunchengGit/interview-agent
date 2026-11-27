/**
 * Pure billing rules. No I/O: the service layer reads the row, calls these, and writes the result
 * inside one locked transaction. Keeping the math here lets it be tested without a database.
 *
 * Rules
 * - Billing is per started minute of ACTIVE time. Starting charges minute 1 immediately.
 * - Paused time (by the user or for lack of balance) is not active time and costs nothing.
 * - A minute already charged is never refunded. Resuming inside a charged minute does not charge again.
 * - When the balance cannot cover the next due minute, the interview pauses for balance instead of going negative.
 */

export const PRICE_FEN_PER_MIN = 10          // ¥0.10 per minute
export const HEARTBEAT_TIMEOUT_S = 90        // no heartbeat for this long → ended
export const PAUSE_LIMIT_S = 30 * 60         // paused longer than this → ended

export type Status = "active" | "paused" | "paused_balance" | "ended"

export interface InterviewClock {
  status: Status
  activeSeconds: number            // closed segments
  segmentStartedAt: Date | null    // open segment, only while active
}

/** Active seconds up to `now`, including the open segment. */
export function activeSecondsAt(c: InterviewClock, now: Date): number {
  const open = c.status === "active" && c.segmentStartedAt ? Math.max(0, Math.floor((now.getTime() - c.segmentStartedAt.getTime()) / 1000)) : 0
  return c.activeSeconds + open
}

/** Minutes that must have been charged once `activeSeconds` have elapsed: every started minute, at least 1. */
export function minutesDue(activeSeconds: number): number {
  return Math.floor(activeSeconds / 60) + 1
}

export interface ChargePlan {
  /** Minutes to charge now (may be fewer than owed if the balance runs out). */
  charge: number
  /** True when some owed minutes could not be paid: the interview must pause for balance. */
  shortfall: boolean
}

/** How many owed minutes can be charged from `balanceFen`. */
export function planCharge(billedMinutes: number, activeSeconds: number, balanceFen: number, priceFen = PRICE_FEN_PER_MIN): ChargePlan {
  const owed = Math.max(0, minutesDue(activeSeconds) - billedMinutes)
  const affordable = Math.floor(balanceFen / priceFen)
  const charge = Math.min(owed, affordable)
  return { charge, shortfall: charge < owed }
}

/**
 * The active seconds a paused-for-balance interview is allowed to have used: exactly what was paid for.
 * Without this, time between the last paid minute and the moment the shortfall was noticed would be free.
 */
export function cappedActiveSeconds(activeSeconds: number, billedMinutes: number): number {
  return Math.min(activeSeconds, billedMinutes * 60)
}
