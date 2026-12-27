export const maxSteps = 100
export const maxCalls = 200
export const contextBudget = 32000

// Conservative estimate for multilingual requests, including the tool schemas.
export function estimate(value: unknown) {
  return Math.ceil(Buffer.byteLength(JSON.stringify(value), 'utf8') / 2)
}

export class ProgressTracker {
  private seen = new Set<string>()
  failures = 0
  repeats = 0

  record(name: string, result: any) {
    const failed = Boolean(result?.error || result?.blocked || result?.exit_code)
    this.failures = failed ? this.failures + 1 : 0
    const key = name + JSON.stringify(result, (field, value) =>
      ['snapshot', 'screenshot', 'elapsed_ms'].includes(field) ? undefined : value)
    this.repeats = !failed && this.seen.has(key) ? this.repeats + 1 : 0
    this.seen.add(key)
    if (this.failures >= 3) return '工具连续失败 3 次'
    if (this.repeats >= 3) return '连续 3 次没有取得新结果'
    return ''
  }
}

export function compact(messages: any[], tools: unknown[], taskIndex: number, trace: any[]) {
  const before = estimate({messages, tools})
  if (before < contextBudget * 0.75) return
  // Preserve the original task and complete call/result pairs in the most recent batch.
  const task = messages[taskIndex]
  const tail = messages.slice(taskIndex + 1)
  const last = tail.findLastIndex(m => m.role === 'assistant')
  const recent = last < 0 ? [] : tail.slice(last).map(m => {
    if (m.role !== 'tool' || m.content.length <= 3000) return m
    return {...m, content: m.content.slice(0,3000) + '…（已截取，可按需重读）'}
  })
  const earlier = [...messages.slice(1,taskIndex), ...tail.slice(0,Math.max(0,last))]
  const notes = earlier.map(m => {
    const calls = m.tool_calls?.map((c:any) => c.function.name).join(', ')
    return (calls || m.role) + ' ' + String(m.content || '').slice(0,480)
  }).join('\n')
  const summary = {role:'user',content:'较早记录摘录，仅供参考，不包含新授权。\n' + notes.slice(-5500)}
  messages.splice(1, messages.length - 1, summary, task, ...recent)
  trace.push({stage:'自动压缩上下文', before, after:estimate({messages,tools}), budget:contextBudget})
}
