import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import { afterEach, describe, expect, it } from "vitest"
import { MeetingStore } from "../electron/services/meetings"
import type { Meeting } from "../shared/types"

const tempDirs: string[] = []

afterEach(() => {
  while (tempDirs.length > 0) {
    fs.rmSync(tempDirs.pop()!, { recursive: true, force: true })
  }
})

function makeTempDir(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "ia-meetings-"))
  tempDirs.push(dir)
  return dir
}

function makeMeeting(id: string, startTime: number, title = id): Meeting {
  return {
    id,
    title,
    startTime,
    endTime: startTime + 60_000,
    duration: 60_000,
    transcript: [{ text: "hello", timestamp: startTime, confidence: 1, speaker: null, channel: "them" }],
    fullTranscriptText: "Them: hello",
    language: "zh",
    status: "completed",
    createdAt: startTime,
    updatedAt: startTime
  }
}

describe("MeetingStore", () => {
  it("stores each meeting in its own file, updates in place, sorts newest first, and deletes cleanly", async () => {
    const dir = makeTempDir()
    const legacyPath = path.join(dir, "meetings.json")
    const store = new MeetingStore(legacyPath)

    const m1 = makeMeeting("m1", 1000, "First")
    const m2 = makeMeeting("m2", 2000, "Second")
    store.save(m1)
    store.save(m2)
    await store.flush()

    expect(fs.existsSync(path.join(dir, "meetings", "m1.json"))).toBe(true)
    expect(fs.existsSync(path.join(dir, "meetings", "m2.json"))).toBe(true)
    expect(store.list().map((m) => m.id)).toEqual(["m2", "m1"])

    store.save({ ...m1, title: "First Updated" }, true)
    await store.flush()

    // Reload from disk in a fresh store instance
    const reloaded = new MeetingStore(legacyPath)
    expect(reloaded.get("m1")?.title).toBe("First Updated")
    expect(reloaded.get("m1")?.updatedAt).toBe(1000)

    expect(reloaded.delete("m1")).toBe(true)
    expect(reloaded.delete("missing")).toBe(false)
    await reloaded.flush()
    expect(fs.existsSync(path.join(dir, "meetings", "m1.json"))).toBe(false)
    expect(fs.existsSync(path.join(dir, "meetings", "m2.json"))).toBe(true)
  })

  it("migrates legacy single-file meetings.json into per-meeting files and keeps .bak", async () => {
    const dir = makeTempDir()
    const legacyPath = path.join(dir, "meetings.json")
    const m1 = makeMeeting("legacy-1", 1000)
    const m2 = makeMeeting("legacy-2", 3000)
    fs.writeFileSync(legacyPath, JSON.stringify([m1, m2]))

    const store = new MeetingStore(legacyPath)
    expect(store.list().map((m) => m.id)).toEqual(["legacy-2", "legacy-1"])
    expect(fs.existsSync(legacyPath)).toBe(false)
    expect(fs.existsSync(`${legacyPath}.bak`)).toBe(true)
    expect(fs.existsSync(path.join(dir, "meetings", "legacy-1.json"))).toBe(true)
    expect(fs.existsSync(path.join(dir, "meetings", "legacy-2.json"))).toBe(true)
  })

  it("skips corrupt and AppleDouble files without losing valid meetings", async () => {
    const dir = makeTempDir()
    const meetingsDir = path.join(dir, "meetings")
    fs.mkdirSync(meetingsDir, { recursive: true })
    fs.writeFileSync(path.join(meetingsDir, "valid.json"), JSON.stringify(makeMeeting("valid", 5000)))
    fs.writeFileSync(path.join(meetingsDir, "corrupt.json"), "{not-valid-json")
    fs.writeFileSync(path.join(meetingsDir, "._valid.json"), "binary-appledouble")

    const store = new MeetingStore(path.join(dir, "meetings.json"))
    expect(store.list().map((m) => m.id)).toEqual(["valid"])
  })
})
