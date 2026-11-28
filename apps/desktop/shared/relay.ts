/**
 * Where the desktop app sends its requests. The relay holds the real provider
 * keys; the app carries the user's access token.
 *
 * Override for development with IA_RELAY_URL (e.g. http://127.0.0.1:8090).
 * The relay URL is read from the API URL by default (same host in development).
 */
export const RELAY_URL = "" // Set via IA_RELAY_URL or the API URL at runtime

export function relayHttpUrl(base?: string): string {
  return (base || RELAY_URL).replace(/\/+$/, "")
}
