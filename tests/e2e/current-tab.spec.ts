import { test, expect } from '@playwright/test'
import fs from 'node:fs'
import { MockModel, startSite, tempDir, launch, navigate, call, say } from './helpers'

test('授权操作当前页后，助手在原标签点击链接；用户可以切换纯浏览视图', async () => {
  const model = await new MockModel().start()
  const site = await startSite()
  const dir = tempDir()
  const { app, win } = await launch(dir, model, site.port)
  try {
    await navigate(win, site.url('/page1.html'))
    await expect(win.locator('.tab.active .t')).toHaveText('第一页')
    const id = await win.locator('.tab.active').getAttribute('data-id')
    await win.click('#toggleAgent')
    await expect(win.locator('main')).toBeHidden()
    await win.click('#toggleAgent')
    await win.click('#controlPage')
    model.script(
      call('browser', { action: 'observe', ref: 0, value: '' }),
      call('browser', { action: 'click', ref: 1, value: '' }),
      say('已打开第二页')
    )
    await win.fill('#text','点击当前页面中的去第二页')
    await win.click('#send')
    await expect(win.locator('.answer')).toContainText('已打开第二页')
    await expect(win.locator('.tab.active .t')).toHaveText('第二页')
    await expect(win.locator('.tab')).toHaveCount(1)
    await expect(win.locator('.tab.active')).toHaveAttribute('data-id',id!)
  } finally {
    await app.close()
    model.stop()
    site.server.close()
    fs.rmSync(dir,{recursive:true,force:true})
  }
})

test('浏览器在右侧，遇登录页暂停，授权后重新观察原页', async () => {
  const model = await new MockModel().start()
  const site = await startSite()
  const dir = tempDir()
  const { app, win } = await launch(dir, model, site.port)
  try {
    await expect(win.locator('#browser')).toBeHidden()
    model.script(call('browser', {action:'open',ref:0,value:site.url('/login.html')}))
    await win.fill('#text','请查找静音键盘')
    await win.click('#send')
    await expect(win.locator('#resumeLogin')).toBeVisible()
    const chat = await win.locator('main').boundingBox()
    const browser = await win.locator('#browser').boundingBox()
    expect(browser!.x).toBeGreaterThanOrEqual(chat!.x + chat!.width)
    const id = await win.locator('.tab.active').getAttribute('data-id')
    await navigate(win,site.url('/article.html'))
    await expect(win.locator('.tab.active .t')).toHaveText('测试文章')
    model.script(say('继续完成'))
    await win.click('#resumeLogin')
    await expect(win.locator('.answer').last()).toHaveText('继续完成')
    const messages = JSON.stringify(model.requests.find(r=>r.tools).messages)
    expect(messages).toContain('SENTINEL-ARTICLE-42')
    expect(messages).toContain('静音键盘')
    await expect(win.locator('.tab.active')).toHaveAttribute('data-id',id!)
  } finally {
    await app.close()
    model.stop()
    site.server.close()
    fs.rmSync(dir,{recursive:true,force:true})
  }
})
