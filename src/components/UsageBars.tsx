import React from 'react'
import type { ProviderUsageSnapshot, UsageWindow } from '../../shared/types'

function barColor(pct: number): string {
  if (pct >= 90) return 'var(--danger)'
  if (pct >= 70) return 'var(--warn)'
  return 'var(--ok)'
}

export function formatRelativeTime(ts?: number): string {
  if (!ts) return '未读取'
  const diff = Math.max(0, Date.now() - ts)
  const sec = Math.floor(diff / 1000)
  if (sec < 45) return '上次读取 刚刚'
  const min = Math.floor(sec / 60)
  if (min < 60) return `上次读取 ${min} 分钟前`
  const hr = Math.floor(min / 60)
  if (hr < 24) return `上次读取 ${hr} 小时前`
  return `上次读取 ${Math.floor(hr / 24)} 天前`
}

function formatResetTooltip(resetAt: string | null): string | undefined {
  if (!resetAt) return undefined
  const date = new Date(resetAt)
  if (Number.isNaN(date.getTime())) return undefined
  return `重置时间：${date.toLocaleString('zh-CN', { hour12: false })}`
}

export const UsageBars: React.FC<{
  usage: ProviderUsageSnapshot | null
  compact?: boolean
}> = ({ usage, compact = false }) => {
  if (!usage) {
    return <span className="provider-summary-label">用量未读取</span>
  }
  if (usage.status === 'signed-out') {
    return <span className="provider-summary-label">{usage.summaryText || '未登录'}</span>
  }
  if (usage.status === 'unavailable' || usage.status === 'error') {
    return (
      <span className="provider-summary-label" title={usage.errorMessage}>
        {usage.summaryText || '用量不可用'}
      </span>
    )
  }
  if (usage.windows.length === 0) {
    return (
      <span className="provider-summary-label">
        {usage.balanceText || usage.summaryText || '正常'}
      </span>
    )
  }

  const list: UsageWindow[] = compact ? usage.windows.slice(0, 1) : usage.windows.slice(0, 3)

  return (
    <div className="usage-stack" style={compact ? { minWidth: 165 } : undefined}>
      {list.map((w) => (
        <div key={w.id} className="usage-row" title={formatResetTooltip(w.resetAt)}>
          <span className="usage-label">{w.label}</span>
          <div className="usage-track">
            <div
              className="usage-fill"
              style={{ width: `${Math.max(2, w.usedPercent)}%`, background: barColor(w.usedPercent) }}
            />
          </div>
          <span className="usage-pct">已用 {w.usedPercent}%</span>
        </div>
      ))}
    </div>
  )
}
