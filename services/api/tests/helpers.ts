import fs from "node:fs"
import path from "node:path"
import os from "node:os"
import { createDb, type Db } from "../src/db.js"
import { migrate } from "../src/migrate.js"

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "ia-api-test-"))
const dbFile = path.join(tmpDir, "test.sqlite")

export const hasDb = true

export function freshDb(): Db {
  try { fs.rmSync(dbFile, { force: true }) } catch {}
  migrate(dbFile, () => {})
  return createDb(dbFile)
}

/** Simulate `seconds` passing by moving the interview's stored times back. */
export function rewind(db: Db, interviewId: number, seconds: number, opts: { silent?: boolean } = {}): void {
  const ms = seconds * 1000
  const row = db.prepare("SELECT started_at, last_heartbeat_at FROM interviews WHERE id = ?").get(interviewId) as { started_at: string; last_heartbeat_at: string }
  const started = new Date(new Date(row.started_at).getTime() - ms).toISOString()
  const hb = opts.silent ? new Date(new Date(row.last_heartbeat_at).getTime() - ms).toISOString() : row.last_heartbeat_at
  db.prepare("UPDATE interviews SET started_at = ?, last_heartbeat_at = ? WHERE id = ?").run(started, hb, interviewId)
}

export const SECRETS = { tokenSecret: "t".repeat(40), internalToken: "i".repeat(40), adminToken: "a".repeat(40) }
