import { describe, expect, it } from "vitest"
import { EventEmitter } from "node:events"
import { describeLlmError, isLocalBaseUrl, normalizeBaseUrl, validateLlmConfig } from "../electron/services/llm"
import { InterviewController } from "../electron/services/interview"
import { isLikelyTextOnlyModel, isLlmVerified, llmConfigSignature, type Meeting, type SessionState } from "../shared/types"

describe("direct LLM config helpers", () => {
  it("normalizes trailing slashes and /chat/completions suffix", () => {
    expect(normalizeBaseUrl(" https://api.deepseek.com/v1/ ")).toBe("https://api.deepseek.com/v1")
    expect(normalizeBaseUrl("https://api.openai.com/v1/chat/completions")).toBe("https://api.openai.com/v1")
    expect(normalizeBaseUrl("https://ark.cn-beijing.volces.com/api/v3/chat/completions/")).toBe("https://ark.cn-beijing.volces.com/api/v3")
  })

  it("detects local endpoints that do not require an API key", () => {
    expect(isLocalBaseUrl("http://localhost:11434/v1")).toBe(true)
    expect(isLocalBaseUrl("http://127.0.0.1:8000/v1")).toBe(true)
    expect(isLocalBaseUrl("https://api.deepseek.com/v1")).toBe(false)
  })

  it("validates required fields and allows empty key for localhost", () => {
    expect(validateLlmConfig({ baseUrl: "", apiKey: "sk-1", model: "deepseek-chat" }).ok).toBe(false)
    expect(validateLlmConfig({ baseUrl: "not-a-url", apiKey: "sk-1", model: "deepseek-chat" }).ok).toBe(false)
    expect(validateLlmConfig({ baseUrl: "https://api.deepseek.com/v1", apiKey: "", model: "deepseek-chat" }).ok).toBe(false)
    expect(validateLlmConfig({ baseUrl: "https://api.deepseek.com/v1", apiKey: "sk-1", model: "" }).ok).toBe(false)
    expect(validateLlmConfig({ baseUrl: "https://api.deepseek.com/v1", apiKey: "sk-1", model: "deepseek-chat" }).ok).toBe(true)
    expect(validateLlmConfig({ baseUrl: "http://localhost:11434/v1", apiKey: "", model: "qwen2.5:7b" }).ok).toBe(true)
  })

  it("maps HTTP and network errors into actionable Chinese messages", () => {
    expect(describeLlmError({ status: 401, message: "Unauthorized" })).toContain("API Key")
    expect(describeLlmError({ status: 404, message: "Not Found" })).toContain("Base URL")
    expect(describeLlmError({ status: 429, message: "Rate limit" })).toContain("限流")
    expect(describeLlmError(new Error("fetch failed"))).toContain("无法连接")
  })

  it("tracks verification fingerprint without storing plaintext API key and invalidates on change", () => {
    const cfg = { baseUrl: "https://api.deepseek.com/v1/", apiKey: "sk-secret-abc", model: "deepseek-chat" }
    const sig = llmConfigSignature(cfg)
    expect(sig).not.toContain("sk-secret-abc")
    expect(isLlmVerified({ ...cfg, verifiedKey: sig })).toBe(true)
    // Changing key or model invalidates verification
    expect(isLlmVerified({ ...cfg, apiKey: "sk-other-key", verifiedKey: sig })).toBe(false)
    expect(isLlmVerified({ ...cfg, model: "gpt-4o-mini", verifiedKey: sig })).toBe(false)
  })

  it("identifies common text-only models for vision hint", () => {
    expect(isLikelyTextOnlyModel("deepseek-chat")).toBe(true)
    expect(isLikelyTextOnlyModel("deepseek-reasoner")).toBe(true)
    expect(isLikelyTextOnlyModel("qwen-plus")).toBe(true)
    expect(isLikelyTextOnlyModel("gpt-4o")).toBe(false)
    expect(isLikelyTextOnlyModel("qwen-vl-max")).toBe(false)
    expect(isLikelyTextOnlyModel("gemini-2.5-flash")).toBe(false)
  })
})

describe("InterviewController (standalone local timer)", () => {
  it("starts, tracks local timer, ends, and saves meeting without billing", async () => {
    const saved: Meeting[] = []
    class FakeSession extends EventEmitter {
      private st: SessionState = { status: "idle", startedAt: null, notice: null, connected: false, audioSource: "both", audioDeviceId: "" }
      state() { return this.st }
      async start() {
        this.st = { ...this.st, status: "recording", startedAt: Date.now(), connected: true }
        this.emit("state", this.st)
      }
      async finish(): Promise<Meeting> {
        const now = Date.now()
        this.st = { ...this.st, status: "idle", connected: false }
        this.emit("state", this.st)
        return {
          id: "m1",
          title: "Untitled",
          startTime: now - 5000,
          endTime: now,
          duration: 5000,
          transcript: [],
          fullTranscriptText: "",
          language: "zh",
          status: "completed",
          createdAt: now,
          updatedAt: now
        }
      }
      cancel() { this.st = { ...this.st, status: "idle" } }
      draft() { return null }
    }

    const session = new FakeSession()
    const chat = { clear() {}, setInterviewPrompt() {} }
    const settings = { update() {} }
    const ctrl = new InterviewController({
      session: session as never,
      chat: chat as never,
      settings: settings as never,
      meetings: { save: (m) => saved.push(m) },
      log: () => {},
      draftIntervalMs: 0
    })

    const started = await ctrl.start({ role: "前端工程师", jd: "React + TS", resume: "5 年经验" })
    expect(started.timer.status).toBe("active")
    expect(started.timer.startedAt).not.toBeNull()

    const ended = await ctrl.end()
    expect(ended?.title).toBe("前端工程师")
    expect(ended?.billing).toBeUndefined()
    expect(saved).toHaveLength(1)
    expect(ctrl.view().timer.status).toBe("ended")
    expect(ctrl.view().finished).toEqual({ meetingId: "m1" })
  })
})
