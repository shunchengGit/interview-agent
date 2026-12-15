import { useCallback, useEffect, useMemo, useState } from "react"
import type { AccountState } from "@shared/account"
import { api } from "@/lib/api"
import { useSettings } from "@/lib/hooks"
import { cn } from "@/lib/utils"
import { DeviceCheck, type CheckResult } from "./DeviceCheck"
import { errorText } from "./hooks"
import { Button, Field, inputClass, money } from "./ui"

/**
 * Two steps when a résumé is saved (job → device check), three on first use (job → résumé → device check).
 * The résumé lives in settings (main process), so it survives cache clears and is available to the
 * interview controller without waiting for the renderer.
 */

type Step = "job" | "resume" | "check"
const NAMES: Record<Step, string> = { job: "岗位信息", resume: "简历", check: "设备检测" }

export function NewInterviewPage({ account, onStarted, onEditResume, onContactAdmin }: {
  account: AccountState
  onStarted: () => void
  onEditResume: () => void
  onContactAdmin: () => void
}) {
  const [settings, update] = useSettings()
  const savedResume = settings?.resume ?? ""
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
    // No skipping a step that isn't filled in.
    for (const prev of steps.slice(0, steps.indexOf(s))) if (!valid(prev)) return setStep(prev)
    if (step === "resume" && resume.trim()) void update({ resume: resume.trim() })
    setError(null)
    setStep(s)
  }

  const blocking = useMemo(() => {
    if (!checks) return ["设备检测"]
    const names: Record<keyof CheckResult, string> = { mic: "麦克风", system: "面试官声音", model: "转写", network: "网络与余额", screen: "屏幕录制" }
    return (Object.keys(checks) as (keyof CheckResult)[]).filter((k) => checks[k] === "fail" || checks[k] === "running" || checks[k] === "idle").map((k) => names[k])
  }, [checks])
  const failing = checks ? (Object.keys(checks) as (keyof CheckResult)[]).some((k) => checks[k] === "fail") : false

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

  const priceLabel = money(account.priceFenPerMinute)
  const hint = step === "job" ? (!jd.trim() ? "请粘贴职位描述" : !role.trim() ? "请填写岗位名称" : `下一步：${NAMES[steps[idx + 1]!]}`)
    : step === "resume" ? (!resume.trim() ? "请粘贴简历" : "下一步：设备检测")
    : error ? error : failing ? `请先处理：${blocking.join("、")}` : blocking.length ? `正在检测：${blocking.join("、")}…` : `准备就绪 · 按 ${priceLabel}/分钟计费`

  const onCheckChange = useCallback((r: CheckResult) => setChecks(r), [])

  return (
    <div className="scroll relative h-full bg-gradient-to-b from-[#dcebfb] via-[#eef5fd] to-white px-9 pb-10 pt-8">
      <div className="drag absolute inset-x-0 top-0 h-11" />
      <div className="mx-auto w-[min(680px,100%)]">
        <h1 className="mb-1 text-center text-2xl font-bold text-[#123b7a]">新建面试</h1>
        <p className="mb-5 text-center text-[13px] text-[#6f7887]">
          {steps.length === 2 ? `填写岗位、检测设备，就能开始。按 ${priceLabel}/分钟计费，回答不另收费` : `第一次使用需要填写简历，以后会自动使用。按 ${priceLabel}/分钟计费`}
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
                    <span className="flex-none text-[#6f7887]">· 来自账户与设置</span>
                    <span className="flex-1" />
                    <button className="text-xs text-[#2f6bf2]" onClick={onEditResume}>修改</button>
                  </div>
                )}
              </div>
            )}
            {step === "resume" && (
              <Field label="简历" hint="只需填写一次，之后每场面试自动使用。内容越详细，回答越贴合你的经历">
                <textarea className={`${inputClass} h-64 resize-y leading-relaxed`} value={resume} onChange={(e) => setResume(e.target.value)}
                  onBlur={() => { if (resume.trim()) void update({ resume: resume.trim() }) }} autoFocus placeholder="粘贴简历全文，包括工作经历、项目经验、技术栈、教育背景等" />
              </Field>
            )}
            {step === "check" && (
              <>
                <DeviceCheck account={account} onChange={onCheckChange} onContactAdmin={onContactAdmin} />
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
    </div>
  )
}
