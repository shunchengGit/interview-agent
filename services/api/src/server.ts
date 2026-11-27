import { buildApp } from "./app.js"
import { loadConfig } from "./config.js"
import { createPool } from "./db.js"
import { sweepStale } from "./interviews.js"
import { migrate } from "./migrate.js"

const cfg = loadConfig()
await migrate(cfg.databaseUrl)
const db = createPool(cfg.databaseUrl)
const app = buildApp(db, cfg)

// Close interviews whose client vanished, so they stop holding the one-open-interview slot.
const sweep = setInterval(() => { sweepStale(db).catch((e) => console.error("[sweep]", e)) }, 30_000)
sweep.unref()

await app.listen({ host: cfg.host, port: cfg.port })
console.log(`[api] listening on ${cfg.host}:${cfg.port}`)

for (const sig of ["SIGINT", "SIGTERM"] as const) {
  process.on(sig, async () => {
    clearInterval(sweep)
    await app.close()
    await db.end()
    process.exit(0)
  })
}
