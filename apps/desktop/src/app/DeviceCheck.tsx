import { useCallback, useEffect, useRef, useState } from "react"
import type { CheckStatus } from "@shared/interview"
import { llmConfigSignature } from "@shared/types"
import { api } from "@/lib/api"
import { listAudioInputs, startAudioCapture, type AudioCapture, type AudioInputDevice } from "@/lib/audio"
import { useSettings } from "@/lib/hooks"
import { cn } from "@/lib/utils"

/**
 * Pre-interview checks, run automatically. All must pass (or be warnings) before the interview can start.
 *
 * Blocking (must be ok or warn to start): mic, screen, model, network
 * Non-blocking (warn is fine): system audio
 */

export interface CheckResult { mic: CheckStatus; system: CheckStatus; model: CheckStatus; network: CheckStatus; screen: CheckStatus }

interface Row { status: CheckStatus; text: string; fix?: { label: string; run: () => void } }

const HEARD = 0.02          // RMS above this counts as sound
const MIC_LISTEN_MS = 4000  // 4 s to hear the user speak (was 8 s)
const SYSTEM_LISTEN_MS = 2000 // 2 s after the chime to hear the loopback

async function playTestTone(): Promise<void> {
  try {
    const ctx = new AudioContext()
    await ctx.resume()
    const at = ctx.currentTime + 0.02
    const beep = (freq: number, offset: number) => {
      const osc = ctx.createOscillator()
      const gain = ctx.createGain()
      osc.frequency.value = freq
      gain.gain.setValueAtTime(0, at + offset)
      gain.gain.linearRampToValueAtTime(0.05, at + offset + 0.02)
      gain.gain.linearRampToValueAtTime(0, at + offset + 0.16)
      osc.connect(gain).connect(ctx.destination)
      osc.start(at + offset)
      osc.stop(at + offset + 0.18)
    }
    beep(660, 0)
    beep(880, 0.2)
    setTimeout(() => void ctx.close(), 900)
  } catch { /* no output device */ }
}

export function DeviceCheck({ onChange, onOpenModel }: {
  onChange: (r: CheckResult) => void
  onOpenModel: () => void
}) {
  const [settings, update] = useSettings()
  const [rows, setRows] = useState<Record<keyof CheckResult, Row>>({
    mic: { status: "idle", text: "" }, system: { status: "idle", text: "" }, model: { status: "idle", text: "" }, network: { status: "idle", text: "" }, screen: { status: "idle", text: "" }
  })
  const [levels, setLevels] = useState({ mic: 0, system: 0 })
  const [devices, setDevices] = useState<AudioInputDevice[]>([])
  const capture = useRef<AudioCapture | null>(null)
  const tones = useRef<ReturnType<typeof setTimeout>[]>([])
  const run = useRef(0)

  const set = useCallback((k: keyof CheckResult, row: Row) => setRows((cur) => ({ ...cur, [k]: row })), [])
  useEffect(() => { onChange({ mic: rows.mic.status, system: rows.system.status, model: rows.model.status, network: rows.network.status, screen: rows.screen.status }) }, [rows, onChange])

  const stopCapture = () => {
    capture.current?.stop()
    capture.current = null
    tones.current.forEach(clearTimeout)
    tones.current = []
    setLevels({ mic: 0, system: 0 })
  }

  /** Capture both channels; pass each one that heard sound. Mic: 4 s. System: chime + 2 s. */
  const checkAudio = useCallback(async (id: number) => {
    stopCapture()
    if ((window as { __iaFakeAudio?: boolean }).__iaFakeAudio) {
      set("mic", { status: "ok", text: "已听到你的声音（开发模式：脚本面试）" })
      set("system", { status: "ok", text: "已采集到系统声音（开发模式：脚本面试）" })
      return
    }
    set("mic", { status: "running", text: "请说几句话…" })
    set("system", { status: "running", text: "正在播放测试音…" })
    const heard = { mic: false, system: false }
    try {
      const c = await startAudioCapture("both", settings?.audioDeviceId ?? "", () => {}, (l) => {
        const mic = l.microphone ?? 0, system = l.system ?? 0
        setLevels({ mic, system })
        if (!heard.mic && mic > HEARD) { heard.mic = true; set("mic", { status: "ok", text: "已听到你的声音" }) }
        if (!heard.system && system > HEARD) { heard.system = true; set("system", { status: "ok", text: "已采集到系统声音" }) }
      })
      if (id !== run.current) return c.stop()
      capture.current = c
      void listAudioInputs().then(setDevices)
      // Permission denied: say so at once, don't wait.
      if (c.failures.microphone) set("mic", { status: "fail", text: c.failures.microphone, fix: { label: "打开系统设置", run: () => void api.invoke("screen:open-settings") } })
      if (c.failures.system) {
        const isDev = !(window as { __iaPackaged?: boolean }).__iaPackaged
        set("system", isDev
          ? { status: "ok", text: "开发模式：系统声音不可用（打包版从访达打开后正常）" }
          : { status: "warn", text: c.failures.system, fix: { label: "打开系统设置", run: () => void api.invoke("screen:open-settings") } })
      }
      // Chime after 500 ms, then check system audio 2 s later.
      tones.current = [setTimeout(() => void playTestTone(), 500)]
      // Mic: 4 s timeout.
      setTimeout(() => {
        if (id !== run.current) return
        if (!heard.mic && !c.failures.microphone) set("mic", { status: "fail", text: "没有检测到声音，检查麦克风是否静音，或换一个麦克风", fix: { label: "重新检测", run: () => void restart() } })
      }, MIC_LISTEN_MS)
      // System: check 2 s after chime.
      setTimeout(() => {
        if (id !== run.current) return
        if (!heard.system && !c.failures.system) set("system", { status: "warn", text: "没有采集到测试音。检查系统音量或输出设备", fix: { label: "重新检测", run: () => void restart() } })
        stopCapture()
      }, 500 + SYSTEM_LISTEN_MS)
    } catch (err) {
      if (id !== run.current) return
      const text = (err as Error).message || "无法使用麦克风"
      set("mic", { status: "fail", text: `${text}。请在系统设置中允许"面试助手"使用麦克风`, fix: { label: "打开系统设置", run: () => void api.invoke("screen:open-settings") } })
      set("system", { status: "warn", text: "麦克风可用后再检测" })
    }
  }, [settings?.audioDeviceId, set])

  const checkModel = useCallback(async () => {
    try {
      const s = await api.invoke("asr:status")
      if (s.main === "ready") {
        set("model", s.refine === "ready"
          ? { status: "ok", text: "本地转写已就绪（含精修模型）" }
          : { status: "ok", text: "本地转写已就绪；精修模型会在开始面试时准备" })
      } else if (s.mainProgress !== null) {
        // Downloading: poll every 2 s until done.
        set("model", { status: "running", text: `正在下载语音模型 ${s.mainProgress}%，首次使用需要一次` })
        setTimeout(() => void checkModel(), 2000)
      } else {
        // Not downloaded and not downloading: block until it starts.
        set("model", { status: "fail", text: "语音模型还没下载（约 550MB），必须下载完成才能开始面试", fix: { label: "重新检测", run: () => void checkModel() } })
      }
    } catch {
      set("model", { status: "fail", text: "无法检查语音模型状态" })
    }
  }, [set])

  const checkScreen = useCallback(async () => {
    try {
      const s = await api.invoke("screen:status")
      if (s === "granted") { set("screen", { status: "ok", text: "屏幕录制权限已授予（截图回答可用）" }); return }
      if (s === "denied") { set("screen", { status: "fail", text: `屏幕录制权限被拒绝。点下方按钮打开系统设置，在「录屏与系统录音」中开启面试助手`, fix: { label: "打开系统设置", run: () => void api.invoke("screen:open-settings") } }); return }
      // not-determined: trigger the system screen-picker via getDisplayMedia
      set("screen", { status: "running", text: "正在请求屏幕录制权限…" })
      try {
        const stream = await navigator.mediaDevices.getDisplayMedia({ video: true, audio: false })
        stream.getTracks().forEach((t) => t.stop())
        // Re-check after the user interacted with the picker
        const after = await api.invoke("screen:status")
        if (after === "granted") set("screen", { status: "ok", text: "屏幕录制权限已授予（截图回答可用）" })
        else set("screen", { status: "fail", text: "屏幕录制权限未授予。点下方按钮打开系统设置手动开启", fix: { label: "打开系统设置", run: () => void api.invoke("screen:open-settings") } })
      } catch {
        // User cancelled the picker or it failed
        const after = await api.invoke("screen:status")
        if (after === "granted") set("screen", { status: "ok", text: "屏幕录制权限已授予（截图回答可用）" })
        else set("screen", { status: "fail", text: "屏幕录制权限未授予。点下方按钮打开系统设置手动开启", fix: { label: "打开系统设置", run: () => void api.invoke("screen:open-settings") } })
      }
    } catch {
      set("screen", { status: "fail", text: "无法检查屏幕录制权限" })
    }
  }, [set])

  const checkNetwork = useCallback(async (id: number) => {
    set("network", { status: "running", text: "正在测试模型接口连通性…" })
    const res = await api.invoke("llm:test")
    if (id !== run.current) return
    if (!res.ok) {
      const needsConfig = /模型配置|模型设置|API Key|Base URL|模型名称/.test(res.error ?? "")
      return set("network", {
        status: "fail",
        text: res.error ?? "模型接口连接失败",
        fix: needsConfig
          ? { label: "去配置模型", run: onOpenModel }
          : { label: "修改配置", run: onOpenModel }
      })
    }
    const llm = settings?.llm
    if (llm) {
      const sig = llmConfigSignature(llm)
      if (llm.verifiedKey !== sig) {
        void update({ llm: { ...llm, verifiedKey: sig, verifiedAt: Date.now(), verifiedLatencyMs: res.latencyMs ?? 0 } })
      }
    }
    const modelName = llm?.model || "已配置模型"
    set("network", { status: "ok", text: `已连接 ${modelName} · 延迟 ${res.latencyMs ?? 0} ms` })
  }, [onOpenModel, set, settings?.llm, update])

  const restart = useCallback(async () => {
    const id = ++run.current
    void checkAudio(id); void checkModel(); void checkNetwork(id); void checkScreen()
  }, [checkAudio, checkModel, checkNetwork, checkScreen])

  useEffect(() => { if (settings) void restart() }, [settings?.audioDeviceId]) // eslint-disable-line react-hooks/exhaustive-deps
  // Re-test LLM card immediately when the user edits model config in the in-place modal.
  useEffect(() => {
    if (settings && run.current > 0) void checkNetwork(run.current)
  }, [settings?.llm.baseUrl, settings?.llm.apiKey, settings?.llm.model]) // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => () => { run.current++; stopCapture() }, [])

  return (
    <div>
      <div className="flex items-center justify-between">
        <span className="font-semibold">设备检测 <span className="ml-1.5 text-xs font-normal text-[#6f7887]">所有项目通过后就能开始面试</span></span>
        <button className="text-xs text-[#2f6bf2]" onClick={() => void restart()}>全部重新检测</button>
      </div>
      <div className="mt-3 grid grid-cols-2 gap-3">
        <Card title="麦克风（我）" row={rows.mic} meter={levels.mic} meterColor="#287786">
          <select className="min-w-0 max-w-[180px] flex-1 rounded-md border border-[#e3e7ee] bg-white px-1.5 py-0.5 text-xs"
            value={settings?.audioDeviceId ?? ""} onChange={(e) => void update({ audioDeviceId: e.target.value })}>
            <option value="">系统默认麦克风</option>
            {devices.filter((d) => !d.isMonitor).map((d) => <option key={d.id} value={d.id}>{d.label}</option>)}
          </select>
        </Card>
        <Card title="面试官声音" row={rows.system} meter={levels.system} meterColor="#7a4fd8">
          <span className="truncate text-[11px] text-[#6f7887]">采集电脑播放的全部声音</span>
        </Card>
        <Card title="屏幕录制" row={rows.screen} />
        <Card title="本地中文转写" row={rows.model} />
        <Card title="模型与 API" row={rows.network} />
      </div>
    </div>
  )
}

function Card({ title, row, meter, meterColor, children }: { title: string; row: Row; meter?: number; meterColor?: string; children?: React.ReactNode }) {
  const label = { idle: "", running: "检测中", ok: "正常", warn: "提醒", fail: "需处理" }[row.status]
  return (
    <div className={cn("flex min-w-0 flex-col gap-1.5 rounded-xl border bg-white px-3.5 py-3",
      row.status === "ok" && "border-[#bfe3cc] bg-[#fbfefc]",
      (row.status === "fail" || row.status === "warn") && "border-[#f0d39a] bg-[#fffbf2]",
      (row.status === "idle" || row.status === "running") && "border-[#e3e7ee]")}>
      <div className="flex items-center gap-2">
        <StatusIcon status={row.status} />
        <b className="font-semibold">{title}</b>
        <span className={cn("ml-auto text-xs", row.status === "ok" ? "text-[#259552]" : row.status === "fail" || row.status === "warn" ? "text-[#c07a10]" : "text-[#6f7887]")}>{label}</span>
      </div>
      <div className={cn("min-h-[18px] text-xs", row.status === "fail" ? "text-[#9a6208]" : "text-[#6f7887]")}>{row.text}</div>
      {meter !== undefined && (
        <div className="h-1.5 overflow-hidden rounded bg-[#edf0f4]">
          <i className="block h-full rounded transition-[width] duration-75" style={{ width: `${Math.min(100, meter * 400)}%`, background: meterColor }} />
        </div>
      )}
      {children && <div className="mt-auto flex items-center justify-between gap-2">{children}</div>}
      {row.fix && <button className="self-start rounded-md bg-[#2f6bf2] px-2.5 py-1 text-xs font-semibold text-white" onClick={row.fix.run}>{row.fix.label}</button>}
    </div>
  )
}

function StatusIcon({ status }: { status: CheckStatus }) {
  if (status === "running") return <span className="ia-spin h-[18px] w-[18px] flex-none rounded-full border-2 border-[#c5d4f3] border-t-[#2f6bf2]" />
  const bg = status === "ok" ? "#259552" : status === "fail" || status === "warn" ? "#c07a10" : "#d3d9e2"
  return <span className="grid h-[18px] w-[18px] flex-none place-items-center rounded-full text-[10px] font-bold text-white" style={{ background: bg }}>{status === "ok" ? "✓" : status === "fail" || status === "warn" ? "!" : ""}</span>
}
