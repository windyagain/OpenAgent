const assert = require('node:assert/strict')

async function main() {
  const desktop = await require('./test-desktop.cjs').launch()
  try {
    await desktop.win.click('#toggleBrowser')
    await desktop.win.getByRole('button',{name:'Python 课程助手'}).click()
    const page = await desktop.pageWhere(p => p.url().startsWith('http://127.0.0.1:'))
    await page.waitForSelector('textarea')
    const post = (params) => page.evaluate(async args => {
      const response = await fetch('/api',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({op:'state',user:'小周',sid:'qa',...args})})
      const json = await response.json()
      if (!response.ok) throw Error(JSON.stringify(json))
      return json
    },params)
    const state = await post({})
    assert(Object.keys(state.tools).length >= 8)
    assert(state.skills.includes('data-analysis'))
    await post({op:'add',value:'验收记忆：偏好轻量键盘'})
    const after = await post({})
    assert(JSON.stringify(after.memories).includes('轻量键盘'))
    assert(!(JSON.stringify((await post({user:'小林'})).memories).includes('轻量键盘')))
    await post({op:'upload',name:'price.csv',content:'商品,价格\n键盘,399'})
    const file = await post({op:'download',name:'price.csv'})
    assert.equal(Buffer.from(file.encoded,'base64').toString(),'商品,价格\n键盘,399')
    if (process.env.OPENAGENT_LIVE_CHECK === '1') {
      assert(state.ready)
      const result = await post({op:'chat',job:require('node:crypto').randomUUID(),mode:'readonly',enabled:false,text:'用工具读取 price.csv，告诉我键盘的价格。'})
      assert(result.answer.includes('399'),result.answer)
      console.log('真实模型读表通过')
    }
    console.log('课程助手窗口、工具目录、身份隔离、记忆、文件往返通过')
    await desktop.win.getByRole('button',{name:'17 集交互实验室'}).click()
    const lab = await desktop.pageWhere(p => p.url().includes('/course-lab/index.html'))
    await lab.waitForFunction(()=>document.body.innerText.trim().length>100)
    console.log('课程实验室窗口通过')
  } finally { await desktop.close() }
}
main().catch(error=>{console.error(error);process.exitCode=1})
