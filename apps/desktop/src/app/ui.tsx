import React from "react"
import { cn } from "@/lib/utils"

/** Small building blocks for the app window, in its light palette. */

export const money = (fen: number | null | undefined) => (fen == null ? "—" : `¥${(fen / 100).toFixed(2)}`)

export function duration(seconds: number): string {
  if (seconds < 60) return `${seconds} 秒`
  return `${Math.round(seconds / 60)} 分钟`
}

export function clock(seconds: number): string {
  const m = Math.floor(seconds / 60), s = seconds % 60
  return `${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}`
}

export function relTime(ts: number): string {
  const diff = Date.now() - ts
  const m = Math.floor(diff / 60_000), h = Math.floor(diff / 3_600_000)
  if (m < 1) return "刚刚"
  if (m < 60) return `${m}分钟前`
  if (h < 24) return `${h}小时前`
  const day = 86_400_000
  const days = Math.round((new Date().setHours(0, 0, 0, 0) - new Date(ts).setHours(0, 0, 0, 0)) / day)
  if (days === 1) return "昨天"
  if (days < 7) return `${days}天前`
  const d = new Date(ts)
  return `${d.getMonth() + 1}月${d.getDate()}日`
}

type ButtonProps = React.ButtonHTMLAttributes<HTMLButtonElement> & { variant?: "primary" | "plain" | "danger" | "ghost"; size?: "sm" | "md" }

export function Button({ variant = "plain", size = "md", className, ...rest }: ButtonProps) {
  return (
    <button
      {...rest}
      className={cn(
        "inline-flex items-center justify-center gap-1.5 rounded-lg border font-medium transition-colors disabled:cursor-not-allowed disabled:opacity-45",
        size === "sm" ? "px-2.5 py-1 text-xs" : "px-4 py-2 text-sm",
        variant === "primary" && "border-[#2f6bf2] bg-[#2f6bf2] font-semibold text-white hover:enabled:bg-[#255ad6]",
        variant === "plain" && "border-[#e3e7ee] bg-white text-[#1f2733] hover:enabled:bg-[#f5f7fa]",
        variant === "danger" && "border-[#e3e7ee] bg-white text-[#d64545] hover:enabled:bg-[#fdf2f2]",
        variant === "ghost" && "border-transparent bg-transparent text-[#2f6bf2] hover:enabled:underline",
        className
      )}
    />
  )
}

export function Spinner({ className }: { className?: string }) {
  return <span className={cn("ia-spin inline-block h-3.5 w-3.5 rounded-full border-2 border-[#cad5f5] border-t-[#2f6bf2]", className)} />
}

/** A boolean setting: a switch with an accessible role, in the app window's palette. */
export function Switch({ checked, onChange, label }: { checked: boolean; onChange: (on: boolean) => void; label: string }) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={label}
      onClick={() => onChange(!checked)}
      className={cn("relative h-6 w-11 flex-none rounded-full transition-colors", checked ? "bg-[#2f6bf2]" : "bg-[#d3d9e3]")}
    >
      <span className={cn("absolute top-0.5 h-5 w-5 rounded-full bg-white shadow transition-[left]", checked ? "left-[22px]" : "left-0.5")} />
    </button>
  )
}

export function Field({ label, hint, children }: { label: string; hint?: string; children: React.ReactNode }) {
  return (
    <label className="block">
      <span className="mb-1.5 block text-sm font-semibold">
        {label}
        {hint && <span className="ml-2 text-xs font-normal text-[#6f7887]">{hint}</span>}
      </span>
      {children}
    </label>
  )
}

export const inputClass =
  "w-full rounded-lg border border-[#e3e7ee] bg-[#fcfcfd] px-3 py-2 text-sm outline-none focus:border-[#2f6bf2] focus:ring-2 focus:ring-[#2f6bf2]/20"

export function Toast({ text }: { text: string | null }) {
  return (
    <div
      className={cn(
        "pointer-events-none fixed bottom-7 left-1/2 z-50 -translate-x-1/2 rounded-lg bg-[#222] px-4 py-2 text-sm text-white transition-opacity",
        text ? "opacity-100" : "opacity-0"
      )}
    >
      {text}
    </div>
  )
}

export function Modal({ title, children, actions }: { title: string; children: React.ReactNode; actions: React.ReactNode }) {
  return (
    <div className="fixed inset-0 z-40 grid place-items-center bg-[#11131a]/40 p-5">
      <div className="w-[min(420px,100%)] rounded-xl bg-white p-6 shadow-2xl">
        <h3 className="mb-2 text-[17px] font-semibold">{title}</h3>
        <div className="text-sm text-[#6f7887]">{children}</div>
        <div className="mt-5 flex justify-end gap-2">{actions}</div>
      </div>
    </div>
  )
}
