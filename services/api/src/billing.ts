/**
 * Pure billing rules. No I/O: the service layer reads the row, calls these, and writes the result
 * inside one locked transaction. Keeping the math here lets it be tested without a database.
 *
 * Rules
 * - An interview is either running or ended. There is no pause.
 * - Billing is per started minute since the interview started. Starting charges minute 1 immediately.
 * - A minute already charged is never refunded.
 * - When the balance cannot cover the next due minute, the interview ends at the end of the last paid minute.
 */

export const PRICE_FEN_PER_MIN = 30          // default ¥0.30 per minute (overridable via PRICE_FEN_PER_MIN env)
export const HEARTBEAT_TIMEOUT_S = 90        // no heartbeat for this long → ended

export type Status = "active" | "ended"

/** Whole seconds from `start` to `until`, never negative. */
export function elapsedSeconds(start: Date, until: Date): number {
  return Math.max(0, Math.floor((until.getTime() - start.getTime()) / 1000))
}

/** Minutes that must have been charged once `seconds` have elapsed: every started minute, at least 1. */
export function minutesDue(seconds: number): number {
  return Math.floor(seconds / 60) + 1
}

export interface ChargePlan {
  /** Minutes to charge now (may be fewer than owed if the balance runs out). */
  charge: number
  /** True when some owed minutes could not be paid: the interview must end. */
  shortfall: boolean
}

/** How many owed minutes can be charged from `balanceFen`. */
export function planCharge(billedMinutes: number, seconds: number, balanceFen: number, priceFen = PRICE_FEN_PER_MIN): ChargePlan {
  const owed = Math.max(0, minutesDue(seconds) - billedMinutes)
  const affordable = Math.floor(balanceFen / priceFen)
  const charge = Math.min(owed, affordable)
  return { charge, shortfall: charge < owed }
}
