import { describe, expect, it } from "vitest"
import { keychainBox } from "../electron/services/secretBox"

describe("session storage", () => {
  it("round-trips a token", () => {
    const box = keychainBox()
    const sealed = box.encrypt("refresh-token-abc")
    expect(sealed).toMatch(/^v1:/)
    expect(box.decrypt(sealed)).toBe("refresh-token-abc")
  })

  it("opens a legacy plaintext value as is", () => {
    expect(keychainBox().decrypt("old-plaintext")).toBe("old-plaintext")
  })

  it("throws on a keychain-sealed value (the caller treats it as no session)", () => {
    expect(() => keychainBox().decrypt("enc:YQ==")).toThrow(/keychain/)
  })
})
