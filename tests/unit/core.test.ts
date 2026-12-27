// 纯逻辑单元测试：不启动 Electron，不联网，使用内存数据库与临时目录。
import { describe, it, expect, afterAll, vi } from 'vitest'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { openDb } from '../../src/main/db'
import * as memory from '../../src/main/memory'
import * as flower from '../../src/main/flower'
import * as skills from '../../src/main/skills'
import { calculate, summarizeTable } from '../../src/main/compute'
import { extractPage } from '../../src/main/pageExtract'
import { isGlobalIp, publicUrl, isLocalName } from '../../src/main/netpolicy'
import { toUrl } from '../../src/main/urlinput'
import { readPage } from '../../src/main/webReader'
import { invoke, pathFor, parseRss, type ToolCtx } from '../../src/main/tools'
import { runTurn } from '../../src/main/agent'

const embed = async (xs: string[]) => xs.map(() => [1, 2])
const made: string[] = []
const tmp = () => {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'openagent-unit-'))
  made.push(d)
  return d
}
afterAll(() => made.forEach(d => fs.rmSync(d, { recursive: true, force: true })))

describe('网页抽取与地址策略', () => {
  it('抽取正文、去噪、补全链接', () => {
    const r = extractPage('<title>Report</title><nav>noise</nav><main><p>资料正文</p><a href="/source">出处</a><script>noise()</script></main>', 'https://example.org/a')
    expect(r.title).toBe('Report')
    expect(r.text).toContain('资料正文')
    expect(r.text).not.toContain('noise')
    expect(r.links[0].url).toBe('https://example.org/source')
  })
  it('识别非公网地址', () => {
    for (const ip of ['127.0.0.1', '10.1.2.3', '192.168.0.1', '169.254.169.254', '::1', 'fe80::1', 'fc00::1', '::ffff:127.0.0.1', '100.64.0.1']) expect(isGlobalIp(ip)).toBe(false)
    for (const ip of ['8.8.8.8', '1.1.1.1', '2606:4700::1111']) expect(isGlobalIp(ip)).toBe(true)
    expect(isLocalName('router.local')).toBe(true)
    expect(publicUrl('http://localhost/x')).toBeNull()
    expect(publicUrl('/a#frag', 'https://Example.org/b')).toBe('https://example.org/a')
  })
  it('read_page 拒绝本机、内网与非 http 地址', async () => {
    for (const t of ['file:///etc/hosts', 'http://127.0.0.1', 'http://[::1]', 'http://169.254.169.254', 'https://example.com:8443/']) await expect(readPage(t)).rejects.toThrow()
  })
  it('地址栏输入归一化', () => {
    expect(toUrl('example.com')).toBe('https://example.com/')
    expect(toUrl('localhost:3000')).toBe('http://localhost:3000/')
    expect(toUrl('向日葵 花语')).toMatch(/^https:\/\/www\.bing\.com\/search\?q=/)
    expect(() => toUrl('file:///etc/hosts')).toThrow('不支持该协议')
    expect(() => toUrl('javascript:alert(1)')).toThrow()
  })
  it('解析 Bing RSS', () => {
    const r = parseRss('<rss><channel><item><title>A &amp; B</title><link>https://a.example/</link><description>摘要</description></item></channel></rss>')
    expect(r).toEqual([{ title: 'A & B', url: 'https://a.example/', snippet: '摘要' }])
  })
})

describe('计算与表格', () => {
  it('四则运算，拒绝其他语法', () => {
    expect(calculate('6*7')).toBe(42)
    expect(calculate('-(1.5+2)*2')).toBe(-7)
    for (const bad of ['2**3', 'process.exit()', '1/0', '']) expect(() => calculate(bad)).toThrow()
  })
  it('精确合计小数列', () => {
    const r = summarizeTable('\uFEFFid,金额,备注\nA,3.5,x\nB,4,"y,z"\n', false)
    expect(r.rows).toBe(2)
    expect(r.columns['金额']).toEqual({ count: 2, total: '7.5', min: '3.5', max: '4' })
    expect(r.columns['备注']).toBeUndefined()
    expect(summarizeTable('a\n0.1\n0.2\n', false).columns.a.total).toBe('0.3')
  })
})

describe('记忆', () => {
  it('只保存本人长期且有原话证据的事实，按身份隔离，删除需确认', async () => {
    const db = openDb(':memory:')
    const text = '我坐高铁喜欢靠窗并且选静音车厢'
    const manage = (changes: any[], extra: any = {}) =>
      memory.manage(db, 'a', text, [], async () => ({ content: JSON.stringify({ changes, ...extra }) }), [], embed)
    const base = { category: '交通', attribute: '座位', scope: '全局', value: '靠窗', source: '靠窗', subject: '本人', duration: '长期' }
    const alt = { ...base, attribute: '车厢', value: '静音车厢', source: '静音车厢' }
    expect((await manage([{ ...base, subject: '他人' }, { ...base, duration: '临时' }, { ...base, source: '不存在' }])).changes).toEqual([])
    expect((await manage([base, alt])).changes).toHaveLength(2)
    expect((await manage([base])).changes).toHaveLength(0)
    expect((await manage([], { needs_context: true, recall: [1, 2, 999] })).rows).toHaveLength(2)
    expect((await manage([], { needs_context: false, recall: [1, 2] })).rows).toHaveLength(0)
    expect(memory.deleteMem(db, 'b', 1)).toBe(0)
    expect((await manage([], { forget: [2] })).forget).toEqual([2])
    expect(memory.listMem(db, 'a')).toHaveLength(2)
    expect(memory.deleteMem(db, 'a', 2)).toBe(1)
    expect(memory.listMem(db, 'a')).toHaveLength(1)
  })
})

describe('模拟花店', () => {
  it('报价含配送、截止过早拒绝、确认按编号去重', () => {
    const db = openDb(':memory:')
    flower.initStock(db)
    const now = new Date(2026, 4, 9, 10, 0)
    expect(() => flower.quote(db, 'u', 's', 'SF-S', '上海市徐汇区某路', '2026-05-09 11:00', now)).toThrow('最早可送达 2026-05-09 13:30')
    expect(() => flower.quote(db, 'u', 's', 'LY-6', '上海市徐汇区某路', '2026-05-10 15:00', now)).toThrow('售罄')
    const q = flower.quote(db, 'u', 's', 'SF-S', '上海市徐汇区某路', '2026-05-10 15:00', now)
    expect(q.total).toBe(178)
    expect(() => flower.confirm(db, 'u', 'other', q.ref, false, now)).toThrow('请先在本会话获取报价')
    expect(flower.confirm(db, 'u', 's', q.ref, true, now)).toEqual({ ref: q.ref, status: '回执丢失，请查单' })
    expect(flower.lookup(db, 'u', q.ref).count).toBe(1)
    const again = flower.confirm(db, 'u', 's', q.ref, false, now) as any
    expect(again.id).toBe(1)
    expect(flower.lookup(db, 'other-user', q.ref).count).toBe(0)
    expect(flower.search(db, '向日葵').items.find(i => i.item_id === 'SF-S')!.stock).toBe(7)
  })
})

describe('工具与工作区', () => {
  const ctx = (): ToolCtx => ({
    db: openDb(':memory:'), user: '小林', sid: 'a', enabled: true, created: [], candidates: new Set(), pages: new Map(),
    workspace: path.join(tmp(), 'ws'), skillsRoot: path.resolve('resources/skills'), packagesRoot: tmp(), embed, attachPage: false, quotes: [], allowHost: () => false
  })
  it('严格校验参数，写文件同名另存、拒绝路径穿越', async () => {
    const c = ctx()
    await expect(invoke(c, 'calculate', {})).rejects.toThrow('参数应为')
    await expect(invoke(c, 'calculate', { expression: 1 })).rejects.toThrow('参数类型错误')
    await expect(invoke(c, 'nope', {})).rejects.toThrow('工具不可用')
    expect((await invoke(c, 'write_file', { name: 'data.csv', content: 'id,金额\nA,3.5\nB,4' })).verified).toBe(true)
    expect((await invoke(c, 'summarize_table', { name: 'data.csv' })).columns['金额'].total).toBe('7.5')
    expect((await invoke(c, 'write_file', { name: 'data.csv', content: 'new' })).name).not.toBe('data.csv')
    expect(() => pathFor(c.workspace, '../data.csv')).toThrow()
    await expect(invoke(c, 'read_current_page', { offset: 0 })).rejects.toThrow('未授权')
    expect(await invoke(c, 'load_skill', { name: 'research' })).toContain('公开资料调研')
  })
  it('技能安装需本轮搜索候选，锁定版本并按身份隔离', async () => {
    const db = openDb(':memory:')
    const sc = { db, user: '小林', candidates: new Set<string>(), skillsRoot: 'resources/skills' }
    const ident = 'owner/repo/notes'
    await expect(skills.install(sc, ident)).rejects.toThrow('find_skills')
    sc.candidates.add(ident)
    const tree = { sha: 'a'.repeat(40), tree: ['SKILL.md', 'examples/demo.md', 'run.py'].map(f => ({ path: 'skills/notes/' + f, mode: '100644' })) }
    const answers = [JSON.stringify(tree), '---\nname: notes\n---\ntext', 'example']
    const fake = async () => answers.shift()!
    expect((await skills.install(sc, ident, fake)).excluded).toEqual(['run.py'])
    expect((await skills.install(sc, ident, fake)).status).toBe('already_installed')
    expect(skills.getDocs(sc, 'notes')['examples/demo.md']).toBe('example')
    expect(() => skills.getDocs({ ...sc, user: '小周' }, 'notes')).toThrow()
  })
})

describe('Agent 循环', () => {
  const deps = (model: any) => ({
    model, embed, workspace: path.join(tmp(), 'ws'), skillsRoot: path.resolve('resources/skills'), packagesRoot: tmp(),
    allowHost: () => false, signal: new AbortController().signal
  })
  it('连续 100 轮、200 次不同工具调用后仍能汇总进度', async () => {
    const db = openDb(':memory:')
    let step = 0
    const model = async (p:any) => {
      if (!p.tools) return {choices:[{message:{content:'已核对'}}]}
      step++
      const tool_calls = [0,1].map(n => {
        const id = String(step*2+n)
        return {id,function:{name:'calculate',arguments:JSON.stringify({expression:id+'+2'})}}
      })
      return {choices:[{message:{role:'assistant',tool_calls}}]}
    }
    const result = await runTurn(db,'a','s','核对',false,deps(model))
    expect(step).toBe(100)
    expect(result.trace.filter(e=>e.call_id)).toHaveLength(200)
    expect(result.answer).toBe('已核对')
    expect(db.prepare('SELECT completed FROM task_checkpoints').get()?.completed).toBe(200)
    db.close()
  })
  it('压缩多轮网页内容时保留任务和最近一批完整调用编号', async () => {
    const db = openDb(':memory:')
    let step = 0
    const model = async (p:any) => {
      expect(JSON.stringify(p.messages)).toContain('预算300元')
      if (step) expect(p.messages.at(-1).tool_call_id).toBe(String(step))
      step++
      const message = step > 12 ? {content:'完成'} : {role:'assistant',tool_calls:[{id:String(step),function:{name:'browser',arguments:'{"action":"observe","ref":0,"value":""}'}}]}
      return {choices:[{message}]}
    }
    const browser = {act:async()=>({text:step+'资料'.repeat(2600)}),readCurrent:async()=>({})}
    const result = await runTurn(db,'a','s','预算300元',false,{...deps(model),browser})
    expect(result.trace.some(e=>e.stage==='自动压缩上下文' && e.after < e.before)).toBe(true)
    expect(result.answer).toBe('完成')
    db.close()
  })
  it('无新信息三次停止循环，截图编号变化不能算进展', async () => {
    const db = openDb(':memory:')
    let count = 0
    const model = async (p:any) => ({choices:[{message:p.tools ? {role:'assistant',tool_calls:[{id:String(++count),function:{name:'browser',arguments:'{"action":"observe","ref":0,"value":""}'}}]} : {content:'无进展'}}]})
    const browser = {act:async()=>({text:'原页',screenshot:Buffer.from('img')}),readCurrent:async()=>({})}
    await runTurn(db,'a','s','检查',false,{...deps(model),browser})
    expect(count).toBe(4)
    db.close()
  })
  it('连续两次搜索后引导读原文，避免反复搜索', async () => {
    const db = openDb(':memory:')
    const fetcher = vi.spyOn(globalThis,'fetch').mockImplementation(async () => new Response('<rss><channel/></rss>'))
    try {
      let step = 0
      const model = async (payload:any) => {
        step++
        const search = payload.tools.some((t:any)=>t.function.name === 'web_search')
        expect(search).toBe(step <= 2)
        const message = search ? {role:'assistant',tool_calls:[{id:String(step),function:{name:'web_search',arguments:'{"query":"键盘"}'}}]} : {content:'暂无可核实来源'}
        return {choices:[{message}]}
      }
      const result = await runTurn(db,'a','s','查键盘',false,deps(model))
      expect(result.answer).toBe('暂无可核实来源')
      expect(fetcher).toHaveBeenCalledTimes(2)
    } finally {
      fetcher.mockRestore()
      db.close()
    }
  })
  it('连续失败后保留一次不带工具的总结机会', async () => {
    const db = openDb(':memory:')
    let count = 0
    const model = async (payload:any) => {
      count++
      const message = payload.tools ? {role:'assistant',tool_calls:[{id:String(count),function:{name:'missing',arguments:'{}'}}]} : {content:'工具不可用，商品信息待核实'}
      return {choices:[{message}]}
    }
    const result = await runTurn(db,'a','s','查键盘',false,deps(model))
    expect(result.answer).toContain('商品信息待核实')
    expect(count).toBe(4)
    db.close()
  })
  it('按调用编号回填工具结果与错误', async () => {
    const db = openDb(':memory:')
    const model = async (p: any) => {
      const msgs = p.messages
      if (msgs.at(-1).role === 'tool') {
        expect(msgs.slice(-2).map((m: any) => m.tool_call_id)).toEqual(['a', 'b'])
        expect(msgs.at(-2).content).toContain('error')
        return { choices: [{ message: { content: String(JSON.parse(msgs.at(-1).content).value) } }] }
      }
      const calls = [['a', 'missing'], ['b', 'calculate']].map(([id, name]) => ({ id, function: { name, arguments: JSON.stringify({ expression: '6*7' }) } }))
      return { choices: [{ message: { role: 'assistant', tool_calls: calls } }] }
    }
    expect((await runTurn(db, 'a', 's', 'compute', false, deps(model))).answer).toBe('42')
  })
  it('记忆计划格式错误时回滚记忆并继续回答', async () => {
    const db = openDb(':memory:')
    const r = await runTurn(db, 'a', 's', 'hello', true, deps(async () => ({ choices: [{ message: { content: 'ok' } }] })))
    expect(r.warning).toBeTruthy()
    expect(r.answer).toBe('ok')
    expect(memory.listMem(db, 'a')).toEqual([])
  })
  it('模型请求失败时整轮回滚', async () => {
    const db = openDb(':memory:')
    await expect(runTurn(db, 'a', 's', 'hi', false, deps(async () => { throw new Error('boom') }))).rejects.toThrow('boom')
    expect(db.prepare('SELECT COUNT(*) AS n FROM turns').get()).toEqual({ n: 0 })
  })
})
