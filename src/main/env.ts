// 运行环境与数据目录。测试通过 OPENAGENT_DATA_DIR 指向临时目录，实现数据隔离。
import { app } from 'electron'
import path from 'node:path'
import fs from 'node:fs'

// Finder starts GUI processes with a minimal PATH. Include standard macOS CLI locations for Docker and Python tools.
if (process.platform === 'darwin') {
  const paths = new Set((process.env.PATH || '/usr/bin:/bin').split(path.delimiter))
  for (const dir of ['/opt/homebrew/bin', '/usr/local/bin', '/Applications/Docker.app/Contents/Resources/bin']) {
    if (fs.existsSync(dir)) paths.add(dir)
  }
  process.env.PATH = [...paths].join(path.delimiter)
}

export const testMode = process.env.OPENAGENT_TEST === '1' && !app.isPackaged

export const dataDir = path.resolve(process.env.OPENAGENT_DATA_DIR || path.join(app.getPath('appData'), 'OpenAgent'))
fs.mkdirSync(dataDir, { recursive: true, mode: 0o700 })
// Chromium 的 Cookie、缓存、分区都落在 userData 下，测试时随数据目录一起隔离。
app.setPath('userData', dataDir)
app.setPath('sessionData', dataDir)

export const config = {
  apiBase: (process.env.OPENAGENT_API_BASE || 'https://dashscope.aliyuncs.com/compatible-mode/v1').replace(/\/$/, ''),
  model: process.env.OPENAGENT_MODEL || 'qwen-plus',
  embedModel: 'text-embedding-v4',
  /** 仅测试模式生效：允许访问的本机 host:port 白名单，用于本地测试页面。 */
  allowHosts: new Set(testMode ? (process.env.OPENAGENT_ALLOW_HOSTS || '').split(',').filter(Boolean) : []),
  /** 浏览器每步操作后的稳定等待（毫秒）。 */
  settleMs: testMode ? 250 : 900
}

export function resourcePath(...parts: string[]): string {
  const base = app.isPackaged ? process.resourcesPath : path.join(app.getAppPath(), 'resources')
  return path.join(base, ...parts)
}

export function isAllowedTestHost(host: string): boolean {
  return config.allowHosts.has(host)
}
