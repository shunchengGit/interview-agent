import fs from "node:fs"
import path from "node:path"
import { fileURLToPath } from "node:url"
import type { Pool } from "mysql2/promise"
import { createPool } from "../src/db.js"
import { migrate } from "../src/migrate.js"

/** TEST_DATABASE_URL from the environment or services/api/.env. Tests refuse to run against anything else. */
function testUrl(): string | null {
  if (process.env.TEST_DATABASE_URL) return process.env.TEST_DATABASE_URL
  const env = path.join(path.dirname(fileURLToPath(import.meta.url)), "..", ".env")
  if (!fs.existsSync(env)) return null
  const line = fs.readFileSync(env, "utf8").split("\n").find((l) => l.startsWith("TEST_DATABASE_URL="))
  return line ? line.slice("TEST_DATABASE_URL=".length).trim() : null
}

export const TEST_URL = testUrl()
export const hasDb = !!TEST_URL

// Guard: the test suite drops tables. Only ever touch a database whose name ends in _test.
if (TEST_URL && !/\/[A-Za-z0-9_]+_test(\?|$)/.test(TEST_URL)) {
  throw new Error("TEST_DATABASE_URL must point at a database whose name ends in _test")
}

const TABLES = ["usage_events", "ledger", "interviews", "devices", "audit_log", "login_attempts", "users", "schema_migrations"]

export async function freshDb(): Promise<Pool> {
  const db = createPool(TEST_URL!)
  await db.query("SET FOREIGN_KEY_CHECKS = 0")
  for (const t of TABLES) await db.query(`DROP TABLE IF EXISTS \`${t}\``)
  await db.query("SET FOREIGN_KEY_CHECKS = 1")
  await migrate(TEST_URL!, () => {})
  return db
}

/**
 * Simulate `seconds` passing against the real database clock, without sleeping, by moving the interview's
 * stored times back.
 *
 * By default the client is treated as alive the whole time (it kept sending heartbeats), so the last
 * heartbeat is left at "now". Pass `{ silent: true }` to simulate a client that stopped sending them.
 */
export async function rewind(db: Pool, interviewId: number, seconds: number, opts: { silent?: boolean } = {}): Promise<void> {
  await db.query(
    `UPDATE interviews SET
       started_at = started_at - INTERVAL ? SECOND,
       segment_started_at = segment_started_at - INTERVAL ? SECOND,
       paused_at = paused_at - INTERVAL ? SECOND,
       last_heartbeat_at = IF(?, last_heartbeat_at - INTERVAL ? SECOND, last_heartbeat_at)
     WHERE id = ?`, [seconds, seconds, seconds, opts.silent ? 1 : 0, seconds, interviewId])
}

export const SECRETS = { tokenSecret: "t".repeat(40), internalToken: "i".repeat(40), adminToken: "a".repeat(40) }
