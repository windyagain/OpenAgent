// 场景：网页与本机能力隔离。权限拒绝、无应用接口、阻止本机/局域网、阻止 file: 与外部协议、弹窗改为标签页。
import { test, expect } from '@playwright/test'
import fs from 'node:fs'
import { MockModel, startSite, tempDir, launch, navigate, inTab, tabUrls } from './helpers'

let model: MockModel
let site: Awaited<ReturnType<typeof startSite>>
let dir: string
let ctx: Awaited<ReturnType<typeof launch>>
test.beforeAll(async () => {
  model = await new MockModel().start()
  site = await startSite()
})
test.afterAll(() => {
  model.stop()
  site.server.close()
})
test.beforeEach(async () => {
  dir = tempDir()
  ctx = await launch(dir, model, site.port)
})
test.afterEach(async () => {
  await ctx.app.close()
  fs.rmSync(dir, { recursive: true, force: true })
})

test('网页拿不到应用接口与 Node 能力，进程处于沙箱', async () => {
  const { app, win } = ctx
  await navigate(win, site.url('/probe.html'))
  await expect(win.locator('.tab.active .t')).toHaveText('undefined,undefined,undefined')
  const prefs = await app.evaluate(({ webContents }) => {
    const wc = webContents.getAllWebContents().find(w => w.getURL().includes('probe.html'))!
    const p = (wc as typeof wc & { getLastWebPreferences(): Electron.WebPreferences }).getLastWebPreferences()
    return { sandbox: p.sandbox, contextIsolation: p.contextIsolation, nodeIntegration: p.nodeIntegration, preload: p.preload ?? null, partition: wc.session.storagePath?.includes('openagent-web') }
  })
  expect(prefs).toEqual({ sandbox: true, contextIsolation: true, nodeIntegration: false, preload: null, partition: true })
})

test('定位与通知权限被拒绝并提示', async () => {
  const { win } = ctx
  await navigate(win, site.url('/perm.html'))
  await expect(win.locator('.tab.active .t')).toHaveText('geo:denied notif:denied')
  await expect(win.locator('#notice')).toContainText('权限请求')
})

test('阻止访问未授权的本机端口与局域网地址', async () => {
  const { win } = ctx
  // 模拟模型服务同在 127.0.0.1，但不在白名单：网页不能触达本机其他服务
  await navigate(win, `http://127.0.0.1:${model.port}/v1/embeddings`)
  await expect(win.locator('#tabError')).toContainText('已阻止访问本机或局域网地址')
  await navigate(win, 'http://192.168.1.1/')
  await expect(win.locator('#tabError')).toContainText('已阻止访问本机或局域网地址')
  // 页面内脚本对本机服务的请求同样被拦截
  await navigate(win, site.url('/page1.html'))
  await expect(win.locator('.tab.active .t')).toHaveText('第一页')
  const r = await inTab<string>(ctx.app, 'page1.html', `fetch('http://127.0.0.1:${model.port}/v1/embeddings').then(()=>'reached',()=>'blocked')`)
  expect(r).toBe('blocked')
})

test('新窗口在内置标签打开，file: 链接被阻止', async () => {
  const { app, win } = ctx
  await navigate(win, site.url('/popup.html'))
  await expect(win.locator('.tab.active .t')).toHaveText('弹窗页')
  await inTab(app, 'popup.html', `document.getElementById('pop').click(); true`)
  await expect(win.locator('.tab')).toHaveCount(2)
  await expect(win.locator('.tab.active .t')).toHaveText('第二页')
  expect(await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().length)).toBe(1)

  await win.locator('.tab').first().dispatchEvent('mousedown')
  await inTab(app, 'popup.html', `document.getElementById('file').click(); true`)
  await win.waitForTimeout(500)
  // Chromium 本身禁止网页跳转 file:，主进程 will-navigate 再兜底；页面保持原地
  expect((await tabUrls(app)).some(u => u.startsWith('file:///etc'))).toBe(false)
  await expect(win.locator('.tab.active .t')).toHaveText('弹窗页')
})

test('应用界面不可被导航离开，链接改在内置浏览器打开', async () => {
  const { app, win } = ctx
  await win.evaluate(u => { window.open(u, '_blank') }, site.url('/page2.html'))
  await expect(win.locator('.tab.active .t')).toHaveText('第二页')
  expect(await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().length)).toBe(1)
  const before = await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].webContents.getURL())
  await win.evaluate(u => { location.href = u }, site.url('/page1.html')).catch(() => undefined)
  await new Promise(r => setTimeout(r, 800))
  expect(await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].webContents.getURL())).toBe(before)
})
