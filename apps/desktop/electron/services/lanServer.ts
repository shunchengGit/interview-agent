import http from "node:http"
import os from "node:os"
import type { AddressInfo } from "node:net"
import { randomBytes } from "node:crypto"
import type { InterviewView } from "../../shared/interview"
import type { ChatMessage, TranscriptEvent, TranscriptSegment } from "../../shared/types"
import { PANEL_HTML } from "./lanPanel"

/**
 * A lightweight HTTP/SSE server on the LAN that serves a real-time interview panel to phones/tablets.
 *
 * - SSE (Server-Sent Events) pushes transcript (interim + final), answers (with paired question), and billing updates
 * - HTTP POST /command handles control actions (end, screenshot, answer-last, ask, toggle-window)
 * - A random token in the URL prevents unauthorized access on the local network
 */

export interface LanCommandResult {
  ok: boolean
  status?: number
  error?: string
}

export interface LanIpCandidate {
  name: string
  address: string
  url: string
}

interface Deps {
  onCommand: (cmd: string, payload?: { text?: string }) => LanCommandResult | Promise<LanCommandResult>
  getView: () => InterviewView
  getHistory: () => ChatMessage[]
  getSegments: () => TranscriptSegment[]
  isWindowVisible?: () => boolean
  isBusy?: () => boolean
}

interface PairedAnswer {
  id: string
  kind: ChatMessage["kind"]
  question: string
  text: string
  timestamp: number
}

const DEFAULT_PORT = 9527
const KEEPALIVE_MS = 15_000
const MAX_BODY_BYTES = 16 * 1024
const VIRTUAL_IFACE_RE = /^(utun|tun|tap|ppp|ipsec|wg|tailscale|docker|veth|br-|vmnet|vboxnet|awdl|llw|bridge|lo)/i

export class LanServer {
  private server: http.Server | null = null
  private listening = false
  private startPromise: Promise<string> | null = null
  private boundPort = 0
  private clients: Set<http.ServerResponse> = new Set()
  private token = ""
  private deps: Deps | null = null
  private pingTimer: NodeJS.Timeout | null = null
  private stopTimer: NodeJS.Timeout | null = null
  private pendingQuestion: { kind: "auto" | "text"; text: string } | null = null
  private interim: Record<string, string> = {}

  constructor(private readonly defaultPort = DEFAULT_PORT) {}

  /** Start the server idempotently. Returns the primary LAN URL with token. */
  async start(deps: Deps): Promise<string> {
    if (this.stopTimer) {
      // A previous interview is winding down; tear it down cleanly before issuing a fresh token.
      this.stop()
    }
    this.deps = deps
    if (this.server && this.listening) return this.url()!
    if (this.startPromise) return this.startPromise

    this.token = randomBytes(16).toString("hex")
    this.pendingQuestion = null
    this.interim = {}

    this.startPromise = this.listenWithFallback().finally(() => {
      this.startPromise = null
    })
    return this.startPromise
  }

  private async listenWithFallback(): Promise<string> {
    try {
      await this.bind(this.defaultPort)
    } catch (err) {
      const code = (err as NodeJS.ErrnoException)?.code
      if (code === "EADDRINUSE" && this.defaultPort !== 0) {
        await this.bind(0)
      } else {
        throw err
      }
    }
    this.listening = true
    this.pingTimer = setInterval(() => this.ping(), KEEPALIVE_MS)
    this.pingTimer.unref?.()
    return this.url()!
  }

  private bind(port: number): Promise<void> {
    return new Promise((resolve, reject) => {
      const srv = http.createServer((req, res) => this.handle(req, res))
      const onError = (err: Error) => {
        srv.removeAllListeners()
        try { srv.close() } catch {}
        reject(err)
      }
      srv.once("error", onError)
      srv.listen(port, "0.0.0.0", () => {
        srv.off("error", onError)
        // Guard against late async errors on the active server.
        srv.on("error", (err) => console.warn("[lan] server error:", err.message))
        this.server = srv
        const addr = srv.address() as AddressInfo | null
        this.boundPort = addr?.port ?? port
        resolve()
      })
    })
  }

  stop(): void {
    if (this.stopTimer) { clearTimeout(this.stopTimer); this.stopTimer = null }
    if (this.pingTimer) { clearInterval(this.pingTimer); this.pingTimer = null }
    for (const c of this.clients) { try { c.end() } catch {} }
    this.clients.clear()
    try { this.server?.close() } catch {}
    this.server = null
    this.listening = false
    this.startPromise = null
    this.boundPort = 0
    this.deps = null
    this.pendingQuestion = null
    this.interim = {}
  }

  /**
   * Push the final state to connected mobile clients and close the server after a short grace period
   * so phones see the "面试已结束" summary rather than a sudden disconnect banner.
   */
  stopSoon(delayMs = 4000): void {
    if (!this.server || !this.listening) return
    this.pushState()
    if (this.stopTimer) clearTimeout(this.stopTimer)
    this.stopTimer = setTimeout(() => {
      this.stopTimer = null
      this.stop()
    }, delayMs)
    this.stopTimer.unref?.()
  }

  /** Push an event to all connected clients. */
  broadcast(event: string, data: unknown): void {
    const payload = `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`
    for (const c of this.clients) {
      try { c.write(payload) } catch { this.clients.delete(c) }
    }
  }

  private ping(): void {
    for (const c of this.clients) {
      try { c.write(": ping\n\n") } catch { this.clients.delete(c) }
    }
  }

  /** Push full state (called on interview state or window visibility change). */
  pushState(): void {
    if (!this.deps) return
    const view = this.deps.getView()
    this.broadcast("state", {
      role: view.setup?.role ?? "面试",
      billing: {
        status: view.billing.status,
        elapsedSeconds: view.billing.elapsedSeconds,
        billedMinutes: view.billing.billedMinutes,
        costFen: view.billing.costFen,
        balanceFen: view.billing.balanceFen,
        endReason: view.billing.endReason
      },
      session: { status: view.session.status },
      starting: view.starting,
      windowVisible: this.deps.isWindowVisible?.() ?? true
    })
  }

  /** Track user prompts/questions and broadcast assistant answers with their paired question. */
  pushAnswer(msg: ChatMessage): void {
    if (msg.role === "user" && (msg.kind === "auto" || msg.kind === "text")) {
      this.pendingQuestion = { kind: msg.kind, text: msg.text }
      return
    }
    if (msg.role !== "assistant") return
    const question = msg.kind === "screenshot" ? "" : (this.pendingQuestion?.text ?? "")
    this.broadcast("answer", {
      id: msg.id,
      kind: msg.kind,
      question,
      text: msg.text,
      timestamp: msg.timestamp
    })
    if (msg.kind !== "screenshot") this.pendingQuestion = null
  }

  /** Push a chat chunk (streaming answer) with paired question context. */
  pushChunk(id: string, text: string): void {
    this.broadcast("chunk", {
      id,
      text,
      kind: this.pendingQuestion?.kind === "text" ? "text" : "auto",
      question: this.pendingQuestion?.text ?? ""
    })
  }

  /** Push a live or finalized transcript event (aligned with desktop useLiveTranscript). */
  pushTranscriptEvent(ev: TranscriptEvent): void {
    const key = ev.channel ?? "other"
    if (ev.isFinal) {
      this.interim[key] = ""
      this.broadcast("transcript", {
        text: ev.text,
        channel: ev.channel ?? null,
        timestamp: Date.now()
      })
    } else {
      this.interim[key] = ev.text
      this.broadcast("interim", {
        text: ev.text,
        channel: ev.channel ?? null
      })
    }
  }

  /** Push a finalized transcript segment. */
  pushTranscript(seg: TranscriptSegment): void {
    this.broadcast("transcript", {
      text: seg.text, channel: seg.channel ?? null, timestamp: seg.timestamp
    })
  }

  /** Push busy state. */
  pushBusy(busy: boolean): void {
    this.broadcast("busy", { busy })
  }

  /** Clear mobile lists when chat history is cleared. */
  pushCleared(): void {
    this.pendingQuestion = null
    this.interim = {}
    this.broadcast("cleared", {})
  }

  /** Primary LAN URL (with token), or null if not running. */
  url(): string | null {
    if (!this.server || !this.listening) return null
    return `http://${this.lanIp()}:${this.boundPort}/?t=${this.token}`
  }

  /** All ranked LAN candidate URLs when running (useful on multi-NIC Macs). */
  urls(): LanIpCandidate[] {
    if (!this.server || !this.listening) return []
    return rankLanInterfaces(os.networkInterfaces()).map((c) => ({
      name: c.name,
      address: c.address,
      url: `http://${c.address}:${this.boundPort}/?t=${this.token}`
    }))
  }

  private lanIp(): string {
    return rankLanInterfaces(os.networkInterfaces())[0]?.address ?? "127.0.0.1"
  }

  private handle(req: http.IncomingMessage, res: http.ServerResponse): void {
    const url = new URL(req.url ?? "/", `http://localhost:${this.boundPort || this.defaultPort}`)

    res.setHeader("Access-Control-Allow-Origin", "*")
    res.setHeader("Access-Control-Allow-Methods", "GET, POST, OPTIONS")
    res.setHeader("Access-Control-Allow-Headers", "Content-Type, X-Token")
    if (req.method === "OPTIONS") { res.writeHead(204); res.end(); return }

    const token = url.searchParams.get("t") ?? req.headers["x-token"]
    if (token !== this.token) {
      res.writeHead(403, { "Content-Type": "text/plain" })
      res.end("Forbidden")
      return
    }

    if (url.pathname === "/events" && req.method === "GET") {
      res.writeHead(200, {
        "Content-Type": "text/event-stream",
        "Cache-Control": "no-cache",
        Connection: "keep-alive",
        "X-Accel-Buffering": "no"
      })
      res.write(": connected\n\n")
      this.clients.add(res)
      if (this.deps) {
        const view = this.deps.getView()
        const init = {
          role: view.setup?.role ?? "面试",
          billing: {
            status: view.billing.status,
            elapsedSeconds: view.billing.elapsedSeconds,
            billedMinutes: view.billing.billedMinutes,
            costFen: view.billing.costFen,
            balanceFen: view.billing.balanceFen,
            endReason: view.billing.endReason
          },
          session: { status: view.session.status },
          starting: view.starting,
          windowVisible: this.deps.isWindowVisible?.() ?? true,
          busy: this.deps.isBusy?.() ?? false,
          history: pairHistory(this.deps.getHistory()),
          segments: this.deps.getSegments().map((s) => ({
            text: s.text, channel: s.channel ?? null, timestamp: s.timestamp
          })),
          interim: { ...this.interim }
        }
        res.write(`event: init\ndata: ${JSON.stringify(init)}\n\n`)
      }
      req.on("close", () => this.clients.delete(res))
      return
    }

    if (url.pathname === "/command" && req.method === "POST") {
      let body = ""
      let bytes = 0
      let aborted = false
      req.on("data", (chunk: Buffer | string) => {
        bytes += typeof chunk === "string" ? Buffer.byteLength(chunk) : chunk.length
        if (bytes > MAX_BODY_BYTES) {
          aborted = true
          res.writeHead(413, { "Content-Type": "application/json" })
          res.end(JSON.stringify({ ok: false, error: "Payload too large" }))
          req.destroy()
          return
        }
        body += chunk
      })
      req.on("end", () => {
        if (aborted) return
        void this.handleCommand(body, res)
      })
      return
    }

    if (url.pathname === "/" || url.pathname === "/index.html") {
      res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" })
      res.end(PANEL_HTML)
      return
    }

    res.writeHead(404); res.end("Not found")
  }

  private async handleCommand(body: string, res: http.ServerResponse): Promise<void> {
    let parsed: { cmd?: unknown; text?: unknown }
    try {
      parsed = JSON.parse(body) as { cmd?: unknown; text?: unknown }
    } catch {
      res.writeHead(400, { "Content-Type": "application/json" })
      res.end(JSON.stringify({ ok: false, error: "Bad request" }))
      return
    }
    if (!this.deps || typeof parsed.cmd !== "string") {
      res.writeHead(400, { "Content-Type": "application/json" })
      res.end(JSON.stringify({ ok: false, error: "Bad request" }))
      return
    }
    try {
      const text = typeof parsed.text === "string" ? parsed.text : undefined
      const result = await this.deps.onCommand(parsed.cmd, { text })
      const status = result.status ?? (result.ok ? 200 : 400)
      res.writeHead(status, { "Content-Type": "application/json" })
      res.end(JSON.stringify({ ok: result.ok, ...(result.error ? { error: result.error } : {}) }))
    } catch (err) {
      res.writeHead(500, { "Content-Type": "application/json" })
      res.end(JSON.stringify({ ok: false, error: err instanceof Error ? err.message : "Internal error" }))
    }
  }
}

/** Pair user questions/follow-ups with their following assistant replies for initial sync. */
export function pairHistory(history: ChatMessage[]): PairedAnswer[] {
  const out: PairedAnswer[] = []
  let pending: string | null = null
  for (const m of history) {
    if (m.role === "user" && (m.kind === "auto" || m.kind === "text")) {
      pending = m.text
      continue
    }
    if (m.role !== "assistant") continue
    out.push({
      id: m.id,
      kind: m.kind,
      question: m.kind === "screenshot" ? "" : (pending ?? ""),
      text: m.text,
      timestamp: m.timestamp
    })
    if (m.kind !== "screenshot") pending = null
  }
  return out
}

/** Rank non-internal IPv4 network interfaces, prioritizing physical LAN interfaces (Wi-Fi/Ethernet) over VPN/virtual adapters. */
export function rankLanInterfaces(ifaces: NodeJS.Dict<os.NetworkInterfaceInfo[]>): { name: string; address: string }[] {
  const candidates: { name: string; address: string; virtual: boolean; score: number }[] = []

  for (const [name, addrs] of Object.entries(ifaces)) {
    for (const a of addrs ?? []) {
      const family = String(a.family)
      if ((family !== "IPv4" && family !== "4") || a.internal) continue
      if (a.address.startsWith("169.254.")) continue

      const virtual = VIRTUAL_IFACE_RE.test(name)
      let score = 0
      if (!virtual) score += 100
      if (/^en0$/i.test(name)) score += 30
      else if (/^(en\d+|wlan\d+|eth\d+)/i.test(name)) score += 20

      if (a.address.startsWith("192.168.")) score += 25
      else if (a.address.startsWith("10.")) score += 15
      else if (isRfc172Private(a.address)) score += 10
      else if (isCgnat(a.address)) score -= 20 // Tailscale / carrier NAT

      candidates.push({ name, address: a.address, virtual, score })
    }
  }

  const physical = candidates.filter((c) => !c.virtual)
  const pool = physical.length > 0 ? physical : candidates
  pool.sort((a, b) => b.score - a.score || a.name.localeCompare(b.name))
  return pool.map(({ name, address }) => ({ name, address }))
}

function isRfc172Private(ip: string): boolean {
  if (!ip.startsWith("172.")) return false
  const second = Number(ip.split(".")[1])
  return second >= 16 && second <= 31
}

function isCgnat(ip: string): boolean {
  if (!ip.startsWith("100.")) return false
  const second = Number(ip.split(".")[1])
  return second >= 64 && second <= 127
}
