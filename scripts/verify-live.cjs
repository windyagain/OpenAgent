const fs = require('node:fs')
const path = require('node:path')
const {randomUUID} = require('node:crypto')
const assert = require('node:assert/strict')

async function main(){
  const app = await require('./test-desktop.cjs').launch()
  const {win} = app
  try{
    if(process.env.OPENAGENT_PREVIEW) await win.screenshot({path:process.env.OPENAGENT_PREVIEW})
    const api = async (sid, params) => {
      const r = await win.evaluate(x => window.openagent.invoke('api',x),{user:'小周',sid,...params})
      assert(r.ok,r.error)
      return r.data
    }
    const cases = [
      {name:'计算',question:'请用 calculate 计算 263 乘以 37。',result:/9731|9,731/},
      {name:'发现 MCP',question:'请使用 mcp_discover 实际发现本地 MCP 服务，给出它的工具名。',result:/search_documents/,tool:'mcp_discover'},
      {name:'资料检索',question:'请用 search_documents 检索两份资料。海棠项目的质保期限是多少？给出来源文件和行号。',result:/27|二十七/,tool:'search_documents',
       docs:{'海棠手册.md':'# 安装指南\n登录后打开设置。\n海棠项目设备的质保期限为27个月。','青竹手册.md':'青竹设备保修12个月。'}},
      {name:'表格统计',question:'使用表格工具计算 sales.csv 中销量的总和。',result:/47/,tool:'summarize_table',docs:{'sales.csv':'产品,销量\n键盘,17\n鼠标,30'}},
      {name:'并行审阅',question:'请调用 parallel_document_review，让两位审阅员分别核对甲.txt和乙.txt中的质保期限，汇总不一致之处。',result:/18/,tool:'parallel_document_review',
       docs:{'甲.txt':'产品保修期限18个月。','乙.txt':'产品保修期限24个月。'}},
      {name:'内置技能',question:'请实际加载 data-analysis 技能，然后简要说明它如何核对统计数据。',result:/数|表/,tool:'load_skill'}
    ]
    if (process.env.OPENAGENT_DOCKER_CHECK === '1') cases.push({
      name:'Docker 脚本导出', question:'请实际使用内置 table-export 的 run_skill 把 products.json 导出为 keyboard.csv，回读核对。', result:/keyboard\.csv/i,tool:'run_skill',
      docs:{'products.json':JSON.stringify([{商品:'键盘',价格:399},{商品:'鼠标',价格:99}])}
    })
    for (const item of cases.filter(c => !process.env.OPENAGENT_LIVE_CASE || c.tool===process.env.OPENAGENT_LIVE_CASE)){
      const sid=randomUUID()
      for(const [name,content] of Object.entries(item.docs||{})) await api(sid,{op:'upload',name,encoded:Buffer.from(content).toString('base64')})
      const answer=await api(sid,{op:'chat',enabled:false,text:item.question})
      const {events}=await api(sid,{op:'trace',turn:answer.turn})
      const calls=events.filter(e=>e.stage.startsWith('工具 ·')).map(e=>({tool:e.stage.slice(5).trim(),ok:!e.result?.error}))
      assert.match(answer.answer,item.result)
      if(item.tool) assert(calls.some(c=>c.tool===item.tool && c.ok),JSON.stringify(calls))
      if (item.tool==='run_skill') {
        const e=events.find(e=>e.stage==='工具 · run_skill' && e.result?.exit_code===0)
        assert(e && e.result.files.some(f=>f.name==='keyboard.csv'), '容器未生成目标文件')
        const output = path.join(app.data, 'workspace', '小周', sid, 'keyboard.csv')
        const rows = fs.readFileSync(output, 'utf8').replace(/^\uFEFF/, '').trim().split(/\r?\n/)
        assert.deepEqual(rows, ['商品,价格', '键盘,399', '鼠标,99'])
      }
      console.log(item.name, '通过',JSON.stringify(calls))
    }
  } finally {await app.close()}
}
main().catch(e=>{console.error(e);process.exitCode=1})
