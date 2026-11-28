import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import type { AddressInfo } from "node:net"
import { afterEach, beforeEach, describe, expect, it } from "vitest"
import { createMockServer } from "../../../services/mock/src/server"
import { AccountService } from "../electron/services/account"
import { BillingService } from "../electron/services/billing"
import { keychainBox } from "../electron/services/secretBox"

/** The real account and billing services against the real mock server (no network beyond localhost). */

let server: ReturnType<typeof createMockServer>
let base = ""
let dir = ""

beforeEach(async () => {
  server = createMockServer({ latencyMs: 0, tokenDelayMs: 0 })
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r))
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
  dir = fs.mkdtempSync(path.join(os.tmpdir(), "ia-account-"))
})
afterEach(() => { server.close(); fs.rmSync(dir, { recursive: true, force: true }) })

const make = () => new AccountService({ apiUrl: base, file: path.join(dir, "session.bin"), box: keychainBox() })

describe("AccountService", () => {
  it("signs in, shows the balance, and keeps the session across restarts", async () => {
    const a = make()
    expect((await a.login("demo", "nope")).error).toBe("账号或密码错误")
    const s = await a.login("demo", "123456")
    expect(s).toMatchObject({ status: "signed-in", username: "demo", balanceFen: 2000, minutesLeft: 200 })
    // A new instance (the app restarted) signs back in from the saved refresh token.
    expect((await make().restore())).toMatchObject({ status: "signed-in", username: "demo" })
  })

  it("signing out forgets the saved session", async () => {
    const a = make()
    await a.login("demo", "123456")
    await a.logout()
    expect(a.get().status).toBe("signed-out")
    expect((await make().restore()).status).toBe("signed-out")
  })

  it("reports a disabled account and an unreachable server in words", async () => {
    expect((await make().login("disabled", "123456")).error).toBe("账号已停用，请联系管理员")
    const offline = new AccountService({ apiUrl: "http://127.0.0.1:1", file: path.join(dir, "x.bin"), box: keychainBox() })
    expect((await offline.login("demo", "123456")).error).toBe("无法连接服务，请检查网络后重试")
  })

  it("never writes the refresh token in plain text when the box seals it", async () => {
    const sealed = { encrypt: (v: string) => `enc:${Buffer.from(v).toString("base64")}`, decrypt: (v: string) => Buffer.from(v.slice(4), "base64").toString() }
    const a = new AccountService({ apiUrl: base, file: path.join(dir, "s.bin"), box: sealed })
    await a.login("demo", "123456")
    expect(fs.readFileSync(path.join(dir, "s.bin"), "utf8")).toMatch(/^enc:/)
  })
})

describe("BillingService", () => {
  it("start charges minute 1 and updates the shown balance; end stops billing", async () => {
    const a = make(); await a.login("demo", "123456")
    const b = new BillingService(a, 60_000)
    const s = await b.start()
    expect(s).toMatchObject({ status: "active", billedMinutes: 1, costFen: 10, balanceFen: 1990 })
    expect(a.get().balanceFen).toBe(1990)
    expect(await b.end()).toMatchObject({ status: "ended", endReason: "user" })
  })

  it("refuses to start without balance, with the server's message", async () => {
    const a = make(); await a.login("empty", "123456")
    await expect(new BillingService(a).start()).rejects.toThrow("余额不足 1 分钟，请联系管理员充值")
  })

  it("fires 'ended' with a notice when the server ends it", async () => {
    const a = make(); await a.login("demo", "123456")
    const b = new BillingService(a, 20)
    await b.start()
    const ended = new Promise((r) => b.once("ended", r))
    // Another sign-in on the same account ends this interview on the server (one device per account).
    await make().login("demo", "123456")
    const s = (await ended) as { status: string; notice: string }
    expect(s.status).toBe("ended")
    expect(s.notice).toBeTruthy()
  })

  it("an interview the server still counts as open (app quit mid-interview) is ended so a new one can start", async () => {
    const a = make(); await a.login("demo", "123456")
    // The app crashed mid-interview: the server has it open, this BillingService knows nothing.
    const first = new BillingService(a, 60_000)
    await first.start()
    const fresh = new BillingService(a, 60_000)
    expect(fresh.get().status).toBe("idle")
    // Starting would be refused with 409; instead the stale one is closed and the new one begins.
    expect(await fresh.start()).toMatchObject({ status: "active", billedMinutes: 1 })
    expect((await a.refreshMe()).openInterview?.status).toBe("active")
    await fresh.end()
  })

  it("closeStale ends the server's open interview and is a no-op when there is none", async () => {
    const a = make(); await a.login("demo", "123456")
    const b = new BillingService(a, 60_000)
    await b.closeStale() // nothing open: fine
    await b.start()
    const other = new BillingService(a, 60_000) // a restarted app
    await other.closeStale()
    expect((await a.refreshMe()).openInterview).toBeNull()
  })
})
