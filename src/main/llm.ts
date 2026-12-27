// 百炼 OpenAI 兼容接口：对话补全与向量。基础地址可由 OPENAGENT_API_BASE 覆盖（测试指向本地模拟服务）。
import { config } from './env'
import { apiKey } from './settings'

export class HttpError extends Error {
  constructor(public status: number) {
    super('百炼请求失败（' + status + '）')
  }
}

export type ModelFn = (payload: Record<string, unknown>, signal?: AbortSignal) => Promise<any>

function headers(): Record<string, string> {
  const key = apiKey()
  if (!key) throw new Error('缺少 DASHSCOPE_API_KEY')
  return { 'Content-Type': 'application/json', Authorization: 'Bearer ' + key }
}

async function post(path: string, body: unknown, timeout: number, signal?: AbortSignal): Promise<any> {
  const signals = [AbortSignal.timeout(timeout)]
  if (signal) signals.push(signal)
  const r = await fetch(config.apiBase + path, { method: 'POST', headers: headers(), body: JSON.stringify(body), signal: AbortSignal.any(signals) })
  if (!r.ok) throw new HttpError(r.status)
  return r.json()
}

export const qwen: ModelFn = (payload, signal) => post('/chat/completions', payload, 45_000, signal)

export async function embed(texts: string[], signal?: AbortSignal): Promise<number[][]> {
  const vec: number[][] = []
  for (let i = 0; i < texts.length; i += 10) {
    const res = await post('/embeddings', { model: config.embedModel, input: texts.slice(i, i + 10), dimensions: 512 }, 25_000, signal)
    const data = [...res.data].sort((a: any, b: any) => a.index - b.index)
    vec.push(...data.map((x: any) => x.embedding))
  }
  if (vec.length !== texts.length) throw new Error('向量数量异常')
  return vec
}
