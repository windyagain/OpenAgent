// 主进程与渲染进程共享的类型定义。

export const USERS = ['小林', '小周'] as const
export type User = (typeof USERS)[number]

export interface TabInfo {
  id: number
  title: string
  url: string
  loading: boolean
  canGoBack: boolean
  canGoForward: boolean
  agent: boolean
  controlled: boolean
  favicon: string
  error: string
}

export interface BrowserState {
  tabs: TabInfo[]
  activeId: number | null
}

export interface HistoryEntry {
  id: number
  url: string
  title: string
  visited: string
  visits: number
}

export interface UiPrefs {
  sidebarCollapsed: boolean
  browserCollapsed: boolean
  browserWidth: number
}

export interface RunStatus {
  running: boolean
  paused: boolean
  takenOver: boolean
  usesBrowser: boolean
  stage: string
}

export interface Bounds {
  x: number
  y: number
  width: number
  height: number
}

export interface Memory {
  id: number
  category: string
  attribute: string
  scope: string
  value: string
  source: string
  updated: string
}

export interface Quote {
  ref: string
  turn: number
  item: string
  price: number
  delivery: number
  total: number
  eta: string
  address: string
  orderId: number | null
}

export interface AppState {
  checkpoint?: {goal:string; completed:number}
  sessions: [string, string][]
  history: [number, string, string][]
  files: [number, string][]
  tools: Record<string, string>
  installed: { name: string; repo: string; revision: string; installed: string }[]
  skills: string[]
  memories: Memory[]
  quotes: Quote[]
  ready: boolean
  keySource: 'env' | 'saved' | 'none'
  monitor: boolean
  model: string
  allowPrivateNetwork: boolean
  dataDir: string
  // chat 结果附带
  turn?: number
  warning?: string
  changes?: { action: string; id: number; summary: string }[]
  forget?: number[]
  uploaded?: string
  order?: Record<string, unknown>
}

/** 渲染进程可调用的 invoke 通道（预加载脚本按白名单转发）。 */
export const INVOKE_CHANNELS = ['api', 'browser', 'course:open', 'history', 'prefs:get', 'run:control'] as const
/** 渲染进程可发送的单向通道。 */
export const SEND_CHANNELS = ['browser:bounds', 'browser:overlay', 'prefs:set'] as const
/** 主进程推送给渲染进程的事件。 */
export const EVENT_CHANNELS = ['browser:state', 'browser:notice', 'run:status', 'menu'] as const
