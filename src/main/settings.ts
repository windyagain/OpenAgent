// 应用设置与界面状态持久化：数据目录下的 settings.json，原子写入。
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { safeStorage } from 'electron'
import { dataDir } from './env'
import type { UiPrefs } from '../shared/types'

export interface SavedTab { url: string; title: string }
interface SettingsFile {
  ui: UiPrefs
  tabs: SavedTab[]
  activeTab: number
  allowPrivateNetwork: boolean
  useLoginShellCredential?: boolean
  apiKey?: string // safeStorage 加密后的 base64
}

const file = path.join(dataDir, 'settings.json')
const defaults: SettingsFile = {
  ui: { sidebarCollapsed: false, browserCollapsed: true, browserWidth: 810 },
  tabs: [],
  activeTab: 0,
  allowPrivateNetwork: false
}

function load(): SettingsFile {
  try {
    const raw = JSON.parse(fs.readFileSync(file, 'utf8'))
    return { ...defaults, ...raw, ui: { ...defaults.ui, ...(raw.ui || {}) } }
  } catch {
    return structuredClone(defaults)
  }
}

export const settings: SettingsFile = load()
let timer: NodeJS.Timeout | null = null

export function saveSettings(now = false): void {
  const write = () => {
    timer = null
    const tmp = file + '.tmp'
    fs.writeFileSync(tmp, JSON.stringify(settings, null, 2), { mode: 0o600 })
    fs.renameSync(tmp, file)
  }
  if (timer) clearTimeout(timer)
  if (now) write()
  else timer = setTimeout(write, 300)
}

export function flushSettings(): void {
  if (timer) saveSettings(true)
}

export function setUiPrefs(p: Partial<UiPrefs>): UiPrefs {
  const ui = settings.ui
  if (typeof p.sidebarCollapsed === 'boolean') ui.sidebarCollapsed = p.sidebarCollapsed
  if (typeof p.browserCollapsed === 'boolean') ui.browserCollapsed = p.browserCollapsed
  if (typeof p.browserWidth === 'number' && Number.isFinite(p.browserWidth)) ui.browserWidth = Math.round(Math.min(1400, Math.max(320, p.browserWidth)))
  saveSettings()
  return ui
}

/** 密钥优先读环境变量；否则读本机 Keychain 加密保存的值。不写日志、不回传渲染进程。 */
export function apiKey(): string | undefined {
  if (process.env.DASHSCOPE_API_KEY) return process.env.DASHSCOPE_API_KEY
  if (!settings.apiKey) return undefined
  try {
    return safeStorage.decryptString(Buffer.from(settings.apiKey, 'base64'))
  } catch {
    return undefined
  }
}

export function keySource(): 'env' | 'saved' | 'none' {
  return process.env.DASHSCOPE_API_KEY ? 'env' : settings.apiKey ? 'saved' : 'none'
}

export function saveApiKey(key: string): void {
  const k = key.trim()
  if (!k) {
    delete settings.apiKey
  } else {
    if (k.length > 200 || /\s/.test(k)) throw new Error('密钥格式无效')
    if (!safeStorage.isEncryptionAvailable()) throw new Error('系统钥匙串不可用，请改用环境变量 DASHSCOPE_API_KEY')
    settings.apiKey = safeStorage.encryptString(k).toString('base64')
  }
  saveSettings(true)
}

/** Import only a literal assignment of this named variable when the local profile opts in. */
export function loadLoginShellCredential(): void {
  if (!settings.useLoginShellCredential || process.env.DASHSCOPE_API_KEY || settings.apiKey) return
  const file = path.join(os.homedir(), '.zshrc')
  try {
    if (fs.statSync(file).size > 1_000_000) return
    const pattern = /^\s*(?:export\s+)?DASHSCOPE_API_KEY=(?:"([A-Za-z0-9_.-]{8,200})"|'([A-Za-z0-9_.-]{8,200})'|([A-Za-z0-9_.-]{8,200}))\s*(?:#.*)?$/
    for (const line of fs.readFileSync(file,'utf8').split(/\r?\n/)) {
      const match = pattern.exec(line)
      if (match) process.env.DASHSCOPE_API_KEY = match[1] || match[2] || match[3]
    }
  } catch { /* Credentials can also be supplied through the application settings. */ }
}
