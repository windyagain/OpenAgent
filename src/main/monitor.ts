// 可选 Langfuse：默认关闭。只发送阶段名、耗时与 Token 用量，不发送消息、参数、工具结果或用户标识。
import { randomUUID } from 'node:crypto'

const base = (process.env.LANGFUSE_BASE_URL || '').replace(/\/$/, '')
const pub = process.env.LANGFUSE_PUBLIC_KEY || ''
const secret = process.env.LANGFUSE_SECRET_KEY || ''
export const monitorEnabled = process.env.OPENAGENT_LANGFUSE === '1' && !!base && !!pub && !!secret

export function buildBatch(trace: any[], now = new Date()) {
  const traceId = randomUUID()
  const ts = now.toISOString()
  const batch: any[] = [{ id: randomUUID(), type: 'trace-create', timestamp: ts, body: { id: traceId, name: 'openagent.turn', timestamp: ts } }]
  for (const e of trace) {
    const usage = e?.response?.usage || {}
    batch.push({ id: randomUUID(), type: 'span-create', timestamp: ts, body: { id: randomUUID(), traceId, name: String(e.stage), startTime: ts,
      metadata: { elapsed_ms: e.ms ?? null, total_tokens: usage.total_tokens ?? null } } })
  }
  return { batch }
}

export function submit(trace: any[]): void {
  if (!monitorEnabled) return
  fetch(base + '/api/public/ingestion', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: 'Basic ' + Buffer.from(pub + ':' + secret).toString('base64') },
    body: JSON.stringify(buildBatch(trace)),
    signal: AbortSignal.timeout(10_000)
  }).catch(() => console.warn('Trace export failed'))
}
