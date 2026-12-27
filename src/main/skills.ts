// 技能：内置 skills 目录 + 按身份隔离、锁定版本的说明包。移植自 skill_store.py。不执行第三方脚本。
import fs from 'node:fs'
import path from 'node:path'
import { all, get, run, type DB } from './db'

export interface SkillCtx { db: DB; user: string; candidates: Set<string>; skillsRoot: string }

export function catalog(root: string): Record<string, string> {
  const out: Record<string, string> = {}
  if (!fs.existsSync(root)) return out
  for (const name of fs.readdirSync(root)) {
    const p = path.join(root, name, 'SKILL.md')
    if (/^[\w-]+$/.test(name) && fs.existsSync(p) && fs.realpathSync(p).startsWith(fs.realpathSync(root))) out[name] = fs.readFileSync(p, 'utf8')
  }
  return out
}

export function installed(db: DB, user: string) {
  return all(db, 'SELECT name,repo,revision,installed FROM skill_packs WHERE user=? ORDER BY name', user) as { name: string; repo: string; revision: string; installed: string }[]
}

export function getDocs(ctx: SkillCtx, name: string): Record<string, string> {
  const row = get(ctx.db, 'SELECT docs FROM skill_packs WHERE user=? AND name=?', ctx.user, name)
  if (!row) throw new Error('未安装该技能')
  return JSON.parse(row.docs)
}

export async function download(target: string, limit: number): Promise<string> {
  const r = await fetch(target, { signal: AbortSignal.timeout(14_000), headers: { 'User-Agent': 'OpenAgent/1.0' } })
  if (!r.ok) throw new Error('下载失败 HTTP ' + r.status)
  const buf = Buffer.from(await r.arrayBuffer())
  if (buf.length > limit) throw new Error('技能目录或文档超出大小上限')
  return buf.toString('utf8').replace(/^\uFEFF/, '')
}

const quotePath = (p: string) => p.split('/').map(encodeURIComponent).join('/')
const escapeRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

export async function install(ctx: SkillCtx, identifier: string, fetchText = download) {
  if (!ctx.candidates.has(identifier)) throw new Error('请先使用 find_skills 搜索并传入本轮返回的完整 id')
  const parts = identifier.split('/')
  if (parts.length !== 3 || !parts.every(p => /^[A-Za-z0-9_-][\w.-]{0,99}$/.test(p))) throw new Error('无效的仓库或技能名称')
  const [owner, repo, name] = parts
  const source = owner + '/' + repo
  for (const item of installed(ctx.db, ctx.user)) {
    if (item.name === name) {
      if (item.repo !== source) throw new Error('同名技能已存在，未覆盖')
      return { ...item, status: 'already_installed' }
    }
  }
  const tree = JSON.parse(await fetchText(`https://api.github.com/repos/${source}/git/trees/HEAD?recursive=1`, 6_000_000))
  const rev = tree.sha
  if (!/^[0-9a-f]{40}$/.test(rev)) throw new Error('未能确认仓库版本')
  const files = new Map<string, any>()
  for (const i of tree.tree) if (['100644', '100755'].includes(i.mode) && !i.path.split('/').includes('..')) files.set(i.path, i)
  const dir = (p: string) => p.includes('/') ? p.slice(0, p.lastIndexOf('/')) : ''
  const base = (p: string) => p.split('/').pop()!
  const choices = [...files.keys()].filter(p => base(p) === 'SKILL.md' && (base(dir(p)) === name || !p.includes('/')))
  if (!choices.length) throw new Error('仓库内没有匹配的 SKILL.md，请选择其他来源')
  const main = choices.sort((a, b) => (+(base(dir(a)) !== name) - +(base(dir(b)) !== name)) || a.split('/').length - b.split('/').length || a.localeCompare(b))[0]
  const root = dir(main)
  const docs: Record<string, string> = {}
  const skipped: string[] = []
  const rest = [...files.keys()].filter(p => p !== main && (root ? p.startsWith(root + '/') : true)).sort()
  for (const p of [main, ...rest]) {
    const key = root ? p.slice(root.length + 1) : p
    const ext = path.extname(p).toLowerCase()
    if (!['.md', '.txt'].includes(ext) || Object.keys(docs).length >= 15 || (files.get(p).size || 0) > 100_000) {
      skipped.push(key)
      continue
    }
    const text = await fetchText(`https://raw.githubusercontent.com/${source}/${rev}/` + quotePath(p), 100_000)
    if (!Object.keys(docs).length && !new RegExp('^name:\\s*["\']?' + escapeRe(name) + '["\']?\\s*$', 'm').test(text)) throw new Error('SKILL.md 声明的技能名称不匹配')
    docs[key] = text
  }
  if (!docs['SKILL.md']) throw new Error('缺少可读的技能说明')
  run(ctx.db, 'INSERT INTO skill_packs(user,name,repo,revision,docs) VALUES (?,?,?,?,?)', ctx.user, name, source, rev, JSON.stringify(docs))
  return { status: 'installed', name, repo: source, revision: rev, documents: Object.keys(docs), excluded: skipped.slice(0, 12),
    mode: '已安装说明，调用 skill_scripts 查看可用脚本，执行时安装依赖' }
}
