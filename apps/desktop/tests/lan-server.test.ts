import { describe, expect, it, afterEach } from "vitest"
import http from "node:http"
import fs from "node:fs"
import path from "node:path"
import vm from "node:vm"
import { LanServer, pairHistory, rankLanInterfaces } from "../electron/services/lanServer"
import { PANEL_HTML } from "../electron/services/lanPanel"
import type { InterviewView } from "../shared/interview"
import type { ChatMessage, TranscriptSegment } from "../shared/types"

function makeView(overrides: Partial<InterviewView> = {}): InterviewView {
  return {
    setup: { role: "后端工程师", jd: "", resume: "" },
    billing: {
      status: "active",
      interviewId: 1,
      elapsedSeconds: 120,
      billedMinutes: 2,
      costFen: 20,
      balanceFen: 1980,
      endReason: null,
      notice: null
    },
    session: {
      status: "recording",
      startedAt: Date.now() - 120_000,
      notice: null,
      connected: true,
      audioSource: "both",
      audioDeviceId: "default"
    },
    starting: false,
    finished: null,
    ...overrides
  }
}

describe("rankLanInterfaces", () => {
  it("prioritizes physical Wi-Fi/Ethernet 192.168.x over VPN, virtual, link-local, and loopback", () => {
    const ranked = rankLanInterfaces({
      lo0: [{ address: "127.0.0.1", netmask: "255.0.0.0", family: "IPv4", mac: "00:00:00:00:00:00", internal: true, cidr: "127.0.0.1/8" }],
      utun4: [{ address: "198.18.0.1", netmask: "255.255.0.0", family: "IPv4", mac: "00:00:00:00:00:00", internal: false, cidr: "198.18.0.1/16" }],
      bridge100: [{ address: "192.168.64.1", netmask: "255.255.255.0", family: "IPv4", mac: "00:00:00:00:00:00", internal: false, cidr: "192.168.64.1/24" }],
      en5: [{ address: "169.254.10.2", netmask: "255.255.0.0", family: "IPv4", mac: "00:00:00:00:00:00", internal: false, cidr: "169.254.10.2/16" }],
      en0: [{ address: "192.168.1.42", netmask: "255.255.255.0", family: "IPv4", mac: "00:00:00:00:00:00", internal: false, cidr: "192.168.1.42/24" }],
      en1: [{ address: "10.0.0.8", netmask: "255.255.255.0", family: "IPv4", mac: "00:00:00:00:00:00", internal: false, cidr: "10.0.0.8/24" }]
    })
    expect(ranked.map((r) => r.address)).toEqual(["192.168.1.42", "10.0.0.8"])
  })

  it("falls back to virtual interfaces only when no physical interface exists", () => {
    const ranked = rankLanInterfaces({
      utun9: [{ address: "100.88.1.5", netmask: "255.255.255.0", family: "IPv4", mac: "00:00:00:00:00:00", internal: false, cidr: "100.88.1.5/24" }]
    })
    expect(ranked).toEqual([{ name: "utun9", address: "100.88.1.5" }])
  })
})

describe("pairHistory", () => {
  it("pairs auto and follow-up user questions with assistant answers", () => {
    const history: ChatMessage[] = [
      { id: "u1", role: "user", kind: "auto", text: "什么是 MVCC？", timestamp: 1 },
      { id: "a1", role: "assistant", kind: "auto", text: "多版本并发控制", timestamp: 2 },
      { id: "s1", role: "assistant", kind: "screenshot", text: "LRU 代码", timestamp: 3 },
      { id: "u2", role: "user", kind: "text", text: "再精简一点", timestamp: 4 },
      { id: "a2", role: "assistant", kind: "text", text: "精简版回答", timestamp: 5 }
    ]
    expect(pairHistory(history)).toEqual([
      { id: "a1", kind: "auto", question: "什么是 MVCC？", text: "多版本并发控制", timestamp: 2 },
      { id: "s1", kind: "screenshot", question: "", text: "LRU 代码", timestamp: 3 },
      { id: "a2", kind: "text", question: "再精简一点", text: "精简版回答", timestamp: 5 }
    ])
  })
})

describe("LanServer", () => {
  const servers: LanServer[] = []
  afterEach(() => {
    for (const s of servers) s.stop()
    servers.length = 0
  })

  it("starts idempotently without rotating token or throwing EADDRINUSE", async () => {
    const srv = new LanServer(0)
    servers.push(srv)
    const deps = {
      onCommand: () => ({ ok: true }),
      getView: () => makeView(),
      getHistory: () => [],
      getSegments: () => []
    }
    const url1 = await srv.start(deps)
    const url2 = await srv.start(deps)
    expect(url1).toBe(url2)
    expect(srv.url()).toBe(url1)
  })

  it("enforces token, serves HTML, streams SSE events, handles commands, and delays stopSoon", async () => {
    const srv = new LanServer(0)
    servers.push(srv)
    const commands: { cmd: string; text?: string }[] = []
    let view = makeView()
    const history: ChatMessage[] = [
      { id: "u1", role: "user", kind: "auto", text: "TCP 三次握手？", timestamp: 100 },
      { id: "a1", role: "assistant", kind: "auto", text: "**三次握手建立双向连接。**", timestamp: 101 }
    ]
    const segments: TranscriptSegment[] = [
      { text: "TCP 三次握手？", timestamp: 100, confidence: 1, speaker: null, channel: "them" }
    ]

    const rawUrl = await srv.start({
      onCommand: (cmd, payload) => {
        commands.push({ cmd, text: payload?.text })
        if (cmd === "screenshot") return { ok: false, status: 409, error: "AI 正在生成回答，请稍候" }
        return { ok: true }
      },
      getView: () => view,
      getHistory: () => history,
      getSegments: () => segments,
      isWindowVisible: () => false,
      isBusy: () => true
    })

    const parsed = new URL(rawUrl)
    const token = parsed.searchParams.get("t")!
    const base = `http://127.0.0.1:${parsed.port}`

    // 403 without token
    const forbidden = await fetch(`${base}/`)
    expect(forbidden.status).toBe(403)

    // 200 HTML with token
    const htmlRes = await fetch(`${base}/?t=${token}`)
    expect(htmlRes.status).toBe(200)
    expect(await htmlRes.text()).toContain("面试助手 · 实时面板")

    // POST /command forwarding & status code
    const askRes = await fetch(`${base}/command`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-Token": token },
      body: JSON.stringify({ cmd: "ask", text: "举个例子" })
    })
    expect(askRes.status).toBe(200)
    expect(await askRes.json()).toEqual({ ok: true })
    expect(commands[0]).toEqual({ cmd: "ask", text: "举个例子" })

    const shotRes = await fetch(`${base}/command`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-Token": token },
      body: JSON.stringify({ cmd: "screenshot" })
    })
    expect(shotRes.status).toBe(409)
    expect(await shotRes.json()).toEqual({ ok: false, error: "AI 正在生成回答，请稍候" })

    // SSE stream check (init + interim + transcript + chunk + answer + stopSoon ended)
    const chunks: string[] = []
    await new Promise<void>((resolve, reject) => {
      const req = http.get(`${base}/events?t=${token}`, (res) => {
        expect(res.statusCode).toBe(200)
        res.setEncoding("utf8")
        res.on("data", (d: string) => {
          chunks.push(d)
          const joined = chunks.join("")
          if (joined.includes('"status":"ended"')) {
            req.destroy()
            resolve()
          }
        })
        setTimeout(() => {
          srv.pushTranscriptEvent({ text: "你来说说", isFinal: false, speechFinal: false, confidence: 0.9, speaker: null, channel: "them" })
          srv.pushTranscriptEvent({ text: "你来说说 Redis", isFinal: true, speechFinal: true, confidence: 1, speaker: null, channel: "them" })
          srv.pushAnswer({ id: "u2", role: "user", kind: "auto", text: "Redis 持久化？", timestamp: 200 })
          srv.pushChunk("a2", "RDB")
          srv.pushAnswer({ id: "a2", role: "assistant", kind: "auto", text: "RDB 和 AOF", timestamp: 201 })
          view = makeView({ billing: { ...view.billing, status: "ended", endReason: "user" } })
          srv.stopSoon(50)
        }, 40)
      })
      req.on("error", (err) => {
        if (!chunks.join("").includes('"status":"ended"')) reject(err)
      })
    })

    const sseText = chunks.join("")
    expect(sseText).toContain("event: init")
    expect(sseText).toContain('"windowVisible":false')
    expect(sseText).toContain('"question":"TCP 三次握手？"')
    expect(sseText).toContain("event: interim")
    expect(sseText).toContain("event: transcript")
    expect(sseText).toContain("event: chunk")
    expect(sseText).toContain('"question":"Redis 持久化？"')
    expect(sseText).toContain('"status":"ended"')
  })
})

describe("PANEL_HTML and prototype sync", () => {
  it("matches prototype/lan-panel.html and has valid inline JavaScript", () => {
    const protoPath = path.resolve(import.meta.dirname, "../../../prototype/lan-panel.html")
    const protoHtml = fs.readFileSync(protoPath, "utf8")
    expect(PANEL_HTML).toBe(protoHtml)

    const match = PANEL_HTML.match(/<script>([\s\S]*?)<\/script>/)
    expect(match).not.toBeNull()
    expect(() => new vm.Script(match![1])).not.toThrow()

    // Mobile UX & compatibility guards
    expect(PANEL_HTML).not.toContain("user-scalable=no")
    expect(PANEL_HTML).toContain("overscroll-behavior-y: contain")
    expect(PANEL_HTML).toContain("execCommand('copy')")
    expect(PANEL_HTML).toContain("window.isSecureContext")
  })
})
