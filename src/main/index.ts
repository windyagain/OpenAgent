// OpenAgent 桌面版主进程：窗口、菜单、IPC 与安全边界。
import { dataDir, testMode } from './env' // 必须最先导入：在 ready 之前设定 userData
import path from 'node:path'
import { pathToFileURL } from 'node:url'
import { installCourseMenu } from './course-windows'
import { app, BrowserWindow, ipcMain, Menu, session, type MenuItemConstructorOptions, type WebContents } from 'electron'
import { openDb } from './db'
import { initStock } from './flower'
import { dispatch, friendlyError } from './api'
import { RunControl } from './control'
import { Tabs } from './browser/tabs'
import { HistoryStore } from './browser/history'
import { flushSettings, loadLoginShellCredential, saveSettings, setUiPrefs, settings } from './settings'
import { navigable } from './urlinput'
import type { Bounds } from '../shared/types'

process.removeAllListeners('warning') // 屏蔽 node:sqlite 实验特性提示

const backgroundTest = testMode && process.env.OPENAGENT_SHOW !== '1'
if (backgroundTest && process.platform === 'darwin') app.dock?.hide()

if (!app.requestSingleInstanceLock()) {
  app.quit()
}

const db = openDb(path.join(dataDir, 'openagent.sqlite'))
initStock(db)
const history = new HistoryStore(path.join(dataDir, 'browser.sqlite'))
let win: BrowserWindow | null = null
let tabs: Tabs | null = null
let lastNotice = { text: '', at: 0 }

const send = (channel: string, payload: unknown) => {
  if (win && !win.isDestroyed()) win.webContents.send(channel, payload)
}

const control = new RunControl(status => send('run:status', status))

function notice(text: string) {
  const now = Date.now()
  if (text === lastNotice.text && now - lastNotice.at < 3000) return
  lastNotice = { text, at: now }
  send('browser:notice', { text, at: now })
}

function rendererUrl(): string {
  if (!app.isPackaged && process.env.VITE_DEV_SERVER_URL) return process.env.VITE_DEV_SERVER_URL
  return pathToFileURL(path.join(__dirname, '../renderer/index.html')).href
}

function hardenUi(wc: WebContents) {
  const allowed = rendererUrl()
  wc.on('will-navigate', e => {
    if (new URL(e.url).href.split('#')[0] !== new URL(allowed).href.split('#')[0]) e.preventDefault()
  })
  wc.setWindowOpenHandler(({ url }) => {
    // 回答里的链接在内置浏览器新标签打开，不唤起外部程序。
    if (navigable(url) && tabs) {
      tabs.create({ url })
      setUiPrefs({ browserCollapsed: false })
      send('menu', 'show-browser')
    }
    return { action: 'deny' }
  })
  wc.on('will-attach-webview', e => e.preventDefault())
}

function createWindow() {
  win = new BrowserWindow({
    width: 1440,
    height: 900,
    minWidth: 900,
    minHeight: 600,
    title: 'OpenAgent',
    titleBarStyle: 'hiddenInset',
    trafficLightPosition: { x: 16, y: 18 },
    backgroundColor: '#fefefd',
    show: !backgroundTest,
    webPreferences: {
      preload: path.join(__dirname, '../preload/index.js'),
      sandbox: true,
      contextIsolation: true,
      nodeIntegration: false,
      webSecurity: true,
      spellcheck: false
    }
  })
  hardenUi(win.webContents)
  const w = win
  tabs = new Tabs(w, {
    state: s => send('browser:state', s),
    notice,
    visit: (url, title) => history.record(url, title),
    title: (url, title) => history.title(url, title),
    persist: (list, active) => {
      if (w.isDestroyed()) return
      settings.tabs = list
      settings.activeTab = active
      saveSettings()
    },
    allowPrivate: () => settings.allowPrivateNetwork
  })
  settings.ui.browserCollapsed = true
  tabs.setCollapsed(true)
  tabs.restore(settings.tabs, settings.activeTab)
  win.on('close', () => flushSettings())
  win.on('closed', () => {
    tabs?.destroy()
    tabs = null
    win = null
  })
  win.loadURL(rendererUrl())
}

function menu() {
  const toRenderer = (cmd: string) => () => send('menu', cmd)
  const browserCmd = (fn: (t: Tabs) => void) => () => tabs && fn(tabs)
  const template: MenuItemConstructorOptions[] = [
    { role: 'appMenu' },
    {
      label: '文件',
      submenu: [
        { label: '新对话', accelerator: 'CmdOrCtrl+K', click: toRenderer('new-chat') },
        { label: '新建标签页', accelerator: 'CmdOrCtrl+T', click: browserCmd(t => { t.create(); send('menu', 'focus-address') }) },
        { label: '关闭标签页', accelerator: 'CmdOrCtrl+W', click: browserCmd(t => t.activeId !== null && t.close(t.activeId)) },
        { label: '打开地址栏', accelerator: 'CmdOrCtrl+L', click: toRenderer('focus-address') }
      ]
    },
    { role: 'editMenu' },
    {
      label: '显示',
      submenu: [
        { label: '切换侧栏', accelerator: 'CmdOrCtrl+Shift+S', click: toRenderer('toggle-sidebar') },
        { label: '切换浏览器', accelerator: 'CmdOrCtrl+Shift+B', click: toRenderer('toggle-browser') },
        { label: '浏览历史', accelerator: 'CmdOrCtrl+Y', click: toRenderer('history') },
        { type: 'separator' },
        { label: '刷新页面', accelerator: 'CmdOrCtrl+R', click: browserCmd(t => t.active?.wc.reload()) },
        { label: '后退', accelerator: 'CmdOrCtrl+[', click: browserCmd(t => t.active?.wc.navigationHistory.goBack()) },
        { label: '前进', accelerator: 'CmdOrCtrl+]', click: browserCmd(t => t.active?.wc.navigationHistory.goForward()) },
        ...(app.isPackaged ? [] : [{ type: 'separator' as const }, { role: 'toggleDevTools' as const }])
      ]
    },
    { role: 'windowMenu' }
  ]
  Menu.setApplicationMenu(Menu.buildFromTemplate(template))
  installCourseMenu()
}

function registerIpc() {
  const fromUi = (e: Electron.IpcMainInvokeEvent | Electron.IpcMainEvent) => !!win && e.sender === win.webContents
  ipcMain.handle('course:open', (event, target) => {
    if (!fromUi(event) || !['oa-lab','oa-python'].includes(target)) return
    Menu.getApplicationMenu()?.getMenuItemById(target)?.click()
  })
  ipcMain.handle('api', async (e, x) => {
    if (!fromUi(e)) throw new Error('forbidden')
    try {
      return { ok: true, data: await dispatch({ db, control, tabs: () => tabs, win: () => win }, x) }
    } catch (err) {
      return { ok: false, error: friendlyError(err) }
    }
  })
  ipcMain.handle('browser', (e, x) => {
    if (!fromUi(e) || !tabs) throw new Error('forbidden')
    try {
      const id = Number.isInteger(x?.id) ? x.id : tabs.activeId
      switch (x?.cmd) {
        case 'new':
          if (typeof x.url === 'string' && x.url) {
            tabs.create({ url: safeUrl(x.url) })
            setUiPrefs({ browserCollapsed: false })
            tabs.setCollapsed(false)
            send('menu', 'show-browser')
          } else tabs.create()
          break
        case 'close': tabs.close(id); break
        case 'activate': tabs.activate(id); break
        case 'navigate': tabs.navigate(id, String(x.input ?? '')); break
        case 'back': tabs.get(id).wc.navigationHistory.goBack(); break
        case 'forward': tabs.get(id).wc.navigationHistory.goForward(); break
        case 'reload': tabs.get(id).wc.reload(); break
        case 'stop': tabs.get(id).wc.stop(); break
        case 'state': break
        default: throw new Error('未知操作')
      }
      return { ok: true, data: tabs.state() }
    } catch (err) {
      return { ok: false, error: err instanceof Error ? err.message : '操作失败' }
    }
  })
  ipcMain.handle('history', (e, x) => {
    if (!fromUi(e)) throw new Error('forbidden')
    if (x?.op === 'clear') history.clear()
    else if (x?.op === 'remove' && Number.isInteger(x.id)) history.remove(x.id)
    return history.search(typeof x?.query === 'string' ? x.query.slice(0, 200) : '', Number(x?.limit) || 50)
  })
  ipcMain.handle('prefs:get', e => {
    if (!fromUi(e)) throw new Error('forbidden')
    return { ui: settings.ui, browser: tabs?.state() ?? { tabs: [], activeId: null }, run: control.status() }
  })
  ipcMain.handle('run:control', (e, x) => {
    if (!fromUi(e)) throw new Error('forbidden')
    return control.apply(String(x?.action))
  })
  ipcMain.on('browser:bounds', (e, b: Bounds) => {
    if (fromUi(e) && b && [b.x, b.y, b.width, b.height].every(Number.isFinite)) tabs?.setBounds(b)
  })
  ipcMain.on('browser:overlay', (e, v) => {
    if (fromUi(e)) tabs?.setOverlay(v === true)
  })
  ipcMain.on('prefs:set', (e, p) => {
    if (!fromUi(e) || !p || typeof p !== 'object') return
    const ui = setUiPrefs(p)
    tabs?.setCollapsed(ui.browserCollapsed)
  })
}

function safeUrl(u: string): string {
  if (!navigable(u)) throw new Error('不支持该地址')
  return u
}

app.on('web-contents-created', (_e, wc) => {
  // 任何 webContents 都不允许嵌入 <webview>；新窗口统一由各自的处理器决定。
  wc.on('will-attach-webview', e => e.preventDefault())
})

app.whenReady().then(() => {
  loadLoginShellCredential()
  // 应用界面所在的默认会话同样拒绝本机权限。
  session.defaultSession.setPermissionRequestHandler((_wc, permission, cb) => cb(permission === 'clipboard-sanitized-write'))
  session.defaultSession.setPermissionCheckHandler((_wc, permission) => permission === 'clipboard-sanitized-write')
  menu()
  registerIpc()
  createWindow()
  app.on('activate', () => {
    if (!win) createWindow()
  })
})

app.on('second-instance', () => {
  if (win) {
    if (win.isMinimized()) win.restore()
    win.focus()
  }
})

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin' || testMode) app.quit()
})

app.on('before-quit', () => {
  if (control.running) control.apply('stop')
  flushSettings()
})

