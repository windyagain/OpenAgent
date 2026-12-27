// 模拟花店（第一集）：按商品、库存与配送条件计算报价；模型没有下单工具，下单需用户在界面确认。
// 订单以报价编号 ref 唯一约束去重，回执丢失后可按同一编号查单与重试。
import { randomUUID } from 'node:crypto'
import { all, get, run, type DB } from './db'

export const CATALOG = [
  { id: 'SF-L', name: '向日葵大束', keywords: '向日葵 太阳花 大束', price: 188, stock: 5 },
  { id: 'SF-S', name: '向日葵小束', keywords: '向日葵 太阳花 小束', price: 158, stock: 8 },
  { id: 'RS-11', name: '红玫瑰 11 枝', keywords: '玫瑰 红玫瑰 表白 纪念日', price: 199, stock: 3 },
  { id: 'LY-6', name: '香水百合 6 枝', keywords: '百合 探望 祝福', price: 168, stock: 0 },
  { id: 'CN-M', name: '康乃馨混搭', keywords: '康乃馨 母亲 妈妈 生日 感恩', price: 128, stock: 12 },
  { id: 'TL-10', name: '郁金香 10 枝', keywords: '郁金香 春天 生日', price: 219, stock: 4 }
]

export function initStock(db: DB): void {
  for (const c of CATALOG) run(db, 'INSERT OR IGNORE INTO flower_stock VALUES(?,?)', c.id, c.stock)
}

function stock(db: DB, id: string): number {
  return Number(get(db, 'SELECT stock FROM flower_stock WHERE item=?', id)?.stock ?? 0)
}

export function search(db: DB, keyword: string) {
  const k = keyword.trim()
  const hits = CATALOG.filter(c => (c.name + ' ' + c.keywords).includes(k) || k.split(/\s+/).some(w => w && (c.name + c.keywords).includes(w)))
  const list = (hits.length ? hits : CATALOG).map(c => ({ item_id: c.id, name: c.name, price: c.price, stock: stock(db, c.id) }))
  return { items: list, note: (hits.length ? '' : '没有完全匹配的商品，以下为全部在售商品。') + '价格不含配送费，报价请用 flower_quote' }
}

const pad = (n: number) => String(n).padStart(2, '0')
const fmt = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`

/** 最早送达：当前时间 + 3 小时，取整到半点；营业送达时段 9:00–20:00。 */
export function earliest(now: Date): Date {
  const d = new Date(now.getTime() + 3 * 3600_000)
  d.setSeconds(0, 0)
  d.setMinutes(d.getMinutes() <= 30 ? 30 : 60)
  if (d.getHours() < 9) d.setHours(9, 0)
  if (d.getHours() >= 20) {
    d.setDate(d.getDate() + 1)
    d.setHours(9, 0)
  }
  return d
}

export function quote(db: DB, user: string, sid: string, itemId: string, address: string, deadline: string, now = new Date()) {
  const c = CATALOG.find(x => x.id === itemId)
  if (!c) throw new Error('没有这个商品编号，请先 flower_search')
  if (stock(db, c.id) <= 0) throw new Error(c.name + ' 已售罄')
  if (address.trim().length < 4 || address.length > 120) throw new Error('请提供完整的配送地址')
  const m = deadline.trim().match(/^(\d{4})-(\d{2})-(\d{2})[ T](\d{2}):(\d{2})$/)
  if (!m) throw new Error('deadline 格式应为 YYYY-MM-DD HH:MM')
  const due = new Date(+m[1], +m[2] - 1, +m[3], +m[4], +m[5])
  const eta = earliest(now)
  if (due < eta) throw new Error('无法在截止时间前送达，最早可送达 ' + fmt(eta))
  const delivery = /郊|县|镇|村/.test(address) ? 35 : 20
  const ref = randomUUID().replace(/-/g, '')
  const expires = new Date(now.getTime() + 30 * 60_000)
  run(db, 'INSERT INTO quotes(ref,user,sid,item,name,price,delivery,total,address,deadline,eta,expires) VALUES(?,?,?,?,?,?,?,?,?,?,?,?)',
    ref, user, sid, c.id, c.name, c.price, delivery, c.price + delivery, address.trim(), fmt(due), fmt(eta), expires.toISOString())
  return { ref, item_id: c.id, item: c.name, price: c.price, delivery, total: c.price + delivery, eta: fmt(eta), deadline: fmt(due), address: address.trim(),
    valid_until: fmt(expires), status: '仅报价，未下单。请提示用户在界面点击确认下单。' }
}

export function confirm(db: DB, user: string, sid: string, ref: string, lost = false, now = new Date()) {
  const q = get(db, 'SELECT * FROM quotes WHERE ref=? AND user=? AND sid=?', ref, user, sid)
  if (!q) throw new Error('请先在本会话获取报价')
  const existing = get(db, 'SELECT id FROM orders WHERE ref=?', ref)
  if (!existing) {
    if (new Date(q.expires) < now) throw new Error('报价已过期，请重新报价')
    if (stock(db, q.item) <= 0) throw new Error(q.name + ' 已售罄')
    run(db, 'INSERT INTO orders(user,ref) VALUES(?,?)', user, ref)
    run(db, 'UPDATE flower_stock SET stock=stock-1 WHERE item=?', q.item)
  }
  const oid = Number(get(db, 'SELECT id FROM orders WHERE ref=?', ref)!.id)
  return lost ? { ref, status: '回执丢失，请查单' } : { ref, status: '模拟下单成功', id: oid }
}

export function lookup(db: DB, user: string, ref: string) {
  const row = get(db, 'SELECT id,created FROM orders WHERE user=? AND ref=?', user, ref)
  return { ref, id: row ? Number(row.id) : null, count: row ? 1 : 0, created: row?.created ?? null }
}

export function sessionQuotes(db: DB, user: string, sid: string) {
  return all(db, `SELECT q.ref,q.turn,q.name AS item,q.price,q.delivery,q.total,q.eta,q.address,o.id AS orderId
    FROM quotes q LEFT JOIN orders o ON o.ref=q.ref WHERE q.user=? AND q.sid=? AND q.turn IS NOT NULL ORDER BY q.created`, user, sid)
    .map(r => ({ ...r, orderId: r.orderId == null ? null : Number(r.orderId) })) as any[]
}
