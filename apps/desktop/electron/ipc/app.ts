import { dialog, ipcMain, type IpcMainInvokeEvent } from "electron"
import path from "node:path"
import type { InvokeChannel, InvokeMap } from "../../shared/ipc"
import type { InterviewController } from "../services/interview"
import { validateLlmConfig, type Llm } from "../services/llm"
import type { MeetingStore } from "../services/meetings"
import { parseResumeFromFile, RESUME_EXTENSIONS } from "../services/resumeImport"
import type { SettingsStore } from "../services/settings"
import { trustedFrame } from "./guard"
import type { AppWindow } from "../windows/AppWindow"

/**
 * IPC for interview-agent's own window: interview, history, LLM connection test, PDF resume import.
 * Only the app window may call these.
 */

interface Deps {
  appWindow: AppWindow
  interview: InterviewController
  meetings: MeetingStore
  llm: Llm
  settings: SettingsStore
}

type Handler<K extends InvokeChannel> = (event: IpcMainInvokeEvent, ...args: Parameters<InvokeMap[K]>) => ReturnType<InvokeMap[K]> | Promise<ReturnType<InvokeMap[K]>>

export function registerAppIpc({ appWindow, interview, meetings, llm, settings }: Deps): void {
  const handle = <K extends InvokeChannel>(channel: K, fn: Handler<K>) => {
    ipcMain.handle(channel, async (event, ...args) => {
      try {
        if (!trustedFrame(appWindow.owns(event.sender), event.senderFrame, event.sender.mainFrame)) throw new Error("Untrusted IPC sender")
        return await fn(event, ...(args as Parameters<InvokeMap[K]>))
      } catch (err) {
        const message = err instanceof Error ? err.message : String(err)
        console.error(`[ipc] ${channel}: ${message}`)
        throw new Error(message)
      }
    })
  }

  handle("interview:state", () => interview.view())
  handle("interview:start", (_e, setup) => {
    const clean = (v: unknown, max: number) => (typeof v === "string" ? v.trim().slice(0, max) : "")
    const s = { role: clean(setup?.role, 40), jd: clean(setup?.jd, 8000), resume: clean(setup?.resume, 12000) }
    if (!s.role || !s.jd || !s.resume) throw new Error("请填写岗位、职位描述和简历")
    return interview.start(s)
  })
  handle("interview:end", () => interview.end())

  handle("meetings:list", () => meetings.list())
  handle("meetings:delete", (_e, id) => typeof id === "string" && meetings.delete(id))

  handle("llm:test", (_e, config) => llm.testConnection(config))

  handle("resume:pick-file", async () => {
    const check = validateLlmConfig(settings.get().llm)
    if (!check.ok) throw new Error(check.error ?? "请先配置大模型 API 后再导入简历文件。")

    const win = appWindow.get()
    const dialogOpts: Electron.OpenDialogOptions = {
      title: "选择简历文件",
      properties: ["openFile"],
      filters: [
        { name: "简历文件（PDF / Word / Markdown / TXT / 图片）", extensions: [...RESUME_EXTENSIONS] },
        { name: "文档（PDF / Word / MD / TXT）", extensions: ["pdf", "docx", "md", "markdown", "txt"] },
        { name: "图片简历（PNG / JPG / WebP）", extensions: ["png", "jpg", "jpeg", "webp"] }
      ]
    }
    const picked = win
      ? await dialog.showOpenDialog(win, dialogOpts)
      : await dialog.showOpenDialog(dialogOpts)
    if (picked.canceled || picked.filePaths.length === 0) return { cancelled: true }
    const filePath = picked.filePaths[0]!
    return { cancelled: false, filePath, fileName: path.basename(filePath) }
  })

  handle("resume:import-file", async (_e, filePath) => {
    const check = validateLlmConfig(settings.get().llm)
    if (!check.ok) throw new Error(check.error ?? "请先配置大模型 API 后再导入简历文件。")
    if (typeof filePath !== "string" || !filePath.trim()) throw new Error("未选择简历文件。")
    const cleanPath = filePath.trim()
    const resume = await parseResumeFromFile(cleanPath, llm)
    return { resume, fileName: path.basename(cleanPath) }
  })

  interview.on("state", (v) => appWindow.send("interview:state", v))
  meetings.on("changed", () => appWindow.send("meetings:changed", undefined))
}
