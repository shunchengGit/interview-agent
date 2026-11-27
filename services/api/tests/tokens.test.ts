import { describe, expect, it } from "vitest"
import { hashToken, newRefreshToken, secretEquals, signAccess, verifyAccess } from "../src/tokens.js"

const SECRET = "x".repeat(32)

describe("access tokens", () => {
  it("round-trips valid claims", () => {
    const t = signAccess({ sub: 7, dev: 3, exp: 2_000_000_000 }, SECRET)
    expect(verifyAccess(t, SECRET, 1_900_000_000)).toEqual({ sub: 7, dev: 3, exp: 2_000_000_000 })
  })
  it("rejects expired, forged, tampered and malformed tokens", () => {
    const t = signAccess({ sub: 7, dev: 3, exp: 100 }, SECRET)
    expect(verifyAccess(t, SECRET, 100)).toBeNull()
    expect(verifyAccess(t, "y".repeat(32), 50)).toBeNull()
    const [body, sig] = t.split(".")
    const evil = Buffer.from(JSON.stringify({ sub: 1, dev: 3, exp: 100 })).toString("base64url")
    expect(verifyAccess(`${evil}.${sig}`, SECRET, 50)).toBeNull()
    expect(verifyAccess(`${body}`, SECRET, 50)).toBeNull()
    expect(verifyAccess("", SECRET, 50)).toBeNull()
    expect(verifyAccess("a.b.c", SECRET, 50)).toBeNull()
  })
})

describe("refresh tokens and secrets", () => {
  it("are random and stored only as a hash", () => {
    const a = newRefreshToken(), b = newRefreshToken()
    expect(a).not.toBe(b)
    expect(hashToken(a)).toMatch(/^[0-9a-f]{64}$/)
    expect(hashToken(a)).not.toContain(a)
  })
  it("compares shared secrets safely", () => {
    expect(secretEquals("abc", "abc")).toBe(true)
    expect(secretEquals("abd", "abc")).toBe(false)
    expect(secretEquals("ab", "abc")).toBe(false)
    expect(secretEquals(undefined, "abc")).toBe(false)
  })
})
