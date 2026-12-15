import { useCallback, useEffect, useMemo, useState } from "react"
import { isLlmConfigured, isLlmVerified, llmConfigSignature } from "@shared/types"
import { api } from "@/lib/api"
import { useSettings } from "@/lib/hooks"
import { cn } from "@/lib/utils"
import { DeviceCheck, type CheckResult } from "./DeviceCheck"
import { errorText } from "./hooks"
import { ModelConfigModal } from "./ModelConfigModal"
import { ResumeEditor } from "./ResumeEditor"
import { Button, Field, inputClass } from "./ui"

/**
 * Two steps when a résumé is saved (job → device check), three on first use (job → résumé → device check).
 * Model status banner uses cached verification state (no wasteful API calls on mount); the final
 * DeviceCheck step performs a live connectivity probe before starting the interview.
 */

type Step = "job" | "resume" | "check"
const NAMES: Record<Step, string> = { job: "岗位信息", resume: "简历", check: "设备检测" }

export function NewInterviewPage({ onStarted, onEditResume, toast }: {
  onStarted: () => void
  onEditResume: () => void
  toast: (t: string) => void
}) {
  const [settings, update] = useSettings()
  const savedResume = settings?.resume ?? ""
  const llm = settings?.llm
  const llmReady = isLlmConfigured(llm)
  const llmVerified = isLlmVerified(llm)

  const [verifying, setVerifying] = useState(false)
  const [verifyError, setVerifyError] = useState<string | null>(null)
  const [showModelModal, setShowModelModal] = useState(false)

  const [jd, setJd] = useState(settings?.lastJd ?? "")
  const [role, setRole] = useState("")
  const [roleEdited, setRoleEdited] = useState(false)
  const [resume, setResume] = useState(savedResume)
  const [steps] = useState<Step[]>(() => (savedResume ? ["job", "check"] : ["job", "resume", "check"]))
  const [step, setStep] = useState<Step>("job")
  const [checks, setChecks] = useState<CheckResult | null>(null)
  const [starting, setStarting] = useState(false)
  const [error, setError] = useState<string | null>(null)

  // Sync from settings once loaded (settings arrive async).
  useEffect(() => { if (settings && !jd) setJd(settings.lastJd ?? "") }, [settings]) // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { if (settings && !resume) setResume(settings.resume ?? "") }, [settings]) // eslint-disable-line react-hooks/exhaustive-deps

  // The role defaults to the first line of the job description until the user edits it.
  useEffect(() => { if (!roleEdited) setRole((jd.trim().split("\n")[0] ?? "").slice(0, 40)) }, [jd, roleEdited])
  // Save JD to settings so it pre-fills next time.
  useEffect(() => { if (settings && jd !== settings.lastJd) void update({ lastJd: jd }) }, [jd]) // eslint-disable-line react-hooks/exhaustive-deps

  const valid = (s: Step) => (s === "job" ? Boolean(jd.trim() && role.trim()) : s === "resume" ? Boolean(resume.trim()) : true)
  const idx = steps.indexOf(step)
  const go = (s: Step) => {
    for (const prev of steps.slice(0, steps.indexOf(s))) if (!valid(prev)) return setStep(prev)
    if (step === "resume" && resume.trim()) void update({ resume: resume.trim() })
    setError(null)
    setStep(s)
  }

  const blocking = useMemo(() => {
    if (!checks) return ["设备检测"]
    const names: Record<keyof CheckResult, string> = { mic: "麦克风", system: "面试官声音", model: "转写", network: "模型与 API", screen: "屏幕录制" }
    return (Object.keys(checks) as (keyof CheckResult)[]).filter((k) => checks[k] === "fail" || checks[k] === "running" || checks[k] === "idle").map((k) => names[k])
  }, [checks])
  const failing = checks ? (Object.keys(checks) as (keyof CheckResult)[]).some((k) => checks[k] === "fail") : false

  const verifyNow = async () => {
    if (!llm) return
    setVerifying(true)
    setVerifyError(null)
    try {
      const res = await api.invoke("llm:test")
      if (!res.ok) {
        setVerifyError(res.error ?? "模型连接失败")
        return
      }
      await update({
        llm: {
          ...llm,
          verifiedKey: llmConfigSignature(llm),
          verifiedAt: Date.now(),
          verifiedLatencyMs: res.latencyMs ?? 0
        }
      })
      toast(`模型验证通过 · 延迟 ${res.latencyMs ?? 0} ms`)
    } catch (err) {
      setVerifyError(errorText(err))
    } finally {
      setVerifying(false)
    }
  }

  const start = async () => {
    setStarting(true); setError(null)
    try {
      await api.invoke("interview:start", { role: role.trim(), jd: jd.trim(), resume: (settings?.resume || resume).trim() })
      onStarted()
    } catch (err) {
      setError(errorText(err))
    } finally {
      setStarting(false)
    }
  }

  const hint = step === "job" ? (!jd.trim() ? "请粘贴职位描述" : !role.trim() ? "请填写岗位名称" : `下一步：${NAMES[steps[idx + 1]!]}`)
    : step === "resume" ? (!resume.trim() ? "请粘贴简历" : "下一步：设备检测")
    : error ? error : failing ? `请先处理：${blocking.join("、")}` : blocking.length ? `正在检测：${blocking.join("、")}…` : "准备就绪，可以开始面试"

  const onCheckChange = useCallback((r: CheckResult) => setChecks(r), [])

  return (
    <div className="scroll relative h-full bg-gradient-to-b from-[#dcebfb] via-[#eef5fd] to-white px-9 pb-10 pt-8">
      <div className="drag absolute inset-x-0 top-0 h-11" />
      <div className="mx-auto w-[min(680px,100%)]">
        <h1 className="mb-1 text-center text-2xl font-bold text-[#123b7a]">新建面试</h1>
        <p className="mb-5 text-center text-[13px] text-[#6f7887]">
          {steps.length === 2 ? "填写岗位、检测设备，就能开始。" : "第一次使用需要填写简历，以后会自动使用。"}
        </p>

        <ol className="mb-4 flex items-center justify-center">
          {steps.map((s, i) => (
            <li key={s} className="flex items-center">
              {i > 0 && <span className={cn("mx-3.5 h-0.5 w-14 rounded", i <= idx ? "bg-[#2f6bf2]" : "bg-[#cddaeb]")} />}
              <button disabled={i >= idx} onClick={() => go(s)}
                className={cn("flex items-center gap-2 text-sm", i === idx ? "font-semibold text-[#1f2733]" : i < idx ? "cursor-pointer text-[#1f2733] hover:text-[#2f6bf2]" : "text-[#6f7887]")}>
                <span className={cn("grid h-6 w-6 place-items-center rounded-full border-[1.5px] text-xs font-bold",
                  i === idx ? "border-[#2f6bf2] bg-[#2f6bf2] text-white" : i < idx ? "border-[#e1ebfd] bg-[#e1ebfd] text-[#2f6bf2]" : "border-[#c9d5e6] bg-white text-[#6f7887]")}>
                  {i < idx ? "✓" : i + 1}
                </span>
                {NAMES[s]}
              </button>
            </li>
          ))}
        </ol>

        <div className="rounded-2xl bg-white px-6 pb-4 pt-5 shadow-[0_8px_30px_rgba(47,107,242,0.12),0_0_0_1px_rgba(47,107,242,0.06)]">
          {settings && (
            <div className={cn(
              "mb-4 flex items-center gap-2.5 rounded-xl border px-3.5 py-2.5 text-xs",
              llmVerified && !verifyError && "border-[#bfe3cc] bg-[#f7fcf9] text-[#1f6f3d]",
              llmReady && !llmVerified && !verifyError && "border-[#d8e3f8] bg-[#f5f8fd] text-[#4c5563]",
              (!llmReady || verifyError) && "border-[#f0d39a] bg-[#fffbf2] text-[#9a6208]"
            )}>
              <span className={cn(
                "h-2 w-2 flex-none rounded-full",
                llmVerified && !verifyError && "bg-[#259552]",
                llmReady && !llmVerified && !verifyError && "bg-[#2f6bf2]",
                (!llmReady || verifyError) && "bg-[#d69128]"
              )} />
              <span className="min-w-0 flex-1 truncate">
                {verifyError
                  ? verifyError
                  : !llmReady
                    ? "开始面试前需先配置大模型 API"
                    : llmVerified
                      ? `模型已就绪：${llm!.model}${llm?.verifiedLatencyMs != null ? ` · 上次验证 ${llm.verifiedLatencyMs} ms` : ""}`
                      : `已配置模型 ${llm!.model}（尚未验证连通性）`}
              </span>
              {llmReady && (!llmVerified || verifyError) && (
                <button type="button" disabled={verifying} onClick={() => void verifyNow()}
                  className="flex-none text-[#2f6bf2] hover:underline disabled:opacity-50">
                  {verifying ? "验证中…" : "立即验证"}
                </button>
              )}
              <button type="button" onClick={() => { setVerifyError(null); setShowModelModal(true) }}
                className="flex-none font-semibold text-[#2f6bf2] hover:underline">
                {!llmReady ? "立即配置" : "修改"}
              </button>
            </div>
          )}

          <div className="min-h-[300px]">
            {step === "job" && (
              <div className="space-y-4">
                <Field label="职位描述" hint="从招聘页复制，内容越详细回答越精准">
                  <textarea className={`${inputClass} h-44 resize-y leading-relaxed`} value={jd} onChange={(e) => setJd(e.target.value)} autoFocus placeholder="粘贴本次面试的职位描述（JD），包括岗位职责、任职要求、技术栈等" />
                </Field>
                <Field label="岗位名称" hint="默认取职位描述第一行，用于面试记录">
                  <input className={inputClass} value={role} maxLength={40} onChange={(e) => { setRole(e.target.value); setRoleEdited(Boolean(e.target.value.trim())) }} />
                </Field>
                {savedResume && (
                  <div className="flex items-center gap-2 rounded-xl bg-[#f5f8fd] px-3.5 py-2.5 text-[13px]">
                    <span className="text-[#6f7887]">简历</span>
                    <b className="min-w-0 truncate font-medium">{savedResume.split("\n")[0]}</b>
                    <span className="flex-none text-[#6f7887]">· 来自设置</span>
                    <span className="flex-1" />
                    <button className="text-xs text-[#2f6bf2]" onClick={onEditResume}>修改</button>
                  </div>
                )}
              </div>
            )}
            {step === "resume" && (
              <div className="space-y-2">
                <div className="text-sm font-medium text-[#1f2733]">
                  我的简历 <span className="ml-1 text-xs font-normal text-[#6f7887]">只需填写一次，之后每场面试自动使用</span>
                </div>
                <ResumeEditor
                  value={resume}
                  onChange={setResume}
                  onBlur={() => { if (resume.trim()) void update({ resume: resume.trim() }) }}
                  onCommit={(next) => { if (next.trim()) void update({ resume: next.trim() }) }}
                  heightClass="h-52"
                  autoFocus
                  toast={toast}
                />
              </div>
            )}
            {step === "check" && (
              <>
                <DeviceCheck onChange={onCheckChange} onOpenModel={() => setShowModelModal(true)} />
                <div className="mt-3 flex flex-wrap gap-x-6 gap-y-1 rounded-xl bg-[#f5f8fd] px-3.5 py-2.5 text-[13px]">
                  <span><span className="text-[#6f7887]">岗位</span> <b className="font-medium">{role}</b> <button className="ml-1 text-xs text-[#2f6bf2]" onClick={() => go("job")}>修改</button></span>
                  <span><span className="text-[#6f7887]">简历</span> <b className="font-medium">{(settings?.resume || resume).split("\n")[0]}</b> <button className="ml-1 text-xs text-[#2f6bf2]" onClick={onEditResume}>修改</button></span>
                </div>
              </>
            )}
          </div>
          <div className="mt-4 flex items-center gap-3 border-t border-[#eef1f5] pt-3.5">
            {idx > 0 && <Button onClick={() => go(steps[idx - 1]!)} className="min-w-[88px]">上一步</Button>}
            <span className={cn("flex-1 text-xs", error ? "text-[#d64545]" : "text-[#6f7887]")}>{hint}</span>
            {step !== "check"
              ? <Button variant="primary" className="min-w-[88px]" disabled={!valid(step)} onClick={() => go(steps[idx + 1]!)}>下一步</Button>
              : <Button variant="primary" className="min-w-[88px]" disabled={starting || blocking.length > 0} onClick={() => void start()}>{starting ? "正在开始…" : "开始面试"}</Button>}
          </div>
        </div>
      </div>

      {showModelModal && (
        <ModelConfigModal
          title="配置大模型 API"
          subtitle="保存后将直接回到当前面试准备流程，已填内容不会丢失。"
          onClose={() => setShowModelModal(false)}
          onReady={() => setVerifyError(null)}
          toast={toast}
        />
      )}
    </div>
  )
}
