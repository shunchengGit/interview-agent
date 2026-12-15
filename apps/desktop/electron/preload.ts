import { contextBridge, ipcRenderer, webUtils } from "electron"
import { EVENT_CHANNELS, INVOKE_CHANNELS, type RendererApi } from "../shared/ipc"

const invokeSet = new Set<string>(INVOKE_CHANNELS)
const eventSet = new Set<string>(EVENT_CHANNELS)

const api: RendererApi = {
  invoke: (channel, ...args) => {
    if (!invokeSet.has(channel)) return Promise.reject(new Error(`Unknown IPC channel: ${channel}`))
    return ipcRenderer.invoke(channel, ...args)
  },
  on: (channel, listener) => {
    if (!eventSet.has(channel)) throw new Error(`Unknown IPC event: ${channel}`)
    const wrapped = (_event: Electron.IpcRendererEvent, payload: unknown) => listener(payload as never)
    ipcRenderer.on(channel, wrapped)
    return () => ipcRenderer.removeListener(channel, wrapped)
  },
  getFilePath: (file: File) => {
    try { return webUtils.getPathForFile(file) } catch { return "" }
  },
  platform: process.platform
}

contextBridge.exposeInMainWorld("api", api)
contextBridge.exposeInMainWorld("__iaPackaged", process.defaultApp !== true)

// Development screenshots only (IA_SNAPSHOT); not part of the app's API.
if (process.env.IA_SNAPSHOT) contextBridge.exposeInMainWorld("__iaSnap", (name: string) => ipcRenderer.invoke("ia:snap", name))
// Scripted interview (development): the device check treats audio as present, since nothing is listening.
if (process.env.IA_FAKE_ASR) contextBridge.exposeInMainWorld("__iaFakeAudio", true)
