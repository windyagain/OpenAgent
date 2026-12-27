// 右侧抽屉：记忆、工具与文件、执行流程、设置、搜索对话、浏览历史。打开时主进程暂时隐藏网页视图。
import { useEffect, useRef, useState, type ReactNode } from 'react'
import { Icon } from '../icons'
import * as bridge from '../bridge'
import type { AppState, HistoryEntry, Memory } from '../../shared/types'

export type DrawerKind =
  | { kind: 'memory' } | { kind: 'capabilities' } | { kind: 'trace'; turn: number } | { kind: 'settings' }
  | { kind: 'search' } | { kind: 'history' } | { kind: 'remove'; memory: Memory } | { kind: 'add' }

interface Props {
  kind: DrawerKind
  data: AppState
  who: string
  sid: string
  busy: boolean
  setDrawer(k: DrawerKind | null): void
  op(name: string, args?: Record<string, unknown>): Promise<AppState>
  download(name: string): void
  loadSession(id: string): void
  onInfo(msg: string): void
}

const TITLES: Record<DrawerKind['kind'], string> = {
  memory: '记忆', capabilities: '工具与文件', trace: '执行流程', settings: '设置', search: '搜索最近的对话', history: '浏览历史', remove: '删除这条记忆？', add: '添加记忆'
}

export function Drawer(props: Props) {
  const { kind, setDrawer } = props
  const ref = useRef<HTMLDialogElement>(null)
  useEffect(() => {
    const d = ref.current
    if (d && !d.open) d.showModal()
  }, [])
  const title = kind.kind === 'memory' ? '记忆 · ' + props.data.memories.length : TITLES[kind.kind]
  return (
    <dialog id="drawer" ref={ref} onClose={() => setDrawer(null)} onCancel={() => setDrawer(null)}
      onClick={e => {
        if (e.target === ref.current && e.clientX < ref.current.getBoundingClientRect().left) setDrawer(null)
      }}>
      <div className="heading"><h2>{title}</h2><button title="关闭" id="dismiss" onClick={() => setDrawer(null)}><Icon k="x" /></button></div>
      <div id="body">
        {kind.kind === 'memory' && <MemoryPanel {...props} />}
        {kind.kind === 'add' && <AddPanel {...props} />}
        {kind.kind === 'remove' && <RemovePanel {...props} memory={kind.memory} />}
        {kind.kind === 'capabilities' && <Capabilities {...props} />}
        {kind.kind === 'trace' && <Trace {...props} turn={kind.turn} />}
        {kind.kind === 'settings' && <Settings {...props} />}
        {kind.kind === 'search' && <Search {...props} />}
        {kind.kind === 'history' && <History {...props} />}
      </div>
    </dialog>
  )
}

function Err({ msg }: { msg: string }) {
  return msg ? <p className="danger">{msg}</p> : null
}

function MemoryPanel({ data, who, op, setDrawer, busy }: Props) {
  const [editing, setEditing] = useState<number | null>(null)
  const [value, setValue] = useState('')
  const [err, setErr] = useState('')
  const run = async (name: string, args: Record<string, unknown>) => {
    if (busy) return
    try {
      setErr('')
      await op(name, args)
      setEditing(null)
    } catch (e: any) {
      setErr(e.message)
    }
  }
  return (
    <>
      <small>以 {who} 的身份保存。可查看来源、修正内容或删除。</small>
      <button id="addMemory" onClick={() => setDrawer({ kind: 'add' })}><Icon k="plus" />添加记忆</button>
      <Err msg={err} />
      {!data.memories.length && <p>还没有保存的记忆。</p>}
      {data.memories.map(r => (
        <article key={r.id} className="memory" data-id={r.id}>
          <small>{[r.category, r.attribute, r.scope].join(' / ')}</small>
          <b>{r.value}</b>
          <small>来源 · {r.source}</small>
          <div className="ops">
            {editing === r.id ? (
              <>
                <input value={value} maxLength={400} autoFocus onChange={e => setValue(e.target.value)} />
                <button className="save" onClick={() => run('edit', { id: r.id, value })}>保存</button>
                <button onClick={() => setEditing(null)}>取消</button>
              </>
            ) : (
              <>
                <button className="edit" onClick={() => { setEditing(r.id); setValue(r.value) }}>编辑</button>
                <button className="danger remove" onClick={() => setDrawer({ kind: 'remove', memory: r })}>删除</button>
              </>
            )}
          </div>
        </article>
      ))}
      <button id="exportMemory" onClick={() => op('exportMemory').catch(e => setErr(e.message))}>导出 Markdown</button>
    </>
  )
}

function AddPanel({ op, setDrawer }: Props) {
  const [value, setValue] = useState('')
  const [err, setErr] = useState('')
  return (
    <>
      <small>直接保存到当前用户的记忆库。</small>
      <input id="memoryInput" placeholder="输入想长期保留的信息" maxLength={400} autoFocus value={value} onChange={e => setValue(e.target.value)} />
      <Err msg={err} />
      <button id="saveMemory" onClick={async () => {
        if (!value.trim()) return
        try {
          await op('add', { value })
          setDrawer({ kind: 'memory' })
        } catch (e: any) {
          setErr(e.message)
        }
      }}>保存</button>
      <button onClick={() => setDrawer({ kind: 'memory' })}>取消</button>
    </>
  )
}

function RemovePanel({ memory, op, setDrawer }: Props & { memory: Memory }) {
  const [err, setErr] = useState('')
  return (
    <>
      <p>{memory.value}</p>
      <small>删除后不会再从记忆库召回。历史对话与本机执行记录仍保留。</small>
      <Err msg={err} />
      <button id="confirmDelete" className="danger" onClick={async () => {
        try {
          await op('delete', { id: memory.id })
          setDrawer({ kind: 'memory' })
        } catch (e: any) {
          setErr(e.message)
        }
      }}>确认删除</button>
      <button onClick={() => setDrawer({ kind: 'memory' })}>取消</button>
    </>
  )
}

function Capabilities({ data, op, download, busy, setDrawer, onInfo }: Props) {
  const [err, setErr] = useState('')
  return (
    <>
      <small>当前会话的文件可供模型读取，内容会发送至百炼。</small>
      <input id="upload" type="file" accept=".txt,.md,.csv,.tsv,.json,.pdf,.png,.jpg,.jpeg,.xlsx,.docx,.pptx,.gif,.zip" onChange={async e => {
        const f = e.target.files?.[0]
        if (!f || busy) return
        try {
          if (f.size > 8_000_000) throw new Error('文件超过 8 MB')
          const encoded = await new Promise<string>((resolve, reject) => {
            const r = new FileReader()
            r.onload = () => resolve(String(r.result).split(',')[1] || '')
            r.onerror = reject
            r.readAsDataURL(f)
          })
          const d = await op('upload', { name: f.name, encoded })
          onInfo('已上传「' + d.uploaded + '」，可在消息中引用')
          setDrawer(null)
        } catch (e: any) {
          setErr(e.message)
        }
      }} />
      <Err msg={err} />
      {data.files.map(([, name]) => <button key={name} className="artifact" onClick={() => download(name)}>↓ 下载 {name}</button>)}
      <h3>本地 Skills</h3>
      <p>{data.skills.join(' · ')}</p>
      <small>可直接让助手按任务搜索和安装 Skill。Python 和 Node 脚本在本机 Docker 的断网容器内执行。</small>
      {data.installed.map(item => (
        <article key={item.name}>
          <b>{item.name}</b>
          <small>{item.repo} · {item.revision.slice(0, 8)}</small>
          <button className="danger" onClick={async () => {
            if (busy || !confirm('从当前身份卸载 ' + item.name + '？')) return
            try {
              await op('uninstall', { name: item.name })
            } catch (e: any) {
              setErr(e.message)
            }
          }}>卸载</button>
        </article>
      ))}
      <h3>可用工具</h3>
      {Object.entries(data.tools).map(([name, desc]) => <article key={name} className="toolItem"><b>{name}</b><small>{desc}</small></article>)}
    </>
  )
}

function Snapshot({ turn, position, who, sid }: { turn: number; position: number; who: string; sid: string }) {
  const [src, setSrc] = useState('')
  const [err, setErr] = useState('')
  useEffect(() => {
    bridge.api('snapshot', { user: who, sid, turn, position }).then((r: any) => setSrc('data:image/jpeg;base64,' + r.image), e => setErr(e.message))
  }, [turn, position, who, sid])
  return err ? <p>{err}</p> : src ? <img className="snapshot" style={{ width: '100%' }} src={src} alt={'第 ' + position + ' 步截图'} /> : null
}

function Lazy({ summary, children, className }: { summary: ReactNode; children: () => ReactNode; className?: string }) {
  const [open, setOpen] = useState(false)
  return (
    <details className={className} onToggle={e => setOpen((e.target as HTMLDetailsElement).open)}>
      <summary>{summary}</summary>
      {open && children()}
    </details>
  )
}

function Trace({ turn, who, sid }: Props & { turn: number }) {
  const [events, setEvents] = useState<any[] | null>(null)
  const [err, setErr] = useState('')
  useEffect(() => {
    bridge.api('trace', { user: who, sid, turn }).then((r: any) => setEvents(r.events), e => setErr(e.message))
  }, [turn, who, sid])
  if (err) return <p>{err}</p>
  if (!events) return <small>正在读取本地记录…</small>
  return (
    <>
      <small>{events.length ? '仅保存在本机 · 展开查看请求与响应' : '没有保存执行轨迹'}</small>
      {events.map((e, i) => {
        const u = e.response?.usage
        const tool = typeof e.stage === 'string' && e.stage.startsWith('工具 · ')
        return (
          <div key={i} className="event">
            {e.stage === '工具 · browser' && e.result?.snapshot && (
              <Lazy className="shot" summary={'浏览器第 ' + e.result.snapshot + ' 步 · ' + (e.result.title || '')}>
                {() => <><small>{e.result.url}</small><Snapshot turn={turn} position={e.result.snapshot} who={who} sid={sid} /></>}
              </Lazy>
            )}
            {(e.stage === '工具 · read_page' || e.stage === '工具 · read_current_page') && e.result?.url && (
              <a href={e.result.url} target="_blank" rel="noopener noreferrer">已读取 · {e.result.title}</a>
            )}
            {e.stage === '工具 · install_skill' && e.result?.revision && <p>已安装 {e.result.name} · {e.result.revision.slice(0, 8)}</p>}
            {tool && e.result?.error && <small className="toolError">{e.result.error}</small>}
            <Lazy summary={e.stage + (u ? '　' + e.ms + ' ms · ' + u.total_tokens + ' tokens' : '')}>
              {() => <pre>{JSON.stringify(e, null, 2)}</pre>}
            </Lazy>
          </div>
        )
      })}
    </>
  )
}

function Settings({ data, op, setDrawer }: Props) {
  const [key, setKey] = useState('')
  const [msg, setMsg] = useState('')
  return (
    <>
      <div className="kv">
        <span>模型</span><span>百炼 {data.model} · {data.ready ? (data.keySource === 'env' ? '已配置（环境变量）' : '已配置（钥匙串）') : '缺少密钥'}</span>
        <span>Langfuse</span><span>{data.monitor ? '已配置' : '未启用'}</span>
        <span>数据目录</span><span id="dataDir">{data.dataDir}</span>
      </div>
      <h3>百炼 API Key</h3>
      <small>保存后用 macOS 钥匙串加密存于本机。环境变量 DASHSCOPE_API_KEY 优先。</small>
      <input id="apiKey" type="password" placeholder={data.keySource === 'saved' ? '已保存，输入新值可替换，留空保存可清除' : 'sk-…'} value={key} onChange={e => setKey(e.target.value)} autoComplete="off" />
      <button id="saveKey" onClick={async () => {
        try {
          await op('saveKey', { key })
          setKey('')
          setMsg('已保存')
        } catch (e: any) {
          setMsg(e.message)
        }
      }}>保存密钥</button>
      {msg && <small>{msg}</small>}
      <h3>浏览器隔离</h3>
      <label className="switch">
        <input id="allowPrivate" type="checkbox" checked={data.allowPrivateNetwork} onChange={e => op('setPrivate', { value: e.target.checked })} />
        允许我的标签页访问本机与局域网地址
      </label>
      <small>默认关闭。网页运行在沙箱化的独立会话中，无 Node 能力、无应用接口；摄像头、麦克风、定位、通知、屏幕共享、USB/HID/串口一律拒绝。Agent 标签页使用每轮独立的临时会话，受控时只允许 GET/HEAD 请求，始终不能访问本机与局域网，也不能下载文件。</small>
      <h3>隐私</h3>
      <small>启用长期记忆时，当前消息、相关对话和候选记忆会发往百炼提取与筛选。关掉后仍会带上当前会话最近八轮。只有打开「附带当前页」时，Agent 才能读取当前标签页正文。身份切换仅用于本机测试。</small>
      <button onClick={() => setDrawer({ kind: 'memory' })}><Icon k="layers" />查看记忆</button>
    </>
  )
}

function Search({ data, loadSession }: Props) {
  const [q, setQ] = useState('')
  return (
    <>
      <input id="sessionSearch" placeholder="输入对话标题" autoFocus value={q} onChange={e => setQ(e.target.value)} />
      <div>
        {data.sessions.filter(([, t]) => (t || '').toLowerCase().includes(q.toLowerCase())).map(([id, t]) => (
          <button key={id} onClick={() => loadSession(id)}>{(t || '').slice(0, 70)}</button>
        ))}
      </div>
    </>
  )
}

function History({ setDrawer }: Props) {
  const [q, setQ] = useState('')
  const [list, setList] = useState<HistoryEntry[]>([])
  const refresh = () => bridge.history('search', { query: q, limit: 100 }).then(setList)
  useEffect(() => {
    refresh()
  }, [q])
  return (
    <>
      <input id="historySearch" placeholder="搜索标题或网址" autoFocus value={q} onChange={e => setQ(e.target.value)} />
      <small>只记录你自己的标签页；Agent 标签页不写入历史。</small>
      <div id="historyList">
        {list.map(h => (
          <div key={h.id} className="hist">
            <button className="open" onClick={async () => {
              await bridge.browser('new', { url: h.url })
              setDrawer(null)
            }}>{h.title || h.url}<small>{h.url} · {h.visited} · {h.visits} 次</small></button>
            <button title="删除" className="removeHist" onClick={async () => {
              await bridge.history('remove', { id: h.id })
              refresh()
            }}><Icon k="x" /></button>
          </div>
        ))}
        {!list.length && <p>没有记录。</p>}
      </div>
      <button id="clearHistory" className="danger" onClick={async () => {
        if (!confirm('清除全部浏览历史？')) return
        await bridge.history('clear')
        refresh()
      }}>清除全部历史</button>
    </>
  )
}
