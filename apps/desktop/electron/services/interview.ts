import { EventEmitter } from "node:events"
import type { BillingState } from "../../shared/account"
import type { InterviewSetup, InterviewView } from "../../shared/interview"
import type { Meeting, SessionState } from "../../shared/types"
import type { BillingService } from "./billing"
import type { ChatService } from "./chat"
import type { RecordingSession } from "./session"
import type { SettingsStore } from "./settings"
import { ApiRequestError } from "./account"

/**
 * One interview = billing + recording + auto-answer, started and stopped together.
 *
 * Order matters for money: recording starts first (loading the speech model can take a while on a cold start, and
 * that is not interview time), billing second, as soon as the microphone is open. If billing fails to start,
 * recording is cancelled at once. If the server ends billing (balance ran out, connection lost), recording is
 * stopped and the transcript so far is saved.
 *
 * Events: "state" (InterviewView), "finished" (Meeting | null)
 */

interface Deps {
  billing: BillingService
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
  private starting = false
  private finished: { meetingId: string | null } | null = null
  private draftTimer: NodeJS.Timeout | null = null

  constructor(private readonly deps: Deps) {
    super()
    deps.billing.on("state", () => this.emitState())
    deps.session.on("state", () => this.emitState())
    // The server ended it: stop recording, keep what was heard.
    deps.billing.on("ended", () => void this.stopRecording())
  }

  view(): InterviewView {
    return { setup: this.setup, billing: this.deps.billing.get(), session: this.deps.session.state(), starting: this.starting, finished: this.finished }
  }

  async start(setup: InterviewSetup): Promise<InterviewView> {
    if (this.starting || this.deps.billing.get().status === "active") return this.view()
    this.starting = true
    this.finished = null
    this.emitState()
    const t0 = Date.now()
    this.deps.log("info", "starting", { role: setup.role, jdChars: setup.jd.length, resumeChars: setup.resume.length })
    try {
      this.setup = setup
      this.deps.billing.reset()
      this.deps.chat.clear()
      this.deps.chat.setInterviewPrompt(this.buildPrompt(setup))
      // Answer questions hands-free; the model decides what is a question ("questions" mode).
      // Chinese interviews: transcribe and answer in Chinese.
      this.deps.settings.update({ autoAnswer: "questions", audioLanguage: "zh", outputLanguage: "zh" })
      // Recording first: loading the speech model can take up to ~20 s on a cold start, and that time is
      // not the user's interview. Billing starts when the microphone is actually open; if it fails to start,
      // recording stops again and nothing is charged.
      await this.deps.session.start()
      try {
        await this.deps.billing.start()
      } catch (err) {
        this.deps.session.cancel()
        this.deps.log("error", "billing start failed, recording cancelled", { error: (err as Error).message })
        throw err
      }
      this.startDraftTimer()
      this.deps.log("info", "started", { role: setup.role, prepareMs: Date.now() - t0 })
      return this.view()
    } catch (err) {
      this.deps.log("error", "start failed", { error: (err as Error).message, ms: Date.now() - t0 })
      if (!(err instanceof ApiRequestError)) this.setup = null
      throw err
    } finally {
      this.starting = false
      this.emitState()
    }
  }

  /** The user ended it. Billing stops first, then the transcript is saved. */
  async end(): Promise<Meeting | null> {
    await this.deps.billing.end()
    return this.stopRecording()
  }

  /** Signing out ends an interview in progress without asking. */
  async abort(): Promise<void> {
    this.stopDraftTimer()
    await this.deps.billing.end()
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
        // Keep the role and the charge with the saved meeting, for the history list.
        meeting = { ...meeting, title: this.setup.role || meeting.title, billing: this.billingSummary(this.deps.billing.get()) }
        this.deps.meetings.save(meeting)
      }
    }
    const b = this.deps.billing.get()
    this.deps.log("info", "ended", { reason: b.endReason, billedMinutes: b.billedMinutes, costFen: b.costFen, meetingId: meeting?.id ?? null })
    // Recorded in the view so the app window leaves the live page however the end was triggered.
    this.finished = { meetingId: meeting?.id ?? null }
    this.emit("finished", meeting)
    this.emitState()
    return meeting
  }

  private billingSummary(b: BillingState) {
    return { billedMinutes: b.billedMinutes, costFen: b.costFen, endReason: b.endReason }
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
      { ...draft, title: this.setup.role || draft.title, localOnly: true, billing: this.billingSummary(this.deps.billing.get()) },
      true
    )
  }

  private emitState() { this.emit("state", this.view()) }
}

export type { SessionState }
