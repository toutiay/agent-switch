import type { ProviderId, ProviderUsageSnapshot } from '../../../shared/types'
import type { StoredAccountRecord } from '../storage/vault'

export function maxWindowPercent(usage: ProviderUsageSnapshot | null | undefined): number | null {
  if (!usage || usage.status !== 'ok' || usage.windows.length === 0) return null
  return Math.max(...usage.windows.map((w) => w.usedPercent))
}

export function pickNextAutoSwitchCandidate(
  accounts: StoredAccountRecord[],
  activeAccountId: string | null,
  thresholdPercent: number
): StoredAccountRecord | null {
  if (accounts.length < 2) return null
  const active = accounts.find((a) => a.id === activeAccountId)
  if (!active) return null
  const activeUsage = maxWindowPercent(active.usage)
  if (activeUsage === null || activeUsage < thresholdPercent) {
    return null
  }

  for (const candidate of accounts) {
    if (candidate.id === active.id) continue
    if (candidate.paused) continue
    if (candidate.usage?.status === 'signed-out') continue
    const candMax = maxWindowPercent(candidate.usage)
    if (candMax === null || candMax < thresholdPercent) {
      return candidate
    }
  }
  return null
}

export class AutoSwitchScheduler {
  private timer: ReturnType<typeof setInterval> | null = null
  private running = false

  constructor(
    private readonly onTick: () => Promise<void>,
    private readonly getIntervalSeconds: () => Promise<number>,
    private readonly isEnabled: () => Promise<boolean>
  ) {}

  async reconfigure(): Promise<void> {
    if (this.timer) {
      clearInterval(this.timer)
      this.timer = null
    }
    const enabled = await this.isEnabled()
    if (!enabled) return
    const sec = Math.max(60, await this.getIntervalSeconds())
    this.timer = setInterval(() => {
      void this.triggerNow()
    }, sec * 1000)
    this.timer.unref?.()
  }

  async triggerNow(): Promise<void> {
    if (this.running) return
    this.running = true
    try {
      await this.onTick()
    } finally {
      this.running = false
    }
  }

  stop(): void {
    if (this.timer) {
      clearInterval(this.timer)
      this.timer = null
    }
  }
}

export type AutoSwitchEvent = {
  provider: ProviderId
  fromLabel: string
  toLabel: string
  reasonPercent: number
}
