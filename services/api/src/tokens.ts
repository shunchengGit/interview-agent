import { createHash, createHmac, randomBytes, timingSafeEqual } from "node:crypto"

/**
 * Access tokens: short-lived, stateless, HMAC-signed. Verifying one needs no database round trip,
 * so relay can check them on every request. Format: base64url(payload).base64url(sig)
 *
 * Refresh tokens: long-lived, random, stored only as a SHA-256 hash in `devices`. Rotated on every use.
 */

export const ACCESS_TTL_S = 15 * 60
export const REFRESH_TTL_S = 30 * 24 * 3600

export interface AccessClaims {
  sub: number   // user id
  dev: number   // device id
  exp: number   // unix seconds
}

const b64 = (b: Buffer | string) => Buffer.from(b).toString("base64url")

export function signAccess(claims: AccessClaims, secret: string): string {
  const body = b64(JSON.stringify(claims))
  const sig = b64(createHmac("sha256", secret).update(body).digest())
  return `${body}.${sig}`
}

/** Returns the claims, or null for anything malformed, forged or expired. Never throws. */
export function verifyAccess(token: string, secret: string, nowS = Math.floor(Date.now() / 1000)): AccessClaims | null {
  const parts = token.split(".")
  if (parts.length !== 2) return null
  const [body, sig] = parts as [string, string]
  const expected = createHmac("sha256", secret).update(body).digest()
  const given = Buffer.from(sig, "base64url")
  if (given.length !== expected.length || !timingSafeEqual(given, expected)) return null
  try {
    const c = JSON.parse(Buffer.from(body, "base64url").toString("utf8")) as AccessClaims
    if (!Number.isInteger(c.sub) || !Number.isInteger(c.dev) || !Number.isInteger(c.exp)) return null
    if (c.exp <= nowS) return null
    return c
  } catch {
    return null
  }
}

export function newRefreshToken(): string {
  return randomBytes(32).toString("base64url")
}

export function hashToken(token: string): string {
  return createHash("sha256").update(token).digest("hex")
}

/** Constant-time comparison of two shared secrets. */
export function secretEquals(a: string | undefined, b: string): boolean {
  if (!a) return false
  const x = Buffer.from(a), y = Buffer.from(b)
  return x.length === y.length && timingSafeEqual(x, y)
}
