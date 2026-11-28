import { useCallback, useEffect, useMemo, useState } from "react"
import { api } from "@/lib/api"
import { cn } from "@/lib/utils"
import { AccountPage } from "./AccountPage"
import { errorText, useAccount, useInterview, useLiveElapsed, useMeetings, useToast } from "./hooks"
import { useEvent } from "@/lib/hooks"
import { InterviewPage } from "./InterviewPage"
import { LoginPage } from "./LoginPage"
import { NewInterviewPage } from "./NewInterviewPage"
import { RecordPage } from "./RecordPage"
import { Button, Modal, money, relTime, Toast, clock } from "./ui"

/**
 * interview-agent's main window. Left: new interview, recent interviews (expand / collapse), account.
 * Right: the current page. Sign-in comes first.
 */

type Page = { name: "new" } | { name: "live" } | { name: "record"; id: string } | { name: "account"; focusResume?: boolean }

const RECENT_BASE = 5
const RECENT_STEP = 10

export function AppWindow() {
  const account = useAccount()
  const interview = useInterview()
  const [meetings] = useMeetings()
  const [page, setPage] = useState<Page>({ name: "new" })
  const [shown, setShown] = useState(RECENT_BASE)
  const [compact, setCompact] = useState(false)
  const [contactAdmin, setContactAdmin] = useState(false)
  const [toastText, toast] = useToast()
  useEvent("app:toast", (msg) => toast(msg))
  const [newKey, setNewKey] = useState(0)
  const [notice, setNotice] = useState<string | null>(null)

  const active = interview?.billing.status === "active" || interview?.starting === true
  const elapsed = useLiveElapsed(interview?.billing.status, interview?.billing.elapsedSeconds ?? 0)
  // A running interview always wins: after a restart or a refresh, go back to it.
  useEffect(() => { if (active && page.name !== "live" && page.name !== "account" && page.name !== "record") setPage({ name: "live" }) }, [active]) // eslint-disable-line react-hooks/exhaustive-deps

  const goCompact = useCallback((on: boolean) => { setCompact(on); void api.invoke("app:compact", on) }, [])
  const leaveLive = (p: Page) => { if (compact) goCompact(false); setPage(p) }
  // The menu bar asked for a page: a saved interview, or the new-interview form.
  useEvent("app:navigate", (nav) => {
    if (nav.page === "record" && nav.id) { leaveLive({ name: "record", id: nav.id }); return }
    if (nav.page === "account") { leaveLive({ name: "account" }); return }
    if (nav.page === "new") { setNewKey((k) => k + 1); leaveLive({ name: "new" }) }
  })

  const onEnded = useCallback((meetingId: string | null) => {
    if (compact) goCompact(false)
    const b = interview?.billing
    if (b?.notice) setNotice(b.notice)
    else if (b) toast(`面试已结束 · ${clock(elapsed)} · ${money(b.costFen)}`)
    setPage(meetingId ? { name: "record", id: meetingId } : { name: "new" })
  }, [compact, goCompact, interview?.billing, toast, elapsed])

  const newInterview = () => {
    // One interview at a time.
    if (active) { toast("已有面试在进行中"); return leaveLive({ name: "live" }) }
    setNewKey((k) => k + 1)
    leaveLive({ name: "new" })
  }

  const record = useMemo(() => (page.name === "record" ? meetings.find((m) => m.id === page.id) ?? null : null), [page, meetings])

  if (!account) return null
  if (account.status !== "signed-in") return <LoginPage account={account} />

  // Compact: the interview page alone, no sidebar.
  if (compact && interview && page.name === "live") {
    return <div className="h-full"><InterviewPage view={interview} compact onCompact={goCompact} onEnded={onEnded} /></div>
  }

  const rest = meetings.length - shown
  return (
    <div className="flex h-full">
      <aside className="drag flex w-64 flex-none flex-col bg-[#dbe9f8] px-2.5 pb-2.5 pt-11">
        <div className="px-2.5 pb-3 text-base font-bold">面试助手<span className="ml-1 text-[11px] font-normal text-[#6f7887]">0.1</span></div>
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
            <SideItem key={m.id} on={page.name === "record" && page.id === m.id} onClick={() => leaveLive({ name: "record", id: m.id })} title={m.title}>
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
          <button className={cn("no-drag flex w-full items-center gap-2.5 rounded-lg px-2 py-1.5 text-left hover:bg-[#cfe0f4]", page.name === "account" && "bg-[#c3d8f2]")}
            onClick={() => leaveLive({ name: "account" })} title="账户与设置">
            <span className="grid h-8 w-8 flex-none place-items-center rounded-full bg-gradient-to-br from-[#5b8cf5] to-[#7a4fd8] font-bold text-white">{(account.username ?? "?").slice(0, 1).toUpperCase()}</span>
            <span className="min-w-0 flex-1 leading-tight"><b className="block text-[13px]">{account.username}</b><small className="text-xs text-[#6f7887]">余额 {money(account.balanceFen)}</small></span>
            <svg viewBox="0 0 24 24" className="h-4 w-4 flex-none text-[#7d8a9c]" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M9 6l6 6-6 6" /></svg>
          </button>
        </div>
      </aside>

      <main className="min-w-0 flex-1">
        {page.name === "new" && (
          <NewInterviewPage key={newKey} account={account} onStarted={() => setPage({ name: "live" })}
            onEditResume={() => setPage({ name: "account", focusResume: true })} onContactAdmin={() => setContactAdmin(true)} />
        )}
        {page.name === "live" && interview && <InterviewPage view={interview} compact={false} onCompact={goCompact} onEnded={onEnded} />}
        {page.name === "record" && (record
          ? <RecordPage meeting={record} onDeleted={() => { toast("已删除"); setPage({ name: "new" }) }} />
          : <div className="grid h-full place-items-center text-[#6f7887]">记录不存在</div>)}
        {page.name === "account" && <AccountPage account={account} focusResume={Boolean(page.focusResume)} onContactAdmin={() => setContactAdmin(true)} toast={toast} />}
      </main>

      {contactAdmin && <ContactAdmin username={account.username ?? ""} balanceFen={account.balanceFen} onClose={() => setContactAdmin(false)} toast={toast} />}
      {notice && <Modal title="面试已结束" actions={<Button variant="primary" onClick={() => setNotice(null)}>知道了</Button>}>{notice}</Modal>}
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

/** Balances are topped up by an administrator: show the account to send them, and re-read the balance. */
function ContactAdmin({ username, balanceFen, onClose, toast }: { username: string; balanceFen: number | null; onClose: () => void; toast: (t: string) => void }) {
  const [balance, setBalance] = useState(balanceFen)
  const [busy, setBusy] = useState(false)
  const refresh = async () => {
    setBusy(true)
    try {
      const s = await api.invoke("account:refresh")
      setBalance(s.balanceFen)
      if ((s.minutesLeft ?? 0) < 1) toast("余额仍不足，请联系管理员确认是否已充值")
      else { toast(`余额已更新：${money(s.balanceFen)}`); onClose() }
    } catch (err) { toast(errorText(err)) } finally { setBusy(false) }
  }
  return (
    <Modal title="充值请联系系统管理员" actions={<>
      <Button onClick={onClose}>关闭</Button>
      <Button variant="primary" disabled={busy} onClick={() => void refresh()}>{busy ? "刷新中…" : "刷新余额"}</Button>
    </>}>
      余额由系统管理员充值，按面试时长每分钟扣 ¥0.10。请把下面的账号发给管理员，充值完成后点“刷新余额”。
      <div className="mt-4 flex items-center gap-6 rounded-xl bg-[#f5f8fd] px-3.5 py-3 text-[#1f2733]">
        <div><div className="text-xs text-[#6f7887]">账号</div><b className="text-base">{username}</b></div>
        <div><div className="text-xs text-[#6f7887]">当前余额</div><b className="text-base">{money(balance)}</b></div>
        <Button size="sm" className="ml-auto" onClick={() => void navigator.clipboard.writeText(username).then(() => toast("账号已复制"), () => toast("复制失败，请手动记下账号"))}>复制账号</Button>
      </div>
    </Modal>
  )
}
