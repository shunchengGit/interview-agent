import fs from "node:fs"
import path from "node:path"
import { fileURLToPath } from "node:url"
import { DatabaseSync } from "node:sqlite"

/** The migrations folder, whether running from src/ (tsx, vitest) or dist/src/ (built). */
function migrationsDir(): string {
  const here = path.dirname(fileURLToPath(import.meta.url))
  const candidates = [
    path.resolve(process.cwd(), "migrations"),        // cwd is services/api (systemd, npm scripts)
    path.join(here, "..", "migrations"),              // src/migrate.ts → services/api/migrations
    path.join(here, "..", "..", "migrations")         // dist/src/migrate.js → services/api/migrations
  ]
  for (const c of candidates) if (fs.existsSync(c)) return c
  throw new Error(`migrations folder not found (looked in ${candidates.join(", ")})`)
}

const dir = migrationsDir()

/** Apply every migrations/*.sql not yet recorded in schema_migrations, in file-name order. */
export function migrate(file: string, log: (m: string) => void = console.log): string[] {
  fs.mkdirSync(path.dirname(file), { recursive: true })
  const db = new DatabaseSync(file)
  db.exec("PRAGMA journal_mode = WAL")
  db.exec("PRAGMA foreign_keys = ON")
  try {
    db.exec(`CREATE TABLE IF NOT EXISTS schema_migrations (
      name TEXT PRIMARY KEY, applied_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')))`)
    const done = new Set((db.prepare("SELECT name FROM schema_migrations").all() as Array<{ name: string }>).map((r) => r.name))
    const applied: string[] = []
    // Skip AppleDouble sidecars ("._name.sql") that macOS tar leaves behind: they are resource forks, not SQL.
    for (const f of fs.readdirSync(dir).filter((f) => f.endsWith(".sql") && !f.startsWith("._")).sort()) {
      if (done.has(f)) continue
      db.exec(fs.readFileSync(path.join(dir, f), "utf8"))
      db.prepare("INSERT INTO schema_migrations (name) VALUES (?)").run(f)
      log(`applied ${f}`)
      applied.push(f)
    }
    return applied
  } finally {
    db.close()
  }
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const file = process.env.DATABASE_FILE
  if (!file) throw new Error("DATABASE_FILE is not set")
  const a = migrate(file)
  console.log(a.length ? "done" : "up to date")
}
