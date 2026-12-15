import fs from "node:fs"
import path from "node:path"
import mammoth from "mammoth"
import { extractText } from "unpdf"
import { describeLlmError, type Llm } from "./llm"

const MAX_FILE_BYTES = 20 * 1024 * 1024
const MAX_INPUT_CHARS = 24_000

export const RESUME_EXTENSIONS = ["pdf", "docx", "md", "markdown", "txt", "png", "jpg", "jpeg", "webp"] as const

const IMAGE_MIME: Record<string, string> = {
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".webp": "image/webp"
}

const RESUME_SYSTEM_PROMPT = [
  "你是一名专业的技术简历整理助手。用户会提供从简历文件（PDF / Word / Markdown / 文本 / 图片）中提取的内容。",
  "请将其整理为结构清晰、信息完整的纯文本简历，供实时面试助手作为背景知识使用。",
  "要求：",
  "1. 严格忠实于原文，保留所有真实的工作经历、公司/岗位/时间、项目经历、技术栈、核心职责、量化数据和教育背景，绝对不要编造任何原文没有的信息。",
  "2. 修复提取造成的异常换行、乱序、页眉页脚和多余符号，按「基本信息 / 专业技能 / 工作经历 / 项目经历 / 教育背景」等清晰分段。",
  "3. 直接输出整理后的简历正文，不要加任何开场白、解释说明或代码块包裹。"
].join("\n")

const IMAGE_RESUME_PROMPT =
  "请识别这张简历图片中的所有文字信息，并按系统要求整理成结构清晰、保留全部真实细节与数据的纯文本简历。"

/** Extract plain text from a local PDF, DOCX, Markdown, or TXT file. */
export async function extractDocumentText(filePath: string): Promise<string> {
  const ext = path.extname(filePath).toLowerCase()
  const buf = fs.readFileSync(filePath)

  if (ext === ".pdf") {
    const { text } = await extractText(new Uint8Array(buf), { mergePages: true })
    return (Array.isArray(text) ? text.join("\n") : String(text ?? "")).trim()
  }
  if (ext === ".docx") {
    const res = await mammoth.extractRawText({ buffer: buf })
    return (res.value ?? "").trim()
  }
  if (ext === ".txt" || ext === ".md" || ext === ".markdown") {
    return buf.toString("utf8").trim()
  }
  if (ext === ".doc") {
    throw new Error("暂不支持旧版 .doc 格式，请在 Word/WPS 中另存为 .docx 或 .pdf 后再导入。")
  }
  throw new Error(`暂不支持 ${ext || "该"} 格式。支持 PDF、Word (.docx)、Markdown、TXT 及图片简历。`)
}

/** Parse a local resume file (PDF / DOCX / MD / TXT / Image) and format it via the configured LLM. */
export async function parseResumeFromFile(filePath: string, llm: Pick<Llm, "chat" | "vision">): Promise<string> {
  if (!fs.existsSync(filePath)) {
    throw new Error("找不到该文件，请重新选择。")
  }
  const stat = fs.statSync(filePath)
  if (!stat.isFile()) {
    throw new Error("请选择单个简历文件，而不是文件夹。")
  }
  if (stat.size > MAX_FILE_BYTES) {
    throw new Error("文件超过 20MB，请选择更小的文件。")
  }

  const ext = path.extname(filePath).toLowerCase()
  const mime = IMAGE_MIME[ext]
  if (mime) {
    const base64 = fs.readFileSync(filePath).toString("base64")
    try {
      const res = await llm.vision(base64, IMAGE_RESUME_PROMPT, RESUME_SYSTEM_PROMPT, mime)
      const cleaned = res.text.trim()
      if (!cleaned) throw new Error("未能从图片中识别出简历内容，请换一张清晰的图片或使用 PDF/Word。")
      return cleaned
    } catch (err) {
      throw new Error(describeLlmError(err))
    }
  }

  const raw = await extractDocumentText(filePath)
  const effectiveChars = raw.replace(/\s+/g, "").length
  if (effectiveChars < 20) {
    throw new Error(
      ext === ".pdf"
        ? "未从 PDF 中提取到有效文字（可能是图片扫描件），可导出为图片导入，或使用文字版 PDF / Word。"
        : "文件内容过短，未提取到有效简历信息。"
    )
  }

  const clipped = raw.length > MAX_INPUT_CHARS ? raw.slice(0, MAX_INPUT_CHARS) : raw
  try {
    const res = await llm.chat([
      { role: "system", content: RESUME_SYSTEM_PROMPT },
      { role: "user", content: `以下是从简历文件提取的原始文本，请整理：\n\n${clipped}` }
    ])
    const cleaned = res.text.trim()
    if (!cleaned) throw new Error("模型返回了空内容，请重试。")
    return cleaned
  } catch (err) {
    throw new Error(describeLlmError(err))
  }
}
