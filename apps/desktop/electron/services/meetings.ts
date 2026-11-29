import fs from "node:fs"
import path from "node:path"
import { EventEmitter } from "node:events"
import type { Meeting } from "../../shared/types"

/**
 * Meetings persisted as one JSON file per meeting inside `<dir>/<id>.json`, newest first in memory.
 * Automatically migrates legacy single-file `meetings.json` on first load.
 * Events: "changed", "changed-quiet"
 */
export class MeetingStore extends EventEmitter {
  private cache: Meeting[] | null = null
  private readonly dir: string
  private readonly legacyFile: string | null
  private readonly writeQueue = new Map<string, Promise<void>>()

  constructor(fileOrDir: string) {
    super()
    if (fileOrDir.endsWith(".json")) {
      this.legacyFile = fileOrDir
      this.dir = fileOrDir.slice(0, -5)
    } else {
      this.legacyFile = null
      this.dir = fileOrDir
    }
  }

  list(): Meeting[] {
    return this.all().map((m) => ({ ...m }))
  }

  get(id: string): Meeting | null {
    const found = this.all().find((m) => m.id === id)
    return found ? { ...found } : null
  }

  /** `quiet` writes without bumping updatedAt or emitting "changed" (used for periodic drafts and sync). */
  save(meeting: Meeting, quiet = false): void {
    const all = this.all()
    const index = all.findIndex((m) => m.id === meeting.id)
    const stamped = quiet ? { ...meeting } : { ...meeting, updatedAt: Date.now() }
    if (index >= 0) all[index] = stamped
    else all.unshift(stamped)
    all.sort((a, b) => b.startTime - a.startTime)

    this.enqueue(stamped.id, async () => {
      await fs.promises.mkdir(this.dir, { recursive: true })
      const target = this.meetingPath(stamped.id)
      const tmp = `${target}.${process.pid}.tmp`
      await fs.promises.writeFile(tmp, JSON.stringify(stamped, null, 2))
      await fs.promises.rename(tmp, target)
    })

    this.emit(quiet ? "changed-quiet" : "changed")
  }

  delete(id: string): boolean {
    const all = this.all()
    const next = all.filter((m) => m.id !== id)
    if (next.length === all.length) return false
    this.cache = next

    this.enqueue(id, async () => {
      await fs.promises.unlink(this.meetingPath(id)).catch((err: NodeJS.ErrnoException) => {
        if (err.code !== "ENOENT") throw err
      })
    })

    this.emit("changed")
    return true
  }

  /** Wait for all pending disk writes/deletes to finish. */
  async flush(): Promise<void> {
    await Promise.all([...this.writeQueue.values()])
  }

  private enqueue(id: string, task: () => Promise<void>): void {
    const prev = this.writeQueue.get(id) ?? Promise.resolve()
    const next = prev
      .then(task)
      .catch((err) => {
        console.error(`[meetings] failed to persist meeting ${id}:`, err)
      })
      .finally(() => {
        if (this.writeQueue.get(id) === next) this.writeQueue.delete(id)
      })
    this.writeQueue.set(id, next)
  }

  private meetingPath(id: string): string {
    const safe = id.replace(/[^a-zA-Z0-9._-]/g, "_")
    return path.join(this.dir, `${safe}.json`)
  }

  private all(): Meeting[] {
    if (this.cache) return this.cache
    this.migrateLegacyIfNeeded()

    const loaded: Meeting[] = []
    try {
      if (fs.existsSync(this.dir)) {
        for (const entry of fs.readdirSync(this.dir)) {
          if (!entry.endsWith(".json") || entry.startsWith("._")) continue
          const full = path.join(this.dir, entry)
          try {
            const parsed = JSON.parse(fs.readFileSync(full, "utf8")) as Meeting
            if (parsed && typeof parsed.id === "string") loaded.push(parsed)
          } catch (err) {
            console.error(`[meetings] failed to read ${entry}:`, err)
          }
        }
      }
    } catch (err) {
      console.error("[meetings] failed to scan store:", err)
    }

    loaded.sort((a, b) => b.startTime - a.startTime)
    this.cache = loaded
    return this.cache
  }

  private migrateLegacyIfNeeded(): void {
    if (!this.legacyFile || !fs.existsSync(this.legacyFile)) return
    try {
      const parsed = JSON.parse(fs.readFileSync(this.legacyFile, "utf8"))
      if (Array.isArray(parsed)) {
        fs.mkdirSync(this.dir, { recursive: true })
        for (const item of parsed) {
          if (!item || typeof item.id !== "string") continue
          const target = this.meetingPath(item.id)
          if (!fs.existsSync(target)) {
            fs.writeFileSync(target, JSON.stringify(item, null, 2))
          }
        }
      }
      fs.renameSync(this.legacyFile, `${this.legacyFile}.bak`)
    } catch (err) {
      console.error("[meetings] failed to migrate legacy meetings.json:", err)
    }
  }
}
