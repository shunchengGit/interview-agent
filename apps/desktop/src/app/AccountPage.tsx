import { useEffect, useRef, useState } from "react"
import type { AccountState } from "@shared/account"
import { api } from "@/lib/api"
import { useSettings } from "@/lib/hooks"
import { Button, inputClass, money, Switch } from "./ui"

/** Account, balance, résumé and answer preferences on one page. */
export function AccountPage({ account, focusResume, onContactAdmin, toast }: {
  account: AccountState
  focusResume: boolean
  onContactAdmin: () => void
  toast: (t: string) => void
}) {
  const [settings, update] = useSettings()
  const [resume, setResume] = useState("")
  const [saved, setSaved] = useState(false)
  const resumeRef = useRef<HTMLTextAreaElement>(null)
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null)

  // Load from settings once available.
  useEffect(() => { if (settings && !resume) setResume(settings.resume ?? "") }, [settings]) // eslint-disable-line react-hooks/exhaustive-deps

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

  return (
    <div className="scroll relative h-full px-9 py-8">
      <div className="drag absolute inset-x-0 top-0 h-11" />
      <div className="max-w-[720px]">
        <h2 className="text-xl font-bold">账户与设置</h2>
        <p className="mb-5 text-[#6f7887]">修改后自动保存。</p>

        <div className="flex items-center gap-4 rounded-xl border border-[#e3e7ee] p-4">
          <span className="grid h-[52px] w-[52px] flex-none place-items-center rounded-full bg-gradient-to-br from-[#5b8cf5] to-[#7a4fd8] text-[22px] font-bold text-white">
            {(account.username ?? "?").slice(0, 1).toUpperCase()}
          </span>
          <div className="min-w-0 flex-1">
            <b className="text-base">{account.username}</b>
            <div className="text-xs text-[#6f7887]">账号由管理员发放</div>
          </div>
          <div className="px-2 text-right leading-tight">
            <div className="text-xs text-[#6f7887]">余额</div>
            <div className="my-0.5 text-2xl font-bold">{money(account.balanceFen)}</div>
            <div className="text-xs text-[#6f7887]">约可面试 {account.minutesLeft ?? 0} 分钟</div>
          </div>
          <Button variant="primary" onClick={onContactAdmin}>如何充值</Button>
        </div>

        <Section title="简历" hint="每场新建面试都会自动使用这份简历。内容越详细，回答越贴合你的经历" extra={saved ? <span className="text-xs font-normal text-[#259552]">✓ 已保存</span> : null} />
        <textarea ref={resumeRef} className={`${inputClass} h-40 resize-y leading-relaxed`} value={resume}
          onChange={(e) => onResume(e.target.value)} onBlur={onResumeBlur} placeholder="粘贴简历全文，包括工作经历、项目经验、技术栈、教育背景等" />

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
          <div className="rounded-lg bg-[#fffbf2] border border-[#f0d39a] px-3.5 py-2.5 text-[13px] text-[#9a6208]">
            以下快捷键被其他应用占用，无法使用：{settings!.shortcutConflicts!.join("、")}
          </div>
        )}

        <Section title="账号" />
        <Row title="退出登录" desc="本机的面试记录和设置会保留。修改密码请联系管理员。">
          <Button onClick={() => void api.invoke("account:logout")}>退出登录</Button>
        </Row>
      </div>
    </div>
  )
}

function Section({ title, hint, extra }: { title: string; hint?: string; extra?: React.ReactNode }) {
  return (
    <div className="mb-2 mt-7 flex items-center gap-2 text-[15px] font-semibold">
      {title}
      {hint && <span className="text-xs font-normal text-[#6f7887]">{hint}</span>}
      {extra}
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
