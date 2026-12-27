// Python 课程源码已包含于 resources/course-core。
// 构建：esbuild 打包主进程与 preload，Vite 构建渲染进程。
import { build } from 'esbuild'
import { build as viteBuild } from 'vite'
import { rmSync } from 'node:fs'

rmSync('dist', { recursive: true, force: true })
const common = { bundle: true, platform: 'node', target: 'node22', format: 'cjs', sourcemap: true, external: ['electron'], logLevel: 'warning' }
await build({ ...common, entryPoints: ['src/main/index.ts'], outfile: 'dist/main/index.js' })
await build({ ...common, entryPoints: ['src/preload/index.ts'], outfile: 'dist/preload/index.js' })
await build({ ...common, entryPoints: ['src/course-mcp/server.ts'], outfile:'resources/course-mcp/server.cjs', sourcemap:false })
await viteBuild({ configFile: 'vite.config.mts', logLevel: 'warn' })
console.log('构建完成 → dist/')
