import { createHash } from "node:crypto"

/**
 * Whether a user's access token currently allows model calls.
 *
 * The api holds the single source of truth (interview state + balance). This module asks it once per
 * token per TTL and caches the answer so the api sees at most one lookup every `ttlMs` per token.
 *
 * Returns { ok: true, userId, interviewId } on success, { ok: false, code } when the api refuses
 * (401 token expired/revoked, 403 no running interview or balance exhausted). Throws only when the
 * api is unreachable and there is nothing cached.
 */
export class Entitlement {
  constructor({
    baseUrl,
    internalToken,
    fetch = globalThis.fetch,
    now = () => Date.now(),
    ttlMs = 30_000,        // a short positive cache keeps the api cheap without letting stale "active" linger
    staleTtlMs = 5_000,    // grace during api restarts, bounded
    errorTtlMs = 2_000,    // refusals (403/401) are cached very briefly so a reconnect storm can't hammer the api
    maxEntries = 50_000
  } = {}) {
    this.baseUrl = baseUrl.replace(/\/+$/, "")
    this.internalToken = internalToken
    this.fetch = fetch
    this.now = now
    this.ttlMs = ttlMs
    this.staleTtlMs = staleTtlMs
    this.errorTtlMs = errorTtlMs
    this.maxEntries = maxEntries
    this.cache = new Map() // sha256(token) -> { value, expires }
  }

  async resolve(token) {
    const key = createHash("sha256").update(token).digest("hex")
    const t = this.now()
    const hit = this.cache.get(key)
    if (hit && hit.expires > t) return hit.value

    let res
    try {
      res = await this.fetch(`${this.baseUrl}/internal/entitlement`, {
        headers: { Authorization: `Bearer ${token}`, "X-Internal-Token": this.internalToken },
        signal: AbortSignal.timeout(5000)
      })
    } catch (err) {
      if (hit && hit.value.ok && t <= hit.expires + this.staleTtlMs) return hit.value // bounded grace
      throw err
    }

    let value
    if (res.status === 200) {
      const body = await res.json()
      if (body.active) {
        value = { ok: true, userId: String(body.userId), interviewId: body.interviewId }
        this.remember(key, value, t + this.ttlMs)
      } else {
        value = { ok: false, code: "no_active_interview" }
        this.remember(key, value, t + this.errorTtlMs)
      }
    } else if (res.status === 401 || res.status === 403) {
      value = { ok: false, code: "unauthorized" }
      this.remember(key, value, t + this.errorTtlMs)
    } else {
      if (hit && hit.value.ok && t <= hit.expires + this.staleTtlMs) return hit.value
      throw new Error(`entitlement HTTP ${res.status}`)
    }
    return value
  }

  remember(key, value, expires) {
    if (this.cache.size >= this.maxEntries) {
      const t = this.now()
      for (const [k, v] of this.cache) if (v.expires <= t) this.cache.delete(k)
      if (this.cache.size >= this.maxEntries) this.cache.clear()
    }
    this.cache.set(key, { value, expires })
  }
}
