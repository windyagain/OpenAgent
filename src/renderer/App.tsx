import { useCallback, useEffect, useRef, useState } from 'react'
import { marked } from 'marked'
import DOMPurify from 'dompurify'
import { Icon } from './icons'
import * as bridge from './bridge'
import { BrowserPane } from './components/BrowserPane'
import { Drawer, type DrawerKind } from './components/Drawer'
import { USERS, type AppState, type BrowserState, type Quote, type RunStatus, type UiPrefs, type User } from '../shared/types'

const uuid = () => crypto.randomUUID()
const IDEAS: [string, string, string][] = [
  ['compass', '规划旅行', '帮我规划一次三天的旅行，目的地是'],
  ['write', '帮我写作', '帮我把下面这段话改得更自然、简洁：\n'],
  ['bulb', '解释概念', '用一个生活中的例子向我解释'],
  ['flower', '订一束花', '明天是我妈的生日，帮我订一束向日葵送到家，算上运费别超过两百块，下午三点前送到。']
]
const SANITIZE = {
  ALLOWED_TAGS: ['p', 'b', 'em', 'strong', 'ol', 'ul', 'li', 'code', 'pre', 'h1', 'h2', 'h3', 'h4', 'blockquote', 'table', 'th', 'tr', 'td', 'tbody', 'thead', 'br', 'hr', 'del', 'a'],
  ALLOWED_ATTR: ['href']
}

function Markdown({ text }: { text: string }) {
  const html = DOMPurify.sanitize(marked.parse(text, { async: false }) as string, SANITIZE)
  const ref = useRef<HTMLDivElement>(null)
  useEffect(() => {
    ref.current?.querySelectorAll('a').forEach(a => {
      a.target = '_blank'
      a.rel = 'noopener noreferrer'
    })
  })
  return <div className="answer" ref={ref} dangerouslySetInnerHTML={{ __html: html }} />
}

function QuoteCard({ q, onOrder, onLookup, busy, result }: { q: Quote; onOrder: (lost: boolean) => void; onLookup: () => void; busy: boolean; result?: string }) {
  return (
    <div className="quote" data-ref={q.ref}>
      <b>{q.item}</b> · 合计 {q.total} 元（花 {q.price} + 配送 {q.delivery}）
      <div><small>最早送达 {q.eta} · {q.address} · 报价编号 {q.ref.slice(0, 8)}</small></div>
      <div className="ops">
        <button className="confirm" disabled={busy} onClick={() => onOrder(false)}>{q.orderId ? '同编号重试' : '确认下单'}</button>
        <button className="lost" disabled={busy} onClick={() => onOrder(true)}>确认并模拟丢回执</button>
        <button className="lookup" disabled={busy} onClick={onLookup}>查单</button>
      </div>
      {(result || q.orderId) && <div className="result">{result || '已下单 · 订单号 ' + q.orderId}</div>}
    </div>
  )
}

export function App() {
  const [who, setWho] = useState<User>('小林')
  const [sid, setSid] = useState<string>(uuid)
  const [data, setData] = useState<AppState | null>(null)
  const [enabled, setEnabled] = useState(true)
  const [busy, setBusy] = useState(false)
  const [info, setInfo] = useState('')
  const [text, setText] = useState('')
  const [pending, setPending] = useState<string | null>(null)
  const [ui, setUi] = useState<UiPrefs>({ sidebarCollapsed: false, browserCollapsed: true, browserWidth: 560 })
  const [bs, setBs] = useState<BrowserState>({ tabs: [], activeId: null })
  const [run, setRun] = useState<RunStatus>({ running: false, paused: false, takenOver: false, usesBrowser: false, stage: '' })
  const [drawer, setDrawer] = useState<DrawerKind | null>(null)
  const [agentHidden, setAgentHidden] = useState(false)
  const [controlPageId, setControlPageId] = useState<number | null>(null)
  const [attach, setAttach] = useState(false)
  const [notices, setNotices] = useState<{ text: string; at: number }[]>([])
  const [orderMsg, setOrderMsg] = useState<Record<string, string>>({})
  const [addressFocus, setAddressFocus] = useState(0)
  const textRef = useRef<HTMLTextAreaElement>(null)
  const scrollRef = useRef<HTMLDivElement>(null)
  const state = useRef({ busy, who, sid, enabled, ui })
  state.current = { busy, who, sid, enabled, ui }

  const updateUi = useCallback((p: Partial<UiPrefs>) => {
    setUi(u => ({ ...u, ...p }))
    bridge.setPrefs(p)
  }, [])

  const load = useCallback(async (id: string = uuid(), user: User = state.current.who) => {
    if (state.current.busy) return
    setDrawer(null)
    setSid(id)
    setBusy(true)
    try {
      const d = await bridge.api('state', { user, sid: id, enabled: state.current.enabled })
      setData(d)
      setText('')
      setOrderMsg({})
      setInfo(d.ready ? '' : '请在设置中填写百炼 API Key，或设置环境变量 DASHSCOPE_API_KEY 后重启')
    } catch (e: any) {
      setInfo(e.message)
    } finally {
      setBusy(false)
    }
  }, [])

  useEffect(() => {
    bridge.prefs().then(p => {
      setUi(p.ui)
      setBs(p.browser)
      setRun(p.run)
    })
    load()
    const offs = [
      bridge.on('browser:state', setBs),
      bridge.on('run:status', (s: RunStatus) => {
        setRun(s)
        if (s.running && s.usesBrowser && state.current.ui.browserCollapsed) updateUi({ browserCollapsed: false })
      }),
      bridge.on('browser:notice', (n: { text: string; at: number }) => {
        setNotices(list => [...list.slice(-3), n])
        setTimeout(() => setNotices(list => list.filter(x => x !== n)), 4500)
      }),
      bridge.on('menu', (cmd: string) => {
        if (cmd === 'new-chat') load()
        else if (cmd === 'toggle-sidebar') updateUi({ sidebarCollapsed: !state.current.ui.sidebarCollapsed })
        else if (cmd === 'toggle-browser') updateUi({ browserCollapsed: !state.current.ui.browserCollapsed })
        else if (cmd === 'show-browser') updateUi({ browserCollapsed: false })
        else if (cmd === 'history') setDrawer({ kind: 'history' })
        else if (cmd === 'focus-address') {
          updateUi({ browserCollapsed: false })
          setAddressFocus(n => n + 1)
        }
      })
    ]
    return () => offs.forEach(f => f())
  }, [load, updateUi])

  useEffect(() => bridge.setOverlay(!!drawer), [drawer])
  useEffect(() => {
    const el = scrollRef.current
    if (el) el.scrollTop = el.scrollHeight
  }, [data, pending])
  useEffect(() => {
    const t = textRef.current
    if (t) {
      t.style.height = 'auto'
      t.style.height = t.scrollHeight + 'px'
    }
  }, [text])

  const active = bs.tabs.find(t => t.id === bs.activeId)
  useEffect(() => setControlPageId(null), [active?.id, active?.url])
  const canAttach = !!active && !!active.url
  useEffect(() => {
    if (!canAttach) setAttach(false)
  }, [canAttach])

  async function send(resume = false, resumeTask = false) {
    const q = resumeTask ? '从上次断点继续，先核对已完成步骤。' : resume ? '我已登录，授权操作当前页。请先观察此页，结合之前的要求继续未完成的任务。' : text.trim()
    if (busy || !q || !data?.ready) return
    if (!resume && canAttach && /^(我)?(已|已经)?登录(完成|成功|好)?了?[。！!]*$/.test(q) &&
        /登录后继续|达到执行轮数上限/.test(data.history.at(-1)?.[2] || '')) {
      resume = window.confirm('继续之前的任务，并允许助手在本轮操作右侧当前页？')
      if (!resume) return
    }
    setBusy(true)
    setInfo('')
    setPending(q)
    setText('')
    try {
      const controlId = canAttach && (resume || controlPageId === active?.id) ? active!.id : null
      setControlPageId(null)
      const d = await bridge.api('chat', { user: who, sid, enabled, text: q, resumeTask, resumeLogin: resume, attachPage: (attach || controlId !== null) && canAttach, controlId })
      setData(d)
      setAttach(false)
    } catch (e: any) {
      const refreshed = await bridge.api('state',{user:who,sid}).catch(() => null)
      if (refreshed) setData(refreshed)
      setText(t => t || q)
      setInfo(e.message)
    } finally {
      setPending(null)
      setBusy(false)
      textRef.current?.focus()
    }
  }

  async function op(name: string, args: Record<string, unknown> = {}) {
    const d = await bridge.api(name, { user: who, sid, enabled, ...args })
    if ('memories' in d) setData(d)
    return d
  }

  async function order(q: Quote, lost: boolean) {
    try {
      const d = await op('order', { ref: q.ref, lost })
      const o = d.order as any
      setOrderMsg(m => ({ ...m, [q.ref]: o.status + (o.id ? ' · 订单号 ' + o.id : '') }))
    } catch (e: any) {
      setOrderMsg(m => ({ ...m, [q.ref]: e.message }))
    }
  }

  async function lookup(q: Quote) {
    try {
      const d = await op('lookup', { ref: q.ref })
      const o = d.order as any
      setOrderMsg(m => ({ ...m, [q.ref]: o.id ? `查到订单 · 订单号 ${o.id}（共 ${o.count} 单）` : '查无此单，可安全重试' }))
    } catch (e: any) {
      setOrderMsg(m => ({ ...m, [q.ref]: e.message }))
    }
  }

  async function download(name: string) {
    try {
      const r: any = await bridge.api('download', { user: who, sid, name })
      if (r.saved) setInfo('已保存到 ' + r.saved)
    } catch (e: any) {
      setInfo(e.message)
    }
  }

  const chat = !!data?.history.length || !!pending
  const classes = [agentHidden && !ui.browserCollapsed && 'agent-hidden', chat && 'chat', ui.sidebarCollapsed && 'collapsed', ui.browserCollapsed && 'browser-collapsed'].filter(Boolean).join(' ')
  useEffect(() => {
    document.body.className = classes
  }, [classes])

  return (
    <>
      <aside>
        <div className="brand"><i><Icon k="logo" /></i>OpenAgent<button id="closeSide" title="收起侧栏" onClick={() => updateUi({ sidebarCollapsed: true })}><Icon k="panel" /></button></div>
        <button id="new" disabled={busy} onClick={() => load()}><i><Icon k="plus" /></i>新对话<kbd>⌘ K</kbd></button>
        <button id="search" onClick={() => setDrawer({ kind: 'search' })}><i><Icon k="search" /></i>搜索对话</button>
        <button id="memBtn" onClick={() => setDrawer({ kind: 'memory' })}><i><Icon k="layers" /></i>记忆</button>
        <button id="historyBtn" onClick={() => setDrawer({ kind: 'history' })}><i><Icon k="clock" /></i>浏览历史</button>
        <div className="label">最近对话</div>
        <div id="sessions">
          {data?.sessions.map(([id, q]) => <button key={id} className={id === sid ? 'active' : ''} onClick={() => load(id)}>{q}</button>)}
        </div>
        <div id="profile">
          <div className="avatar">{who.slice(-1)}</div>
          <select id="who" aria-label="本地身份" value={who} disabled={busy} onChange={e => {
            const u = e.target.value as User
            setWho(u)
            load(uuid(), u)
          }}>
            {USERS.map(u => <option key={u}>{u}</option>)}
          </select>
          <button id="settings" title="设置" onClick={() => setDrawer({ kind: 'settings' })}><Icon k="gear" /></button>
        </div>
      </aside>
      <main>
        <header>
          <button id="side" title="展开侧栏" onClick={() => updateUi({ sidebarCollapsed: false })}><Icon k="panel" /></button>
          <span id="title">{(data?.history[0]?.[1] || pending || '').slice(0, 36)}</span>
          <button id="capabilities" onClick={() => setDrawer({ kind: 'capabilities' })}>工具与文件</button>
          <button id="topMem" title="查看和管理记忆" onClick={() => setDrawer({ kind: 'memory' })}><i><Icon k="layers" /></i>记忆<span id="count">{data?.memories.length ?? ''}</span></button>
          <button id="toggleBrowser" aria-pressed={!ui.browserCollapsed} title="显示或隐藏浏览器（⌘⇧B）" onClick={() => updateUi({ browserCollapsed: !ui.browserCollapsed })}><i><Icon k="globe" /></i>浏览器</button>
        </header>
        <div id="scroll" ref={scrollRef}>
          <div id="log">
            {data?.history.map(([id, q, a]) => (
              <div key={id} className="turn" data-turn={id}>
                <div className="question">{q}</div>
                <Markdown text={a} />
                <div className="tools">
                  <button onClick={e => { navigator.clipboard.writeText(a); e.currentTarget.lastChild!.textContent = '已复制' }}><Icon k="copy" /><span>复制</span></button>
                  <button className="traceBtn" onClick={() => setDrawer({ kind: 'trace', turn: id })}><Icon k="flow" />查看流程</button>
                  {data.turn === id && (data.warning ? <span>{data.warning}</span>
                    : data.changes?.length ? <button className="saved" onClick={() => setDrawer({ kind: 'memory' })}><Icon k="layers" />已保存 {data.changes.length} 条记忆</button>
                    : enabled ? <button onClick={() => setDrawer({ kind: 'memory' })}>未写入新记忆</button> : null)}
                  {data.turn === id && data.forget?.map(k => {
                    const r = data.memories.find(m => m.id === k)
                    return r && <button key={k} className="danger" onClick={() => setDrawer({ kind: 'remove', memory: r })}>核对删除 · {r.value}</button>
                  })}
                </div>
                {data.quotes.filter(x => x.turn === id).map(x => (
                  <QuoteCard key={x.ref} q={x} busy={busy} result={orderMsg[x.ref]} onOrder={lost => order(x, lost)} onLookup={() => lookup(x)} />
                ))}
                {data.files.filter(([t]) => t === id).map(([, name]) => <button key={name} className="artifact" onClick={() => download(name)}>↓ 下载 {name}</button>)}
              </div>
            ))}
            {pending && <>
              <div className="question">{pending}</div>
              <div className="waiting">正在执行…{run.stage ? ' · ' + run.stage : ''}</div>
            </>}
          </div>
        </div>
        <div id="home">
          <div id="hero"><div className="mark"><Icon k="logo" /></div><h1>今天，想做点什么？</h1></div>
          {data?.checkpoint && !busy && <div className="checkpoint">
            <span title={data.checkpoint.goal}>已保存 {data.checkpoint.completed} 次工具调用 · {data.checkpoint.goal}</span>
            <button disabled={!!text.trim()} onClick={() => send(false,true)}>从断点继续</button>
          </div>}
          <div className="compose">
            <textarea id="text" ref={textRef} rows={2} aria-label="发送消息" placeholder="给 OpenAgent 发消息…" value={text}
              onChange={e => setText(e.target.value)}
              onKeyDown={e => {
                if (!e.nativeEvent.isComposing && e.key === 'Enter' && !e.shiftKey) {
                  e.preventDefault()
                  send()
                }
              }} />
            <div className="toolbar">
              <span className="model"><i><Icon k="model" /></i>{data?.model === 'qwen-plus' ? 'Qwen Plus' : data?.model}</span>
              <button id="toggle" aria-pressed={enabled} disabled={busy} onClick={() => setEnabled(v => !v)}><i><Icon k="layers" /></i><span>{enabled ? '记忆已开' : '记忆已关'}</span></button>
              {canAttach && !busy && !text.trim() && data?.history.length && /登录后继续|达到执行轮数上限/.test(data.history.at(-1)![2]) ?
                <button id="resumeLogin" title="授权本轮操作当前标签页，继续之前的任务" onClick={() => send(true)}>登录后继续</button> : null}
              {canAttach && <button id="controlPage" disabled={busy} aria-pressed={controlPageId === active?.id}
                title="授权本轮助手操作当前网页，可随时暂停或接管" onClick={() => setControlPageId(v => v === active!.id ? null : active!.id)}>
                {controlPageId === active?.id ? '已授权操作此页' : '操作此页'}</button>}
              <button id="attachPage" aria-pressed={attach} disabled={busy || !canAttach} title={canAttach ? '允许本轮读取当前标签页：' + active!.url : '浏览器当前没有打开的网页'}
                onClick={() => setAttach(v => !v)}><i><Icon k="page" /></i><span>{attach ? '附带当前页 · ' + (active?.title || '') : '附带当前页'}</span></button>
              <span className="spacer" />
              {busy && run.running && <button id="stopRun" onClick={() => bridge.runControl('stop')}>停止</button>}
              <button id="send" title="发送" disabled={busy || !text.trim() || !data?.ready} onClick={() => send()}><Icon k="up" /></button>
            </div>
          </div>
          <div id="info" role="status">{info}</div>
          <div id="ideas">
            {IDEAS.map(([icon, label, fill]) => <button key={label} onClick={() => { setText(fill); textRef.current?.focus() }}><i><Icon k={icon} /></i>{label}</button>)}
          </div>
        </div>
        <div id="privacy">消息会发送至百炼 · 记忆与浏览数据保存在本机</div>
      </main>
      <BrowserPane state={bs} ui={ui} run={run} notices={notices} focusAddress={addressFocus}
        agentHidden={agentHidden} onAgentToggle={() => setAgentHidden(v => !v)}
        onWidth={w => updateUi({ browserWidth: w })} onCollapse={() => updateUi({ browserCollapsed: true })}
        onHistory={() => setDrawer({ kind: 'history' })} />
      {drawer && data && (
        <Drawer kind={drawer} data={data} who={who} sid={sid} busy={busy} setDrawer={setDrawer} op={op} download={download}
          loadSession={id => load(id)} onInfo={setInfo} />
      )}
    </>
  )
}
