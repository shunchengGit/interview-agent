import fs from "node:fs"
import path from "node:path"
import { randomUUID } from "node:crypto"
import { EventEmitter } from "node:events"
import {
  DEFAULT_LLM_CONFIG,
  DEFAULT_PROMPT,
  DEFAULT_SETTINGS,
  DEFAULT_SHORTCUTS,
  LANGUAGES,
  LEGACY_DEFAULT_SHORTCUTS,
  RETIRED_DEFAULT_SHORTCUTS,
  LEGACY_DEFAULT_SYSTEM_PROMPTS,
  type LlmConfig,
  type Prompt,
  type Settings,
  type SettingsView,
  type ShortcutAction
} from "../../shared/types"
import type { LanguageCode } from "../../shared/types"
import { resolveLocale } from "../../shared/i18n"

/**
 * Persistent JSON settings. One file, one object, atomic writes.
 */
export class SettingsStore extends EventEmitter {
  private data: Settings
  private shortcutConflicts: ShortcutAction[] = []

  constructor(
    private readonly file: string,
    private readonly meta: { version: string; platform: string; locale?: string } = { version: "0.0.0", platform: process.platform }
  ) {
    super()
    this.data = this.load()
    if (!this.data.deviceId) {
      this.data.deviceId = randomUUID().replace(/-/g, "")
      this.persist()
    }
  }

  get(): Settings {
    return {
      ...this.data,
      llm: { ...this.data.llm },
      prompts: this.data.prompts.map((p) => ({ ...p }))
    }
  }

  update(patch: Partial<Settings>): Settings {
    const merged: Settings = {
      ...this.data,
      ...patch,
      llm: patch.llm ? { ...this.data.llm, ...patch.llm } : this.data.llm
    }
    const next = normalize(merged)
    this.data = next
    this.persist()
    this.emit("change", this.get())
    return this.get()
  }

  onChange(listener: (settings: Settings) => void): () => void {
    this.on("change", listener)
    return () => this.off("change", listener)
  }

  deviceId(): string {
    return this.data.deviceId
  }

  /** The interface language: the system language when Meetingly speaks it, else English. */
  uiLocale(): LanguageCode {
    return resolveLocale("auto", this.meta.locale ?? "en")
  }

  /** This build's version (sent to the relay, which treats builds before accounts as guests). */
  appVersion(): string {
    return this.meta.version
  }

  activePrompt(): Prompt {
    return this.data.prompts.find((p) => p.id === this.data.activePromptId) ?? this.data.prompts[0] ?? DEFAULT_PROMPT
  }

  /** Recorded by the shortcut manager; not persisted. */
  setShortcutConflicts(actions: ShortcutAction[]): void {
    this.shortcutConflicts = actions
    this.emit("conflicts", actions)
  }

  view(): SettingsView {
    const settings = this.get()
    return {
      ...settings,
      cloud: null,
      version: this.meta.version,
      platform: this.meta.platform,
      uiLocale: this.uiLocale(),
      shortcutConflicts: [...this.shortcutConflicts]
    }
  }

  private load(): Settings {
    try {
      if (fs.existsSync(this.file)) {
        if (process.platform !== "win32") {
          // Upgrade permissions even when a valid existing device id means no write is needed.
          try { fs.chmodSync(this.file, 0o600); fs.chmodSync(path.dirname(this.file), 0o700) }
          catch { console.warn("[settings] could not tighten existing settings permissions") }
        }
        const raw = JSON.parse(fs.readFileSync(this.file, "utf8")) as Partial<Settings> & { __v?: number }
        // v2: "microphone" used to be the silent default; nobody chose it. Move to mic + system.
        if ((raw.__v ?? 1) < 2 && raw.audioSource === "microphone") raw.audioSource = "both"
        // v3 (1.2.5): auto-answer became a Pro feature, off until turned on. It used to be on by default, so turn it
        // off once; on a paying account the next sync brings back what the account has.
        if ((raw.__v ?? 1) < 3) raw.autoAnswer = "off"
        return normalize({ ...DEFAULT_SETTINGS, ...raw })
      }
    } catch (err) {
      console.error("[settings] failed to read settings, using defaults:", err)
    }
    // A new install transcribes the system language, like the interface; the panel's Settings tab changes it.
    return normalize({ ...DEFAULT_SETTINGS, audioLanguage: this.uiLocale() })
  }

  private persist(): void {
    try {
      fs.mkdirSync(path.dirname(this.file), { recursive: true, mode: 0o700 })
      const tmp = `${this.file}.tmp`
      fs.writeFileSync(tmp, JSON.stringify({ ...this.data, __v: SETTINGS_VERSION }, null, 2), { mode: 0o600 })
      if (process.platform !== "win32") fs.chmodSync(tmp, 0o600)
      fs.renameSync(tmp, this.file)
    } catch (err) {
      console.error("[settings] failed to write settings:", err)
    }
  }
}

const SETTINGS_VERSION = 3

export function normalize(s: Settings): Settings {
  const squash = (t: string) => t.replace(/\s+/g, " ").trim()
  const prompts = (Array.isArray(s.prompts) && s.prompts.length > 0
    ? s.prompts.filter((p) => p && typeof p.id === "string" && typeof p.content === "string")
    : [DEFAULT_PROMPT]
  ).map((p) =>
    // A prompt still on an earlier default follows the current one; edited prompts stay as they are.
    LEGACY_DEFAULT_SYSTEM_PROMPTS.some((old) => squash(p.content) === squash(old)) ? { ...p, content: DEFAULT_PROMPT.content } : p
  )
  if (prompts.length === 0) prompts.push({ ...DEFAULT_PROMPT })
  const activePromptId = prompts.some((p) => p.id === s.activePromptId) ? s.activePromptId : prompts[0].id
  const shortcuts = { ...DEFAULT_SHORTCUTS }
  for (const key of Object.keys(DEFAULT_SHORTCUTS) as ShortcutAction[]) {
    const v = s.shortcuts?.[key]
    // A shortcut still on an earlier default (Ctrl+Alt chords, Ctrl+C for chat) follows the current one;
    // custom ones stay.
    if (typeof v === "string" && v.trim() !== LEGACY_DEFAULT_SHORTCUTS[key] && v.trim() !== RETIRED_DEFAULT_SHORTCUTS[key]) shortcuts[key] = v.trim()
  }
  const cleanStr = (v: unknown, fallback = "") => (typeof v === "string" ? v.trim() : fallback)
  const rawLlm = (s.llm && typeof s.llm === "object" ? s.llm : {}) as Partial<LlmConfig>
  const llm: LlmConfig = {
    baseUrl: cleanStr(rawLlm.baseUrl, DEFAULT_LLM_CONFIG.baseUrl),
    apiKey: cleanStr(rawLlm.apiKey, DEFAULT_LLM_CONFIG.apiKey),
    model: cleanStr(rawLlm.model, DEFAULT_LLM_CONFIG.model),
    visionModel: cleanStr(rawLlm.visionModel, DEFAULT_LLM_CONFIG.visionModel),
    visionBaseUrl: cleanStr(rawLlm.visionBaseUrl, DEFAULT_LLM_CONFIG.visionBaseUrl),
    visionApiKey: cleanStr(rawLlm.visionApiKey, DEFAULT_LLM_CONFIG.visionApiKey),
    verifiedKey: cleanStr(rawLlm.verifiedKey, ""),
    verifiedAt: typeof rawLlm.verifiedAt === "number" && Number.isFinite(rawLlm.verifiedAt) ? rawLlm.verifiedAt : null,
    verifiedLatencyMs: typeof rawLlm.verifiedLatencyMs === "number" && Number.isFinite(rawLlm.verifiedLatencyMs) ? rawLlm.verifiedLatencyMs : null
  }
  return {
    ...s,
    deviceId: typeof s.deviceId === "string" && /^[a-zA-Z0-9_-]{8,64}$/.test(s.deviceId) ? s.deviceId : "",
    prompts: prompts.length > 0 ? prompts : [DEFAULT_PROMPT],
    activePromptId,
    shortcuts,
    llm,
    cloud: null,
    resume: typeof s.resume === "string" ? s.resume : "",
    lastJd: typeof s.lastJd === "string" ? s.lastJd : "",
    outputLanguage: LANGUAGES.some((l) => l.code === s.outputLanguage) ? s.outputLanguage : "en",
    audioLanguage: LANGUAGES.some((l) => l.code === s.audioLanguage) ? s.audioLanguage : "en",
    transcriptionEngine: s.transcriptionEngine === "cloud" ? "cloud" : "local",
    autoLaunch: s.autoLaunch === true,
    stealth: s.stealth !== false,
    // Between 0.3 (still readable over a busy screen) and 1 (solid).
    opacity: typeof s.opacity === "number" && s.opacity >= 0.3 && s.opacity <= 1 ? s.opacity : 1
  }
}
