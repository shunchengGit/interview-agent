/**
 * Daily consistent snapshot of the interview-agent SQLite database.
 *
 * VACUUM INTO writes a clean copy of the database as it is at that moment (no half-written pages, no need to
 * stop the api), which is why it is used instead of copying the file next to a live WAL.
 *
 * Run by systemd (interview-backup.timer), or by hand: node interview-backup.mjs
 * Env: DATABASE_FILE (default /var/lib/interview-agent/interview.db), BACKUP_DIR, KEEP (default 7).
 */
import { DatabaseSync } from "node:sqlite"
import fs from "node:fs"
import path from "node:path"

const source = process.env.DATABASE_FILE || "/var/lib/interview-agent/interview.db"
const dir = process.env.BACKUP_DIR || "/var/lib/interview-agent/backups"
const keep = Number(process.env.KEEP || 7)

if (!fs.existsSync(source)) {
  console.error(`[backup] database not found: ${source}`)
  process.exit(1)
}
fs.mkdirSync(dir, { recursive: true })

const stamp = new Date().toISOString().replace(/[:.]/g, "-")
const out = path.join(dir, `interview-${stamp}.db`)

const db = new DatabaseSync(source)
try {
  db.exec("PRAGMA busy_timeout = 10000")
  db.exec(`VACUUM INTO '${out.replace(/'/g, "''")}'`)
} finally {
  db.close()
}

const size = fs.statSync(out).size
const files = fs.readdirSync(dir).filter((f) => f.endsWith(".db")).sort()
for (const f of files.slice(0, Math.max(0, files.length - keep))) fs.rmSync(path.join(dir, f))

console.log(`[backup] ${out} (${(size / 1024).toFixed(0)} KB), kept ${Math.min(files.length, keep)}`)
