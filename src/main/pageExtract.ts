// 网页正文抽取：移植自 OpenAgent page_extract.py，用 htmlparser2 替代 Python HTMLParser。
import { Parser } from 'htmlparser2'
import { publicUrl } from './netpolicy'

const SKIP = new Set(['script', 'style', 'noscript', 'template', 'svg', 'canvas', 'iframe', 'nav', 'header', 'footer',
  'aside', 'form', 'button', 'select', 'textarea', 'dialog', 'title', 'object', 'map'])
const VOID = new Set(['br', 'hr', 'img', 'input', 'meta', 'link', 'area', 'base', 'col', 'embed', 'source', 'track', 'wbr', 'param'])
const BLOCK = new Set(['p', 'div', 'section', 'article', 'main', 'li', 'ul', 'ol', 'dl', 'dt', 'dd', 'tr', 'table', 'thead',
  'tbody', 'tfoot', 'caption', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'pre', 'blockquote', 'figure', 'figcaption'])
const NOISE = /(^|[\s_-])(nav|navbar|menu|sidebar|footer|breadcrumbs?|cookie|banner|advert|ads?|share|social|related|comments?|popup|modal|subscribe|newsletter)([\s_-]|$)/i

export interface Page { title: string; text: string; links: { title: string; url: string }[] }

function tidy(parts: string[]): string {
  const lines: string[] = []
  for (const raw of parts.join('').split('\n')) {
    const line = raw.split(/\s+/).filter(Boolean).join(' ').replace(/^\|\s*/, '')
    if (line === '-' || line === '|' || (!line && (!lines.length || !lines[lines.length - 1]))) continue
    lines.push(line)
  }
  return lines.join('\n').trim()
}

export function extractPage(html: string, url: string): Page {
  const stack: { tag: string; noise: boolean; main: boolean }[] = []
  let skip = 0, main = 0, inTitle = false, metaTitle = ''
  const allBuf: string[] = [], mainBuf: string[] = [], title: string[] = []
  const links: [boolean, string, string][] = []
  let anchor: { href: string; parts: string[]; inMain: boolean } | null = null
  const emit = (s: string) => {
    if (skip) return
    allBuf.push(s)
    if (main) mainBuf.push(s)
  }
  const endAnchor = () => {
    if (!anchor) return
    const { href, parts, inMain } = anchor
    anchor = null
    const u = publicUrl(href.trim(), url)
    const t = parts.join('').split(/\s+/).filter(Boolean).join(' ')
    if (u && t) links.push([inMain, t.slice(0, 120), u])
  }
  const parser = new Parser({
    onopentag(tag, attrs) {
      const a: Record<string, string> = {}
      for (const [k, v] of Object.entries(attrs)) a[k.toLowerCase()] = v || ''
      if (tag === 'meta' && (a.property || '').toLowerCase() === 'og:title' && !metaTitle) metaTitle = (a.content || '').trim()
      if (VOID.has(tag)) {
        if (tag === 'br' || tag === 'hr') emit('\n')
        return
      }
      if (tag === 'title') inTitle = true
      const marks = (a.class || '') + ' ' + (a.id || '')
      const noise = SKIP.has(tag) || 'hidden' in a || a['aria-hidden'] === 'true' ||
        (a.style || '').replace(/ /g, '').toLowerCase().includes('display:none') ||
        ['navigation', 'banner', 'contentinfo', 'complementary'].includes(a.role) ||
        (!['html', 'body', 'main', 'article'].includes(tag) && NOISE.test(marks))
      const isMain = tag === 'article' || tag === 'main' || a.role === 'main'
      stack.push({ tag, noise, main: isMain })
      skip += +noise
      main += +isMain
      if (BLOCK.has(tag)) emit('\n')
      if (tag === 'li') emit('- ')
      else if (tag === 'td' || tag === 'th') emit(' | ')
      else if (tag === 'a') {
        endAnchor()
        if (!skip) anchor = { href: a.href || '', parts: [], inMain: !!main }
      }
    },
    onclosetag(tag) {
      if (VOID.has(tag)) return
      if (tag === 'title') inTitle = false
      const top = stack.pop()
      if (!top) return
      if (top.tag === 'a') endAnchor()
      if (BLOCK.has(top.tag)) emit('\n')
      skip -= +top.noise
      main -= +top.main
    },
    ontext(data) {
      if (inTitle) title.push(data)
      else if (!skip) {
        const d = data.replace(/\s+/g, ' ')
        emit(d)
        if (anchor) anchor.parts.push(d)
      }
    }
  }, { decodeEntities: true, lowerCaseTags: true })
  try {
    parser.write(html || '')
    parser.end()
  } catch {
    // 极端畸形输入时保留已解析部分
  }
  endAnchor()
  const full = tidy(allBuf), mainText = tidy(mainBuf)
  const useMain = mainText && (mainText.length >= 0.6 * full.length || mainText.length >= Math.max(200, 0.25 * full.length))
  const text = useMain ? mainText : full
  const pageTitle = title.join('').split(/\s+/).filter(Boolean).join(' ') || metaTitle || (text ? text.split('\n', 1)[0].slice(0, 120) : '')
  const self = publicUrl(url)
  const seen = new Set<string>()
  const out: Page['links'] = []
  const ordered = links.map((l, i) => [l, i] as const).sort((x, y) => (+!x[0][0] - +!y[0][0]) || x[1] - y[1])
  for (const [[, t, u]] of ordered) {
    if (u !== self && !seen.has(u)) {
      seen.add(u)
      out.push({ title: t, url: u })
      if (out.length === 12) break
    }
  }
  return { title: pageTitle, text, links: out }
}
