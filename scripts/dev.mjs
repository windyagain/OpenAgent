// 开发模式：Vite 热更新渲染进程，主进程改动需重启本脚本。
import { build } from 'esbuild'
import { createServer } from 'vite'
import { spawn } from 'node:child_process'
import electron from 'electron'

const common = { bundle: true, platform: 'node', target: 'node22', format: 'cjs', sourcemap: true, external: ['electron'] }
await build({ ...common, entryPoints: ['src/main/index.ts'], outfile: 'dist/main/index.js' })
await build({ ...common, entryPoints: ['src/preload/index.ts'], outfile: 'dist/preload/index.js' })
const server = await createServer({ configFile: 'vite.config.mts' })
await server.listen()
const url = server.resolvedUrls.local[0]
const child = spawn(electron, ['.'], { stdio: 'inherit', env: { ...process.env, VITE_DEV_SERVER_URL: url } })
child.on('exit', code => { server.close(); process.exit(code ?? 0) })
