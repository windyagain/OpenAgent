// 多标签浏览：每个标签是一个 WebContentsView，运行在沙箱化、无 preload 的独立会话里。
import { BaseWindow, WebContentsView, session, type Session, type WebContents } from 'electron'
import type { Bounds, BrowserState, TabInfo } from '../../shared/types'
import { navigable, toUrl } from '../urlinput'
import { publicUrl } from '../netpolicy'
import { secureSession } from './security'

export const USER_PARTITION = 'persist:openagent-web'

export class Tab {
  readonly view: WebContentsView
  blank = true
  error = ''
  favicon = ''
  controlled = false
  popups: Tab[] = []
  constructor(readonly id: number, readonly agent: boolean, readonly partition: string) {
    this.view = new WebContentsView({
      webPreferences: {
        partition,
        sandbox: true,
        contextIsolation: true,
        nodeIntegration: false,
        nodeIntegrationInSubFrames: false,
        webSecurity: true,
        allowRunningInsecureContent: false,
        safeDialogs: true,
        spellcheck: false,
        navigateOnDragDrop: false,
        webviewTag: false
      }
    })
    this.view.setBackgroundColor('#ffffff')
  }
  get wc(): WebContents {
    return this.view.webContents
  }
  setBlocked(reason: string): void {
    this.error = reason
  }
  info(): TabInfo {
    const wc = this.wc
    const url = this.blank ? '' : wc.getURL()
    return {
      id: this.id,
      title: this.blank ? '新标签页' : wc.getTitle() || url,
      url,
      loading: wc.isLoading(),
      canGoBack: wc.navigationHistory.canGoBack(),
      canGoForward: wc.navigationHistory.canGoForward(),
      agent: this.agent,
      controlled: this.controlled,
      favicon: this.favicon,
      error: this.error
    }
  }
}

export interface TabHooks {
  state(s: BrowserState): void
  notice(message: string): void
  visit(url: string, title: string): void
  title(url: string, title: string): void
  persist(tabs: { url: string; title: string }[], active: number): void
  allowPrivate(): boolean
}

export class Tabs {
  tabs: Tab[] = []
  activeId: number | null = null
  private nextId = 1
  private bounds: Bounds = { x: 0, y: 0, width: 0, height: 0 }
  private overlay = false
  private collapsed = false
  private pending = false
  private byWc = new Map<number, Tab>()

  constructor(private win: BaseWindow, private hooks: TabHooks) {}

  tabForWc(id: number | undefined): Tab | undefined {
    return id === undefined ? undefined : this.byWc.get(id)
  }

  get active(): Tab | undefined {
    return this.tabs.find(t => t.id === this.activeId)
  }

  get(id: number): Tab {
    const t = this.tabs.find(x => x.id === id)
    if (!t) throw new Error('标签页不存在')
    return t
  }

  private secure(ses: Session): void {
    secureSession(ses, {
      tabFor: id => this.tabForWc(id),
      allowPrivate: () => this.hooks.allowPrivate(),
      notice: m => this.hooks.notice(m)
    })
  }

  create(opts: { url?: string; agent?: boolean; partition?: string; activate?: boolean; after?: Tab } = {}): Tab {
    const partition = opts.partition || USER_PARTITION
    this.secure(session.fromPartition(partition))
    const tab = new Tab(this.nextId++, !!opts.agent, partition)
    const index = opts.after ? this.tabs.indexOf(opts.after) + 1 : this.tabs.length
    this.tabs.splice(index || this.tabs.length, 0, tab)
    this.byWc.set(tab.wc.id, tab)
    this.wire(tab)
    tab.view.setVisible(false)
    this.win.contentView.addChildView(tab.view)
    if (opts.activate !== false) this.activeId = tab.id
    if (opts.url) this.load(tab, opts.url)
    this.changed()
    return tab
  }

  private wire(tab: Tab): void {
    const wc = tab.wc
    const update = () => this.changed()
    wc.on('did-start-loading', () => {
      tab.error = ''
      update()
    })
    wc.on('did-stop-loading', update)
    wc.on('page-title-updated', (_e, title) => {
      if (!tab.agent) this.hooks.title(wc.getURL(), title)
      update()
    })
    wc.on('did-navigate', (_e, url) => {
      tab.favicon = ''
      if (!tab.agent) this.hooks.visit(url, wc.getTitle())
      update()
    })
    wc.on('did-navigate-in-page', (_e, url, isMain) => {
      if (isMain && !tab.agent) this.hooks.visit(url, wc.getTitle())
      update()
    })
    wc.on('page-favicon-updated', (_e, icons) => {
      tab.favicon = icons.map(i => publicUrl(i)).find(u => u && u.startsWith('https://')) || ''
      update()
    })
    wc.on('did-fail-load', (_e, code, desc, url, isMain) => {
      if (isMain && code !== -3) {
        tab.error = tab.error || `无法打开 ${url}（${desc || code}）`
        update()
      }
    })
    wc.on('render-process-gone', (_e, d) => {
      tab.error = '页面进程已退出（' + d.reason + '），请刷新'
      update()
    })
    // 导航只允许 http(s)；其他协议（file:、自定义协议、mailto: 等）一律阻止，不唤起本机程序。
    const guard = (e: { preventDefault(): void }, url: string) => {
      if (!navigable(url)) {
        e.preventDefault()
        this.hooks.notice('已阻止打开 ' + url.slice(0, 80))
      }
    }
    wc.on('will-navigate', (e) => guard(e, e.url))
    wc.on('will-frame-navigate', (e) => guard(e, e.url))
    wc.on('will-redirect', (e) => guard(e, e.url))
    wc.on('will-attach-webview', e => e.preventDefault())
    wc.setWindowOpenHandler(({ url }) => {
      if (navigable(url) && url !== 'about:blank') {
        const child = this.create({ url, agent: tab.agent, partition: tab.partition, after: tab })
        child.controlled = tab.controlled
        tab.popups.push(child)
      } else this.hooks.notice('已阻止弹出窗口 ' + url.slice(0, 80))
      return { action: 'deny' }
    })
    wc.on('destroyed', () => this.byWc.delete(wc.id))
  }

  load(tab: Tab, url: string): Promise<void> {
    tab.blank = false
    tab.error = ''
    this.layout()
    return tab.wc.loadURL(url).catch(() => undefined)
  }

  navigate(id: number, input: string): void {
    const tab = this.get(id)
    this.load(tab, toUrl(input))
  }

  close(id: number): void {
    const i = this.tabs.findIndex(t => t.id === id)
    if (i < 0) return
    const [tab] = this.tabs.splice(i, 1)
    this.win.contentView.removeChildView(tab.view)
    this.byWc.delete(tab.wc.id)
    tab.wc.close()
    if (this.activeId === id) this.activeId = (this.tabs[i] || this.tabs[i - 1])?.id ?? null
    if (!this.tabs.length) this.create()
    this.changed()
  }

  activate(id: number): void {
    this.get(id)
    this.activeId = id
    this.changed()
  }

  setBounds(b: Bounds): void {
    this.bounds = { x: Math.round(b.x), y: Math.round(b.y), width: Math.max(0, Math.round(b.width)), height: Math.max(0, Math.round(b.height)) }
    this.layout()
  }

  setOverlay(v: boolean): void {
    this.overlay = v
    this.layout()
  }

  setCollapsed(v: boolean): void {
    this.collapsed = v
    this.layout()
  }

  get visible(): boolean {
    return !this.overlay && !this.collapsed && this.bounds.width > 0 && this.bounds.height > 0
  }

  layout(): void {
    for (const t of this.tabs) {
      const show = t.id === this.activeId && !t.blank && this.visible
      if (show) t.view.setBounds(this.bounds)
      t.view.setVisible(show)
    }
  }

  changed(): void {
    this.layout()
    if (this.pending) return
    this.pending = true
    setImmediate(() => {
      this.pending = false
      if (this.win.isDestroyed()) return
      this.hooks.state(this.state())
      const saved = this.tabs.filter(t => !t.agent && !t.blank && /^https?:/.test(t.wc.getURL()))
      this.hooks.persist(saved.map(t => ({ url: t.wc.getURL(), title: t.wc.getTitle() })), Math.max(0, saved.findIndex(t => t.id === this.activeId)))
    })
  }

  state(): BrowserState {
    return { tabs: this.tabs.map(t => t.info()), activeId: this.activeId }
  }

  restore(saved: { url: string; title: string }[], active: number): void {
    const list = saved.filter(t => /^https?:\/\//.test(t.url)).slice(0, 30)
    list.forEach((t, i) => this.create({ url: t.url, activate: i === active }))
    if (!this.tabs.length) this.create()
    else if (this.activeId === null) this.activeId = this.tabs[0].id
    this.changed()
  }

  destroy(): void {
    for (const t of this.tabs) if (!t.wc.isDestroyed()) t.wc.close()
    this.tabs = []
  }
}
