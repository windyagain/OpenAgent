// 技能脚本执行：先构建只含依赖的镜像，再在断网、只读、降权容器中运行锁定版本的脚本。移植自 runtime.py。
import { spawn } from 'node:child_process'
import crypto from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import { download, installed, type SkillCtx } from './skills'

const PACKAGES: Record<string, string> = { PIL: 'Pillow', yaml: 'PyYAML', bs4: 'beautifulsoup4', cv2: 'opencv-python-headless', fitz: 'PyMuPDF', docx: 'python-docx', pptx: 'python-pptx', sklearn: 'scikit-learn' }
const COMMON = new Set('pypdf pdfplumber reportlab pandas numpy scipy lxml openpyxl requests pdf2image defusedxml matplotlib imageio imageio_ffmpeg python_dateutil jinja2 cairosvg fontTools pymupdf xlsxwriter pikepdf'.split(' '))
const EXT = new Set(['.py', '.js', '.mjs', '.cjs'])

export interface RuntimeCtx extends SkillCtx {
  packagesRoot: string
  readInput: (name: string) => Buffer
  saveOutput: (name: string, raw: Buffer) => { name: string; bytes: number; verified: boolean }
}

function walk(root: string): string[] {
  const out: string[] = []
  const rec = (d: string) => {
    for (const e of fs.readdirSync(d, { withFileTypes: true })) {
      const p = path.join(d, e.name)
      if (e.isDirectory()) rec(p)
      else if (e.isFile()) out.push(path.relative(root, p))
    }
  }
  rec(root)
  return out
}

async function sources(ctx: RuntimeCtx, name: string): Promise<[string, string[]]> {
  const builtin = path.join(ctx.skillsRoot, name)
  if (/^[a-zA-Z0-9_-]+$/.test(name) && fs.existsSync(path.join(builtin, 'SKILL.md'))) {
    // 应用包内目录未必在 Docker 文件共享范围内，复制到数据目录后再挂载。
    const copy = path.join(ctx.packagesRoot, 'builtin', name)
    fs.rmSync(copy, { recursive: true, force: true })
    fs.cpSync(builtin, copy, { recursive: true })
    return [copy, walk(copy)]
  }
  const item = installed(ctx.db, ctx.user).find(r => r.name === name)
  if (!item) throw new Error('先安装该技能')
  const root = path.join(ctx.packagesRoot, item.revision, name)
  const manifest = path.join(root, 'manifest.json')
  if (fs.existsSync(manifest)) return [root, JSON.parse(fs.readFileSync(manifest, 'utf8'))]
  const tree = JSON.parse(await download(`https://api.github.com/repos/${item.repo}/git/trees/${item.revision}?recursive=1`, 6_000_000))
  const paths: string[] = tree.tree.filter((i: any) => ['100644', '100755'].includes(i.mode) && (i.size || 0) < 300_000 && !i.path.split('/').includes('..') && !i.path.startsWith('/')).map((i: any) => i.path)
  const dir = (p: string) => p.includes('/') ? p.slice(0, p.lastIndexOf('/')) : ''
  const base = (p: string) => p.split('/').pop()!
  const mains = paths.filter(p => base(p) === 'SKILL.md' && (base(dir(p)) === name || !p.includes('/')))
  if (!mains.length) throw new Error('仓库内没有 SKILL.md')
  const main = mains.sort((a, b) => (+(base(dir(a)) !== name) - +(base(dir(b)) !== name)) || a.split('/').length - b.split('/').length)[0]
  const prefix = dir(main)
  const files = paths.filter(p => (!prefix || p.startsWith(prefix + '/')) && (EXT.has(path.extname(p)) || ['requirements.txt', 'package.json'].includes(base(p))))
  if (files.length > 65) throw new Error('脚本包文件过多')
  const keys: string[] = []
  for (const p of files) {
    const rel = prefix ? p.slice(prefix.length + 1) : p
    const dest = path.join(root, rel)
    if (!path.resolve(dest).startsWith(path.resolve(root) + path.sep)) continue
    fs.mkdirSync(path.dirname(dest), { recursive: true })
    fs.writeFileSync(dest, await download(`https://raw.githubusercontent.com/${item.repo}/${item.revision}/` + p.split('/').map(encodeURIComponent).join('/'), 300_000))
    keys.push(rel)
  }
  fs.writeFileSync(manifest, JSON.stringify(keys))
  return [root, keys]
}

export async function describe(ctx: RuntimeCtx, name: string) {
  const [, keys] = await sources(ctx, name)
  return { scripts: keys.filter(k => EXT.has(path.extname(k))), manifests: keys.filter(k => k.endsWith('requirements.txt') || k.endsWith('package.json')) }
}

export function dependencies(root: string, keys: string[], entry: string): string[] {
  const py = entry.endsWith('.py')
  const deps: string[] = []
  const allowedManifests = new Set(['requirements.txt', 'package.json', path.join(path.dirname(entry), py ? 'requirements.txt' : 'package.json')])
  for (const k of keys) {
    if (!allowedManifests.has(k)) continue
    if (py && k.endsWith('requirements.txt')) {
      for (let line of fs.readFileSync(path.join(root, k), 'utf8').split('\n')) {
        line = line.split('#')[0].trim()
        if (!line) continue
        if (!/^[a-zA-Z0-9][a-zA-Z0-9_.-]*(?:\[[\w,.-]+\])?(?:\s*(?:==|>=|<=|~=|>|<)[\d.\w+-]+(?:,[<>=!~.\w-]+)*)?$/.test(line)) throw new Error('不支持该 requirements 声明')
        deps.push(line.replace(/ /g, ''))
      }
    }
    if (!py && k.endsWith('package.json')) {
      for (const [n, v] of Object.entries<string>(JSON.parse(fs.readFileSync(path.join(root, k), 'utf8')).dependencies || {})) {
        if (!/^(?:@[\w.-]+\/)?[\w.-]+$/.test(n) || n.startsWith('-') || !/^[~^*0-9][\w.*+-]*$/.test(v)) throw new Error('不支持该 npm 声明')
        deps.push(n + '@' + v)
      }
    }
  }
  if (py) {
    const src = fs.readFileSync(path.join(root, entry), 'utf8')
    const names = new Set<string>()
    for (const m of src.matchAll(/^\s*(?:from\s+([\w.]+)\s+import|import\s+([\w.,\s]+))/gm)) {
      if (m[1]) names.add(m[1].split('.')[0])
      if (m[2]) m[2].split(',').forEach(x => names.add(x.trim().split(/[.\s]/)[0]))
    }
    for (const n of [...names].sort()) {
      const pkg = PACKAGES[n] || n
      if ((n in PACKAGES || COMMON.has(n)) && !deps.some(x => x.split(/[<>=~[]/)[0].toLowerCase() === pkg.toLowerCase())) deps.push(pkg)
    }
  }
  return [...new Set(deps)].sort()
}

function exec(cmd: string, args: string[], opts: { input?: string; timeout: number }): Promise<{ code: number; out: string }> {
  return new Promise(resolve => {
    const p = spawn(cmd, args, { env: { ...process.env, DOCKER_BUILDKIT: '0' } })
    let out = ''
    const add = (b: Buffer) => { if (out.length < 20_000) out += b.toString() }
    p.stdout.on('data', add)
    p.stderr.on('data', add)
    const t = setTimeout(() => { p.kill('SIGKILL'); resolve({ code: -9, out: out + '\n[timeout]' }) }, opts.timeout)
    p.on('error', e => { clearTimeout(t); resolve({ code: -1, out: String(e.message) }) })
    p.on('close', code => { clearTimeout(t); resolve({ code: code ?? -1, out }) })
    if (opts.input) p.stdin.end(opts.input)
    else p.stdin.end()
  })
}

export async function execute(ctx: RuntimeCtx, name: string, entry: string, args: unknown, inputs: unknown) {
  const [root, keys] = await sources(ctx, name)
  if (!keys.includes(entry) || !EXT.has(path.extname(entry))) throw new Error('请从 skill_scripts 列表选择入口')
  const okList = (v: unknown): v is string[] => Array.isArray(v) && v.length <= 32 && v.every(s => typeof s === 'string' && s.length < 1000)
  if (!okList(args) || !okList(inputs)) throw new Error('参数和输入文件须为字符串数组')
  const py = entry.endsWith('.py')
  const deps = dependencies(root, keys, entry)
  const baseImage = py ? 'python:3.12-slim' : 'node:22-slim'
  let image = baseImage
  if ((await exec('docker', ['version', '--format', '{{.Server.Version}}'], { timeout: 8000 })).code !== 0) throw new Error('本机 Docker 不可用，无法运行技能脚本')
  if (deps.length) {
    image = 'openagent-deps:' + crypto.createHash('sha256').update(JSON.stringify([baseImage, deps])).digest('hex').slice(0, 24)
    if ((await exec('docker', ['image', 'inspect', image], { timeout: 15_000 })).code !== 0) {
      const install = py ? ['python', '-m', 'pip', 'install', '--no-cache-dir', '--only-binary=:all:'] : ['npm', 'install', '--ignore-scripts', '--no-audit', '--no-fund', '--prefix', '/opt/deps']
      const recipe = 'FROM ' + baseImage + '\nRUN ' + JSON.stringify([...install, ...deps]) + '\n'
      const r = await exec('docker', ['build', '--network=default', '-t', image, '-'], { input: recipe, timeout: 200_000 })
      if (r.code) throw new Error('依赖安装失败 ' + r.out.slice(-150))
    }
  }
  fs.mkdirSync(ctx.packagesRoot, { recursive: true })
  const work = fs.mkdtempSync(path.join(ctx.packagesRoot, 'run-'))
  try {
    fs.chmodSync(work, 0o777)
    for (const f of inputs) fs.writeFileSync(path.join(work, path.basename(f)), ctx.readInput(f))
    const cid = 'openagent-' + crypto.randomUUID().replace(/-/g, '')
    const cmd = ['run', '--rm', '--name', cid, '--network=none', '--cap-drop=ALL', '--security-opt=no-new-privileges', '--read-only', '--tmpfs', '/tmp:size=64m',
      '--user', '65534:65534', '--pids-limit=48', '--cpus=1', '--memory=512m', '--ulimit', 'fsize=10485760:10485760',
      '-v', root + ':/skill:ro', '-v', work + ':/work', '-w', '/work', '-e', 'NODE_PATH=/opt/deps/node_modules', '-e', 'PYTHONPATH=/skill',
      image, py ? 'python' : 'node', '/skill/' + entry, ...args]
    const r = await exec('docker', cmd, { timeout: 45_000 })
    if (r.code === -9) {
      await exec('docker', ['rm', '-f', cid], { timeout: 10_000 })
      throw new Error('脚本超时')
    }
    const result = { exit_code: r.code, output: r.out.slice(0, 5000), dependencies: deps, files: [] as any[] }
    if (!r.code) {
      for (const e of fs.readdirSync(work, { withFileTypes: true })) {
        if (inputs.includes(e.name) || !e.isFile()) continue
        const p = path.join(work, e.name)
        if (fs.statSync(p).size > 8_000_000 || result.files.length >= 8) throw new Error('输出过大')
        result.files.push(ctx.saveOutput(e.name, fs.readFileSync(p)))
      }
    }
    return result
  } finally {
    fs.rmSync(work, { recursive: true, force: true })
  }
}
