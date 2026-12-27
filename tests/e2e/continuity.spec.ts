import { test, expect } from '@playwright/test'
import fs from 'node:fs'
import { MockModel, startSite, tempDir, launch, navigate, inTab, call, say, sendChat, waitIdle } from './helpers'

test('重启保留持久 Cookie，助手可切回本轮标签，停止后能继续新请求', async () => {
  const model = await new MockModel().start()
  const site = await startSite()
  const dir = tempDir()
  let { app, win } = await launch(dir, model, site.port)
  try {
    await navigate(win, site.url('/page1.html'))
    await expect(win.locator('.tab.active .t')).toHaveText('第一页')
    await inTab(app, 'page1.html', 'document.cookie="qa=active; Max-Age=3600; Path=/"')
    await win.waitForTimeout(600)
    await app.close()
    ;({ app, win } = await launch(dir, model, site.port))
    await expect(win.locator('.tab.active .t')).toHaveText('第一页')
    expect(await inTab(app, 'page1.html', 'document.cookie')).toContain('qa=active')
    const id = Number(await win.locator('.tab.active').getAttribute('data-id'))
    await win.click('#controlPage')
    model.script(
      call('browser', {action:'observe',ref:0,value:''}),
      call('browser', {action:'new',ref:0,value:site.url('/page2.html')}),
      call('browser', {action:'switch',ref:id,value:''}),
      say('完成切换')
    )
    await sendChat(win,'打开第二页再切回第一页')
    await waitIdle(win)
    await expect(win.locator('.tab')).toHaveCount(2)
    await expect(win.locator('.tab.active .t')).toHaveText('第一页')
    expect(model.lastToolResult().title).toBe('第一页')
    model.script(async () => {
      await new Promise(resolve=>setTimeout(resolve,2000))
      return say('迟到的回答')
    })
    await sendChat(win,'中断测试')
    await expect.poll(()=>model.requests.some(r=>r.tools)).toBeTruthy()
    await win.click('#stopRun')
    await waitIdle(win)
    model.script(say('下一轮正常'))
    await sendChat(win,'继续')
    await waitIdle(win)
    await win.waitForTimeout(2200)
    await expect(win.locator('.answer').last()).toContainText('下一轮正常')
    await expect(win.locator('.answer').filter({hasText:'迟到的回答'})).toHaveCount(0)
  } finally {
    await app.close()
    model.stop()
    site.server.close()
    fs.rmSync(dir,{recursive:true,force:true})
  }
})

test('网络故障后重启，从原会话断点恢复并清除已完成任务',async()=>{
  const model = await new MockModel().start()
  const site = await startSite()
  const dir = tempDir()
  let {app,win} = await launch(dir,model,site.port)
  try {
    model.script(call('calculate',{expression:'319*7'}),async()=>{throw Error('模拟断网')})
    await sendChat(win,'核对七件商品合计金额')
    await expect(win.locator('.checkpoint')).toContainText('已保存 1 次')
    await app.close()
    ;({app,win}=await launch(dir,model,site.port))
    await win.locator('#sessions button',{hasText:'核对七件商品合计金额'}).click()
    await expect(win.locator('.checkpoint')).toBeVisible()
    model.script(say('金额已核对'))
    await win.locator('.checkpoint button').click()
    await expect(win.locator('.answer').last()).toHaveText('金额已核对')
    const request=JSON.stringify(model.requests.find(r=>r.tools).messages)
    expect(request).toContain('2233')
    expect(request).toContain('核对七件商品合计金额')
    await expect(win.locator('.checkpoint')).toHaveCount(0)
  } finally {
    await app.close()
    model.stop()
    site.server.close()
    fs.rmSync(dir,{recursive:true,force:true})
  }
})
