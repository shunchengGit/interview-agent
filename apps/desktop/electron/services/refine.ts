import { AsrModel, REFINE_MODELS, type RefineModelId } from "./asrModel"
import type { LanguageCode } from "../../shared/types"
import type { RefineOptions } from "./localAsr"

/**
 * The second pass: which model writes each finished utterance again, per meeting language.
 * interview-agent only ships Qwen3-ASR (Chinese, Japanese, Korean, Vietnamese). European languages
 * keep the live model's text — parakeet-ultra was removed to save 524 MB.
 */
export const REFINE_BY_LANGUAGE: Partial<Record<LanguageCode, RefineModelId>> = {
  zh: "qwen", ja: "qwen", ko: "qwen", vi: "qwen"
}

/**
 * The second-pass models in the models folder: each is downloaded once, the first time a meeting language needs it.
 * MEETINGLY_REFINE=0 turns the second pass off.
 */
export class RefineModels {
  private readonly models: Partial<Record<RefineModelId, AsrModel>>
  private readonly downloading = new Set<RefineModelId>()

  constructor(dir: string) {
    // Only create model instances for languages we actually support.
    const needed = new Set(Object.values(REFINE_BY_LANGUAGE))
    this.models = Object.fromEntries(
      Object.entries(REFINE_MODELS).filter(([id]) => needed.has(id as RefineModelId))
    ) as Partial<Record<RefineModelId, AsrModel>>
    for (const [id, spec] of Object.entries(REFINE_MODELS)) {
      if (needed.has(id as RefineModelId)) this.models[id as RefineModelId] = new AsrModel(dir, spec)
    }
  }

  /** Is the second-pass model for this language usable now? "none" when the language has no second pass. */
  statusFor(code: LanguageCode): "ready" | "missing" | "none" {
    const id = REFINE_BY_LANGUAGE[code]
    if (!id || process.env.MEETINGLY_REFINE === "0") return "none"
    const model = this.models[id]
    return model?.isReady() ? "ready" : "missing"
  }

  /** The second pass for a meeting language when its model is on disk; otherwise null, and the download starts. */
  forLanguage(code: LanguageCode): RefineOptions | null {
    const id = REFINE_BY_LANGUAGE[code]
    if (!id || process.env.MEETINGLY_REFINE === "0") return null
    const model = this.models[id]
    if (!model) return null
    if (model.isReady()) return { modelPath: model.path, language: code }
    this.prefetch(code)
    return null
  }

  /** Downloads the language's second-pass model in the background, if it has one and it isn't here yet. */
  prefetch(code: LanguageCode): void {
    const id = REFINE_BY_LANGUAGE[code]
    if (!id || process.env.MEETINGLY_REFINE === "0" || this.downloading.has(id)) return
    const model = this.models[id]
    if (!model || model.isReady()) return
    this.downloading.add(id)
    let logged = -10
    const onProgress = (p: number) => {
      if (p < logged + 10) return
      logged = p
      console.info("[asr-model]", `${model.model.file} ${p}%`)
    }
    model.on("progress", onProgress)
    void model
      .ensure()
      .then(
        () => console.info("[asr-model]", `${model.model.file} ready`),
        (err) => console.warn("[asr-model]", `${model.model.file} download failed:`, (err as Error).message)
      )
      .finally(() => {
        model.off("progress", onProgress)
        this.downloading.delete(id)
      })
  }
}
