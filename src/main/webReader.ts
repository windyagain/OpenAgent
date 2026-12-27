// 读取公开网页：逐次检查跳转，连接固定到已校验的 IP，防止 DNS 重绑定。移植自 web_reader.py。
import http from 'node:http'
import https from 'node:https'
import net from 'node:net'
import { extractPage, type Page } from './pageExtract'
import { publicAddress } from './netpolicy'

export type HostAllow = (hostPort: string) => boolean
const MAX = 2_000_000

interface Fetched { status: number; location?: string; type: string; body: Buffer }

function request(u: URL, ip: string | null): Promise<Fetched> {
  const mod = u.protocol === 'https:' ? https : http
  return new Promise((resolve, reject) => {
    const req = mod.request(u, {
      method: 'GET',
      headers: { 'User-Agent': 'OpenAgent/1.0', Accept: 'text/html,text/plain,*/*;q=0.5' },
      timeout: 13_000,
      ...(ip ? {
        servername: net.isIP(u.hostname) ? undefined : u.hostname,
        lookup: (_h: string, opts: any, cb: any) => {
          const family = net.isIPv6(ip) ? 6 : 4
          if (opts && opts.all) cb(null, [{ address: ip, family }])
          else cb(null, ip, family)
        }
      } : {})
    }, res => {
      const chunks: Buffer[] = []
      let size = 0
      res.on('data', (c: Buffer) => {
        size += c.length
        if (size > MAX) {
          req.destroy()
          reject(new Error('网页无法访问或大于 2 MB，换一个来源'))
        } else chunks.push(c)
      })
      res.on('end', () => resolve({ status: res.statusCode || 0, location: res.headers.location, type: String(res.headers['content-type'] || ''), body: Buffer.concat(chunks) }))
      res.on('error', reject)
    })
    req.on('timeout', () => req.destroy(new Error('timeout')))
    req.on('error', () => reject(new Error('网页无法访问或大于 2 MB，换一个来源')))
    req.end()
  })
}

export function decodeBody(raw: Buffer): string {
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(raw).replace(/^\uFEFF/, '')
  } catch {
    return new TextDecoder('gb18030').decode(raw)
  }
}

export async function readPage(target: string, allow: HostAllow = () => false): Promise<Page & { url: string }> {
  for (let i = 0; i < 4; i++) {
    let u: URL
    try {
      u = new URL(target)
    } catch {
      throw new Error('网址无效')
    }
    const port = u.port ? Number(u.port) : null
    const allowed = allow(u.host)
    if (!['http:', 'https:'].includes(u.protocol) || !u.hostname || u.username || u.password || (!allowed && port !== null && ![80, 443].includes(port))) {
      throw new Error('仅支持 HTTP 和 HTTPS 标准端口')
    }
    const host = u.hostname.replace(/^\[|\]$/g, '')
    if (!/^[\p{L}\p{N}.:-]+$/u.test(host)) throw new Error('无效域名')
    u.hash = ''
    const ip = allowed ? null : await publicAddress(host)
    const r = await request(u, ip)
    if (r.status >= 300 && r.status < 400 && r.location) {
      target = new URL(r.location, u).toString()
      continue
    }
    if (r.status !== 200) throw new Error('页面 HTTP ' + r.status)
    const mime = r.type.toLowerCase()
    if (!/^(text\/html|text\/plain|application\/xhtml\+xml|text\/markdown)/.test(mime)) throw new Error('暂不支持该网页格式')
    const text = decodeBody(r.body)
    const page = mime.includes('html') ? extractPage(text, u.toString()) : { title: host, text, links: [] }
    if (page.text.trim().length < 40) throw new Error('无法提取足够正文，请更换来源')
    return { ...page, url: u.toString() }
  }
  throw new Error('跳转过多')
}
