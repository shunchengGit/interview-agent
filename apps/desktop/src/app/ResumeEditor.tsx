import { useRef, useState } from "react"
import { isLlmConfigured } from "@shared/types"
import { api } from "@/lib/api"
import { useSettings } from "@/lib/hooks"
import { cn } from "@/lib/utils"
import { errorText } from "./hooks"
import { ModelConfigModal } from "./ModelConfigModal"

const FORMAT_HINT = "支持 PDF、Word (.docx)、Markdown、TXT 及图片简历"

export interface ResumeEditorProps {
  value: string
  onChange: (next: string) => void
  onBlur?: () => void
  /** Called immediately after an AI file import succeeds (or undo restores), so parent can persist right away. */
  onCommit?: (next: string) => void
  textareaRef?: React.RefObject<HTMLTextAreaElement | null>
  /** Tailwind height class for the textarea. */
  heightClass?: string
  autoFocus?: boolean
  saved?: boolean
  toast?: (t: string) => void
}

/**
 * Unified resume editor with:
 * - Multi-format file import (PDF / DOCX / MD / TXT / Image) via picker OR drag-and-drop
 * - In-place LLM config modal when model is not configured yet (resumes import automatically after save)
 * - Full-area loading overlay during AI parsing
 * - One-click Undo when an import replaces an existing resume
 */
export function ResumeEditor({
  value,
  onChange,
  onBlur,
  onCommit,
  textareaRef,
  heightClass = "h-48",
  autoFocus = false,
  saved = false,
  toast
}: ResumeEditorProps) {
  const [settings] = useSettings()
  const llmReady = isLlmConfigured(settings?.llm)

  const [dragging, setDragging] = useState(false)
  const [picking, setPicking] = useState(false)
  const [importing, setImporting] = useState(false)
  const [importingFile, setImportingFile] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [importedBanner, setImportedBanner] = useState<{ fileName: string; previous: string } | null>(null)
  const [pendingAction, setPendingAction] = useState<null | { type: "pick" } | { type: "drop"; filePath: string; fileName: string }>(null)
  const dragDepth = useRef(0)

  const runImport = async (filePath: string, displayName?: string) => {
    setImporting(true)
    setImportingFile(displayName ?? null)
    setError(null)
    const previous = value
    try {
      const res = await api.invoke("resume:import-file", filePath)
      onChange(res.resume)
      onCommit?.(res.resume)
      setImportedBanner({ fileName: res.fileName, previous })
      toast?.(`已从 ${res.fileName} 导入简历`)
    } catch (err) {
      setError(errorText(err))
    } finally {
      setImporting(false)
      setImportingFile(null)
    }
  }

  const pickAndImport = async () => {
    if (picking || importing) return
    setPicking(true)
    setError(null)
    try {
      const picked = await api.invoke("resume:pick-file")
      if (picked.cancelled) return
      await runImport(picked.filePath, picked.fileName)
    } catch (err) {
      setError(errorText(err))
    } finally {
      setPicking(false)
    }
  }

  const startPick = () => {
    if (picking || importing) return
    if (!llmReady) {
      setPendingAction({ type: "pick" })
      return
    }
    void pickAndImport()
  }

  const handleDragEnter = (e: React.DragEvent) => {
    e.preventDefault()
    e.stopPropagation()
    dragDepth.current += 1
    if (e.dataTransfer.types.includes("Files")) setDragging(true)
  }

  const handleDragOver = (e: React.DragEvent) => {
    e.preventDefault()
    e.stopPropagation()
    e.dataTransfer.dropEffect = "copy"
  }

  const handleDragLeave = (e: React.DragEvent) => {
    e.preventDefault()
    e.stopPropagation()
    dragDepth.current = Math.max(0, dragDepth.current - 1)
    if (dragDepth.current === 0) setDragging(false)
  }

  const handleDrop = (e: React.DragEvent) => {
    e.preventDefault()
    e.stopPropagation()
    dragDepth.current = 0
    setDragging(false)
    if (importing) return

    const file = e.dataTransfer.files?.[0]
    if (!file) return
    const filePath = api.getFilePath?.(file) || ""
    if (!filePath) {
      setError("无法读取拖入文件的本地路径，请点击「导入简历文件」按钮选择。")
      return
    }
    if (!llmReady) {
      setPendingAction({ type: "drop", filePath, fileName: file.name })
      return
    }
    void runImport(filePath, file.name)
  }

  const undoImport = () => {
    if (!importedBanner) return
    onChange(importedBanner.previous)
    onCommit?.(importedBanner.previous)
    setImportedBanner(null)
    toast?.("已恢复导入前的简历")
  }

  const isEmpty = !value.trim()
  const charCount = value.trim().length

  return (
    <div
      onDragEnter={handleDragEnter}
      onDragOver={handleDragOver}
      onDragLeave={handleDragLeave}
      onDrop={handleDrop}
      className={cn(
        "relative overflow-hidden rounded-xl border bg-white transition-colors",
        dragging ? "border-[#2f6bf2] ring-2 ring-[#2f6bf2]/20" : "border-[#e3e7ee]"
      )}
    >
      {/* Top area: prominent dropzone card when empty, or compact toolbar when populated */}
      {isEmpty ? (
        <button
          type="button"
          disabled={importing}
          onClick={startPick}
          className="group flex w-full items-center gap-3.5 border-b border-dashed border-[#d7e2f4] bg-[#f7faff] px-4 py-3.5 text-left transition-colors hover:bg-[#eef4fe] disabled:opacity-60"
        >
          <span className="grid h-10 w-10 flex-none place-items-center rounded-xl bg-[#e6effe] text-[#2f6bf2] transition-transform group-hover:scale-105">
            <UploadIcon />
          </span>
          <div className="min-w-0 flex-1">
            <div className="text-[13px] font-semibold text-[#1f2733]">
              导入简历文件 <span className="font-normal text-[#6f7887]">（点击选择，或直接拖入此处）</span>
            </div>
            <div className="mt-0.5 text-xs text-[#6f7887]">
              {FORMAT_HINT} · AI 自动提取并整理核心经历
            </div>
          </div>
          <span className="flex-none rounded-lg border border-[#cfdcf4] bg-white px-2.5 py-1 text-xs font-medium text-[#2f6bf2] group-hover:border-[#2f6bf2]">
            选择文件
          </span>
        </button>
      ) : (
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#eef1f5] bg-[#fafbfd] px-3.5 py-2 text-xs">
          <div className="flex items-center gap-2 text-[#6f7887]">
            <span>已填 {charCount} 字</span>
            <span>·</span>
            <span>支持拖入新文件替换</span>
            {saved && <span className="font-medium text-[#259552]">✓ 已保存</span>}
          </div>
          <button
            type="button"
            disabled={importing}
            onClick={startPick}
            title={FORMAT_HINT}
            className="inline-flex items-center gap-1.5 rounded-md border border-[#dce3ef] bg-white px-2.5 py-1 text-xs font-medium text-[#2f6bf2] transition-colors hover:border-[#2f6bf2] hover:bg-[#f4f8ff] disabled:opacity-50"
          >
            <UploadIcon className="h-3.5 w-3.5" />
            导入简历文件
          </button>
        </div>
      )}

      {/* Post-import confirmation with one-click Undo */}
      {importedBanner && (
        <div className="flex items-center justify-between gap-2 border-b border-[#d4eedc] bg-[#f4fbf6] px-3.5 py-2 text-xs text-[#1f6f3d]">
          <span className="min-w-0 truncate">✓ 已从 <b>{importedBanner.fileName}</b> 智能整理并填入简历</span>
          <div className="flex flex-none items-center gap-3">
            {importedBanner.previous.trim() && (
              <button type="button" onClick={undoImport} className="font-semibold text-[#2f6bf2] hover:underline">
                撤销恢复上一版
              </button>
            )}
            <button type="button" onClick={() => setImportedBanner(null)} className="text-[#6f7887] hover:text-[#1f2733]">
              ✕
            </button>
          </div>
        </div>
      )}

      {/* Error banner */}
      {error && (
        <div className="flex items-center justify-between gap-2 border-b border-[#f5c2c2] bg-[#fff5f5] px-3.5 py-2 text-xs text-[#c53030]">
          <span className="min-w-0 flex-1">{error}</span>
          <div className="flex flex-none items-center gap-2.5">
            <button type="button" onClick={() => setPendingAction({ type: "pick" })} className="font-semibold text-[#2f6bf2] hover:underline">
              检查模型配置
            </button>
            <button type="button" onClick={() => setError(null)} className="text-[#9b4444] hover:text-[#1f2733]">
              ✕
            </button>
          </div>
        </div>
      )}

      {/* Textarea */}
      <textarea
        ref={textareaRef}
        className={cn(
          "block w-full resize-y border-0 bg-white px-3.5 py-3 text-sm leading-relaxed text-[#1f2733] outline-none placeholder:text-[#98a2b3]",
          heightClass
        )}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        onBlur={onBlur}
        autoFocus={autoFocus}
        disabled={importing}
        placeholder="也可以直接在此粘贴简历全文（工作经历、项目经验、技术栈、教育背景等）"
      />

      {/* Drag-over overlay */}
      {dragging && (
        <div className="pointer-events-none absolute inset-0 z-10 flex flex-col items-center justify-center gap-1.5 bg-[#eaf2ff]/90 backdrop-blur-[1px]">
          <span className="grid h-11 w-11 place-items-center rounded-2xl bg-[#2f6bf2] text-white shadow-sm">
            <UploadIcon className="h-5 w-5" />
          </span>
          <div className="text-sm font-semibold text-[#123b7a]">
            {isEmpty ? "松开鼠标，立即导入简历" : "松开鼠标，解析并替换当前简历"}
          </div>
          <div className="text-xs text-[#4c5d7a]">{FORMAT_HINT}</div>
        </div>
      )}

      {/* AI parsing overlay */}
      {importing && (
        <div className="absolute inset-0 z-20 flex flex-col items-center justify-center gap-2.5 bg-white/85 px-6 text-center backdrop-blur-[2px]">
          <span className="ia-spin inline-block h-7 w-7 rounded-full border-[3px] border-[#dbe3f5] border-t-[#2f6bf2]" />
          <div className="text-sm font-semibold text-[#1f2733]">
            {importingFile ? `正在解析「${importingFile}」…` : "正在用 AI 解析并整理简历…"}
          </div>
          <div className="text-xs text-[#6f7887]">
            正在提取文件内容并整理工作经历与核心数据，通常需要 5–15 秒
          </div>
        </div>
      )}

      {/* In-place LLM config modal when model is not yet configured */}
      {pendingAction && (
        <ModelConfigModal
          title="先配置大模型，再导入简历"
          subtitle="简历智能解析与整理需要调用大模型，配置完成后将自动继续导入。"
          onClose={() => setPendingAction(null)}
          onReady={() => {
            const action = pendingAction
            setPendingAction(null)
            if (action.type === "drop") void runImport(action.filePath, action.fileName)
            else void pickAndImport()
          }}
          toast={toast}
        />
      )}
    </div>
  )
}

function UploadIcon({ className = "h-5 w-5" }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" className={className} fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round">
      <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4" />
      <polyline points="17 8 12 3 7 8" />
      <line x1="12" y1="3" x2="12" y2="15" />
    </svg>
  )
}
