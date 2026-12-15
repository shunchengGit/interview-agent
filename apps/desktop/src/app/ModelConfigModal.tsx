import type { LlmConfig } from "@shared/types"
import { ModelConfigForm } from "./ModelConfigForm"

/**
 * In-place modal for configuring or hot-swapping the LLM without leaving the current page
 * (preserves New Interview form state, PDF import flow, or an active live interview).
 */
export function ModelConfigModal({ title = "配置大模型 API", subtitle, onClose, onReady, toast }: {
  title?: string
  subtitle?: string
  onClose: () => void
  onReady?: (cfg: LlmConfig) => void
  toast?: (t: string) => void
}) {
  return (
    <div className="fixed inset-0 z-50 grid place-items-center bg-[#142033]/35 p-4 backdrop-blur-[2px]"
      onMouseDown={(e) => { if (e.target === e.currentTarget) onClose() }}>
      <div className="scroll max-h-[90vh] w-[min(560px,100%)] rounded-2xl bg-white px-6 py-5 shadow-[0_20px_50px_rgba(18,35,64,0.25)]">
        <div className="mb-4 flex items-start justify-between gap-4">
          <div>
            <h3 className="text-base font-bold text-[#1f2733]">{title}</h3>
            {subtitle && <p className="mt-0.5 text-xs text-[#6f7887]">{subtitle}</p>}
          </div>
          <button type="button" onClick={onClose} aria-label="关闭"
            className="grid h-7 w-7 flex-none place-items-center rounded-lg text-[#6f7887] hover:bg-[#f0f3f8] hover:text-[#1f2733]">
            ✕
          </button>
        </div>
        <ModelConfigForm
          compact
          toast={toast}
          onVerifiedSave={(cfg) => { onReady?.(cfg); onClose() }}
          onSaveOnly={(cfg) => { onReady?.(cfg); onClose() }}
        />
      </div>
    </div>
  )
}
