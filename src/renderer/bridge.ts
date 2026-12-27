// 与主进程通信的类型化封装。
import type { AppState, BrowserState, HistoryEntry, RunStatus, UiPrefs } from '../shared/types'

interface Bridge {
  invoke(channel: string, payload?: unknown): Promise<any>
  send(channel: string, payload?: unknown): void
  on(channel: string, cb: (payload: any) => void): () => void
}
declare global {
  interface Window { openagent: Bridge }
}
const b = () => window.openagent

export async function api(op: string, args: Record<string, unknown>): Promise<AppState & Record<string, any>> {
  const r = await b().invoke('api', { op, ...args })
  if (!r.ok) throw new Error(r.error)
  return r.data
}

export async function browser(cmd: string, args: Record<string, unknown> = {}): Promise<BrowserState> {
  const r = await b().invoke('browser', { cmd, ...args })
  if (!r.ok) throw new Error(r.error)
  return r.data
}

export const history = (op: 'search' | 'clear' | 'remove', args: { query?: string; id?: number; limit?: number } = {}): Promise<HistoryEntry[]> =>
  b().invoke('history', { op, ...args })
export const prefs = (): Promise<{ ui: UiPrefs; browser: BrowserState; run: RunStatus }> => b().invoke('prefs:get')
export const setPrefs = (p: Partial<UiPrefs>) => b().send('prefs:set', p)
export const runControl = (action: string): Promise<RunStatus> => b().invoke('run:control', { action })
export const setBounds = (r: { x: number; y: number; width: number; height: number }) => b().send('browser:bounds', r)
export const setOverlay = (v: boolean) => b().send('browser:overlay', v)
export const on = (channel: string, cb: (p: any) => void) => b().on(channel, cb)
