import { BrowserWindow, Menu, app, dialog, session } from 'electron'
import type { MenuItemConstructorOptions } from 'electron'
import { spawn } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import readline from 'node:readline'
import { dataDir, resourcePath } from './env'
import { apiKey } from './settings'

let coreWindow: BrowserWindow | undefined
let labWindow: BrowserWindow | undefined
let starting = false

function localWindow(title: string, partition: string) {
  const win = new BrowserWindow({ title, width: 1180, height: 800, show: false,
    webPreferences: { partition, sandbox: true, contextIsolation: true, nodeIntegration: false } })
  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }))
  win.webContents.on('will-navigate', event => event.preventDefault())
  win.once('ready-to-show', () => win.show())
  return win
}

async function openCore() {
  if (coreWindow && !coreWindow.isDestroyed()) return coreWindow.focus()
  if (starting) return
  starting = true
  try {
    const root = path.join(dataDir, 'course-core')
    await fs.promises.mkdir(root, { recursive: true, mode: 0o700 })
    await fs.promises.cp(resourcePath('course-core'), root, { recursive: true })
    const token = randomUUID()
    const partition = 'course-' + randomUUID()
    const python = process.env.OPENAGENT_PYTHON || [path.join(app.getPath('appData'), 'OpenAgent/course-python/bin/python'), '/opt/homebrew/bin/python3','/usr/local/bin/python3','/usr/bin/python3'].find(p => fs.existsSync(p)) || 'python3'
    const child = spawn(python, ['-u', path.join(root, 'desktop_server.py')], {
      cwd: root, stdio: ['ignore', 'pipe', 'pipe'],
      env: { ...process.env, DASHSCOPE_API_KEY: apiKey() || '', OPENAGENT_WINDOW_TOKEN: token }
    })
    child.stderr.resume()
    let closing = false
    try {
      const port = await new Promise<number>((resolve, reject) => {
        const reader = readline.createInterface({input: child.stdout})
        const timeout = setTimeout(() => reject(new Error('Python 启动超时')), 15000)
        const done = () => { clearTimeout(timeout); reader.close() }
        child.once('error', error => { done(); reject(error) })
        child.once('exit', () => { done(); reject(new Error('Python 服务已退出，请确认安装了 Python 3.11 或更高版本。')) })
        reader.once('line', line => { done(); /^\d+$/.test(line) ? resolve(Number(line)) : reject(new Error('Python 服务启动失败')) })
      })
      const origin = 'http://127.0.0.1:' + port
      const s = session.fromPartition(partition)
      s.setPermissionRequestHandler((_wc, _permission, cb) => cb(false))
      s.webRequest.onBeforeRequest((d, cb) => cb({ cancel: new URL(d.url).origin !== origin && !d.url.startsWith('data:') && !d.url.startsWith('blob:') }))
      s.webRequest.onBeforeSendHeaders({ urls: [origin + '/*'] }, (d, cb) => cb({requestHeaders: {...d.requestHeaders, 'X-OpenAgent-Window': token}}))
      const win = localWindow('OpenAgent · Python 课程助手', partition)
      coreWindow = win
      win.once('closed', () => { closing = true; child.kill(); coreWindow = undefined })
      child.once('exit', () => { if (!closing && !win.isDestroyed()) win.destroy() })
      await win.loadURL(origin + '/')
    } catch (error) { child.kill(); throw error }
  } catch (error) { dialog.showErrorBox('课程助手启动失败', String(error)) }
  finally { starting = false }
}

export function installCourseMenu() {
  const menu = Menu.getApplicationMenu() || Menu.buildFromTemplate([{role:'appMenu'}, {role:'editMenu'}, {role:'windowMenu'}])
  if (menu.getMenuItemById('oa-course')) return
  const items: MenuItemConstructorOptions[] = [
    {id:'oa-python', label: '打开 Python 课程助手', accelerator: 'CmdOrCtrl+Shift+J', click: () => { void openCore() }},
    {id:'oa-lab', label: '打开交互实验室', accelerator: 'CmdOrCtrl+Shift+L', click: async () => {
      if (labWindow && !labWindow.isDestroyed()) return labWindow.focus()
      const win = localWindow('OpenAgent · 课程实验室', 'persist:offline-course-lab')
      labWindow = win
      win.once('closed', () => { labWindow = undefined })
      try { await win.loadFile(app.isPackaged ? resourcePath('course-lab', 'index.html') : path.join(app.getAppPath(), 'course-lab', 'index.html')) }
      catch (e) { win.destroy(); dialog.showErrorBox('实验室启动失败', String(e)) }
    }}
  ]
  menu.append(Menu.buildFromTemplate([{id:'oa-course',label:'课程',submenu:items}]).items[0])
  Menu.setApplicationMenu(menu)
}
