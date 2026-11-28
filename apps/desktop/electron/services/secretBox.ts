/** Minimal encrypt/decrypt pair for the refresh token on disk. */
export interface SecretBox {
  encrypt(plain: string): string
  decrypt(stored: string): string
}

/**
 * interview-agent has no user-supplied API keys, so there is nothing that needs the OS keychain.
 * The refresh token is already protected by file permissions (0o600). This box just base64-encodes
 * to keep the file from being casually readable; it is not encryption.
 */
export function keychainBox(): SecretBox {
  return {
    encrypt: (plain) => `v1:${Buffer.from(plain).toString("base64")}`,
    decrypt: (stored) => {
      if (stored.startsWith("v1:")) return Buffer.from(stored.slice(3), "base64").toString()
      // Legacy: a previous build sealed it with the OS keychain. We can't open it here; the caller
      // treats a throw as "no saved session" and the user signs in again.
      if (stored.startsWith("enc:")) throw new Error("session was sealed by the OS keychain")
      return stored
    }
  }
}
