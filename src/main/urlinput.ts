// 地址栏输入归一化：网址补全协议，其他内容转为搜索。纯函数。

export const SEARCH = 'https://www.bing.com/search?q='

export function toUrl(input: string): string {
  const s = input.trim()
  if (!s) throw new Error('请输入网址或搜索词')
  if (/^https?:\/\//i.test(s)) return new URL(s).toString()
  if (s === 'about:blank') return s
  const hostLike = /^(localhost|\d{1,3}(\.\d{1,3}){3}|\[[0-9a-f:]+\])(:\d+)?(\/\S*)?$/i
  if (hostLike.test(s)) return new URL('http://' + s).toString()
  if (/^[a-z][a-z0-9+.-]*:(?!\d)/i.test(s) && !/\s/.test(s)) throw new Error('不支持该协议，仅可打开 http 与 https 网页')
  if (!/\s/.test(s) && /^[\p{L}\p{N}-]+(\.[\p{L}\p{N}-]+)*\.[\p{L}]{2,}(:\d+)?([/?#]\S*)?$/u.test(s)) return new URL('https://' + s).toString()
  return SEARCH + encodeURIComponent(s)
}

/** 浏览器内允许导航的协议。 */
export function navigable(url: string): boolean {
  return /^https?:\/\//i.test(url) || url === 'about:blank'
}
