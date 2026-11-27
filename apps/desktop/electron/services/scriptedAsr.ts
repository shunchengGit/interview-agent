import { EventEmitter } from "node:events"
import type { TranscriptEvent } from "../../shared/types"
import type { TranscriptionSocket } from "./session"

/**
 * Development only (IA_FAKE_ASR=1): a transcription engine that plays a scripted interview instead of
 * listening, so the whole interview path — transcript, utterance, auto-answer, relay — runs end to end
 * without a microphone, a meeting or the speech model.
 */

const SCRIPT: Array<{ channel: "them" | "you"; text: string; pauseMs: number }> = [
  { channel: "them", text: "你好，欢迎参加今天的面试，能听到吗？", pauseMs: 1500 },
  { channel: "you", text: "能听到，面试官您好。", pauseMs: 1500 },
  { channel: "them", text: "我们先简单做个自我介绍吧。", pauseMs: 6000 },
  { channel: "you", text: "好的，我叫李明，做了五年后端开发，主要在电商订单中台。", pauseMs: 2500 },
  { channel: "them", text: "你简历里提到订单系统用了 Redis，碰到缓存击穿你们是怎么处理的？", pauseMs: 6000 },
  { channel: "you", text: "我们主要是对热点 key 加互斥锁，同时在大促前做缓存预热。", pauseMs: 2500 },
  { channel: "them", text: "如果让你设计一个订单号生成服务，要求全局唯一、趋势递增，你会怎么做？", pauseMs: 6000 }
]

export class ScriptedAsrSocket extends EventEmitter implements TranscriptionSocket {
  readonly stereo = true
  private open = false
  private timers: NodeJS.Timeout[] = []

  get isOpen(): boolean { return this.open }

  async connect(): Promise<void> {
    this.open = true
    let at = 800
    for (const line of SCRIPT) {
      // Words arrive a few at a time like a live engine, then the final text with the end-of-utterance mark.
      const pieces = [...line.text]
      pieces.forEach((_, i) => {
        if (i % 4 !== 3) return
        this.at(at + i * 60, { text: line.text.slice(0, i + 1), isFinal: false, speechFinal: false, confidence: 0.9, speaker: null, channel: line.channel })
      })
      at += pieces.length * 60
      this.at(at, { text: line.text, isFinal: true, speechFinal: true, confidence: 0.95, speaker: null, channel: line.channel })
      at += line.pauseMs
    }
  }

  private at(ms: number, event: TranscriptEvent) {
    this.timers.push(setTimeout(() => { if (this.open) this.emit("transcript", event) }, ms))
  }

  sendAudio(): void {}
  flush(): void {}
  close(): void {
    this.open = false
    this.timers.forEach(clearTimeout)
    this.timers = []
  }
}
