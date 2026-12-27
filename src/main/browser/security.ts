// 网页会话加固：拒绝本机权限、阻止访问本机与局域网、Agent 受控时只放行 GET/HEAD。
import dns from 'node:dns/promises'
import net from 'node:net'
import type { Session } from 'electron'
import { isFakeIp, isGlobalIp, isLocalName } from '../netpolicy'
import { isAllowedTestHost } from '../env'

export interface PolicyTarget {
  agent: boolean
  controlled: boolean
  setBlocked(reason: string): void
}

export interface PolicyHooks {
  tabFor(webContentsId: number | undefined): PolicyTarget | undefined
  allowPrivate(): boolean
  notice(message: string): void
}

const ALLOWED_PERMISSIONS = new Set(['fullscreen', 'clipboard-sanitized-write'])
const dnsCache = new Map<string, { local: boolean; at: number }>()

async function isPrivateHost(hostname: string): Promise<boolean> {
  const host = hostname.replace(/^\[|\]$/g, '').replace(/\.$/, '').toLowerCase()
  if (net.isIP(host)) return !isGlobalIp(host) && !isFakeIp(host)
  if (isLocalName(host)) return true
  const hit = dnsCache.get(host)
  if (hit && Date.now() - hit.at < 60_000) return hit.local
  let local = false
  try {
    const ips = (await dns.lookup(host, { all: true })).map(a => a.address)
    local = ips.length > 0 && ips.every(ip => !isGlobalIp(ip) && !isFakeIp(ip))
  } catch {
    local = false // 解析失败交给 Chromium 自行报错
  }
  dnsCache.set(host, { local, at: Date.now() })
  return local
}

/** 返回取消原因；空字符串表示放行。 */
export async function decide(url: string, method: string, resourceType: string, target: PolicyTarget | undefined, allowPrivate: boolean): Promise<string> {
  let u: URL
  try {
    u = new URL(url)
  } catch {
    return '无效地址'
  }
  if (['data:', 'blob:', 'about:'].includes(u.protocol)) return ''
  if (!['http:', 'https:', 'ws:', 'wss:'].includes(u.protocol)) return '已阻止 ' + u.protocol + ' 协议'
  if (isAllowedTestHost(u.host)) {
    if (target?.controlled && !['GET', 'HEAD', 'OPTIONS'].includes(method)) return '已阻止 Agent 发出 ' + method + ' 请求（可能产生副作用）'
    return ''
  }
  if (target?.controlled) {
    if (!['GET', 'HEAD', 'OPTIONS'].includes(method)) return '已阻止 Agent 发出 ' + method + ' 请求（可能产生副作用）'
    if (resourceType === 'mainFrame' && u.protocol !== 'https:') return 'Agent 只能打开 HTTPS 页面'
  }
  if (await isPrivateHost(u.hostname)) {
    if (target && !target.agent && !target.controlled && allowPrivate) return ''
    return '已阻止访问本机或局域网地址 ' + u.host
  }
  return ''
}

const secured = new WeakSet<Session>()

export function secureSession(ses: Session, hooks: PolicyHooks): void {
  if (secured.has(ses)) return
  secured.add(ses)
  ses.setUserAgent(ses.getUserAgent().replace(/\s(Electron|openagent-desktop|OpenAgent)\/\S+/gi, ''))
  ses.setSpellCheckerEnabled(false)
  ses.setPermissionRequestHandler((wc, permission, callback, details) => {
    const ok = ALLOWED_PERMISSIONS.has(permission)
    if (!ok) {
      let origin = ''
      try {
        origin = new URL(details.requestingUrl || wc.getURL()).host
      } catch { /* ignore */ }
      hooks.notice(`已拒绝 ${origin || '网页'} 的「${permission}」权限请求`)
    }
    callback(ok)
  })
  ses.setPermissionCheckHandler((_wc, permission) => ALLOWED_PERMISSIONS.has(permission))
  ses.setDevicePermissionHandler(() => false)
  ses.setDisplayMediaRequestHandler((_req, callback) => {
    hooks.notice('已拒绝网页的屏幕共享请求')
    callback({})
  })
  ses.on('select-hid-device', (e, _d, cb) => { e.preventDefault(); cb('') })
  ses.on('select-serial-port', (e, _p, _w, cb) => { e.preventDefault(); cb('') })
  ses.on('select-usb-device', (e, _d, cb) => { e.preventDefault(); cb('') })
  ses.on('will-download', (e, item, wc) => {
    const t = hooks.tabFor(wc?.id)
    if (!t || t.agent || t.controlled) {
      e.preventDefault()
      hooks.notice('已阻止 Agent 标签页下载文件 ' + item.getFilename())
    }
    // 用户标签页走系统保存对话框，由用户选择位置。
  })
  ses.webRequest.onBeforeRequest((details, callback) => {
    const target = hooks.tabFor(details.webContentsId)
    decide(details.url, details.method, details.resourceType, target, hooks.allowPrivate()).then(reason => {
      if (reason) {
        if (details.resourceType === 'mainFrame') target?.setBlocked(reason)
        hooks.notice(reason)
      }
      callback({ cancel: !!reason })
    }, () => callback({ cancel: true }))
  })
}
