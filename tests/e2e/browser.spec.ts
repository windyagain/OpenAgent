// 场景：多标签浏览、地址栏、前进后退、历史、标签与界面状态持久化、数据目录隔离。
import { test, expect } from '@playwright/test'
import fs from 'node:fs'
import { MockModel, startSite, tempDir, launch, navigate, tabUrls } from './helpers'

let model: MockModel
let site: Awaited<ReturnType<typeof startSite>>
test.beforeAll(async () => {
  model = await new MockModel().start()
  site = await startSite()
})
test.afterAll(() => {
  model.stop()
  site.server.close()
})

test('启动使用隔离数据目录，界面与浏览器面板就绪', async () => {
  const dir = tempDir()
  const { app, win } = await launch(dir, model, site.port)
  try {
    const userData = await app.evaluate(({ app }) => app.getPath('userData'))
    expect(fs.realpathSync(userData)).toBe(fs.realpathSync(dir))
    await expect(win.locator('h1')).toHaveText('今天，想做点什么？')
    await expect(win.locator('.tab')).toHaveCount(1)
    await expect(win.locator('#browser')).toBeHidden()
    await win.click('#toggleBrowser')
    await expect(win.locator('.newtab')).toBeVisible()
    await win.click('#settings')
    await expect(win.locator('#dataDir')).toContainText('openagent-e2e-')
    await win.click('#dismiss')
    expect(fs.existsSync(dir + '/openagent.sqlite')).toBe(true)
  } finally {
    await app.close()
    fs.rmSync(dir, { recursive: true, force: true })
  }
})

test('多标签：地址栏导航、前进后退、新建切换关闭', async () => {
  const dir = tempDir()
  const { app, win } = await launch(dir, model, site.port)
  try {
    await navigate(win, site.url('/page1.html'))
    await expect(win.locator('.tab.active .t')).toHaveText('第一页')
    await navigate(win, site.url('/page2.html'))
    await expect(win.locator('.tab.active .t')).toHaveText('第二页')
    await expect(win.locator('#back')).toBeEnabled()
    await win.click('#back')
    await expect(win.locator('.tab.active .t')).toHaveText('第一页')
    await expect(win.locator('#address')).toHaveValue(site.url('/page1.html'))
    await win.click('#forward')
    await expect(win.locator('.tab.active .t')).toHaveText('第二页')

    await win.click('#newTab')
    await expect(win.locator('.tab')).toHaveCount(2)
    await expect(win.locator('.newtab')).toBeVisible()
    await win.fill('#newtabInput', site.url('/form.html'))
    await win.press('#newtabInput', 'Enter')
    await expect(win.locator('.tab.active .t')).toHaveText('花店搜索')

    await win.locator('.tab').first().dispatchEvent('mousedown')
    await expect(win.locator('.tab.active .t')).toHaveText('第二页')
    await win.locator('.tab').nth(1).locator('.closeTab').click()
    await expect(win.locator('.tab')).toHaveCount(1)
    expect((await tabUrls(app)).some(u => u.includes('form.html'))).toBe(false)

    // 非网址输入走搜索；不支持的协议给出提示
    await navigate(win, 'file:///etc/hosts')
    await expect(win.locator('#tabError')).toContainText('不支持该协议')
  } finally {
    await app.close()
    fs.rmSync(dir, { recursive: true, force: true })
  }
})

test('历史记录可搜索、删除，标签页与收起状态重启后恢复', async () => {
  const dir = tempDir()
  let { app, win } = await launch(dir, model, site.port)
  try {
    await navigate(win, site.url('/page1.html'))
    await expect(win.locator('.tab.active .t')).toHaveText('第一页')
    await win.click('#newTab')
    await navigate(win, site.url('/page2.html'))
    await expect(win.locator('.tab.active .t')).toHaveText('第二页')

    await win.click('#browserHistory')
    await expect(win.locator('#historyList .hist')).toHaveCount(2)
    await win.fill('#historySearch', '第一')
    await expect(win.locator('#historyList .hist')).toHaveCount(1)
    await win.click('#dismiss')

    // 收起侧栏与浏览器
    await win.click('#closeSide')
    await expect(win.locator('body')).toHaveClass(/collapsed/)
    await win.click('#collapseBrowser')
    await expect(win.locator('body')).toHaveClass(/browser-collapsed/)
    await win.click('#toggleBrowser')
    await expect(win.locator('body')).not.toHaveClass(/browser-collapsed/)
    await win.waitForTimeout(800) // 等待设置防抖写盘
    await app.close()

    ;({ app, win } = await launch(dir, model, site.port))
    await expect(win.locator('#browser')).toBeHidden()
    await win.click('#toggleBrowser')
    await expect(win.locator('.tab')).toHaveCount(2)
    await expect(win.locator('.tab.active .t')).toHaveText('第二页')
    await expect(win.locator('body')).toHaveClass(/collapsed/)
    await win.click('#side')
    await expect(win.locator('body')).not.toHaveClass(/(^| )collapsed/)

    await win.click('#historyBtn')
    await expect(win.locator('#historyList .hist')).toHaveCount(2)
    await win.locator('#historyList .removeHist').first().click()
    await expect(win.locator('#historyList .hist')).toHaveCount(1)
    win.once('dialog', d => d.accept())
    await win.click('#clearHistory')
    await expect(win.locator('#historyList .hist')).toHaveCount(0)
  } finally {
    await app.close()
    fs.rmSync(dir, { recursive: true, force: true })
  }
})
