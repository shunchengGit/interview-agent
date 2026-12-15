import { describe, expect, it } from "vitest"
import { elapsedSeconds, minutesDue, planCharge } from "../src/billing.js"

const t0 = new Date("2026-11-28T00:00:00.000Z")
const at = (s: number) => new Date(t0.getTime() + s * 1000)

describe("minutesDue", () => {
  it("charges minute 1 at the start and every started minute after", () => {
    expect(minutesDue(0)).toBe(1)
    expect(minutesDue(59)).toBe(1)
    expect(minutesDue(60)).toBe(2)
    expect(minutesDue(119)).toBe(2)
    expect(minutesDue(120)).toBe(3)
  })
})

describe("elapsedSeconds", () => {
  it("counts whole seconds and never goes negative", () => {
    expect(elapsedSeconds(t0, at(75.9))).toBe(75)
    expect(elapsedSeconds(at(5), t0)).toBe(0)
  })
})

describe("planCharge", () => {
  it("charges nothing more inside a paid minute", () => {
    expect(planCharge(1, 40, 1000)).toEqual({ charge: 0, shortfall: false })
  })
  it("catches up several owed minutes at once", () => {
    expect(planCharge(1, 185, 1000)).toEqual({ charge: 3, shortfall: false })
  })
  it("charges what the balance covers and reports the shortfall", () => {
    expect(planCharge(1, 185, 45)).toEqual({ charge: 1, shortfall: true })
    expect(planCharge(1, 185, 15)).toEqual({ charge: 0, shortfall: true })
  })
})
