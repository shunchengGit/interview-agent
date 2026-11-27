import fs from "node:fs"
import path from "node:path"
import { fileURLToPath } from "node:url"
import mysql from "mysql2/promise"

const dir = path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "migrations")

/** Apply every migrations/*.sql not yet recorded in schema_migrations, in file-name order. */
export async function migrate(url: string, log: (m: string) => void = console.log): Promise<string[]> {
  const c = await mysql.createConnection({ uri: url, multipleStatements: true, timezone: "Z" })
  try {
    await c.query(`CREATE TABLE IF NOT EXISTS schema_migrations (
      name VARCHAR(128) PRIMARY KEY, applied_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3)) ENGINE=InnoDB`)
    const [rows] = await c.query("SELECT name FROM schema_migrations")
    const done = new Set((rows as Array<{ name: string }>).map((r) => r.name))
    const applied: string[] = []
    for (const file of fs.readdirSync(dir).filter((f) => f.endsWith(".sql")).sort()) {
      if (done.has(file)) continue
      // MySQL DDL is not transactional; a failed migration must be fixed by hand. Keep each file small.
      await c.query(fs.readFileSync(path.join(dir, file), "utf8"))
      await c.query("INSERT INTO schema_migrations (name) VALUES (?)", [file])
      log(`applied ${file}`)
      applied.push(file)
    }
    return applied
  } finally {
    await c.end()
  }
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const url = process.env.DATABASE_URL
  if (!url) throw new Error("DATABASE_URL is not set")
  migrate(url).then((a) => console.log(a.length ? "done" : "up to date"))
}
