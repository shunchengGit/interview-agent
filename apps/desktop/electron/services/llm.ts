import OpenAI from "openai"
import { relayHttpUrl } from "../../shared/relay"
import { getLanguage, type LanguageCode } from "../../shared/types"
import { RELAY_TASK_HEADER } from "../../../../packages/contract/src/index"
import type { SettingsStore } from "./settings"
import { t } from "../../shared/i18n"

export interface LlmMessage {
  role: "system" | "user" | "assistant"
  content: string
}

export interface LlmResult {
  text: string
  tokens: number
}

/**
 * What a request is for. The relay picks the model for each task from its own config
 * (and falls back on its own), so changing models never needs an app release.
 */
export type LlmTask = "answer" | "auto" | "vision"

/** The wire format needs a model name; the relay ignores it. */
const RELAY_MODEL = "relay"

/**
 * Chat and vision through the relay. The relay holds the provider keys; the app carries the user's
 * access token.
 */
export class Llm {
  private readonly relay: OpenAI

  constructor(
    private readonly settings: Pick<SettingsStore, "get" | "deviceId" | "appVersion">,
    relayUrl = process.env.IGPT_RELAY_URL || undefined,
    /** The signed-in user's access token. When given, it is sent on every relay request. */
    private readonly accessToken?: () => Promise<string>
  ) {
    this.relay = new OpenAI({
      apiKey: "unused",
      baseURL: `${relayHttpUrl(relayUrl)}/v1`,
      maxRetries: 1,
      timeout: 90_000
    })
  }

  /** Per-request auth for the relay: the user's access token (refreshed when near expiry) and the task. */
  private async relayHeaders(task: LlmTask): Promise<Record<string, string>> {
    const headers: Record<string, string> = {
      "X-Device-Id": this.settings.deviceId(),
      "X-Meetingly-Client": this.settings.appVersion(),
      [RELAY_TASK_HEADER]: task
    }
    if (this.accessToken) headers.Authorization = `Bearer ${await this.accessToken()}`
    return headers
  }

  languageInstruction(code?: LanguageCode): string {
    return getLanguage(code ?? this.settings.get().outputLanguage).instruction
  }

  /** Chat completion; streams through `onChunk` when provided. */
  async chat(messages: LlmMessage[], onChunk?: (delta: string) => void, task: LlmTask = "answer"): Promise<LlmResult> {
    const headers = await this.relayHeaders(task)
    try {
      if (!onChunk) {
        const res = await this.relay.chat.completions.create({ model: RELAY_MODEL, messages }, { headers })
        return { text: res.choices[0]?.message?.content ?? "", tokens: res.usage?.total_tokens ?? 0 }
      }
      const stream = await this.relay.chat.completions.create(
        { model: RELAY_MODEL, messages, stream: true, stream_options: { include_usage: true } },
        { headers }
      )
      let text = ""
      let tokens = 0
      for await (const chunk of stream) {
        const delta = chunk.choices[0]?.delta?.content
        if (delta) {
          text += delta
          onChunk(delta)
        }
        if (chunk.usage?.total_tokens) tokens = chunk.usage.total_tokens
      }
      return { text, tokens }
    } catch (err) {
      throw err
    }
  }

  /** Describe a JPEG screenshot. */
  async vision(base64Jpeg: string, prompt: string, system?: string): Promise<LlmResult> {
    const headers = await this.relayHeaders("vision")
    const res = await this.relay.chat.completions.create(
      {
        model: RELAY_MODEL,
        messages: [
          ...(system ? [{ role: "system" as const, content: system }] : []),
          {
            role: "user",
            content: [
              { type: "text", text: prompt },
              { type: "image_url", image_url: { url: `data:image/jpeg;base64,${base64Jpeg}` } }
            ]
          }
        ]
      },
      { headers }
    )
    return { text: res.choices[0]?.message?.content ?? "", tokens: res.usage?.total_tokens ?? 0 }
  }
}

/** Turn relay / network failures into something a person can act on. */
export function describeRelayError(err: unknown): string {
  const status = (err as { status?: number })?.status
  const relay = (err as { error?: RelayError })?.error
  if (relay?.code && relay.message) return relayMessage(relay)
  const message = err instanceof Error ? err.message : String(err)
  if (status === 401) return t("登录已过期，请重新登录。")
  if (status === 429) return t("请求过于频繁，请稍候。")
  if (status === 402) return t("服务暂时不可用，请稍后再试。")
  if (status && status >= 500) return t("服务暂时不可用，请稍后再试。")
  if (/ENOTFOUND|ECONNREFUSED|ETIMEDOUT|fetch failed|network|Connection error/i.test(message)) return t("无法连接服务，请检查网络。")
  return message
}

interface RelayError {
  code: string
  message: string
}

/** The relay's limit and sign-in errors in the interface language (its own words otherwise). */
function relayMessage(e: RelayError): string {
  switch (e.code) {
    case "unauthorized":
      return t("登录已过期，请重新登录。")
    case "no_active_interview":
      return t("没有进行中的面试或余额不足。")
    case "rate_limited":
      return t("请求过于频繁，请稍候。")
    case "bad_request":
      return t("请求格式错误。")
    default:
      return e.message
  }
}
