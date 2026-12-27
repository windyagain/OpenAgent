// 渲染进程请求的统一入口，移植自 app.py dispatch。所有参数在此校验，渲染进程不可信。
import fs from 'node:fs'
import path from 'node:path'
import { dialog, type BrowserWindow } from 'electron'
import { all, get, run, type DB } from './db'
import * as memory from './memory'
import * as skills from './skills'
import * as flower from './flower'
import * as monitor from './monitor'
import { REGISTRY, pathFor, saveBytes } from './tools'
import { runTurn, StoppedError } from './agent'
import { HttpError, qwen, embed } from './llm'
import { config, dataDir, resourcePath, isAllowedTestHost } from './env'
import { apiKey, keySource, saveApiKey, settings, saveSettings } from './settings'
import { USERS, type AppState } from '../shared/types'
import type { RunControl } from './control'
import type { Tabs } from './browser/tabs'
import { AgentBrowser } from './browser/automation'

export interface ApiDeps {
  db: DB
  control: RunControl
  tabs: () => Tabs | null
  win: () => BrowserWindow | null
}

const MUTATING = new Set(['chat', 'delete', 'add', 'edit', 'uninstall', 'upload', 'order', 'saveKey', 'setPrivate'])
export const skillsRoot = () => resourcePath('skills')
const workspaceFor = (user: string, sid: string) => path.join(dataDir, 'workspace', user, sid)

function str(x: any, k: string, max = 10_000): string {
  if (typeof x[k] !== 'string' || x[k].length > max) throw new Error('参数无效 ' + k)
  return x[k]
}
function int(x: any, k: string): number {
  if (!Number.isInteger(x[k])) throw new Error('参数无效 ' + k)
  return x[k]
}

export function state(db: DB, user: string, sid: string): AppState {
  const sessions = all(db, `SELECT sid,(SELECT question FROM turns t WHERE t.sid=a.sid AND t.user=a.user ORDER BY id LIMIT 1) AS q
    FROM turns a WHERE user=? GROUP BY sid ORDER BY MAX(a.id) DESC LIMIT 100`, user).map(r => [r.sid, r.q] as [string, string])
  for (const row of all(db,'SELECT sid,goal FROM task_checkpoints WHERE user=?',user)) {
    if (!sessions.some(([id])=>id===row.sid)) sessions.unshift([row.sid,row.goal])
  }
  return {
    checkpoint: get(db,'SELECT goal,completed FROM task_checkpoints WHERE user=? AND sid=?',user,sid) as AppState['checkpoint'],
    sessions,
    history: all(db, 'SELECT id,question,answer FROM turns WHERE user=? AND sid=? ORDER BY id', user, sid).map(r => [Number(r.id), r.question, r.answer]),
    files: all(db, 'SELECT turn,name FROM files WHERE user=? AND sid=?', user, sid).map(r => [Number(r.turn), r.name]),
    tools: Object.fromEntries([...REGISTRY.entries()].map(([k, t]) => [k, t.spec.function.description])),
    installed: skills.installed(db, user),
    skills: Object.keys(skills.catalog(skillsRoot())),
    memories: memory.listMem(db, user),
    quotes: flower.sessionQuotes(db, user, sid),
    ready: !!apiKey(),
    keySource: keySource(),
    monitor: monitor.monitorEnabled,
    model: config.model,
    allowPrivateNetwork: settings.allowPrivateNetwork,
    dataDir
  }
}

export async function dispatch(deps: ApiDeps, x: any): Promise<any> {
  if (!x || typeof x !== 'object') throw new Error('请求无效')
  const { db, control } = deps
  const user = x.user, sid = x.sid, op = x.op
  if (!USERS.includes(user) || typeof sid !== 'string' || !/^[a-z0-9-]{1,50}$/.test(sid)) throw new Error('身份或会话编号无效')
  if (MUTATING.has(op) && control.running) throw new Error('任务执行中，请稍候或先停止')
  let out: Record<string, unknown> = {}
  const ws = workspaceFor(user, sid)
  switch (op) {
    case 'state':
      break
    case 'chat': {
      const text = str(x, 'text')
      if (!text.trim()) throw new Error('请输入内容')
      if (!apiKey()) throw new Error('缺少 DASHSCOPE_API_KEY，请在设置中填写或通过环境变量提供')
      const tabs = deps.tabs()
      let current: { title: string; url: string } | null = null
      let currentId: number | null = null
      if (x.attachPage === true && tabs?.active && !tabs.active.blank) {
        const t = tabs.active
        current = { title: t.wc.getTitle(), url: t.wc.getURL() }
        currentId = t.id
      }
      const checkpoint = x.resumeTask || x.resumeLogin
        ? get(db,'SELECT goal,notes,completed FROM task_checkpoints WHERE user=? AND sid=?',user,sid)
        : undefined
      if (x.resumeTask && !checkpoint) throw new Error('该任务已结束，请刷新会话')
      const signal = control.begin()
      const browser = tabs ? new AgentBrowser(tabs, control, currentId, currentId !== null && x.controlId === currentId) : undefined
      try {
        const r = await runTurn(db, user, sid, text, x.enabled === true, {
          checkpoint: checkpoint && {goal:checkpoint.goal,notes:checkpoint.notes,completed:checkpoint.completed},
          model: async (payload, s) => {
            await control.waitIfPaused()
            return qwen(payload, s)
          },
          embed: texts => embed(texts, signal),
          browser,
          workspace: ws,
          skillsRoot: skillsRoot(),
          packagesRoot: path.join(dataDir, 'packages'),
          allowHost: isAllowedTestHost,
          signal,
          progress: stage => control.setStage(stage),
          resumeLogin: x.resumeLogin === true, operateCurrent: currentId !== null && x.controlId === currentId, currentPage: current
        })
        monitor.submit(r.trace)
        out = { warning: r.warning, changes: r.changes, forget: r.forget, turn: r.turn, answer: r.answer, stopped: r.stopped }
      } finally {
        control.end()
        browser?.setControlled(false)
        control.browserHook = null
      }
      break
    }
    case 'snapshot': {
      const row = get(db, 'SELECT image FROM snapshots JOIN turns ON turns.id=snapshots.turn WHERE turn=? AND position=? AND user=? AND sid=?', int(x, 'turn'), int(x, 'position'), user, sid)
      if (!row) throw new Error('截图不存在')
      return { image: Buffer.from(row.image).toString('base64') }
    }
    case 'trace': {
      const row = get(db, 'SELECT events FROM traces JOIN turns ON turns.id=traces.turn WHERE turn=? AND user=? AND sid=?', int(x, 'turn'), user, sid)
      return { events: row ? JSON.parse(row.events) : [] }
    }
    case 'delete':
      out.deleted = memory.deleteMem(db, user, int(x, 'id'))
      break
    case 'add':
      memory.addMem(db, user, str(x, 'value', 1000))
      break
    case 'edit':
      memory.editMem(db, user, int(x, 'id'), str(x, 'value', 1000))
      break
    case 'uninstall':
      run(db, 'DELETE FROM skill_packs WHERE user=? AND name=?', user, str(x, 'name', 200))
      break
    case 'upload': {
      const name = path.basename(str(x, 'name', 200))
      const raw = Buffer.from(str(x, 'encoded', 11_000_000), 'base64')
      const created: string[] = []
      const f = saveBytes({ workspace: ws, created }, name, raw)
      run(db, 'INSERT OR IGNORE INTO files VALUES(?,?,?,?)', user, sid, 0, f.name)
      out.uploaded = f.name
      break
    }
    case 'download': {
      const name = str(x, 'name', 200)
      const src = pathFor(ws, name)
      if (!get(db, 'SELECT 1 AS ok FROM files WHERE user=? AND sid=? AND name=?', user, sid, name)) throw new Error('文件不存在')
      const win = deps.win()
      const r = win ? await dialog.showSaveDialog(win, { defaultPath: name }) : { canceled: true, filePath: undefined }
      if (r.canceled || !r.filePath) return { saved: null }
      fs.copyFileSync(src, r.filePath)
      return { saved: r.filePath }
    }
    case 'exportMemory': {
      const md = memory.listMem(db, user).map(r => '## ' + r.category + ' / ' + r.attribute + ' · ' + r.scope + '\n\n' + r.value + '\n\n来源 · ' + r.source).join('\n\n')
      const win = deps.win()
      const r = win ? await dialog.showSaveDialog(win, { defaultPath: 'OpenAgent-memory.md' }) : { canceled: true, filePath: undefined }
      if (r.canceled || !r.filePath) return { saved: null }
      fs.writeFileSync(r.filePath, md)
      return { saved: r.filePath }
    }
    case 'order':
      out.order = flower.confirm(db, user, sid, str(x, 'ref', 64), x.lost === true)
      break
    case 'lookup':
      out.order = flower.lookup(db, user, str(x, 'ref', 64))
      break
    case 'saveKey':
      saveApiKey(str(x, 'key', 300))
      break
    case 'setPrivate':
      settings.allowPrivateNetwork = x.value === true
      saveSettings()
      break
    default:
      throw new Error('未知操作')
  }
  return { ...state(db, user, sid), ...out }
}

export function friendlyError(e: unknown): string {
  if (e instanceof HttpError) return `百炼请求失败（${e.status}），未提交的步骤已回滚。`
  if (e instanceof StoppedError) return '已停止，未提交的步骤已回滚。'
  if (e instanceof Error) {
    if (e.name === 'TimeoutError' || e.name === 'AbortError') return '请求超时或已取消，未提交的步骤已回滚。'
    return '操作未完成：' + e.message
  }
  return '操作未完成'
}
