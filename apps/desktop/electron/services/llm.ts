import OpenAI from "openai"
import { getLanguage, type LanguageCode, type LlmConfig } from "../../shared/types"
import type { LlmTestResult } from "../../shared/ipc"
import type { SettingsStore } from "./settings"

export interface LlmMessage {
  role: "system" | "user" | "assistant"
  content: string
}

export interface LlmResult {
  text: string
  tokens: number
}

export type LlmTask = "answer" | "auto" | "vision"

/** Normalize user-entered OpenAI-compatible base URLs. */
export function normalizeBaseUrl(raw: string): string {
  let url = raw.trim().replace(/\/+$/, "")
  if (!url) return ""
  url = url.replace(/\/chat\/completions$/i, "")
  return url.replace(/\/+$/, "")
}

/** Local endpoints (e.g. Ollama, LM Studio, vLLM) do not require an API key. */
export function isLocalBaseUrl(raw: string): boolean {
  try {
    const { hostname } = new URL(normalizeBaseUrl(raw))
    return hostname === "localhost" || hostname === "127.0.0.1" || hostname === "::1" || hostname === "0.0.0.0"
  } catch {
    return false
  }
}

/** Check whether the minimum required fields for chat requests are present. */
export function validateLlmConfig(cfg: Pick<LlmConfig, "baseUrl" | "apiKey" | "model">): { ok: boolean; error?: string } {
  const baseUrl = normalizeBaseUrl(cfg.baseUrl)
  if (!baseUrl) return { ok: false, error: "请先在「模型配置」中填写 API 地址（Base URL）。" }
  try {
    const parsed = new URL(baseUrl)
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
      return { ok: false, error: "API 地址必须以 http:// 或 https:// 开头。" }
    }
  } catch {
    return { ok: false, error: "API 地址格式无效，请检查后重试。" }
  }
  if (!cfg.model.trim()) return { ok: false, error: "请先在「模型配置」中填写模型名称。" }
  if (!cfg.apiKey.trim() && !isLocalBaseUrl(baseUrl)) {
    return { ok: false, error: "请先在「模型配置」中填写 API Key。" }
  }
  return { ok: true }
}

/**
 * Direct OpenAI-compatible LLM client. Reads configuration dynamically from SettingsStore so
 * edits take effect immediately without restarting the app.
 */
export class Llm {
  private cachedKey = ""
  private cachedClient: OpenAI | null = null

  constructor(private readonly settings: Pick<SettingsStore, "get">) {}

  private clientFor(baseUrl: string, apiKey: string): OpenAI {
    const normalized = normalizeBaseUrl(baseUrl)
    const key = apiKey.trim() || (isLocalBaseUrl(normalized) ? "local" : "")
    const cacheKey = `${normalized}\0${key}`
    if (this.cachedClient && this.cachedKey === cacheKey) return this.cachedClient
    const client = new OpenAI({
      apiKey: key,
      baseURL: normalized,
      maxRetries: 1,
      timeout: 90_000
    })
    this.cachedKey = cacheKey
    this.cachedClient = client
    return client
  }

  languageInstruction(code?: LanguageCode): string {
    return getLanguage(code ?? this.settings.get().outputLanguage).instruction
  }

  /** Chat completion; streams through `onChunk` when provided. */
  async chat(messages: LlmMessage[], onChunk?: (delta: string) => void, _task: LlmTask = "answer"): Promise<LlmResult> {
    const cfg = this.settings.get().llm
    const check = validateLlmConfig(cfg)
    if (!check.ok) throw new Error(check.error)

    const client = this.clientFor(cfg.baseUrl, cfg.apiKey)
    const model = cfg.model.trim()

    if (!onChunk) {
      const res = await client.chat.completions.create({ model, messages })
      return { text: res.choices[0]?.message?.content ?? "", tokens: res.usage?.total_tokens ?? 0 }
    }

    const stream = await client.chat.completions.create({ model, messages, stream: true })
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
  }

  /** Describe an image (screenshot or resume image) using the vision model (or primary model when unset). */
  async vision(base64Image: string, prompt: string, system?: string, mimeType = "image/jpeg"): Promise<LlmResult> {
    const cfg = this.settings.get().llm
    const effective = {
      baseUrl: cfg.visionBaseUrl.trim() || cfg.baseUrl,
      apiKey: cfg.visionApiKey.trim() || cfg.apiKey,
      model: cfg.visionModel.trim() || cfg.model
    }
    const check = validateLlmConfig(effective)
    if (!check.ok) throw new Error(check.error)

    const client = this.clientFor(effective.baseUrl, effective.apiKey)
    try {
      const res = await client.chat.completions.create({
        model: effective.model.trim(),
        messages: [
          ...(system ? [{ role: "system" as const, content: system }] : []),
          {
            role: "user",
            content: [
              { type: "text", text: prompt },
              { type: "image_url", image_url: { url: `data:${mimeType};base64,${base64Image}` } }
            ]
          }
        ]
      })
      return { text: res.choices[0]?.message?.content ?? "", tokens: res.usage?.total_tokens ?? 0 }
    } catch (err) {
      const status = (err as { status?: number })?.status
      const msg = err instanceof Error ? err.message : String(err)
      if (status === 400 && /image|vision|multimodal|content.*array|unknown variant/i.test(msg)) {
        throw new Error(`当前模型（${effective.model.trim()}）不支持图片输入，请在「模型配置」中配置视觉模型。`)
      }
      throw err
    }
  }

  /** Verify that the configured (or candidate) endpoint, key, and model can serve a minimal completion. */
  async testConnection(override?: Partial<LlmConfig>): Promise<LlmTestResult> {
    const current = this.settings.get().llm
    const cfg: LlmConfig = { ...current, ...override }
    const check = validateLlmConfig(cfg)
    if (!check.ok) return { ok: false, latencyMs: null, error: check.error ?? "配置不完整" }

    const t0 = Date.now()
    try {
      const client = new OpenAI({
        apiKey: cfg.apiKey.trim() || (isLocalBaseUrl(cfg.baseUrl) ? "local" : ""),
        baseURL: normalizeBaseUrl(cfg.baseUrl),
        maxRetries: 0,
        timeout: 15_000
      })
      await client.chat.completions.create({
        model: cfg.model.trim(),
        messages: [{ role: "user", content: "hi" }],
        max_tokens: 1
      })
      return { ok: true, latencyMs: Date.now() - t0, error: null }
    } catch (err) {
      return { ok: false, latencyMs: null, error: describeLlmError(err) }
    }
  }
}

/** Turn API / network failures into actionable user-facing messages. */
export function describeLlmError(err: unknown): string {
  const status = (err as { status?: number })?.status
  const message = err instanceof Error ? err.message : String(err)
  if (status === 401) return "API Key 无效或未授权，请在「模型配置」中检查 Key。"
  if (status === 402) return "模型服务商账户余额不足，请检查你的 API 额度。"
  if (status === 403) return "API 访问被拒绝，请检查 Key 权限或模型白名单。"
  if (status === 404) return "接口地址或模型名称不存在，请检查 Base URL 和模型名。"
  if (status === 429) return "请求触发限流或配额不足，请稍后重试。"
  if (status && status >= 500) return `模型服务暂时不可用（HTTP ${status}），请稍后再试。`
  if (/ENOTFOUND|ECONNREFUSED|ETIMEDOUT|fetch failed|network|Connection error/i.test(message)) {
    return "无法连接到模型服务，请检查网络、代理或 API 地址。"
  }
  return message
}
