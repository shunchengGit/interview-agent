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
  meetings: { save(m: Meeting): void }
}

export class InterviewController extends EventEmitter {
  private setup: InterviewSetup | null = null
  private starting = false
  private finished: { meetingId: string | null } | null = null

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
    try {
      this.applyPrompt(setup)
      this.setup = setup
      this.deps.billing.reset()
      this.deps.chat.clear()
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
        throw err
      }
      return this.view()
    } catch (err) {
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
    await this.deps.billing.end()
    this.deps.session.cancel()
    this.setup = null
    this.finished = null
    this.emitState()
  }

  private async stopRecording(): Promise<Meeting | null> {
    let meeting: Meeting | null = null
    if (this.deps.session.state().status !== "idle") {
      meeting = await this.deps.session.finish()
      if (meeting && this.setup) {
        // Keep the role and the charge with the saved meeting, for the history list.
        meeting = { ...meeting, title: this.setup.role || meeting.title, billing: this.billingSummary(this.deps.billing.get()) }
        this.deps.meetings.save(meeting)
      }
    }
    // Recorded in the view so the app window leaves the live page however the end was triggered.
    this.finished = { meetingId: meeting?.id ?? null }
    this.emit("finished", meeting)
    this.emitState()
    return meeting
  }

  private billingSummary(b: BillingState) {
    return { billedMinutes: b.billedMinutes, costFen: b.costFen, endReason: b.endReason }
  }

  /**
   * The model gets the résumé and the job description through the active prompt (Meetingly's mechanism for
   * instructions), so answers draw on both. One prompt, rewritten per interview.
   */
  private applyPrompt(setup: InterviewSetup) {
    const content = [
      "你在帮助用户进行一场真实的面试。用中文回答，直接给出用户可以说出口的回答，不要给“你可以这样说”之类的建议。",
      "回答格式：先用一句加粗的话直接回答，再列 2–3 个要点。尽量引用简历里的具体经历和数据。",
      "",
      `## 岗位：${setup.role}`,
      setup.jd.trim(),
      "",
      "## 我的简历",
      setup.resume.trim()
    ].join("\n")
    const s = this.deps.settings.get()
    const id = "interview"
    const others = s.prompts.filter((p) => p.id !== id)
    this.deps.settings.update({ prompts: [{ id, title: "面试", content }, ...others], activePromptId: id })
  }

  private emitState() { this.emit("state", this.view()) }
}

export type { SessionState }
