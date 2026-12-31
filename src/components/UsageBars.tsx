import React from 'react'
import type { ProviderUsageSnapshot, UsageWindow } from '../../shared/types'

export function toRemainingPercent(usedPercent: number): number {
  return Math.max(0, Math.min(100, Math.round(100 - usedPercent)))
}

function barColor(remainingPercent: number): string {
  if (remainingPercent <= 10) return 'var(--danger)'
  if (remainingPercent <= 30) return 'var(--warn)'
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

function formatTooltip(w: UsageWindow, remainingPercent: number): string {
  const base = `剩余 ${remainingPercent}%（已用 ${w.usedPercent}%）`
  if (!w.resetAt) return base
  const date = new Date(w.resetAt)
  if (Number.isNaN(date.getTime())) return base
  return `${base} · 重置时间：${date.toLocaleString('zh-CN', { hour12: false })}`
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
      {list.map((w) => {
        const remaining = toRemainingPercent(w.usedPercent)
        return (
          <div key={w.id} className="usage-row" title={formatTooltip(w, remaining)}>
            <span className="usage-label">{w.label}</span>
            <div className="usage-track">
              <div
                className="usage-fill"
                style={{ width: `${remaining > 0 ? Math.max(2, remaining) : 0}%`, background: barColor(remaining) }}
              />
            </div>
            <span className="usage-pct">剩余 {remaining}%</span>
          </div>
        )
      })}
    </div>
  )
}
