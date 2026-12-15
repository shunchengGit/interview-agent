import { useCallback, useEffect, useMemo, useState } from "react"
import { isLlmConfigured, isLlmVerified } from "@shared/types"
import { cn } from "@/lib/utils"
import { useEvent, useSettings } from "@/lib/hooks"
import { useInterview, useLiveElapsed, useMeetings, useToast } from "./hooks"
import { InterviewPage } from "./InterviewPage"
import { ModelConfigForm } from "./ModelConfigForm"
import { NewInterviewPage } from "./NewInterviewPage"
import { RecordPage } from "./RecordPage"
import { SettingsPage } from "./SettingsPage"
import { relTime, Toast, clock } from "./ui"

/**
 * interview-agent's main window.
 * Left: new interview, recent interviews (expand / collapse), settings (with Model Config as sub-page).
 * Right: first-run model onboarding when unconfigured, or the current page.
 */

type Page =
  | { name: "new" }
  | { name: "live" }
  | { name: "record"; id: string }
  | { name: "settings"; focusResume?: boolean }

const RECENT_BASE = 5
const RECENT_STEP = 10

export function AppWindow() {
  const [settings] = useSettings()
  const interview = useInterview()
  const [meetings] = useMeetings()
  const [page, setPage] = useState<Page>({ name: "new" })
  const [shown, setShown] = useState(RECENT_BASE)
  const [skippedOnboarding, setSkippedOnboarding] = useState(false)
  const [toastText, toast] = useToast()
  useEvent("app:toast", (msg) => toast(msg))
  const [newKey, setNewKey] = useState(0)

  const active = interview?.timer.status === "active" || interview?.starting === true
  const elapsed = useLiveElapsed(interview?.timer.status, interview?.timer.elapsedSeconds ?? 0)
  // A running interview always wins: after a restart or a refresh, go back to it.
  useEffect(() => {
    if (active && page.name !== "live" && page.name !== "settings" && page.name !== "record") {
      setPage({ name: "live" })
    }
  }, [active]) // eslint-disable-line react-hooks/exhaustive-deps

  // The menu bar asked for a page: a saved interview, model, settings, or the new-interview form.
  useEvent("app:navigate", (nav) => {
    if (nav.page === "record" && nav.id) { setPage({ name: "record", id: nav.id }); return }
    if (nav.page === "model" || nav.page === "settings") { setPage({ name: "settings" }); return }
    if (nav.page === "new") { setNewKey((k) => k + 1); setPage({ name: "new" }) }
  })

  const onEnded = useCallback((meetingId: string | null) => {
    toast(`面试已结束 · ${clock(elapsed)}`)
    setPage(meetingId ? { name: "record", id: meetingId } : { name: "new" })
  }, [toast, elapsed])

  const newInterview = () => {
    if (active) { toast("已有面试在进行中"); return setPage({ name: "live" }) }
    setNewKey((k) => k + 1)
    setPage({ name: "new" })
  }

  const record = useMemo(() => (page.name === "record" ? meetings.find((m) => m.id === page.id) ?? null : null), [page, meetings])
  const llmReady = isLlmConfigured(settings?.llm)
  const llmVerified = isLlmVerified(settings?.llm)
  const showOnboarding = Boolean(settings && !llmReady && !skippedOnboarding && !active && page.name === "new")

  const rest = meetings.length - shown
  return (
    <div className="flex h-full">
      <aside className="drag flex w-64 flex-none flex-col bg-[#dbe9f8] px-2.5 pb-2.5 pt-11">
        <div className="px-2.5 pb-3 text-base font-bold">面试助手<span className="ml-1 text-[11px] font-normal text-[#6f7887]">本地直连</span></div>
        <SideItem on={page.name === "new"} onClick={newInterview}>
          <svg viewBox="0 0 24 24" className="h-[18px] w-[18px]" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round"><circle cx="12" cy="12" r="9" /><path d="M12 8v8M8 12h8" /></svg>
          新建面试
        </SideItem>

        <div className="px-2.5 pb-1.5 pt-4 text-xs text-[#6f7887]">最近</div>
        <div className="scroll min-h-0 flex-[0_1_auto]">
          {active && interview && (
            <SideItem on={page.name === "live"} onClick={() => setPage({ name: "live" })} title="进行中的面试">
              <span className="ia-blink h-[7px] w-[7px] flex-none rounded-full bg-[#d64545]" />
              <span className="min-w-0 flex-1 truncate font-medium">{interview.setup?.role ?? "面试"}</span>
              <span className="flex-none text-[11px] tabular-nums text-[#d64545]">{clock(elapsed)}</span>
            </SideItem>
          )}
          {meetings.length === 0 && !active && <div className="px-2.5 text-[13px] text-[#6f7887]">还没有面试记录</div>}
          {meetings.slice(0, shown).map((m) => (
            <SideItem key={m.id} on={page.name === "record" && page.id === m.id} onClick={() => setPage({ name: "record", id: m.id })} title={m.title}>
              <span className="min-w-0 flex-1 truncate">{m.title}</span>
              <span className="flex-none text-[11px] text-[#6f7887]">{relTime(m.startTime)}</span>
            </SideItem>
          ))}
        </div>
        {(rest > 0 || shown > RECENT_BASE) && (
          <div className="no-drag flex gap-1 pb-1.5 pt-0.5">
            {rest > 0 && <MoreButton onClick={() => setShown((n) => n + RECENT_STEP)}>查看更多 ({rest})</MoreButton>}
            {shown > RECENT_BASE && <MoreButton onClick={() => setShown(RECENT_BASE)}>收起</MoreButton>}
          </div>
        )}

        <div className="mt-auto border-t border-[#c7d9ee] pt-2">
          <button className={cn("no-drag flex w-full items-center gap-2.5 rounded-lg px-2 py-1.5 text-left hover:bg-[#cfe0f4]", page.name === "settings" && "bg-[#c3d8f2]")}
            onClick={() => setPage({ name: "settings" })} title="设置">
            <span className="relative grid h-8 w-8 flex-none place-items-center rounded-full bg-gradient-to-br from-[#5b8cf5] to-[#7a4fd8] text-white">
              <svg viewBox="0 0 24 24" className="h-4 w-4" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                <circle cx="12" cy="12" r="3" />
                <path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 0 1-4 0v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 0 1 0-4h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33H9a1.65 1.65 0 0 0 1-1.51V3a2 2 0 0 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9c.26.604.852.997 1.51 1H21a2 2 0 0 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z" />
              </svg>
              <span className={cn(
                "absolute -bottom-0.5 -right-0.5 h-2.5 w-2.5 rounded-full border-2 border-[#dbe9f8]",
                llmVerified ? "bg-[#259552]" : "bg-[#e0a020]"
              )} />
            </span>
            <span className="min-w-0 flex-1 leading-tight">
              <b className="block text-[13px]">设置</b>
              <small className={cn("block truncate text-[11px]", llmVerified ? "text-[#6f7887]" : "text-[#c07a10]")}>
                {!llmReady ? "未配置模型" : llmVerified ? settings!.llm.model : `${settings!.llm.model} · 未验证`}
              </small>
            </span>
            <svg viewBox="0 0 24 24" className="h-4 w-4 flex-none text-[#7d8a9c]" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M9 6l6 6-6 6" /></svg>
          </button>
        </div>
      </aside>

      <main className="min-w-0 flex-1">
        {showOnboarding && (
          <div className="scroll relative h-full bg-gradient-to-b from-[#dcebfb] via-[#eef5fd] to-white px-9 pb-10 pt-10">
            <div className="drag absolute inset-x-0 top-0 h-11" />
            <div className="mx-auto w-[min(560px,100%)]">
              <div className="mb-5 text-center">
                <h1 className="text-2xl font-bold text-[#123b7a]">欢迎使用面试助手</h1>
                <p className="mt-1.5 text-[13px] text-[#6f7887]">
                  本地语音转写离线免费运行；填入你的 OpenAI 兼容大模型 API 即可开始实时回答。
                </p>
              </div>
              <div className="rounded-2xl bg-white px-6 py-5 shadow-[0_8px_30px_rgba(47,107,242,0.12),0_0_0_1px_rgba(47,107,242,0.06)]">
                <ModelConfigForm
                  compact
                  toast={toast}
                  onVerifiedSave={() => setSkippedOnboarding(true)}
                  onSaveOnly={() => setSkippedOnboarding(true)}
                  extraAction={
                    <button type="button" onClick={() => setSkippedOnboarding(true)}
                      className="text-xs text-[#6f7887] hover:text-[#1f2733] hover:underline">
                      稍后再配，先逛逛
                    </button>
                  }
                />
              </div>
            </div>
          </div>
        )}
        {!showOnboarding && page.name === "new" && (
          <NewInterviewPage key={newKey} onStarted={() => setPage({ name: "live" })}
            onEditResume={() => setPage({ name: "settings", focusResume: true })}
            toast={toast} />
        )}
        {page.name === "live" && interview && <InterviewPage view={interview} onEnded={onEnded} toast={toast} />}
        {page.name === "record" && (record
          ? <RecordPage meeting={record} onDeleted={() => { toast("已删除"); setPage({ name: "new" }) }} />
          : <div className="grid h-full place-items-center text-[#6f7887]">记录不存在</div>)}
        {page.name === "settings" && <SettingsPage focusResume={Boolean(page.focusResume)} toast={toast} />}
      </main>

      <Toast text={toastText} />
    </div>
  )
}

function SideItem({ on, onClick, title, children }: { on: boolean; onClick: () => void; title?: string; children: React.ReactNode }) {
  return (
    <button title={title} onClick={onClick}
      className={cn("no-drag flex w-full items-center gap-2 rounded-lg px-2.5 py-[7px] text-left text-sm hover:bg-[#cfe0f4]", on && "bg-[#c3d8f2] font-semibold")}>
      {children}
    </button>
  )
}

function MoreButton({ onClick, children }: { onClick: () => void; children: React.ReactNode }) {
  return <button onClick={onClick} className="rounded-lg px-2.5 py-1.5 text-[13px] text-[#6f7887] hover:bg-[#cfe0f4] hover:text-[#1f2733]">{children}</button>
}
