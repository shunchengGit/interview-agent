// Single source of truth for IPC channel names and their signatures.
// The preload only forwards channels listed here; the renderer gets full typing.

import type { AccountState, BillingState } from "./account"

/** The on-device speech engine, as the device check reports it. */
export interface AsrStatus {
  /** The live model is on disk and complete. */
  main: "ready" | "missing"
  /** Download percentage of the live model (null when not downloading). */
  mainProgress: number | null
  /** The second-pass model for the current meeting language. */
  refine: "ready" | "missing" | "none"
}
import type { InterviewSetup, InterviewView } from "./interview"
import type {
  ChatChunk,
  ChatMessage,
  Meeting,
  ScreenshotResult,
  SessionState,
  Settings,
  SettingsView,
  TranscriptEvent,
  TranscriptSegment,
  UpdateState,
  Utterance
} from "./types"

/** Renderer -> main request/response. */
export interface InvokeMap {
  // Account, interview, history, device check
  "account:state": () => AccountState
  "account:login": (input: { username: string; password: string }) => AccountState
  "account:logout": () => AccountState
  "account:refresh": () => AccountState
  "interview:state": () => InterviewView
  "interview:start": (setup: InterviewSetup) => InterviewView
  "interview:end": () => Meeting | null
  "meetings:list": () => Meeting[]
  "meetings:delete": (id: string) => boolean
  "health:check": () => { ok: boolean; latencyMs: number | null; error: string | null }
  /** Local speech engine readiness for the device check. */
  "asr:status": () => AsrStatus
  /** Screen recording permission status (macOS). */
  "screen:status": () => "granted" | "denied" | "not-determined"
  /** Trigger the system screen-recording permission dialog via getDisplayMedia. */
  "screen:request": () => "granted" | "denied" | "not-determined"
  /** Open System Settings to the screen recording privacy pane. */
  "screen:open-settings": () => void
  /** Start the LAN sharing server; returns the URL for the QR code. */
  "lan:start": () => string
  /** Stop the LAN sharing server. */
  "lan:stop": () => void
  /** Get the LAN URL if the server is running, or null. */
  "lan:url": () => string | null
  /** Get all ranked LAN URLs for multi-NIC hosts. */
  "lan:urls": () => { name: string; address: string; url: string }[]
  "app:compact": (on: boolean) => void

  "settings:get": () => SettingsView
  "settings:update": (patch: Partial<Settings>) => SettingsView

  "app:quit": () => void
  "app:open-logs": () => void
  "app:log": (entry: { level: "debug" | "info" | "warn" | "error"; scope: string; message: string; data?: unknown }) => void

  "session:state": () => SessionState
  "session:start": () => SessionState
  "session:pause": () => SessionState
  "session:resume": () => SessionState
  "session:finish": () => Meeting | null
  "session:cancel": () => SessionState
  "session:audio": (pcm16: ArrayBuffer) => void
  "session:transcript": () => string
  /** The finished utterances so far, one per line, with the side each came from. */
  "session:segments": () => TranscriptSegment[]
  "session:last-utterance": () => Utterance | null

  "chat:history": () => ChatMessage[]
  "chat:send": (text: string) => void
  "chat:answer-last": () => boolean
  "chat:clear": () => void
  "chat:screenshot": (prompt?: string) => ScreenshotResult
}

/** Main -> renderer push events. */
export interface EventMap {
  "account:state": AccountState
  "interview:state": InterviewView
  "billing:state": BillingState

  "session:state": SessionState
  "session:transcript": TranscriptEvent
  "session:utterance": Utterance
  "settings:changed": SettingsView
  "chat:message": ChatMessage
  "chat:chunk": ChatChunk
  "chat:busy": boolean
  "chat:cleared": undefined
  "meetings:changed": undefined
  "update:state": UpdateState
  /** From the menu bar: show this page in the app (a saved interview, or the new-interview form). */
  "app:navigate": { page: "new" | "record" | "account"; id?: string }
  /** A transient message from the main process (e.g. "检测到上次未结束的面试，已自动结束"). */
  "app:toast": string
}

export type InvokeChannel = keyof InvokeMap
export type EventChannel = keyof EventMap

export const INVOKE_CHANNELS: InvokeChannel[] = [
  "account:state",
  "account:login",
  "account:logout",
  "account:refresh",
  "interview:state",
  "interview:start",
  "interview:end",
  "meetings:list",
  "meetings:delete",
  "health:check",
  "asr:status",
  "screen:status",
  "screen:request",
  "screen:open-settings",
  "lan:start",
  "lan:stop",
  "lan:url",
  "lan:urls",
  "app:compact",
  "settings:get",
  "settings:update",
  "app:quit",
  "app:open-logs",
  "app:log",
  "session:state",
  "session:start",
  "session:pause",
  "session:resume",
  "session:finish",
  "session:cancel",
  "session:audio",
  "session:transcript",
  "session:segments",
  "session:last-utterance",
  "chat:history",
  "chat:send",
  "chat:answer-last",
  "chat:clear",
  "chat:screenshot"
]

export const EVENT_CHANNELS: EventChannel[] = [
  "account:state",
  "interview:state",
  "billing:state",
  "session:state",
  "session:transcript",
  "session:utterance",
  "settings:changed",
  "chat:message",
  "chat:chunk",
  "chat:busy",
  "chat:cleared",
  "meetings:changed",
  "update:state",
  "app:navigate",
  "app:toast"
]

/** Shape exposed on `window.api` by the preload script. */
export interface RendererApi {
  invoke<K extends InvokeChannel>(
    channel: K,
    ...args: Parameters<InvokeMap[K]>
  ): Promise<Awaited<ReturnType<InvokeMap[K]>>>
  on<K extends EventChannel>(channel: K, listener: (payload: EventMap[K]) => void): () => void
  platform: string
}
