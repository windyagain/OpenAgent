// 场景：Agent 受控浏览（打开、观察、填写、点击、截图）、阻止有副作用请求、暂停/继续、接管、停止、读取当前页授权。
import { test, expect } from '@playwright/test'
import fs from 'node:fs'
import { MockModel, startSite, tempDir, launch, sendChat, waitIdle, call, say, navigate, inTab } from './helpers'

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

function gate() {
  let open!: () => void
  const p = new Promise<void>(r => (open = r))
  return { open, wait: p }
}
const lastTool = (p: any) => JSON.parse([...p.messages].reverse().find((m: any) => m.role === 'tool').content)

test('Agent 在独立标签页填写并提交 GET 表单，有截图，历史不记录 Agent 页面', async () => {
  const { app, win } = ctx
  model.script(
    call('browser', { action: 'open', ref: 0, value: site.url('/form.html') }),
    p => {
      const r = lastTool(p)
      expect(r.controls.map((c: any) => [c.id, c.role, c.label])).toEqual([[1, 'textbox', '关键词'], [2, 'button', '搜索']])
      return call('browser', { action: 'fill', ref: 1, value: '向日葵' })
    },
    p => {
      expect(lastTool(p).controls[0].value).toBe('向日葵')
      return call('browser', { action: 'click', ref: 2, value: '' })
    },
    p => {
      const r = lastTool(p)
      expect(r.text).toContain('结果：向日葵')
      expect(r.snapshot).toBe(3)
      return say('已搜索向日葵')
    }
  )
  await sendChat(win, '打开花店页面搜索向日葵')
  await waitIdle(win)
  await expect(win.locator('.answer').last()).toHaveText('已搜索向日葵')
  await expect(win.locator('.tab', { hasText: '搜索结果' })).toHaveClass(/active/)
  await expect(win.locator('.tab.active .badge')).toHaveText('Agent')
  // Agent 标签页使用独立的临时会话
  const partitions = await app.evaluate(({ webContents }) => webContents.getAllWebContents().filter(w => w.getURL().includes('result.html')).map(w => w.session.isPersistent()))
  expect(partitions).toEqual([false])
  await win.locator('.traceBtn').last().click()
  await win.locator('#drawer details.shot summary').first().click()
  await expect(win.locator('#drawer img.snapshot')).toBeVisible()
  await win.click('#dismiss')
  await win.click('#browserHistory')
  await expect(win.locator('#historyList .hist')).toHaveCount(0)
})

test('Agent 受控时阻止 POST 提交，用户标签页不受此限', async () => {
  const { app, win } = ctx
  model.script(
    call('browser', { action: 'open', ref: 0, value: site.url('/post.html') }),
    () => call('browser', { action: 'click', ref: 2, value: '' }),
    p => {
      expect(lastTool(p).blocked).toContain('已阻止 Agent 发出 POST 请求')
      return say('提交被拦截')
    }
  )
  await sendChat(win, '帮我提交订单')
  await waitIdle(win)
  expect(site.stats.posts).toBe(0)
  // 打开 http 非白名单地址：Agent 只能打开公开 HTTPS
  model.script(call('browser', { action: 'open', ref: 0, value: 'http://example.com/' }), p => say(lastTool(p).error))
  await sendChat(win, '打开 example')
  await waitIdle(win)
  await expect(win.locator('.answer').last()).toHaveText('仅可打开公开 HTTPS 页面')
  // 用户自己的标签页可以正常提交
  await win.click('#newTab')
  await navigate(win, site.url('/post.html'))
  await expect(win.locator('.tab.active .t')).toHaveText('提交订单')
  await inTab(app, 'post.html', `document.querySelector('form').submit(); true`)
  await expect(win.locator('.tab.active .t')).toHaveText('已提交')
  expect(site.stats.posts).toBe(1)
})

test('暂停后用户可操作页面，继续时旧控件编号失效需重新观察', async () => {
  const { app, win } = ctx
  const g = gate()
  model.script(
    call('browser', { action: 'open', ref: 0, value: site.url('/form.html') }),
    async () => {
      await g.wait
      return call('browser', { action: 'click', ref: 2, value: '' })
    },
    p => {
      expect(lastTool(p).error).toMatch(/控件编号已失效|请重新 observe/)
      return call('browser', { action: 'observe', ref: 0, value: '' })
    },
    p => {
      expect(lastTool(p).controls[0].value).toBe('用户手填')
      return say('看到你填写的内容了')
    }
  )
  await sendChat(win, '打开表单')
  await expect(win.locator('#agentBar')).toContainText('Agent 正在操作浏览器')
  // 等打开完成、第二次模型请求发出后再暂停，确保 Agent 手里的控件编号来自暂停前
  await expect.poll(() => model.requests.filter(r => r.tools).length).toBe(2)
  await win.click('#pauseRun')
  await expect(win.locator('#agentBar')).toContainText('已暂停')
  await expect(win.locator('.tab.active .badge')).toHaveText('Agent')
  g.open()
  // 暂停期间：用户直接修改页面，Agent 不会继续
  await inTab(app, 'form.html', `document.querySelector('input').value='用户手填'; true`)
  await win.waitForTimeout(400)
  await expect(win.locator('.waiting')).toBeVisible()
  await win.click('#resumeRun')
  await waitIdle(win)
  await expect(win.locator('.answer').last()).toHaveText('看到你填写的内容了')
})

test('接管后 Agent 不能再操作浏览器，并如实说明', async () => {
  const { win } = ctx
  const g = gate()
  model.script(
    call('browser', { action: 'open', ref: 0, value: site.url('/page1.html') }),
    async () => {
      await g.wait
      return call('browser', { action: 'click', ref: 1, value: '' })
    },
    p => say('浏览器已交给你：' + lastTool(p).error)
  )
  await sendChat(win, '打开第一页再点下一页')
  await expect(win.locator('#agentBar')).toBeVisible()
  await win.click('#takeover')
  await expect(win.locator('#agentBar')).toContainText('你已接管浏览器')
  await expect(win.locator('.tab.active .badge')).toHaveText('Agent')
  g.open()
  await waitIdle(win)
  await expect(win.locator('.answer').last()).toContainText('用户已接管浏览器')
  await expect(win.locator('.tab.active .t')).toHaveText('第一页')
})

test('停止正在执行的任务，保留已执行步骤', async () => {
  const { win } = ctx
  const g = gate()
  model.script(
    call('calculate', { expression: '1+1' }),
    async () => {
      await g.wait
      return say('不应出现')
    }
  )
  await sendChat(win, '慢慢算')
  await expect(win.locator('#stopRun')).toBeVisible()
  await win.waitForTimeout(300)
  await win.click('#stopRun')
  await waitIdle(win)
  g.open()
  await expect(win.locator('.answer').last()).toContainText('已按你的要求停止')
  await win.locator('.traceBtn').last().click()
  await expect(win.locator('#drawer summary', { hasText: '工具 · calculate' })).toBeVisible()
  await expect(win.locator('#drawer summary', { hasText: '用户停止' })).toBeVisible()
})

test('读取当前页需要逐轮授权', async () => {
  const { win } = ctx
  await expect(win.locator('#attachPage')).toBeDisabled()
  await navigate(win, site.url('/article.html'))
  await expect(win.locator('.tab.active .t')).toHaveText('测试文章')
  // 未授权：不提供工具，参考数据里也没有当前页
  model.script(p => {
    expect(p.messages.at(-1).content).not.toContain('测试文章')
    return say('未读取')
  })
  await sendChat(win, '这篇文章讲了什么')
  await waitIdle(win)
  expect(model.toolNames()).not.toContain('read_current_page')
  // 授权本轮
  await win.click('#attachPage')
  await expect(win.locator('#attachPage')).toHaveAttribute('aria-pressed', 'true')
  model.script(
    p => {
      expect(p.messages.at(-1).content).toContain('测试文章')
      return call('read_current_page', { offset: 0 })
    },
    p => {
      const r = lastTool(p)
      expect(r.url).toBe(site.url('/article.html'))
      expect(r.text).toContain('SENTINEL-ARTICLE-42')
      return say('文章讲向日葵的花语')
    }
  )
  await sendChat(win, '这篇文章讲了什么')
  await waitIdle(win)
  expect(model.toolNames()).toContain('read_current_page')
  await expect(win.locator('.answer').last()).toHaveText('文章讲向日葵的花语')
  // 授权只对一轮有效
  await expect(win.locator('#attachPage')).toHaveAttribute('aria-pressed', 'false')
})
