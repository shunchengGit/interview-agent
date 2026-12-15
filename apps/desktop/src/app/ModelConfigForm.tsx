import { useEffect, useState } from "react"
import {
  DEFAULT_LLM_CONFIG,
  isLikelyTextOnlyModel,
  isLlmVerified,
  llmConfigSignature,
  type LlmConfig
} from "@shared/types"
import { api } from "@/lib/api"
import { useSettings } from "@/lib/hooks"
import { cn } from "@/lib/utils"
import { errorText } from "./hooks"
import { Button, Field, inputClass } from "./ui"

export interface ModelConfigFormProps {
  /** Called after "验证并保存" succeeds. */
  onVerifiedSave?: (cfg: LlmConfig) => void
  /** Called after "仅保存" succeeds. */
  onSaveOnly?: (cfg: LlmConfig) => void
  /** Optional secondary action rendered on the far right (e.g. "稍后再配"). */
  extraAction?: React.ReactNode
  /** Hide the vision section initially even if empty (for first-run onboarding). */
  compact?: boolean
  toast?: (t: string) => void
}

/**
 * Reusable OpenAI-compatible LLM configuration form used across:
 * 1) First-run onboarding card
 * 2) Settings -> Model sub-page
 * 3) In-place modal (from New Interview, PDF import, or live interview error recovery)
 */
export function ModelConfigForm({ onVerifiedSave, onSaveOnly, extraAction, compact = false, toast }: ModelConfigFormProps) {
  const [settings, update] = useSettings()
  const [llm, setLlm] = useState<LlmConfig>(DEFAULT_LLM_CONFIG)
  const [loaded, setLoaded] = useState(false)
  const [showKey, setShowKey] = useState(false)
  const [showVision, setShowVision] = useState(false)
  const [testing, setTesting] = useState(false)
  const [feedback, setFeedback] = useState<{ ok: boolean; text: string } | null>(null)

  useEffect(() => {
    if (!settings || loaded) return
    const saved = settings.llm ?? DEFAULT_LLM_CONFIG
    setLlm(saved)
    setShowVision(!compact && Boolean(saved.visionModel || saved.visionBaseUrl || saved.visionApiKey))
    setLoaded(true)
  }, [settings, loaded, compact])

  const patchLlm = (patch: Partial<LlmConfig>) => {
    setLlm((cur) => ({ ...cur, ...patch }))
    setFeedback(null)
  }

  const verified = isLlmVerified(llm)
  const needsVisionHint = isLikelyTextOnlyModel(llm.model) && !llm.visionModel.trim()

  const verifyAndSave = async () => {
    setTesting(true)
    setFeedback(null)
    try {
      const res = await api.invoke("llm:test", llm)
      if (!res.ok) {
        setFeedback({ ok: false, text: res.error ?? "连接失败，请检查配置" })
        return
      }
      const next: LlmConfig = {
        ...llm,
        verifiedKey: llmConfigSignature(llm),
        verifiedAt: Date.now(),
        verifiedLatencyMs: res.latencyMs ?? 0
      }
      setLlm(next)
      await update({ llm: next })
      setFeedback({ ok: true, text: `验证通过并已保存 · 延迟 ${res.latencyMs ?? 0} ms` })
      toast?.("模型已验证并保存")
      onVerifiedSave?.(next)
    } catch (err) {
      setFeedback({ ok: false, text: errorText(err) })
    } finally {
      setTesting(false)
    }
  }

  const saveOnly = async () => {
    const keepVerified = llm.verifiedKey && llm.verifiedKey === llmConfigSignature(llm)
    const next: LlmConfig = {
      ...llm,
      verifiedKey: keepVerified ? llm.verifiedKey : "",
      verifiedAt: keepVerified ? llm.verifiedAt ?? null : null,
      verifiedLatencyMs: keepVerified ? llm.verifiedLatencyMs ?? null : null
    }
    setLlm(next)
    await update({ llm: next })
    setFeedback({ ok: true, text: keepVerified ? "配置已保存" : "已保存（尚未验证连通性）" })
    toast?.("模型配置已保存")
    onSaveOnly?.(next)
  }

  return (
    <div className="space-y-3.5">
      <Field label="API 地址（Base URL）" hint="支持任何 OpenAI 兼容接口（通常以 /v1 结尾）">
        <input className={inputClass} value={llm.baseUrl}
          onChange={(e) => patchLlm({ baseUrl: e.target.value })}
          placeholder="https://api.deepseek.com/v1" />
      </Field>

      <Field label="API Key" hint="仅保存在本机 settings.json（0600 权限）；本地 Ollama 可留空">
        <div className="flex gap-2">
          <input className={inputClass} type={showKey ? "text" : "password"} value={llm.apiKey}
            onChange={(e) => patchLlm({ apiKey: e.target.value })}
            placeholder="sk-..." autoComplete="off" spellCheck={false} />
          <Button size="sm" onClick={() => setShowKey((v) => !v)} className="flex-none">
            {showKey ? "隐藏" : "显示"}
          </Button>
        </div>
      </Field>

      <Field label="对话模型名称" hint="用于实时语音回答、追问与 PDF 简历整理，建议选低延迟模型">
        <input className={inputClass} value={llm.model}
          onChange={(e) => patchLlm({ model: e.target.value })}
          placeholder="deepseek-chat / gpt-4o-mini / qwen-plus" />
      </Field>

      {needsVisionHint && (
        <div className="flex items-start justify-between gap-2 rounded-lg border border-[#f0d39a] bg-[#fffbf2] px-3 py-2 text-xs text-[#9a6208]">
          <span>
            <b>{llm.model.trim()}</b> 通常不支持图片输入。如需使用 ⌘⇧S 截图回答，建议下方单独配置视觉模型。
          </span>
          {!showVision && (
            <button type="button" onClick={() => setShowVision(true)}
              className="flex-none font-semibold text-[#2f6bf2] hover:underline">
              去配置
            </button>
          )}
        </div>
      )}

      <div className="pt-0.5">
        <button type="button" onClick={() => setShowVision((v) => !v)}
          className="text-xs font-medium text-[#2f6bf2] hover:underline">
          {showVision ? "▾ 收起视觉模型配置（截图回答）" : "▸ 单独配置视觉模型（可选，用于 ⌘⇧S 截图回答）"}
        </button>
        {showVision && (
          <div className="mt-2.5 space-y-3 rounded-lg border border-[#e8edf5] bg-[#f8fafd] p-3.5">
            <p className="text-xs text-[#6f7887]">
              留空项默认复用上方主配置。例如主模型用 DeepSeek，此处可单独指定支持多模态的视觉模型（如 gpt-4o / qwen-vl-max）。
            </p>
            <Field label="视觉模型名称（可选）">
              <input className={inputClass} value={llm.visionModel}
                onChange={(e) => patchLlm({ visionModel: e.target.value })}
                placeholder="例如：gpt-4o / qwen-vl-max / gemini-2.5-flash" />
            </Field>
            <Field label="视觉接口 Base URL（可选）">
              <input className={inputClass} value={llm.visionBaseUrl}
                onChange={(e) => patchLlm({ visionBaseUrl: e.target.value })}
                placeholder="留空则使用主 API 地址" />
            </Field>
            <Field label="视觉接口 API Key（可选）">
              <input className={inputClass} type={showKey ? "text" : "password"} value={llm.visionApiKey}
                onChange={(e) => patchLlm({ visionApiKey: e.target.value })}
                placeholder="留空则使用主 API Key" autoComplete="off" spellCheck={false} />
            </Field>
          </div>
        )}
      </div>

      <div className="flex flex-wrap items-center gap-2.5 border-t border-[#eef1f5] pt-3.5">
        <Button variant="primary" disabled={testing} onClick={() => void verifyAndSave()}>
          {testing ? "正在验证…" : "验证并保存"}
        </Button>
        <Button disabled={testing} onClick={() => void saveOnly()}>仅保存</Button>
        {extraAction && <div className="ml-auto">{extraAction}</div>}
      </div>

      {feedback ? (
        <div className={cn("text-xs", feedback.ok ? "text-[#259552]" : "text-[#d64545]")}>
          {feedback.ok ? `✓ ${feedback.text}` : `✕ ${feedback.text}`}
        </div>
      ) : verified ? (
        <div className="text-xs text-[#259552]">
          ✓ 当前配置已验证可用{llm.verifiedLatencyMs != null ? ` · 延迟 ${llm.verifiedLatencyMs} ms` : ""}
        </div>
      ) : null}
    </div>
  )
}
