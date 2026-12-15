import { useEffect, useRef, useState } from "react"
import { isLikelyTextOnlyModel, isLlmConfigured, isLlmVerified } from "@shared/types"
import { useSettings } from "@/lib/hooks"
import { cn } from "@/lib/utils"
import { ModelConfigModal } from "./ModelConfigModal"
import { ResumeEditor } from "./ResumeEditor"
import { Switch } from "./ui"

/** Single-level Settings page: Model status card (opens unified ModelConfigModal), ResumeEditor, answer & privacy preferences. */
export function SettingsPage({ focusResume, toast }: {
  focusResume: boolean
  toast: (t: string) => void
}) {
  const [settings, update] = useSettings()
  const [resume, setResume] = useState("")
  const [saved, setSaved] = useState(false)
  const [showModelModal, setShowModelModal] = useState(false)
  const resumeRef = useRef<HTMLTextAreaElement>(null)
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null)

  const llm = settings?.llm
  const llmReady = isLlmConfigured(llm)
  const llmVerified = isLlmVerified(llm)
  const visionSummary = !llmReady
    ? null
    : llm?.visionModel?.trim()
      ? `截图回答：独立视觉模型 ${llm.visionModel.trim()}`
      : isLikelyTextOnlyModel(llm?.model)
        ? "截图回答：当前主模型可能不支持图片，建议单独配置视觉模型"
        : "截图回答：复用主模型"

  // Load from settings once available.
  useEffect(() => {
    if (settings && !resume && settings.resume) setResume(settings.resume)
  }, [settings]) // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (focusResume) { resumeRef.current?.scrollIntoView({ block: "center" }); resumeRef.current?.focus() }
  }, [focusResume])

  // Autosave after a pause; an empty résumé is never saved over the existing one.
  const onResume = (v: string) => {
    setResume(v)
    if (timer.current) clearTimeout(timer.current)
    timer.current = setTimeout(() => {
      if (!v.trim()) return
      void update({ resume: v.trim() }); setSaved(true); setTimeout(() => setSaved(false), 1500)
    }, 600)
  }
  const onResumeBlur = () => {
    if (!resume.trim()) { setResume(settings?.resume ?? ""); if (settings?.resume) toast("简历不能为空，已恢复") }
    else void update({ resume: resume.trim() })
  }
  const onResumeCommit = (next: string) => {
    if (timer.current) clearTimeout(timer.current)
    if (next.trim()) {
      void update({ resume: next.trim() })
      setSaved(true)
      setTimeout(() => setSaved(false), 1800)
    }
  }

  return (
    <div className="scroll relative h-full px-9 py-8">
      <div className="drag absolute inset-x-0 top-0 h-11" />
      <div className="max-w-[720px]">
        <h2 className="text-xl font-bold">设置</h2>
        <p className="mb-5 text-[#6f7887]">模型接口、简历、回答风格与隐私偏好。</p>

        <button type="button" onClick={() => setShowModelModal(true)}
          className="flex w-full items-center gap-3.5 rounded-xl border border-[#e3e7ee] bg-white px-4 py-3.5 text-left transition-colors hover:border-[#c8d4e8] hover:bg-[#fafcff]">
          <span className={cn(
            "grid h-10 w-10 flex-none place-items-center rounded-xl text-white",
            llmVerified ? "bg-gradient-to-br from-[#5b8cf5] to-[#7a4fd8]" : "bg-[#d69128]"
          )}>
            <svg viewBox="0 0 24 24" className="h-5 w-5" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
              <path d="M12 2L2 7l10 5 10-5-10-5z" />
              <path d="M2 17l10 5 10-5" />
              <path d="M2 12l10 5 10-5" />
            </svg>
          </span>
          <div className="min-w-0 flex-1">
            <div className="flex flex-wrap items-center gap-2">
              <b className="text-[15px] font-semibold text-[#1f2733]">模型配置</b>
              <span className={cn(
                "rounded-full px-2 py-0.5 text-[11px] font-medium",
                llmVerified
                  ? "bg-[#eaf7ef] text-[#1f7a43]"
                  : "bg-[#fff4e0] text-[#b26a00]"
              )}>
                {!llmReady
                  ? "未配置"
                  : llmVerified
                    ? `已验证${llm?.verifiedLatencyMs != null ? ` · ${llm.verifiedLatencyMs} ms` : ""}`
                    : "未验证"}
              </span>
            </div>
            <div className="mt-0.5 truncate text-xs text-[#6f7887]">
              {llmReady
                ? `${llm!.model} · ${llm!.baseUrl}`
                : "点击配置 API 地址、API Key 和模型名称"}
            </div>
            {visionSummary && (
              <div className={cn(
                "mt-0.5 truncate text-[11px]",
                isLikelyTextOnlyModel(llm?.model) && !llm?.visionModel?.trim() ? "text-[#b26a00]" : "text-[#8a94a6]"
              )}>
                {visionSummary}
              </div>
            )}
          </div>
          <span className="flex-none rounded-lg border border-[#dce3ef] bg-white px-2.5 py-1 text-xs font-medium text-[#2f6bf2]">
            {llmReady ? "修改配置" : "立即配置"}
          </span>
        </button>

        <Section title="简历" hint="每场新建面试都会自动使用这份简历。内容越详细，回答越贴合你的经历" />
        <ResumeEditor
          value={resume}
          onChange={onResume}
          onBlur={onResumeBlur}
          onCommit={onResumeCommit}
          textareaRef={resumeRef}
          heightClass="h-48"
          saved={saved}
          toast={toast}
        />

        <Section title="回答" />
        <Row title="回答长度" desc="面试中建议保持简洁">
          <select className="min-w-[190px] rounded-lg border border-[#e3e7ee] bg-white px-2.5 py-1.5 text-sm"
            value={settings?.answerLength ?? "medium"} onChange={(e) => { void update({ answerLength: e.target.value as never }); toast("已保存") }}>
            <option value="short">简洁</option>
            <option value="medium">标准</option>
          </select>
        </Row>

        <Section title="隐私" />
        <Row title="屏幕共享隐藏" desc="共享屏幕或录屏时，对方看不到这个窗口（个别使用 ScreenCaptureKit 的会议软件可能仍会显示）。">
          <Switch checked={settings?.stealth ?? true} label="屏幕共享隐藏"
            onChange={(on) => { void update({ stealth: on }); toast(on ? "已开启屏幕共享隐藏" : "已关闭屏幕共享隐藏") }} />
        </Row>
        <div className="border-b border-[#e3e7ee] py-3.5">
          <div className="flex items-center gap-4">
            <div className="flex-1">
              <b className="block font-medium">窗口透明度</b>
              <span className="text-xs text-[#6f7887]">把窗口调透明，方便透过它看会议画面。向左更透明。</span>
            </div>
            <span className="w-12 text-right text-sm tabular-nums text-[#1f2733]">{Math.round((settings?.opacity ?? 1) * 100)}%</span>
          </div>
          <input type="range" min={0.3} max={1} step={0.05} value={settings?.opacity ?? 1} aria-label="窗口透明度"
            onChange={(e) => void update({ opacity: Number(e.target.value) })}
            className="mt-2 w-full accent-[#2f6bf2]" />
        </div>
        {(settings?.shortcutConflicts?.length ?? 0) > 0 && (
          <div className="mt-3 rounded-lg border border-[#f0d39a] bg-[#fffbf2] px-3.5 py-2.5 text-[13px] text-[#9a6208]">
            以下快捷键被其他应用占用，无法使用：{settings!.shortcutConflicts!.join("、")}
          </div>
        )}
      </div>

      {showModelModal && (
        <ModelConfigModal
          title="配置大模型 API"
          subtitle="本地直连你的 OpenAI 兼容模型接口，用于实时回答、截图分析和简历导入。"
          onClose={() => setShowModelModal(false)}
          toast={toast}
        />
      )}
    </div>
  )
}

function Section({ title, hint }: { title: string; hint?: string }) {
  return (
    <div className="mb-2 mt-6 flex items-center gap-2 text-[15px] font-semibold">
      {title}
      {hint && <span className="text-xs font-normal text-[#6f7887]">{hint}</span>}
    </div>
  )
}

function Row({ title, desc, children }: { title: string; desc?: string; children: React.ReactNode }) {
  return (
    <div className="flex items-center gap-4 border-b border-[#e3e7ee] py-3.5">
      <div className="flex-1"><b className="block font-medium">{title}</b>{desc && <span className="text-xs text-[#6f7887]">{desc}</span>}</div>
      {children}
    </div>
  )
}
