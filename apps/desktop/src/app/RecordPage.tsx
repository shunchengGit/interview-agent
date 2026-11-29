import { useState } from "react"
import type { Meeting } from "@shared/types"
import { api } from "@/lib/api"
import { cn } from "@/lib/utils"
import { Button, duration, Modal, money } from "./ui"

/** One saved interview: what was said, how long, what it cost. Stored on this computer only. */
export function RecordPage({ meeting, onDeleted }: { meeting: Meeting; onDeleted: () => void }) {
  const [confirm, setConfirm] = useState(false)
  const when = new Date(meeting.startTime).toLocaleString("zh-CN", { month: "numeric", day: "numeric", hour: "2-digit", minute: "2-digit" })
  const seconds = Math.round(meeting.duration / 1000)

  return (
    <div className="scroll selectable relative h-full px-9 py-8">
      <div className="drag absolute inset-x-0 top-0 h-11" />
      <div className="flex items-center justify-between gap-4">
        <h2 className="min-w-0 truncate text-xl font-bold">{meeting.title}</h2>
        <Button size="sm" variant="danger" onClick={() => setConfirm(true)}>删除</Button>
      </div>
      <div className="mb-6 mt-4 flex gap-7">
        <Stat label="时间" value={when} />
        <Stat label="时长" value={duration(seconds)} />
        <Stat label="费用" value={money(meeting.billing?.costFen)} />
      </div>
      <div className="flex max-w-[780px] flex-col gap-2.5">
        {meeting.transcript.length === 0 && <div className="text-sm text-[#6f7887]">这场面试没有转写内容</div>}
        {meeting.transcript.map((seg, i) => {
          const me = seg.channel === "you"
          return (
            <div key={i} className={cn("max-w-[88%]", me && "self-end text-right")}>
              <div className={cn("mb-0.5 text-xs font-semibold", me ? "text-[#287786]" : "text-[#7a4fd8]")}>{me ? "我" : "面试官"}</div>
              <div className={cn("rounded-xl px-3 py-2 text-left", me ? "bg-[#e5f4f6]" : "bg-[#f2ecff]")}>{seg.text}</div>
            </div>
          )
        })}
      </div>
      {confirm && (
        <Modal title="删除这场面试记录？" actions={<>
          <Button onClick={() => setConfirm(false)}>取消</Button>
          <Button variant="primary" onClick={async () => { await api.invoke("meetings:delete", meeting.id); setConfirm(false); onDeleted() }}>删除</Button>
        </>}>
          转写内容将从这台电脑上永久删除。
        </Modal>
      )}
    </div>
  )
}

function Stat({ label, value }: { label: string; value: string }) {
  return <div><span className="text-xs text-[#6f7887]">{label}</span><b className="block text-lg">{value}</b></div>
}
