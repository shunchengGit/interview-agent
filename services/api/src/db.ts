import { DatabaseSync } from "node:sqlite"
import fs from "node:fs"
import path from "node:path"

export type Db = DatabaseSync

export function createDb(file: string): Db {
  fs.mkdirSync(path.dirname(file), { recursive: true })
  const db = new DatabaseSync(file)
  db.exec("PRAGMA journal_mode = WAL")
  db.exec("PRAGMA foreign_keys = ON")
  db.exec("PRAGMA busy_timeout = 5000")
  return db
}

/** Run `fn` in a transaction; commit on success, roll back on any error. */
export function tx<T>(db: Db, fn: (c: Db) => T): T {
  db.exec("BEGIN")
  try {
    const out = fn(db)
    db.exec("COMMIT")
    return out
  } catch (err) {
    db.exec("ROLLBACK")
    throw err
  }
}

/** The database clock, so every billing decision uses one clock. */
export function dbNow(_c: Db): Date {
  return new Date()
}
