import { EventEmitter } from "node:events"
import { IDLE_TIMER, type InterviewSetup, type InterviewTimerState, type InterviewView } from "../../shared/interview"
import type { Meeting, SessionState } from "../../shared/types"
import type { ChatService } from "./chat"
import type { RecordingSession } from "./session"
import type { SettingsStore } from "./settings"

/**
 * One interview = local timer + recording + auto-answer, started and stopped together.
 *
 * Recording starts first (loading the speech model can take a while on a cold start); once the
 * microphone is open, the interview timer transitions to "active".
 *
 * Events: "state" (InterviewView), "finished" (Meeting | null)
 */

interface Deps {
  session: RecordingSession
  chat: ChatService
  settings: SettingsStore
  meetings: { save(m: Meeting, quiet?: boolean): void }
  log: (level: "info" | "warn" | "error", msg: string, data?: unknown) => void
  draftIntervalMs?: number
}

const DEFAULT_DRAFT_INTERVAL_MS = 30_000

export class InterviewController extends EventEmitter {
  private setup: InterviewSetup | null = null
  private timer: InterviewTimerState = { ...IDLE_TIMER }
  private starting = false
  private finished: { meetingId: string | null } | null = null
  private draftTimer: NodeJS.Timeout | null = null

  constructor(private readonly deps: Deps) {
    super()
    deps.session.on("state", () => this.emitState())
  }

  liveElapsedSeconds(): number {
    if (this.timer.status === "active" && this.timer.startedAt !== null) {
      return Math.max(0, Math.floor((Date.now() - this.timer.startedAt) / 1000))
    }
    return this.timer.elapsedSeconds
  }

  view(): InterviewView {
    return {
      setup: this.setup,
      timer: { ...this.timer, elapsedSeconds: this.liveElapsedSeconds() },
      session: this.deps.session.state(),
      starting: this.starting,
      finished: this.finished
    }
  }

  async start(setup: InterviewSetup): Promise<InterviewView> {
    if (this.starting || this.timer.status === "active") return this.view()
    this.starting = true
    this.finished = null
    this.emitState()
    const t0 = Date.now()
    this.deps.log("info", "starting", { role: setup.role, jdChars: setup.jd.length, resumeChars: setup.resume.length })
    try {
      this.setup = setup
      this.timer = { ...IDLE_TIMER }
      this.deps.chat.clear()
      this.deps.chat.setInterviewPrompt(this.buildPrompt(setup))
      // Answer questions hands-free; the model decides what is a question ("questions" mode).
      // Chinese interviews: transcribe and answer in Chinese.
      this.deps.settings.update({ autoAnswer: "questions", audioLanguage: "zh", outputLanguage: "zh" })
      await this.deps.session.start()
      this.timer = { status: "active", startedAt: Date.now(), elapsedSeconds: 0, endReason: null }
      this.startDraftTimer()
      this.deps.log("info", "started", { role: setup.role, prepareMs: Date.now() - t0 })
      return this.view()
    } catch (err) {
      this.deps.log("error", "start failed", { error: (err as Error).message, ms: Date.now() - t0 })
      this.setup = null
      this.timer = { ...IDLE_TIMER }
      throw err
    } finally {
      this.starting = false
      this.emitState()
    }
  }

  /** End the active interview and persist the recorded transcript. */
  async end(): Promise<Meeting | null> {
    if (this.timer.status === "active") {
      this.timer = {
        status: "ended",
        startedAt: this.timer.startedAt,
        elapsedSeconds: this.liveElapsedSeconds(),
        endReason: "user"
      }
    }
    return this.stopRecording()
  }

  /** Cancel an interview in progress without saving. */
  async abort(): Promise<void> {
    this.stopDraftTimer()
    this.timer = { ...IDLE_TIMER }
    this.deps.session.cancel()
    this.deps.chat.setInterviewPrompt(null)
    this.setup = null
    this.finished = null
    this.emitState()
  }

  private async stopRecording(): Promise<Meeting | null> {
    this.stopDraftTimer()
    this.deps.chat.setInterviewPrompt(null)
    let meeting: Meeting | null = null
    if (this.deps.session.state().status !== "idle") {
      meeting = await this.deps.session.finish()
      if (meeting && this.setup) {
        meeting = { ...meeting, title: this.setup.role || meeting.title }
        this.deps.meetings.save(meeting)
      }
    }
    this.deps.log("info", "ended", { reason: this.timer.endReason, elapsedSeconds: this.timer.elapsedSeconds, meetingId: meeting?.id ?? null })
    // Recorded in the view so the app window leaves the live page however the end was triggered.
    this.finished = { meetingId: meeting?.id ?? null }
    this.emit("finished", meeting)
    this.emitState()
    return meeting
  }

  /** Build the interview-specific system prompt from the job description and résumé. */
  private buildPrompt(setup: InterviewSetup): string {
    return [
      `你在帮助用户进行一场真实的面试。用中文回答，直接给出用户可以说出口的回答，不要给"你可以这样说"之类的建议。`,
      `回答格式：先用一句加粗的话直接回答，再列 2-3 个要点。尽量引用简历里的具体经历和数据。`,
      "",
      `## 岗位：${setup.role}`,
      setup.jd.trim(),
      "",
      "## 我的简历",
      setup.resume.trim()
    ].join("\n")
  }

  private startDraftTimer(): void {
    this.stopDraftTimer()
    const intervalMs = this.deps.draftIntervalMs ?? DEFAULT_DRAFT_INTERVAL_MS
    if (intervalMs <= 0) return
    this.draftTimer = setInterval(() => this.saveDraft(), intervalMs)
    this.draftTimer.unref?.()
  }

  private stopDraftTimer(): void {
    if (!this.draftTimer) return
    clearInterval(this.draftTimer)
    this.draftTimer = null
  }

  private saveDraft(): void {
    const draft = this.deps.session.draft()
    if (!draft || !this.setup) return
    this.deps.meetings.save(
      { ...draft, title: this.setup.role || draft.title, localOnly: true },
      true
    )
  }

  private emitState() { this.emit("state", this.view()) }
}

export type { SessionState }
