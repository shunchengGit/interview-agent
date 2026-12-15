import { useEffect, useMemo, useRef, useState } from "react"
import type { ChatMessage } from "@shared/types"
import type { InterviewView } from "@shared/interview"
import { api } from "@/lib/api"
import { useAudioCapture, useLiveTranscript } from "@/lib/capture"
import { useEvent, useSettings } from "@/lib/hooks"
import { renderMarkdown } from "@/lib/markdown"
import { cn } from "@/lib/utils"
import { errorText, useLiveElapsed } from "./hooks"
import { ModelConfigModal } from "./ModelConfigModal"
import { Button, clock, Modal } from "./ui"

/**
 * The interview in progress: live transcript on the left, answers on the right, newest first.
 * Answers are automatic (the model decides what is a question); the screenshot button answers what is on screen.
 *
 * Audio capture runs here: in Meetingly it lived in the panel window, which the app window replaces.
 */

interface Card { id: string; kind: "voice" | "shot" | "error"; question: string; text: string; streaming: boolean }

export function InterviewPage({ view, onEnded, toast }: {
  view: InterviewView
  onEnded: (meetingId: string | null) => void
  toast?: (t: string) => void
}) {
  const [settings] = useSettings()
  const elapsed = useLiveElapsed(view.timer.status, view.timer.elapsedSeconds)
  const { error: captureError } = useAudioCapture(view.session)
  const { lines, interim } = useLiveTranscript(view.session)
  const [cards, setCards] = useState<Card[]>([])
  const [busy, setBusy] = useState(false)
  const [confirmEnd, setConfirmEnd] = useState(false)
  const [ending, setEnding] = useState(false)
  const [shotError, setShotError] = useState<string | null>(null)
  const [showModelModal, setShowModelModal] = useState(false)
  const pendingQuestion = useRef<string | null>(null)
  const transcriptEnd = useRef<HTMLDivElement>(null)

  // Build answer cards from the chat stream. An auto answer arrives as: user/auto (what was heard),
  // then chunks, then assistant/auto. A screenshot arrives as assistant/screenshot.
  useEffect(() => {
    void api.invoke("chat:history").then((h) => setCards(fromHistory(h)))
  }, [])
  useEvent("chat:message", (m) => {
    if (m.role === "user" && (m.kind === "auto" || m.kind === "text")) { pendingQuestion.current = m.text; return }
    if (m.role !== "assistant") return
    setCards((cur) => {
      const kind = m.kind === "screenshot" ? "shot" : m.kind === "error" ? "error" : "voice"
      const question = kind === "shot" ? "截图" : pendingQuestion.current ?? ""
      const existing = cur.find((c) => c.id === m.id)
      const done: Card = { id: m.id, kind, question, text: m.text, streaming: false }
      return existing ? cur.map((c) => (c.id === m.id ? { ...done, question: c.question || question } : c)) : [done, ...cur]
    })
    if (m.kind !== "screenshot") pendingQuestion.current = null
  })
  useEvent("chat:chunk", (c) => {
    setCards((cur) => {
      const existing = cur.find((x) => x.id === c.id)
      if (existing) return cur.map((x) => (x.id === c.id ? { ...x, text: x.text + c.text } : x))
      return [{ id: c.id, kind: "voice", question: pendingQuestion.current ?? "", text: c.text, streaming: true }, ...cur]
    })
  })
  useEvent("chat:busy", setBusy)
  useEffect(() => { transcriptEnd.current?.scrollIntoView({ block: "end" }) }, [lines, interim])

  // The interview ended some other way than this page's button (the menu bar's "结束面试", or the server:
  // balance ran out, connection lost): leave the page the same way the button would, with the saved meeting.
  const endedElsewhere = view.finished !== null && !confirmEnd
  useEffect(() => {
    if (endedElsewhere && view.session.status === "idle") onEnded(view.finished!.meetingId)
  }, [endedElsewhere, view.session.status, onEnded]) // eslint-disable-line react-hooks/exhaustive-deps

  const screenshot = async () => {
    setShotError(null)
    try { await api.invoke("chat:screenshot") } catch (err) { setShotError(errorText(err)) }
  }
  // ⌘ + ⇧ + S inside the window. (A global shortcut works when another app has focus.)
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key.toLowerCase() === "s" && (e.metaKey || e.ctrlKey) && e.shiftKey) { e.preventDefault(); void screenshot() }
    }
    window.addEventListener("keydown", onKey)
    return () => window.removeEventListener("keydown", onKey)
  }, [])

  const end = async () => {
    setEnding(true)
    try {
      // The page change happens in the effect on view.finished (set by the controller), like every other way
      // an interview ends; here the dialog just closes.
      await api.invoke("interview:end")
    } catch {
      setEnding(false)
    }
  }
  useEffect(() => { if (view.finished) { setEnding(false); setConfirmEnd(false) } }, [view.finished])

  const fontSize = settings?.answerLength === "short" ? 17 : 18
  const recording = view.session.status === "recording"
  const connecting = view.session.status === "connecting" || view.starting
  const status = view.session.notice ?? (captureError ? `音频采集失败：${captureError}` : connecting ? "正在准备语音识别…" : busy ? "正在回答…" : "正在聆听，问题结束后自动回答")

  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="drag flex flex-none items-center gap-3.5 border-b border-[#e3e7ee] py-3 pl-5 pr-4 text-[13px]">
        <span className={cn("inline-block h-2 w-2 rounded-full", recording ? "ia-blink bg-[#d64545]" : connecting ? "ia-blink bg-[#e0a020]" : "bg-[#aaa]")} />
        <b className="min-w-0 truncate">{view.setup?.role ?? "面试"}</b>
        <span className="tabular-nums text-[#6f7887]">{clock(elapsed)}</span>
        {settings?.llm?.model && <span className="text-[#6f7887]">{settings.llm.model}</span>}
        <span className="flex-1" />
        <ShareButton />
        <Button size="sm" variant="danger" onClick={() => setConfirmEnd(true)}>结束面试</Button>
      </div>

      <div className="grid min-h-0 flex-1 grid-cols-[minmax(0,1fr)_400px]">
        <div className="scroll selectable flex flex-col gap-2.5 border-r border-[#e3e7ee] px-5 py-4">
          {connecting && <Preparing stage={status} />}
          {lines.length === 0 && !interim.them && !interim.you && !connecting && <div className="m-auto text-center text-[#6f7887]">等待面试官说话…</div>}
          {lines.map((l, i) => <Bubble key={i} who={l.channel === "you" ? "me" : "hr"} text={l.text} />)}
          {interim.them && <Bubble who="hr" text={interim.them} live />}
          {interim.you && <Bubble who="me" text={interim.you} live />}
          <div ref={transcriptEnd} />
        </div>

        <div className="flex min-h-0 flex-col bg-[#fbfbfd]">
          <div className="scroll selectable min-h-0 flex-1 px-4 pt-3">
            {cards.length === 0 && (
              <div className="grid h-full place-items-center text-center text-sm text-[#6f7887]">
                面试官提问后会自动回答<br />屏幕上有题目时，点“截图回答”或按 ⌘ + ⇧ + S
              </div>
            )}
            {cards.map((c, i) => <AnswerCard key={c.id} card={c} old={i > 0} fontSize={fontSize} onFixModel={() => setShowModelModal(true)} />)}
          </div>
          <div className="flex flex-none items-center gap-2 border-t border-[#e3e7ee] px-4 py-3">
            <span className="flex min-w-0 flex-1 items-center gap-2 text-[13px] text-[#6f7887]">
              <span className={cn("h-2 w-2 flex-none rounded-full", connecting ? "ia-blink bg-[#e0a020]" : busy ? "ia-blink bg-[#2f6bf2]" : "ia-blink bg-[#259552]")} />
              <span className="truncate">{shotError ?? status}</span>
            </span>
            <Button onClick={() => void screenshot()} disabled={!recording || busy} title="截取屏幕并直接回答（⌘ + ⇧ + S）">
              <svg viewBox="0 0 24 24" className="h-4 w-4" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"><path d="M4 8V6a2 2 0 0 1 2-2h2M16 4h2a2 2 0 0 1 2 2v2M20 16v2a2 2 0 0 1-2 2h-2M8 20H6a2 2 0 0 1-2-2v-2" /><circle cx="12" cy="12" r="3" /></svg>
              截图回答
            </Button>
          </div>
        </div>
      </div>

      {confirmEnd && (
        <Modal title="结束面试？" actions={<>
          <Button onClick={() => setConfirmEnd(false)}>继续面试</Button>
          <Button variant="primary" disabled={ending} onClick={() => void end()}>{ending ? "正在结束…" : "结束面试"}</Button>
        </>}>
          已进行 {clock(elapsed)}。结束后面试记录将保存在这台电脑上。
        </Modal>
      )}

      {showModelModal && (
        <ModelConfigModal
          title="临时更换模型配置"
          subtitle="修改将立即生效，不会中断当前的录音与实时转写。"
          onClose={() => setShowModelModal(false)}
          toast={toast}
        />
      )}
    </div>
  )
}

/** Shown in the transcript column while the speech engine loads. */
function Preparing({ stage }: { stage: string }) {
  return (
    <div className="m-auto flex flex-col items-center gap-3 px-6 py-8 text-center">
      <span className="ia-spin inline-block h-7 w-7 rounded-full border-[3px] border-[#dbe3f5] border-t-[#2f6bf2]" />
      <div>
        <div className="text-[15px] font-semibold text-[#1f2733]">{stage || "正在准备语音识别…"}</div>
        <div className="mt-1.5 text-[13px] leading-relaxed text-[#6f7887]">
          首次启动需要加载本地模型，可能需要十几秒。<br />准备好后自动开始录音和计时。
        </div>
      </div>
    </div>
  )
}

function Bubble({ who, text, live }: { who: "hr" | "me"; text: string; live?: boolean }) {
  return (
    <div className={cn("max-w-[88%]", who === "me" && "self-end text-right")}>
      <div className={cn("mb-0.5 text-xs font-semibold", who === "hr" ? "text-[#7a4fd8]" : "text-[#287786]")}>{who === "hr" ? "面试官" : "我"}</div>
      <div className={cn("rounded-xl px-3 py-2 text-left", who === "hr" ? "bg-[#f2ecff]" : "bg-[#e5f4f6]", live && "opacity-70")}>{text}</div>
    </div>
  )
}

function AnswerCard({ card, old, fontSize, onFixModel }: { card: Card; old: boolean; fontSize: number; onFixModel: () => void }) {
  const html = useMemo(() => renderMarkdown(card.text), [card.text])
  return (
    <div className={cn("border-b border-[#e3e7ee] py-3.5 transition-opacity", old && "opacity-55 hover:opacity-100")}>
      <div className="flex items-baseline gap-2 text-[13px] text-[#6f7887]">
        <span className={cn("flex-none rounded px-1.5 text-[11px] font-semibold",
          card.kind === "shot" ? "bg-[#eaf1ff] text-[#2f6bf2]" : card.kind === "error" ? "bg-[#fdf2f2] text-[#d64545]" : "bg-[#f2ecff] text-[#7a4fd8]")}>
          {card.kind === "shot" ? "截图" : card.kind === "error" ? "出错" : "面试官"}
        </span>
        {card.kind !== "shot" && <span className="min-w-0">{card.question}</span>}
      </div>
      {card.text
        ? <div className="ia-answer mt-2 leading-relaxed" style={{ fontSize: old ? 15 : fontSize }} dangerouslySetInnerHTML={{ __html: html }} />
        : <div className="mt-2 flex items-center gap-2 text-sm text-[#6f7887]"><span className="ia-spin inline-block h-3.5 w-3.5 rounded-full border-2 border-[#cad5f5] border-t-[#2f6bf2]" />{card.kind === "shot" ? "正在识别截图…" : "正在生成…"}</div>}
      {card.kind === "error" && (
        <button type="button" onClick={onFixModel}
          className="mt-2 text-xs font-medium text-[#2f6bf2] hover:underline">
          检查 / 更换模型配置 →
        </button>
      )}
    </div>
  )
}

function fromHistory(history: ChatMessage[]): Card[] {
  const out: Card[] = []
  let heard: string | null = null
  for (const m of history) {
    if (m.role === "user" && (m.kind === "auto" || m.kind === "text")) { heard = m.text; continue }
    if (m.role !== "assistant") continue
    const kind = m.kind === "screenshot" ? "shot" : m.kind === "error" ? "error" : "voice"
    out.unshift({ id: m.id, kind, question: kind === "shot" ? "截图" : heard ?? "", text: m.text, streaming: false })
    heard = null
  }
  return out
}

/** Share button: starts the LAN server and shows a QR code for phone/tablet access. */
function ShareButton() {
  const [url, setUrl] = useState<string | null>(null)
  const [candidates, setCandidates] = useState<{ name: string; address: string; url: string }[]>([])
  const [qrDataUrl, setQrDataUrl] = useState<string | null>(null)
  const [copied, setCopied] = useState(false)
  const [open, setOpen] = useState(false)

  const renderQr = async (targetUrl: string) => {
    const QRCode = await import("qrcode")
    const dataUrl = await QRCode.toDataURL(targetUrl, { width: 200, margin: 2, color: { dark: "#1f2733", light: "#ffffff" } })
    setUrl(targetUrl)
    setQrDataUrl(dataUrl)
  }

  const toggle = async () => {
    if (open) { setOpen(false); return }
    try {
      const lanUrl = await api.invoke("lan:start")
      const urls = await api.invoke("lan:urls").catch(() => [])
      setCandidates(urls)
      await renderQr(lanUrl)
      setCopied(false)
      setOpen(true)
    } catch (err) {
      console.error("LAN server failed:", err)
    }
  }

  const copyLink = async () => {
    if (!url) return
    try {
      await navigator.clipboard.writeText(url)
      setCopied(true)
      setTimeout(() => setCopied(false), 1500)
    } catch {}
  }

  return (
    <>
      <button
        type="button"
        onClick={() => void toggle()}
        title="用手机扫码打开实时面板，隐藏桌面窗口也能看答案"
        className="no-drag inline-flex items-center gap-1.5 rounded-lg border border-[#b8cffc] bg-[#eaf1ff] px-3 py-1.5 text-[13px] font-semibold text-[#2457d6] shadow-xs transition-colors hover:bg-[#dce8ff]"
      >
        <svg viewBox="0 0 24 24" className="h-3.5 w-3.5 flex-none" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
          <rect x="6" y="2" width="12" height="20" rx="2.5" />
          <path d="M11 18h2" />
        </svg>
        <span>在手机中打开</span>
      </button>
      {open && qrDataUrl && (
        <div className="fixed inset-0 z-50 grid place-items-center bg-black/40 p-4" onClick={() => setOpen(false)}>
          <div className="w-full max-w-[340px] rounded-2xl bg-white p-6 shadow-2xl" onClick={(e) => e.stopPropagation()}>
            <h3 className="text-center text-[15px] font-semibold text-[#1f2733]">在手机中打开实时面板</h3>
            <p className="mt-1 mb-3 text-center text-xs text-[#6f7887]">手机扫码即可实时看回答、远程控制桌面窗口</p>
            <img src={qrDataUrl} alt="QR Code" className="mx-auto h-[200px] w-[200px]" />
            {candidates.length > 1 && (
              <div className="mt-3 flex flex-wrap justify-center gap-1.5">
                {candidates.map((c) => (
                  <button
                    key={c.address}
                    type="button"
                    onClick={() => void renderQr(c.url)}
                    className={cn(
                      "rounded-md border px-2 py-0.5 text-[11px] transition-colors",
                      url === c.url ? "border-[#2f6bf2] bg-[#eaf1ff] font-semibold text-[#2f6bf2]" : "border-[#e3e7ee] text-[#6f7887] hover:bg-[#f5f7fa]"
                    )}
                  >
                    {c.name} · {c.address}
                  </button>
                ))}
              </div>
            )}
            <p className="mt-3 text-center text-xs text-[#6f7887]">请确保手机与电脑连接同一 Wi-Fi</p>
            <p className="mt-1 truncate text-center text-[11px] text-[#99a2b2]" title={url ?? undefined}>{url}</p>
            <div className="mt-4 flex gap-2">
              <button className="flex-1 rounded-lg bg-[#eaf1ff] py-2 text-sm font-medium text-[#2f6bf2] hover:bg-[#dce8ff]" onClick={() => void copyLink()}>
                {copied ? "已复制" : "复制链接"}
              </button>
              <button className="flex-1 rounded-lg bg-[#f5f7fa] py-2 text-sm text-[#6f7887] hover:bg-[#eef1f5]" onClick={() => setOpen(false)}>关闭</button>
            </div>
          </div>
        </div>
      )}
    </>
  )
}
