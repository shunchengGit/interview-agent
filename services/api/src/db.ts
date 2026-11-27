import mysql, { type Pool, type PoolConnection } from "mysql2/promise"

export type Db = Pool
export type Tx = PoolConnection

export function createPool(url: string): Pool {
  return mysql.createPool({
    uri: url,
    connectionLimit: 10,
    // All DATETIME values are UTC. Billing compares server times only.
    timezone: "Z",
    dateStrings: false,
    supportBigNumbers: true,
    bigNumberStrings: false,
    multipleStatements: false
  })
}

/** Run `fn` in a transaction; commit on success, roll back on any error. */
export async function tx<T>(db: Pool, fn: (c: Tx) => Promise<T>): Promise<T> {
  const c = await db.getConnection()
  try {
    await c.beginTransaction()
    const out = await fn(c)
    await c.commit()
    return out
  } catch (err) {
    await c.rollback().catch(() => {})
    throw err
  } finally {
    c.release()
  }
}

/** The database clock, so every billing decision uses one clock regardless of which app server handles it. */
export async function dbNow(c: Pool | Tx): Promise<Date> {
  const [rows] = await c.query("SELECT UTC_TIMESTAMP(3) AS now")
  return (rows as Array<{ now: Date }>)[0]!.now
}
