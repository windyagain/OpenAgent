// Agent 浏览器桥：只运行本模块内固定的脚本（隔离世界，网页脚本无法篡改），不执行模型传入的 JS。
// 点击与输入使用 Chromium 原生输入事件，行为与真人操作一致。移植自 browser_dom.py / browser_session.py。
import { randomUUID } from 'node:crypto'
import type { BrowserBridge } from '../tools'
import type { RunControl } from '../control'
import type { Tab, Tabs } from './tabs'
import { extractPage } from '../pageExtract'
import { publicAddress } from '../netpolicy'
import { config, isAllowedTestHost } from '../env'

const WORLD = 1207
const sleep = (ms: number) => new Promise(r => setTimeout(r, ms))

const PRELUDE = `
const SEL = "a[href], button, input, select, textarea, summary, [role=button], [role=link], [role=checkbox], [role=tab], [role=menuitem], [role=option], [role=switch]";
const BAD = new Set(['password','file','hidden']);
const NON_TEXT = new Set(['checkbox','radio','submit','button','reset','image','range','color']);
const t = s => (s || '').replace(/\\s+/g, ' ').trim().slice(0, 80);
const visible = e => { const r = e.getBoundingClientRect(); if (r.width <= 0 || r.height <= 0) return false;
  const s = getComputedStyle(e); return s.visibility !== 'hidden' && s.display !== 'none'; };
const info = e => { const tag = e.tagName.toLowerCase(), lab = e.labels && e.labels[0] ? e.labels[0].innerText : '';
  return {tag, type: (e.getAttribute('type') || '').toLowerCase(), role: e.getAttribute('role') || '',
    disabled: !!e.disabled || e.getAttribute('aria-disabled') === 'true', href: t(e.getAttribute('href')),
    label: t(e.getAttribute('aria-label') || lab || e.innerText || e.getAttribute('placeholder') || e.getAttribute('title') || e.getAttribute('alt') ||
      (tag === 'input' && /^(submit|button|reset)$/.test(e.type) ? e.value : '') || e.getAttribute('name')),
    options: tag === 'select' ? [...e.options].slice(0, 20).map(o => t(o.label || o.value)) : null}; };
const roleOf = i => i.role || (i.tag === 'input' ? (['checkbox','radio'].includes(i.type) ? i.type : (NON_TEXT.has(i.type) ? 'button' : 'textbox'))
  : ({a: 'link', select: 'combobox', textarea: 'textbox'})[i.tag] || 'button');
`

const OBSERVE = PRELUDE + `
(() => {
  const refs = new Map(); window.__oaRefs = refs; const controls = [];
  for (const e of document.querySelectorAll(SEL)) {
    if (controls.length >= 50) break;
    if (!visible(e)) continue;
    const i = info(e);
    if (BAD.has(i.type) || i.disabled || !(i.label || ['input','textarea','select'].includes(i.tag))) continue;
    const id = controls.length + 1; refs.set(id, e);
    const c = {id, role: roleOf(i), label: i.label};
    if (i.options) c.options = i.options;
    if (i.tag === 'a' && i.href) c.href = i.href;
    if (i.tag === 'input' || i.tag === 'textarea') c.value = t(e.value);
    if (i.type === 'checkbox' || i.type === 'radio') c.checked = !!e.checked;
    controls.push(c);
  }
  return {title: document.title, url: location.href, text: (document.body ? document.body.innerText : '').split(/\\s+/).filter(Boolean).join(' ').slice(0, 1800), controls};
})()`

function prepare(ref: number, action: string, value: string): string {
  return PRELUDE + `
((ref, action, value) => {
  const e = window.__oaRefs && window.__oaRefs.get(ref);
  if (!e) return {error: '未知控件 id: ' + ref + '，请先 observe'};
  if (!e.isConnected) return {error: '控件已失效，请重新 observe'};
  const i = info(e);
  if (!visible(e) || i.disabled || BAD.has(i.type)) return {error: '控件不可见、已禁用或属于受限类型'};
  const editable = i.tag === 'textarea' || (i.tag === 'input' && !NON_TEXT.has(i.type));
  if (action === 'fill' && !editable) return {error: '该控件不能填写文本'};
  if (action === 'select') {
    if (i.tag !== 'select') return {error: 'select 需要下拉框控件和选项值'};
    const o = [...e.options].find(o => t(o.label) === value || o.value === value || t(o.text) === value);
    if (!o) return {error: '没有这个选项：' + value};
    e.value = o.value;
    e.dispatchEvent(new Event('input', {bubbles: true}));
    e.dispatchEvent(new Event('change', {bubbles: true}));
    return {done: true};
  }
  e.scrollIntoView({block: 'center', inline: 'center'});
  if (action === 'fill' || action === 'press') { e.focus(); if (action === 'fill' && e.select) e.select(); }
  const r = e.getBoundingClientRect(), x = r.left + r.width / 2, y = r.top + r.height / 2;
  const top = document.elementFromPoint(x, y);
  const hit = !!top && (top === e || e.contains(top) || (e.labels && [...e.labels].some(l => l.contains(top))));
  return {x, y, hit, cover: top ? top.tagName.toLowerCase() + (top.id ? '#' + top.id : '') : ''};
})(${JSON.stringify(ref)}, ${JSON.stringify(action)}, ${JSON.stringify(value)})`
}

export class AgentBrowser implements BrowserBridge {
  tab: Tab | null = null
  private partition = 'openagent-agent-' + randomUUID()
  private controlledTabs = new Set<Tab>()
  private currentTabId: number | null
  private pageCache = new Map<number, any>()
  private observedAt = -1

  constructor(private tabs: Tabs, private control: RunControl, currentTabId: number | null, operateCurrent = false) {
    this.currentTabId = currentTabId
    if (operateCurrent && currentTabId !== null) {
      const tab = tabs.get(currentTabId)
      this.tab = tab
    }
    control.browserHook = v => this.setControlled(v)
  }

  private async run(tab: Tab, code: string): Promise<any> {
    return tab.wc.executeJavaScriptInIsolatedWorld(WORLD, [{ code: '{\n' + code + '\n}' }])
  }

  private async waitLoad(tab: Tab, timeout: number): Promise<void> {
    if (!tab.wc.isLoading()) return
    await Promise.race([new Promise<void>(r => tab.wc.once('did-stop-loading', () => r())), sleep(timeout)])
  }

  setControlled(v: boolean): void {
    const mark = (t: Tab) => {
      t.controlled = v
      t.popups.forEach(mark)
    }
    if (this.tab && (this.control.usesBrowser || !v)) this.controlledTabs.add(this.tab)
    for (const tab of this.controlledTabs) mark(tab)
    this.tabs.changed()
  }

  private checkOpen(value: string): URL {
    let u: URL
    try {
      u = new URL(value)
    } catch {
      throw new Error('仅可打开公开 HTTPS 页面')
    }
    if (isAllowedTestHost(u.host) && u.protocol === 'http:') return u
    if (u.protocol !== 'https:' || !u.hostname || u.username || u.password || (u.port && u.port !== '443')) throw new Error('仅可打开公开 HTTPS 页面')
    return u
  }

  async act(action: string, ref: number, value: string): Promise<any> {
    await this.control.browserGate()
    if (['click', 'fill', 'press', 'select'].includes(action) && this.observedAt !== this.control.pauseCount) {
      throw new Error('你暂停期间用户可能改动过页面，控件编号已失效，请先 observe')
    }
    if (this.tab && !this.tab.agent && !this.tab.wc.isDestroyed()) {
      const u = this.checkOpen(this.tab.wc.getURL())
      if (!isAllowedTestHost(u.host)) await publicAddress(u.hostname)
    }
    await this.control.browserGate()
    this.control.markBrowser()
    if (action === 'tabs') {
      return { tabs: [...this.controlledTabs].filter(t => !t.wc.isDestroyed()).map(t => ({id:t.id,title:t.wc.getTitle(),url:t.wc.getURL(),active:t === this.tab})) }
    }
    if (action === 'switch') {
      const next = [...this.controlledTabs].find(t => t.id === ref && !t.wc.isDestroyed())
      if (!next) throw new Error('请从本轮 tabs 返回的标签中选择')
      this.tab = next
      this.tabs.activate(next.id)
    } else if (action === 'open' || action === 'new') {
      const u = this.checkOpen(value)
      if (!isAllowedTestHost(u.host)) await publicAddress(u.hostname)
      await this.control.browserGate()
      if (action === 'new' || !this.tab || this.tab.wc.isDestroyed()) {
        this.tab = this.tabs.create({ agent: true, partition: this.partition })
        this.setControlled(!this.control.paused && !this.control.takenOver)
      }
      this.tabs.activate(this.tab.id)
      const tab = this.tab
      tab.error = ''
      await Promise.race([this.tabs.load(tab, u.toString()), sleep(20_000)])
      if (tab.error) throw new Error(tab.error)
    } else if (!this.tab || this.tab.wc.isDestroyed()) {
      throw new Error('请先 open')
    } else if (action === 'back') {
      if (!this.tab.wc.navigationHistory.canGoBack()) throw new Error('没有可后退的页面')
      this.tab.wc.navigationHistory.goBack()
      await sleep(150)
    } else if (action === 'scroll') {
      await this.run(this.tab, 'window.scrollBy(0, 650); true')
    } else if (action !== 'observe') {
      await this.interact(this.tab, action, ref, value)
    }
    let tab = this.tab!
    await this.waitLoad(tab, 4500)
    await sleep(config.settleMs)
    await this.control.browserGate()
    const popup = tab.popups.filter(p => !p.wc.isDestroyed()).pop()
    if (popup) {
      tab.popups = []
      this.controlledTabs.add(popup)
      this.tab = tab = popup
      this.tabs.activate(popup.id)
      await this.waitLoad(popup, 4500)
    }
    const result = await this.run(tab, OBSERVE)
    this.observedAt = this.control.paused ? -1 : this.control.pauseCount // 暂停中观察到的页面也视为过期
    if (tab.error) result.blocked = tab.error
    const shot = await this.capture(tab)
    if (shot) result.screenshot = shot
    return result
  }

  private async interact(tab: Tab, action: string, ref: number, value: string): Promise<void> {
    if (!['click', 'fill', 'press', 'select'].includes(action)) throw new Error('不支持的操作: ' + action)
    if (action === 'press' && value && value !== 'Enter') throw new Error('press 只支持 Enter')
    if (action === 'select' && !value) throw new Error('select 需要下拉框控件和选项值')
    const p = await this.run(tab, prepare(ref, action, value))
    const intervened = await this.control.browserGate()
    if (intervened) throw new Error('页面已交还用户，请重新 observe')
    if (p.error) throw new Error(p.error)
    if (p.done) return
    const wc = tab.wc
    if (action === 'click') {
      if (!p.hit) throw new Error('控件被其他元素遮挡（' + p.cover + '），请滚动或 observe 后重试')
      const x = Math.round(p.x), y = Math.round(p.y)
      wc.sendInputEvent({ type: 'mouseMove', x, y })
      wc.sendInputEvent({ type: 'mouseDown', x, y, button: 'left', clickCount: 1 })
      wc.sendInputEvent({ type: 'mouseUp', x, y, button: 'left', clickCount: 1 })
    } else if (action === 'fill') {
      wc.focus()
      if (value) wc.insertText(value)
      else wc.delete()
      await sleep(50)
    } else if (action === 'press') {
      wc.focus()
      wc.sendInputEvent({ type: 'keyDown', keyCode: 'Enter' })
      wc.sendInputEvent({ type: 'char', keyCode: '\r' })
      wc.sendInputEvent({ type: 'keyUp', keyCode: 'Enter' })
    }
    await sleep(150)
  }

  private async capture(tab: Tab): Promise<Buffer | null> {
    try {
      const img = await tab.wc.capturePage()
      if (img.isEmpty()) return null
      return img.toJPEG(65)
    } catch {
      return null
    }
  }

  /** 读取用户授权时所在的标签页（不是 Agent 之后打开的标签）。 */
  async readCurrent(offset: number): Promise<any> {
    const id = this.currentTabId
    const tab = id === null ? undefined : this.tabs.tabs.find(t => t.id === id)
    if (!tab || tab.blank || tab.wc.isDestroyed()) throw new Error('当前没有打开的网页')
    if (!this.pageCache.has(tab.id)) {
      const html: string = await this.run(tab, 'document.documentElement ? document.documentElement.outerHTML.slice(0, 2000000) : ""')
      const url = tab.wc.getURL()
      this.pageCache.set(tab.id, { ...extractPage(html, url), url })
    }
    const page = this.pageCache.get(tab.id)
    return { ...page, text: page.text.slice(offset, offset + 6000), length: page.text.length, offset }
  }
}
