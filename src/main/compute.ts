// 纯计算工具：四则运算与 CSV/TSV 统计，移植自 capabilities.py 的 calculate 与 summarize_table。

/** 仅支持数字、+ - * / 与括号、一元负号，不使用 eval。 */
export function calculate(expression: string): number {
  if (expression.length > 250) throw new Error('算式过长')
  const s = expression.replace(/\s+/g, '')
  let i = 0
  const fail = (): never => {
    throw new Error('仅支持四则运算')
  }
  const num = (): number => {
    const m = s.slice(i).match(/^(\d+\.?\d*|\.\d+)(e[+-]?\d+)?/i)
    if (!m) return fail()
    i += m[0].length
    return Number(m[0])
  }
  const factor = (): number => {
    if (s[i] === '-') {
      i++
      return -factor()
    }
    if (s[i] === '(') {
      i++
      const v = expr()
      if (s[i] !== ')') fail()
      i++
      return v
    }
    return num()
  }
  const term = (): number => {
    let v = factor()
    while (s[i] === '*' || s[i] === '/') {
      const op = s[i++]
      if (s[i] === '*' || s[i] === '/') fail()
      const r = factor()
      if (op === '/' && r === 0) throw new Error('除数不能为零')
      v = op === '*' ? v * r : v / r
    }
    return v
  }
  const expr = (): number => {
    let v = term()
    while (s[i] === '+' || s[i] === '-') {
      const op = s[i++]
      const r = term()
      v = op === '+' ? v + r : v - r
    }
    return v
  }
  if (!s) fail()
  const v = expr()
  if (i !== s.length) fail()
  if (!(Math.abs(v) < 1e100)) throw new Error('结果超限')
  return v
}

export function parseCsv(text: string, delimiter: string): string[][] {
  const rows: string[][] = []
  let row: string[] = [], cell = '', q = false
  for (let i = 0; i < text.length; i++) {
    const c = text[i]
    if (q) {
      if (c === '"' && text[i + 1] === '"') { cell += '"'; i++ }
      else if (c === '"') q = false
      else cell += c
    } else if (c === '"' && cell === '') q = true
    else if (c === delimiter) { row.push(cell); cell = '' }
    else if (c === '\n' || c === '\r') {
      if (c === '\r' && text[i + 1] === '\n') i++
      row.push(cell); rows.push(row); row = []; cell = ''
    } else cell += c
  }
  if (cell !== '' || row.length) { row.push(cell); rows.push(row) }
  return rows.filter(r => r.length > 1 || r[0] !== '')
}

interface Dec { int: bigint; scale: number; text: string }
function parseDec(raw: string): Dec | null {
  const t = raw.trim()
  const m = t.match(/^([+-]?)(\d*)(?:\.(\d*))?(?:[eE]([+-]?\d+))?$/)
  if (!m || (!m[2] && !m[3])) return null
  const frac = m[3] || ''
  let scale = frac.length - Number(m[4] || 0)
  let int = BigInt((m[1] === '-' ? '-' : '') + ((m[2] || '0') + frac))
  if (scale < 0) { int *= 10n ** BigInt(-scale); scale = 0 }
  return { int, scale, text: t }
}
const rescale = (d: Dec, s: number) => d.int * 10n ** BigInt(s - d.scale)
function show(v: bigint, scale: number): string {
  const neg = v < 0n
  let s = (neg ? -v : v).toString().padStart(scale + 1, '0')
  if (scale) s = s.slice(0, -scale) + '.' + s.slice(-scale)
  return (neg ? '-' : '') + s
}

export function summarizeTable(text: string, tsv: boolean) {
  const rows = parseCsv(text.replace(/^\uFEFF/, ''), tsv ? '\t' : ',')
  const [header, ...data] = rows
  if (!header || !data.length) throw new Error('没有数据行')
  const columns: Record<string, { count: number; total: string; min: string; max: string }> = {}
  header.forEach((col, ci) => {
    const nums: Dec[] = []
    for (const r of data) {
      const v = r[ci]
      if (!v) continue
      const d = parseDec(v)
      if (!d) return
      nums.push(d)
    }
    if (!nums.length) return
    const scale = Math.max(...nums.map(n => n.scale))
    const vals = nums.map(n => rescale(n, scale))
    const total = vals.reduce((a, b) => a + b, 0n)
    let mi = 0, ma = 0
    vals.forEach((v, k) => { if (v < vals[mi]) mi = k; if (v > vals[ma]) ma = k })
    columns[col] = { count: nums.length, total: show(total, scale), min: nums[mi].text, max: nums[ma].text }
  })
  return { rows: data.length, columns }
}
