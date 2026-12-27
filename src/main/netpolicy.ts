// 地址判定：区分公网、内网、本机。纯函数，便于单元测试。
import net from 'node:net'
import dns from 'node:dns/promises'

function v4(ip: string): number[] {
  return ip.split('.').map(Number)
}

function inV4(ip: string, cidr: string): boolean {
  const [base, bits] = cidr.split('/')
  const toInt = (s: string) => v4(s).reduce((acc, x) => acc * 256 + x, 0)
  const size = 2 ** (32 - Number(bits))
  return Math.floor(toInt(ip) / size) === Math.floor(toInt(base) / size)
}

const V4_PRIVATE = ['0.0.0.0/8', '10.0.0.0/8', '100.64.0.0/10', '127.0.0.0/8', '169.254.0.0/16', '172.16.0.0/12', '192.0.0.0/24',
  '192.0.2.0/24', '192.168.0.0/16', '198.18.0.0/15', '198.51.100.0/24', '203.0.113.0/24', '224.0.0.0/4', '240.0.0.0/4']

/** 本地代理（如 fake-ip 模式）常把域名解析到 198.18.0.0/15。 */
export function isFakeIp(ip: string): boolean {
  return net.isIPv4(ip) && inV4(ip, '198.18.0.0/15')
}

function expandV6(ip: string): number[] {
  let s = ip.toLowerCase().replace(/^\[|\]$/g, '').split('%')[0]
  const tail = s.match(/(\d+\.\d+\.\d+\.\d+)$/)
  if (tail) {
    const p = v4(tail[1])
    s = s.slice(0, -tail[1].length) + ((p[0] << 8) | p[1]).toString(16) + ':' + ((p[2] << 8) | p[3]).toString(16)
  }
  const [head, rest] = s.split('::')
  const h = head ? head.split(':') : []
  const r = rest !== undefined ? (rest ? rest.split(':') : []) : []
  const fill = rest !== undefined ? Array(8 - h.length - r.length).fill('0') : []
  return [...h, ...fill, ...r].map(x => parseInt(x || '0', 16))
}

export function isGlobalIp(raw: string): boolean {
  const ip = raw.replace(/^\[|\]$/g, '')
  if (net.isIPv4(ip)) {
    if (ip === '255.255.255.255') return false
    return !V4_PRIVATE.some(c => inV4(ip, c))
  }
  if (!net.isIPv6(ip)) return false
  const w = expandV6(ip)
  if (w.slice(0, 5).every(x => x === 0) && w[5] === 0xffff) {
    return isGlobalIp(`${w[6] >> 8}.${w[6] & 255}.${w[7] >> 8}.${w[7] & 255}`)
  }
  if (w[0] < 0x2000 || w[0] > 0x3fff) return false // 仅 2000::/3 为全球单播
  if (w[0] === 0x2001 && w[1] === 0x0db8) return false
  if (w[0] === 0x2001 && w[1] < 0x0200) return false
  if (w[0] === 0x2002) return false
  return true
}

const LOCAL_SUFFIX = ['.localhost', '.local', '.internal', '.lan', '.home.arpa']

export function isLocalName(host: string): boolean {
  const h = host.toLowerCase().replace(/\.$/, '')
  return h === 'localhost' || LOCAL_SUFFIX.some(s => h.endsWith(s)) || (!h.includes('.') && !net.isIP(h.replace(/^\[|\]$/g, '')))
}

/** 仅保留公开 http(s) 链接并去掉片段，拒绝内网、本机与带凭据地址。 */
export function publicUrl(href: string, base?: string): string | null {
  let u: URL
  try {
    u = base ? new URL(href, base) : new URL(href)
  } catch {
    return null
  }
  if (!['http:', 'https:'].includes(u.protocol) || !u.hostname || u.username || u.password) return null
  const host = u.hostname.replace(/\.$/, '').replace(/^\[|\]$/g, '')
  if (net.isIP(host)) {
    if (!isGlobalIp(host)) return null
  } else if (isLocalName(host)) return null
  return u.protocol + '//' + u.host.toLowerCase() + (u.pathname || '/') + u.search
}

/** 解析主机并确认全部地址为公网；遇到 fake-ip 时改用 Google 公共 DNS，与 Python 版一致。 */
export async function publicAddress(host: string): Promise<string> {
  let ips: string[]
  const bare = host.replace(/^\[|\]$/g, '')
  if (net.isIP(bare)) ips = [bare]
  else {
    ips = (await dns.lookup(host, { all: true })).map(a => a.address)
    if (ips.some(isFakeIp)) {
      const r = await fetch('https://dns.google/resolve?type=A&name=' + encodeURIComponent(host), { signal: AbortSignal.timeout(6000) })
      const j: any = await r.json()
      ips = (j.Answer || []).filter((a: any) => a.type === 1).map((a: any) => a.data)
    }
  }
  if (!ips.length || !ips.every(isGlobalIp)) throw new Error('仅可读取公开网页')
  return ips.find(i => net.isIPv4(i)) || ips[0]
}
