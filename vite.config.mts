import { defineConfig, type Plugin } from 'vite'
import react from '@vitejs/plugin-react'

// 生产构建注入严格 CSP；开发模式下 React 热更新需要内联脚本，故不注入。
const csp: Plugin = {
  name: 'openagent-csp',
  apply: 'build',
  transformIndexHtml: html => html.replace('<head>', `<head>\n<meta http-equiv="Content-Security-Policy" content="default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: https:; connect-src 'none'; object-src 'none'; frame-src 'none'; base-uri 'none'; form-action 'none'">`)
}

export default defineConfig({
  root: 'src/renderer',
  base: './',
  plugins: [react(), csp],
  build: { outDir: '../../dist/renderer', emptyOutDir: true },
  server: { port: 5178, strictPort: true, host: '127.0.0.1' }
})
