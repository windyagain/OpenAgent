// 仅暴露白名单通道给应用界面；网页标签页不加载任何 preload。
import { contextBridge, ipcRenderer } from 'electron'
import { EVENT_CHANNELS, INVOKE_CHANNELS, SEND_CHANNELS } from '../shared/types'

const invokeOk = new Set<string>(INVOKE_CHANNELS)
const sendOk = new Set<string>(SEND_CHANNELS)
const eventOk = new Set<string>(EVENT_CHANNELS)

contextBridge.exposeInMainWorld('openagent', {
  invoke(channel: string, payload?: unknown) {
    if (!invokeOk.has(channel)) return Promise.reject(new Error('channel'))
    return ipcRenderer.invoke(channel, payload)
  },
  send(channel: string, payload?: unknown) {
    if (sendOk.has(channel)) ipcRenderer.send(channel, payload)
  },
  on(channel: string, cb: (payload: any) => void) {
    if (!eventOk.has(channel)) return () => undefined
    const fn = (_e: unknown, payload: unknown) => cb(payload)
    ipcRenderer.on(channel, fn)
    return () => ipcRenderer.removeListener(channel, fn)
  }
})
