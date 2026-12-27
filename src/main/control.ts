// 单次运行的控制：暂停、继续、接管浏览器、停止。
import { StoppedError } from './agent'
import type { RunStatus } from '../shared/types'

export class RunControl {
  running = false
  paused = false
  takenOver = false
  usesBrowser = false
  stage = ''
  /** 每次暂停加一，Agent 浏览器据此判断控件编号是否可能失效。 */
  pauseCount = 0
  abort = new AbortController()
  private waiters: (() => void)[] = []

  constructor(private onChange: (s: RunStatus) => void) {}

  status(): RunStatus {
    return { running: this.running, paused: this.paused, takenOver: this.takenOver, usesBrowser: this.usesBrowser, stage: this.stage }
  }

  /** 当前运行的 Agent 浏览器订阅：暂停或接管时把标签页交还用户，解除「仅 GET」限制。 */
  browserHook: ((controlled: boolean) => void) | null = null

  private emit(): void {
    this.browserHook?.(this.running && !this.paused && !this.takenOver)
    this.onChange(this.status())
  }

  private wake(): void {
    const w = this.waiters
    this.waiters = []
    w.forEach(f => f())
  }

  begin(): AbortSignal {
    this.running = true
    this.paused = false
    this.takenOver = false
    this.usesBrowser = false
    this.stage = '准备'
    this.abort = new AbortController()
    this.emit()
    return this.abort.signal
  }

  end(): void {
    this.running = false
    this.paused = false
    this.stage = ''
    this.wake()
    this.emit()
  }

  setStage(stage: string): void {
    this.stage = stage
    this.emit()
  }

  markBrowser(): void {
    if (!this.usesBrowser) {
      this.usesBrowser = true
      this.emit()
    }
  }

  apply(action: string): RunStatus {
    if (!this.running) return this.status()
    if (action === 'pause' && !this.takenOver) {
      if (!this.paused) this.pauseCount++
      this.paused = true
    }
    else if (action === 'resume') this.paused = false
    else if (action === 'takeover') {
      this.takenOver = true
      this.paused = false
    } else if (action === 'stop') {
      this.paused = false
      this.abort.abort()
    } else throw new Error('未知操作')
    this.wake()
    this.emit()
    return this.status()
  }

  /** 暂停时等待；返回是否等待过。 */
  async waitIfPaused(): Promise<boolean> {
    let waited = false
    while (this.paused && !this.abort.signal.aborted) {
      waited = true
      await new Promise<void>(r => this.waiters.push(r))
    }
    if (this.abort.signal.aborted) throw new StoppedError()
    return waited
  }

  /** 浏览器步骤前的关卡：暂停则等待，被接管则拒绝。 */
  async browserGate(): Promise<boolean> {
    const waited = await this.waitIfPaused()
    if (this.takenOver) throw new Error('用户已接管浏览器。请停止浏览器操作，并向用户说明已完成和未完成的步骤。')
    return waited
  }
}
