import React, { useEffect, useRef, useState } from 'react'
import { ArrowDown, ArrowUp, MoreHorizontal, Pause, Pencil, Play, Trash2 } from 'lucide-react'
import type { SavedAccountSummary } from '../../shared/types'
import { UsageBars, formatRelativeTime } from './UsageBars'

type Props = {
  account: SavedAccountSummary
  index: number
  total: number
  busy: boolean
  onSelect: () => void
  onRename: (name: string | null) => void
  onTogglePause: (paused: boolean) => void
  onMove: (delta: -1 | 1) => void
  onRemove: () => void
}

export const AccountRow: React.FC<Props> = ({
  account,
  index,
  total,
  busy,
  onSelect,
  onRename,
  onTogglePause,
  onMove,
  onRemove
}) => {
  const [menuOpen, setMenuOpen] = useState(false)
  const [editing, setEditing] = useState(false)
  const [draftName, setDraftName] = useState(account.displayName ?? '')
  const menuRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    if (!menuOpen) return
    const close = (e: MouseEvent) => {
      if (menuRef.current && !menuRef.current.contains(e.target as Node)) {
        setMenuOpen(false)
      }
    }
    document.addEventListener('mousedown', close)
    return () => document.removeEventListener('mousedown', close)
  }, [menuOpen])

  const primaryTitle = account.displayName || account.email || `账号 ${account.id.slice(0, 8)}`
  const secondaryEmail = account.displayName && account.email ? `${account.email} · ` : ''
  const planSuffix = account.planLabel ? `${account.planLabel} · ` : ''

  const commitRename = () => {
    setEditing(false)
    const next = draftName.trim() || null
    if (next !== account.displayName) {
      onRename(next)
    }
  }

  return (
    <div className="account-row">
      <div className="account-info">
        {editing ? (
          <div style={{ display: 'flex', gap: 6, alignItems: 'center' }}>
            <input
              className="field-input"
              style={{ height: 28, maxWidth: 220 }}
              value={draftName}
              placeholder="输入自定义备注名（留空恢复邮箱）"
              autoFocus
              onChange={(e) => setDraftName(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') commitRename()
                if (e.key === 'Escape') setEditing(false)
              }}
              onBlur={commitRename}
            />
          </div>
        ) : (
          <div className="account-name-line">
            <span className="account-title">{primaryTitle}</span>
            {account.isActive && <span className="active-badge">当前使用</span>}
            {account.paused && <span className="paused-badge">已暂停自动切换</span>}
          </div>
        )}
        <div className="account-sub">
          {secondaryEmail}
          {planSuffix}
          {formatRelativeTime(account.usage?.updatedAt ?? account.updatedAt)}
        </div>
      </div>

      <div className="account-right">
        <UsageBars usage={account.usage} />

        {!account.isActive && (
          <button className="btn" disabled={busy} onClick={onSelect}>
            切换
          </button>
        )}

        <div className="menu-wrap" ref={menuRef}>
          <button
            className="icon-btn"
            aria-label="更多操作"
            onClick={() => setMenuOpen((v) => !v)}
          >
            <MoreHorizontal size={16} />
          </button>
          {menuOpen && (
            <div className="dropdown-menu">
              <button
                className="dropdown-item"
                onClick={() => {
                  setMenuOpen(false)
                  setDraftName(account.displayName ?? '')
                  setEditing(true)
                }}
              >
                <Pencil size={14} /> 重命名
              </button>
              <button
                className="dropdown-item"
                onClick={() => {
                  setMenuOpen(false)
                  onTogglePause(!account.paused)
                }}
              >
                {account.paused ? <Play size={14} /> : <Pause size={14} />}
                {account.paused ? '恢复自动切换' : '暂停自动切换'}
              </button>
              {total > 1 && index > 0 && (
                <button
                  className="dropdown-item"
                  onClick={() => {
                    setMenuOpen(false)
                    onMove(-1)
                  }}
                >
                  <ArrowUp size={14} /> 上移优先级
                </button>
              )}
              {total > 1 && index < total - 1 && (
                <button
                  className="dropdown-item"
                  onClick={() => {
                    setMenuOpen(false)
                    onMove(1)
                  }}
                >
                  <ArrowDown size={14} /> 下移优先级
                </button>
              )}
              <button
                className="dropdown-item danger"
                onClick={() => {
                  setMenuOpen(false)
                  onRemove()
                }}
              >
                <Trash2 size={14} /> 从库中移除
              </button>
            </div>
          )}
        </div>
      </div>
    </div>
  )
}
