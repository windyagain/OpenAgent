// 端到端测试辅助：模拟百炼接口、本地测试网站、隔离数据目录启动 Electron。
// 不读取也不写入用户真实数据目录；启动环境里移除真实密钥。
import { _electron as electron, type ElectronApplication, type Page } from '@playwright/test'
import http from 'node:http'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import type { AddressInfo } from 'node:net'

export type Msg = Record<string, any>
export type Step = (payload: any) => Msg | Promise<Msg>

export const say = (content: string): Msg => ({ role: 'assistant', content })
let callSeq = 0
export const call = (name: string, args: Record<string, unknown>): Msg => ({
  role: 'assistant', content: null,
  tool_calls: [{ id: 'call_' + ++callSeq, type: 'function', function: { name, arguments: JSON.stringify(args) } }]
})

export class MockModel {
  steps: Step[] = []
  requests: any[] = []
  memoryPlan: (payload: any) => any = () => ({ needs_context: false, changes: [], recall: [], forget: [] })
  embedCalls = 0
  server!: http.Server
  port = 0

  async start() {
    this.server = http.createServer((req, res) => {
      let body = ''
      req.on('data', c => (body += c))
      req.on('end', async () => {
        const payload = body ? JSON.parse(body) : {}
        const reply = (obj: unknown, status = 200) => {
          res.writeHead(status, { 'Content-Type': 'application/json' })
          res.end(JSON.stringify(obj))
        }
        if (req.headers.authorization !== 'Bearer test-key') return reply({ error: 'bad key' }, 401)
        if (req.url === '/v1/embeddings') {
          this.embedCalls++
          return reply({ data: payload.input.map((t: string, index: number) => ({ index, embedding: vec(t) })) })
        }
        if (req.url !== '/v1/chat/completions') return reply({}, 404)
        this.requests.push(payload)
        const wrap = (message: Msg) => reply({ choices: [{ message }], usage: { total_tokens: 42 } })
        const sys = payload.messages?.[0]?.content || ''
        if (payload.response_format && sys.startsWith('你是记忆整理器')) return wrap({ role: 'assistant', content: JSON.stringify(this.memoryPlan(payload)) })
        if (payload.response_format) return wrap({ role: 'assistant', content: '{"save":true}' })
        const step = this.steps.shift()
        if (!step) return wrap(say('（模拟模型没有更多步骤）'))
        try {
          wrap(await step(payload))
        } catch (e) {
          console.error('[mock step failed]', (e as Error).message)
          reply({ error: 'step failed' }, 500)
        }
      })
    })
    await new Promise<void>(r => this.server.listen(0, '127.0.0.1', r))
    this.port = (this.server.address() as AddressInfo).port
    return this
  }
  script(...steps: (Step | Msg)[]) {
    this.steps = steps.map(s => (typeof s === 'function' ? s as Step : () => s))
    this.requests = []
  }
  /** 最近一次主循环请求里提供给模型的工具名。 */
  toolNames(i = -1): string[] {
    const main = this.requests.filter(r => r.tools)
    return (main.at(i)?.tools || []).map((t: any) => t.function.name)
  }
  lastToolResult(): any {
    const r = this.requests.filter(x => x.tools).at(-1)
    const m = [...r.messages].reverse().find((x: any) => x.role === 'tool')
    return m ? JSON.parse(m.content) : null
  }
  stop() {
    this.server.close()
  }
}

function vec(t: string): number[] {
  const v = new Array(8).fill(0.01)
  for (const ch of t) v[ch.codePointAt(0)! % 8] += 1
  return v
}

const PAGES: Record<string, string> = {
  '/login.html': '<title>京东-欢迎登录</title><p>登录测试</p>',
  '/page1.html': '<title>第一页</title><h1>第一页</h1><p>这是测试网站的第一页。</p><a id="next" href="/page2.html">去第二页</a>',
  '/page2.html': '<title>第二页</title><h1>第二页</h1><p>这是测试网站的第二页。</p>',
  '/form.html': '<title>花店搜索</title><h1>搜索花束</h1><form action="/result.html" method="get"><input name="q" aria-label="关键词"><button type="submit">搜索</button></form>',
  '/result.html': '<title>搜索结果</title><h1 id="r"></h1><script>document.getElementById("r").textContent="结果："+new URLSearchParams(location.search).get("q")</script>',
  '/post.html': '<title>提交订单</title><form action="/submitted.html" method="post"><input name="item" aria-label="商品" value="向日葵"><button type="submit">提交订单</button></form>',
  '/submitted.html': '<title>已提交</title><p>订单已提交</p>',
  '/popup.html': '<title>弹窗页</title><a id="pop" href="/page2.html" target="_blank">新窗口打开</a><a id="file" href="file:///etc/hosts">本机文件</a>',
  '/perm.html': `<title>权限页</title><script>
    const out={};const done=()=>{if(Object.keys(out).length===2)document.title='geo:'+out.geo+' notif:'+out.notif};
    navigator.geolocation.getCurrentPosition(()=>{out.geo='granted';done()},e=>{out.geo='denied';done()});
    Notification.requestPermission().then(p=>{out.notif=p;done()});</script>`,
  '/article.html': '<title>测试文章</title><main><article><h1>向日葵的花语</h1><p>' + '向日葵象征信念与光辉，常用于生日祝福。'.repeat(8) + '</p><p>SENTINEL-ARTICLE-42</p></article></main>',
  '/probe.html': '<title>探测页</title><script>document.title=[typeof window.openagent,typeof process,typeof require].join(",")</script>'
}

export async function startSite() {
  const stats = { posts: 0 }
  const server = http.createServer((req, res) => {
    const url = (req.url || '/').split('?')[0]
    if (req.method === 'POST') {
      stats.posts++
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' })
      return res.end('<title>已提交</title><p>POST 已送达</p>')
    }
    const html = PAGES[url]
    if (!html) {
      res.writeHead(404)
      return res.end('not found')
    }
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' })
    res.end('<!doctype html><meta charset="utf-8">' + html)
  })
  await new Promise<void>(r => server.listen(0, '127.0.0.1', r))
  const port = (server.address() as AddressInfo).port
  return { server, port, stats, url: (p: string) => `http://127.0.0.1:${port}${p}` }
}

export function tempDir(): string {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'openagent-e2e-'))
}

export async function launch(dataDir: string, model: MockModel, sitePort: number, env: Record<string, string> = {}): Promise<{ app: ElectronApplication; win: Page }> {
  const clean: Record<string, string> = {}
  for (const [k, v] of Object.entries(process.env)) {
    if (v !== undefined && !/^(DASHSCOPE|LANGFUSE|OPENAGENT)_/.test(k) && k !== 'ELECTRON_RUN_AS_NODE') clean[k] = v
  }
  const app = await electron.launch({
    args: [path.resolve('.')],
    env: {
      ...clean,
      OPENAGENT_TEST: '1',
      OPENAGENT_DATA_DIR: dataDir,
      OPENAGENT_API_BASE: `http://127.0.0.1:${model.port}/v1`,
      OPENAGENT_ALLOW_HOSTS: `127.0.0.1:${sitePort}`,
      DASHSCOPE_API_KEY: 'test-key',
      ...env
    }
  })
  // WebContentsView 标签页也会出现在 windows() 中，需挑出应用界面本身。
  const isUi = (p: Page) => p.url().includes('/dist/renderer/index.html')
  let win = app.windows().find(isUi)
  const deadline = Date.now() + 20_000
  while (!win && Date.now() < deadline) {
    await new Promise(r => setTimeout(r, 100))
    win = app.windows().find(isUi)
  }
  if (!win) throw new Error('未找到应用界面窗口')
  await win.waitForSelector('#text')
  await win.waitForFunction(() => document.querySelectorAll('.tab').length > 0)
  return { app, win }
}

/** 在主进程里找到 URL 匹配的网页并执行脚本（网页不是 Playwright Page，需经主进程访问）。 */
export async function inTab<T>(app: ElectronApplication, urlPart: string, code: string): Promise<T> {
  return app.evaluate(async ({ webContents }, { urlPart, code }) => {
    const wc = webContents.getAllWebContents().find(w => w.getURL().includes(urlPart))
    if (!wc) throw new Error('no tab ' + urlPart)
    return wc.executeJavaScript(code)
  }, { urlPart, code }) as Promise<T>
}

export async function tabUrls(app: ElectronApplication): Promise<string[]> {
  return app.evaluate(({ webContents }) => webContents.getAllWebContents().map(w => w.getURL()))
}

export async function navigate(win: Page, input: string) {
  if (!await win.locator('#browser').isVisible()) await win.click('#toggleBrowser')
  await win.click('#address')
  await win.fill('#address', input)
  await win.press('#address', 'Enter')
}

export async function sendChat(win: Page, text: string) {
  await win.fill('#text', text)
  await win.click('#send')
}

export async function waitIdle(win: Page) {
  await win.waitForFunction(() => !document.querySelector('.waiting'), null, { timeout: 30_000 })
}
