// 浏览器面板：标签条、地址栏、Agent 控制条。网页本身由主进程的 WebContentsView 绘制在 .viewport 区域之上。
import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { Icon } from '../icons'
import * as bridge from '../bridge'
import type { BrowserState, HistoryEntry, RunStatus, UiPrefs } from '../../shared/types'

interface Props {
  state: BrowserState
  ui: UiPrefs
  run: RunStatus
  notices: { text: string; at: number }[]
  focusAddress: number
  agentHidden: boolean
  onAgentToggle(): void
  onWidth(w: number): void
  onCollapse(): void
  onHistory(): void
}

export function BrowserPane({ state, ui, run, notices, focusAddress, agentHidden, onAgentToggle, onWidth, onCollapse, onHistory }: Props) {
  const active = state.tabs.find(t => t.id === state.activeId)
  const [address, setAddress] = useState('')
  const [editing, setEditing] = useState(false)
  const [suggest, setSuggest] = useState<HistoryEntry[]>([])
  const [recent, setRecent] = useState<HistoryEntry[]>([])
  const [width, setWidth] = useState(ui.browserWidth)
  const [error, setError] = useState('')
  const viewport = useRef<HTMLDivElement>(null)
  const addressRef = useRef<HTMLInputElement>(null)
  const last = useRef('')

  useEffect(() => setWidth(ui.browserWidth), [ui.browserWidth])
  useEffect(() => {
    if (!editing) setAddress(active?.url || '')
  }, [active?.url, active?.id, editing])
  useEffect(() => {
    if (focusAddress) setTimeout(() => addressRef.current?.select(), 30)
  }, [focusAddress])
  useEffect(() => {
    if (active && !active.url) bridge.history('search', { query: '', limit: 8 }).then(setRecent)
  }, [active?.id, active?.url])
  useEffect(() => {
    if (!editing || !address.trim()) return setSuggest([])
    const t = setTimeout(() => bridge.history('search', { query: address, limit: 6 }).then(setSuggest), 120)
    return () => clearTimeout(t)
  }, [address, editing])

  // 把占位区域的位置同步给主进程，WebContentsView 按此定位。
  const sync = () => {
    const el = viewport.current
    if (!el) return
    const r = el.getBoundingClientRect()
    const b = { x: r.left, y: r.top, width: ui.browserCollapsed ? 0 : r.width, height: ui.browserCollapsed ? 0 : r.height }
    const key = JSON.stringify(b)
    if (key !== last.current) {
      last.current = key
      bridge.setBounds(b)
    }
  }
  useLayoutEffect(sync)
  useEffect(() => {
    const ro = new ResizeObserver(sync)
    if (viewport.current) ro.observe(viewport.current)
    window.addEventListener('resize', sync)
    return () => {
      ro.disconnect()
      window.removeEventListener('resize', sync)
    }
  })

  async function cmd(c: string, args: Record<string, unknown> = {}) {
    try {
      setError('')
      await bridge.browser(c, args)
    } catch (e: any) {
      setError(e.message)
    }
  }

  function go(input: string) {
    if (!input.trim()) return
    setEditing(false)
    addressRef.current?.blur()
    if (active) cmd('navigate', { id: active.id, input })
    else cmd('new', {})
  }

  function startDrag(e: React.MouseEvent) {
    e.preventDefault()
    const el = e.currentTarget as HTMLElement
    el.classList.add('dragging')
    bridge.setOverlay(true)
    let w = width
    const move = (ev: MouseEvent) => {
      w = Math.round(Math.min(window.innerWidth - 380, Math.max(320, window.innerWidth - ev.clientX)))
      setWidth(w)
    }
    const up = () => {
      el.classList.remove('dragging')
      window.removeEventListener('mousemove', move)
      window.removeEventListener('mouseup', up)
      bridge.setOverlay(false)
      onWidth(w)
    }
    window.addEventListener('mousemove', move)
    window.addEventListener('mouseup', up)
  }

  const secure = active?.url.startsWith('https://')
  const showAgentBar = run.running && run.usesBrowser
  return (
    <>
      <div className="splitter" onMouseDown={startDrag} title="拖动调整宽度" />
      <section className="browser-pane" id="browser" style={{ width }}>
        <div className="tabstrip" role="tablist">
          {state.tabs.map(t => (
            <div key={t.id} role="tab" aria-selected={t.id === state.activeId} data-id={t.id} title={t.url || t.title}
              className={['tab', t.id === state.activeId && 'active', t.loading && 'loading', t.controlled && 'controlled'].filter(Boolean).join(' ')}
              onMouseDown={() => cmd('activate', { id: t.id })}>
              {t.favicon && !t.loading ? <img src={t.favicon} alt="" /> : <span className="dot" />}
              <span className="t">{t.title || '新标签页'}</span>
              {t.agent && <span className="badge">{t.controlled ? 'Agent 操作中' : 'Agent'}</span>}
              <button className="closeTab" title="关闭标签页" onMouseDown={e => e.stopPropagation()} onClick={() => cmd('close', { id: t.id })}><Icon k="x" /></button>
            </div>
          ))}
          <button id="newTab" title="新建标签页（⌘T）" onClick={() => cmd('new')}><Icon k="plus" /></button>
        </div>
        <div className="navbar">
          <button id="back" title="后退" disabled={!active?.canGoBack} onClick={() => cmd('back', { id: active!.id })}><Icon k="left" /></button>
          <button id="forward" title="前进" disabled={!active?.canGoForward} onClick={() => cmd('forward', { id: active!.id })}><Icon k="right" /></button>
          <button id="reload" title={active?.loading ? '停止' : '刷新'} disabled={!active?.url} onClick={() => cmd(active?.loading ? 'stop' : 'reload', { id: active!.id })}>
            <Icon k={active?.loading ? 'x' : 'reload'} />
          </button>
          {active?.url && <span className={'lock' + (secure ? '' : ' insecure')}>{secure ? '安全' : '不安全'}</span>}
          <input id="address" ref={addressRef} list="address-suggest" spellCheck={false} placeholder="输入网址或搜索" value={address}
            onFocus={e => { setEditing(true); e.currentTarget.select() }}
            onBlur={() => setEditing(false)}
            onChange={e => setAddress(e.target.value)}
            onKeyDown={e => {
              if (e.key === 'Enter') go(address)
              if (e.key === 'Escape') {
                setEditing(false)
                setAddress(active?.url || '')
                e.currentTarget.blur()
              }
            }} />
          <datalist id="address-suggest">
            {suggest.map(h => <option key={h.id} value={h.url}>{h.title}</option>)}
          </datalist>
          <button id="toggleAgent" aria-pressed={!agentHidden} title="显示或收起助手" onClick={onAgentToggle}>✦ 助手</button>
          <button id="browserHistory" title="浏览历史（⌘Y）" onClick={onHistory}><Icon k="clock" /></button>
          <button id="collapseBrowser" title="收起浏览器（⌘⇧B）" onClick={onCollapse}><Icon k="panel" /></button>
        </div>
        {showAgentBar && (
          <div id="agentBar" className={'strip ' + (run.takenOver ? 'taken' : run.paused ? 'paused' : '')}>
            <span className="grow">
              {run.takenOver ? '你已接管浏览器，Agent 不会再操作页面' : run.paused ? '已暂停 · 你可以直接操作页面，完成后点继续交还 Agent' : 'Agent 正在操作浏览器 · ' + run.stage}
            </span>
            {!run.takenOver && (run.paused
              ? <button id="resumeRun" onClick={() => bridge.runControl('resume')}>继续</button>
              : <button id="pauseRun" onClick={() => bridge.runControl('pause')}>暂停</button>)}
            {!run.takenOver && <button id="takeover" onClick={() => bridge.runControl('takeover')}>接管</button>}
            <button id="stopAgent" onClick={() => bridge.runControl('stop')}>停止</button>
          </div>
        )}
        {(error || active?.error) && <div className="strip error" id="tabError">{error || active?.error}</div>}
        {/* 网页视图绘制在 HTML 之上，提示条放在视图区域外 */}
        {notices.length > 0 && <div className="strip notice" id="notice">{notices[notices.length - 1].text}</div>}
        <div className="viewport" ref={viewport}>
          {active && !active.url && (
            <div className="newtab">
              <h3><Icon k="compass" />新标签页</h3>
              <form onSubmit={e => {
                e.preventDefault()
                const v = (e.currentTarget.elements.namedItem('q') as HTMLInputElement).value
                go(v)
              }}>
                <input name="q" id="newtabInput" placeholder="搜索或输入网址" autoComplete="off" autoFocus />
              </form>
              <div className="course-shortcuts">
                <button onClick={() => window.openagent.invoke('course:open','oa-python')}><Icon k="flow" />Python 课程助手</button>
                <button onClick={() => window.openagent.invoke('course:open','oa-lab')}><Icon k="layers" />17 集交互实验室</button>
              </div>
              {!!recent.length && (
                <div className="recent">
                  <small>最近访问</small>
                  {recent.map(h => <button key={h.id} onClick={() => go(h.url)}>{h.title || h.url}<small>{h.url}</small></button>)}
                </div>
              )}
            </div>
          )}
        </div>
      </section>
    </>
  )
}
