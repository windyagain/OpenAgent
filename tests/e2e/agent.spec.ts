// 场景：Agent 循环（工具调用、错误回填、流程查看）、长期记忆与身份隔离、模拟花店确认/丢回执/查单、会话文件上传下载。
import { test, expect } from '@playwright/test'
import fs from 'node:fs'
import path from 'node:path'
import { MockModel, startSite, tempDir, launch, sendChat, waitIdle, call, say } from './helpers'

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
  model.memoryPlan = () => ({ needs_context: false, changes: [], recall: [], forget: [] })
  ctx = await launch(dir, model, site.port)
})
test.afterEach(async () => {
  await ctx.app.close()
  fs.rmSync(dir, { recursive: true, force: true })
})

test('工具调用循环：未知工具报错回填、计算结果回填，流程面板可查', async () => {
  const { win } = ctx
  model.script(
    { role: 'assistant', content: null, tool_calls: [
      { id: 'a', type: 'function', function: { name: 'missing', arguments: '{}' } },
      { id: 'b', type: 'function', function: { name: 'calculate', arguments: JSON.stringify({ expression: '6*7' }) } }] },
    p => {
      const tools = p.messages.filter((m: any) => m.role === 'tool')
      expect(tools.map((m: any) => m.tool_call_id)).toEqual(['a', 'b'])
      expect(tools[0].content).toContain('error')
      return say('答案是 **' + JSON.parse(tools[1].content).value + '**')
    }
  )
  await sendChat(win, '算一下六乘七')
  await waitIdle(win)
  await expect(win.locator('.answer').last()).toHaveText('答案是 42')
  await expect(win.locator('#sessions button')).toHaveCount(1)
  await expect(win.locator('#title')).toHaveText('算一下六乘七')
  await win.locator('.traceBtn').last().click()
  await expect(win.locator('#drawer summary', { hasText: '工具 · calculate' })).toBeVisible()
  await expect(win.locator('#drawer .toolError')).toContainText('工具不可用')
  await expect(win.locator('#drawer summary', { hasText: '42 tokens' }).first()).toBeVisible()
})

test('长期记忆：写入、召回、手动增改删、换身份隔离、关闭记忆不检索', async () => {
  const { win } = ctx
  model.memoryPlan = p => {
    const inp = JSON.parse(p.messages[1].content)
    if (inp.本轮.includes('地铁')) return { needs_context: false, recall: [], forget: [], changes: [
      { category: '住宿', attribute: '位置', scope: '全局', subject: '本人', duration: '长期', value: '地铁旁', source: '一般住地铁旁', replace: 0 },
      { category: '住宿', attribute: '位置', scope: '全局', subject: '他人', duration: '长期', value: '江边', source: '同事喜欢江边', replace: 0 }] }
    return { needs_context: true, recall: inp.已有记录.map((r: any) => r.id), forget: [], changes: [] }
  }
  model.script(say('好的，记住了。'), p => {
    const ref = p.messages.at(-1).content
    expect(ref).toContain('住宿 · 位置 · 全局 · 地铁旁')
    return say('按你的偏好，选地铁旁的酒店。')
  })
  await sendChat(win, '我出差一般住地铁旁，同事喜欢江边')
  await waitIdle(win)
  await expect(win.locator('.tools .saved')).toHaveText('已保存 1 条记忆')
  await expect(win.locator('#count')).toHaveText('1')
  await sendChat(win, '下周去杭州，酒店怎么选？')
  await waitIdle(win)
  await expect(win.locator('.answer').last()).toContainText('地铁旁')

  // 手动管理
  await win.click('#topMem')
  await win.click('#addMemory')
  await win.fill('#memoryInput', '我对花粉过敏')
  await win.click('#saveMemory')
  await expect(win.locator('#drawer article.memory')).toHaveCount(2)
  const first = win.locator('#drawer article.memory').first()
  await first.locator('.edit').click()
  await first.locator('input').fill('我对百合花粉过敏')
  await first.locator('.save').click()
  await expect(win.locator('#drawer article.memory b').first()).toHaveText('我对百合花粉过敏')
  await win.locator('#drawer article.memory').first().locator('.remove').click()
  await win.click('#confirmDelete')
  await expect(win.locator('#drawer article.memory')).toHaveCount(1)
  await win.click('#dismiss')

  // 换身份：看不到小林的记忆和会话
  await win.selectOption('#who', '小周')
  await expect(win.locator('#count')).toHaveText('0')
  await expect(win.locator('#sessions button')).toHaveCount(0)
  await win.selectOption('#who', '小林')
  await expect(win.locator('#count')).toHaveText('1')

  // 关闭记忆：不调用向量接口，也不提供 recall_memory
  const before = model.embedCalls
  await win.click('#toggle')
  await expect(win.locator('#toggle')).toHaveText('记忆已关')
  model.script(say('不使用记忆的回答'))
  await sendChat(win, '随便聊聊')
  await waitIdle(win)
  expect(model.embedCalls).toBe(before)
  expect(model.toolNames()).not.toContain('recall_memory')
})

test('模拟花店：报价不下单，确认并丢回执，查单，同编号重试不重复下单', async () => {
  const { win } = ctx
  const d = new Date(Date.now() + 2 * 86400_000)
  const day = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
  model.script(
    call('flower_search', { keyword: '向日葵' }),
    p => {
      const items = JSON.parse(p.messages.at(-1).content).items
      expect(items.map((i: any) => i.item_id)).toEqual(['SF-L', 'SF-S'])
      return call('flower_quote', { item_id: 'SF-S', address: '上海市徐汇区漕溪北路 1 号', deadline: day + ' 15:00' })
    },
    p => {
      const q = JSON.parse(p.messages.at(-1).content)
      expect(q.total).toBe(178)
      return say(`小束加配送共 ${q.total} 元，请在下方确认下单。`)
    }
  )
  expect(model.toolNames()).toEqual([])
  await sendChat(win, '帮我订一束向日葵，含运费两百以内')
  await waitIdle(win)
  expect(model.toolNames()).not.toContain('flower_order')
  const card = win.locator('.quote')
  await expect(card).toContainText('合计 178 元')
  await card.locator('.lookup').click()
  await expect(card.locator('.result')).toHaveText('查无此单，可安全重试')
  await card.locator('.lost').click()
  await expect(card.locator('.result')).toHaveText('回执丢失，请查单')
  await card.locator('.lookup').click()
  await expect(card.locator('.result')).toHaveText('查到订单 · 订单号 1（共 1 单）')
  await card.locator('.confirm').click()
  await expect(card.locator('.result')).toHaveText('模拟下单成功 · 订单号 1')
  await card.locator('.lookup').click()
  await expect(card.locator('.result')).toContainText('共 1 单')
})

test('会话文件：上传、模型写文件经意图核对、下载另存', async () => {
  const { app, win } = ctx
  const src = path.join(dir, 'sales.csv')
  fs.writeFileSync(src, 'id,金额\nA,3.5\nB,4\n')
  await win.click('#capabilities')
  await win.setInputFiles('#upload', src)
  await expect(win.locator('#info')).toContainText('已上传「sales.csv」')
  model.script(
    call('summarize_table', { name: 'sales.csv' }),
    p => {
      const r = JSON.parse(p.messages.at(-1).content)
      expect(r.columns['金额'].total).toBe('7.5')
      return call('write_file', { name: 'report.md', content: '# 合计\n\n7.5' })
    },
    p => {
      expect(JSON.parse(p.messages.at(-1).content).verified).toBe(true)
      return say('已生成 report.md')
    }
  )
  await sendChat(win, '统计 sales.csv 并保存为 report.md')
  await waitIdle(win)
  const btn = win.locator('.artifact', { hasText: 'report.md' })
  await expect(btn).toBeVisible()
  const out = path.join(dir, 'saved-report.md')
  await app.evaluate(({ dialog }, out) => {
    dialog.showSaveDialog = (async () => ({ canceled: false, filePath: out })) as any
  }, out)
  await btn.click()
  await expect(win.locator('#info')).toContainText('已保存到')
  expect(fs.readFileSync(out, 'utf8')).toBe('# 合计\n\n7.5')
  // 文件落在隔离数据目录的会话工作区
  const ws = path.join(dir, 'workspace', '小林')
  const sid = fs.readdirSync(ws)[0]
  expect(fs.readdirSync(path.join(ws, sid)).sort()).toEqual(['report.md', 'sales.csv'])
})
