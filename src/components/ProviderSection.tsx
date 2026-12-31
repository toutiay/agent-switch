import React from 'react'
import { ChevronDown, ChevronUp, Plus, RefreshCw, Save, SlidersHorizontal, Users } from 'lucide-react'
import type { ProviderState } from '../../shared/types'
import { PROVIDER_META } from '../../shared/providers'
import { ProviderIcon } from './ProviderIcon'
import { UsageBars } from './UsageBars'
import { AccountRow } from './AccountRow'

type Props = {
  state: ProviderState
  expanded: boolean
  refreshing: boolean
  busy: boolean
  onToggleExpand: () => void
  onRefresh: () => void
  onStartSignIn: () => void
  onSaveCurrent: () => void
  onOpenSettings: () => void
  onSelectAccount: (accountId: string) => void
  onRenameAccount: (accountId: string, name: string | null) => void
  onTogglePauseAccount: (accountId: string, paused: boolean) => void
  onMoveAccount: (accountId: string, delta: -1 | 1) => void
  onRemoveAccount: (accountId: string) => void
}

export const ProviderSection: React.FC<Props> = ({
  state,
  expanded,
  refreshing,
  busy,
  onToggleExpand,
  onRefresh,
  onStartSignIn,
  onSaveCurrent,
  onOpenSettings,
  onSelectAccount,
  onRenameAccount,
  onTogglePauseAccount,
  onMoveAccount,
  onRemoveAccount
}) => {
  const meta = PROVIDER_META[state.id]
  const isSwitchable = meta.category !== 'usage-only'
  const activeAccount = state.accounts.find((a) => a.isActive)
  const displayUsage = activeAccount?.usage ?? state.usage
  const unsavedNative =
    isSwitchable && state.nativeLogin?.detected && !state.nativeLogin.matchedAccountId

  const middleLabel = isSwitchable
    ? activeAccount
      ? activeAccount.displayName || activeAccount.email || '已选账号'
      : state.nativeLogin?.detected
        ? `系统默认 (${state.nativeLogin.email || '已登录'})`
        : '系统默认'
    : '仅用量'

  return (
    <div className="provider-item">
      <div className="provider-header" onClick={onToggleExpand}>
        <div className="provider-left">
          <ProviderIcon id={state.id} size={18} />
          <span className="provider-name">{meta.name}</span>
          {isSwitchable && (
            <span className="provider-count" title="已保存账号数">
              <Users size={12} /> {state.accounts.length}
            </span>
          )}
        </div>

        <div className="provider-middle">
          <span className="provider-summary-label">{middleLabel}</span>
          {!expanded && <UsageBars usage={displayUsage} compact />}
        </div>

        <div className="provider-actions" onClick={(e) => e.stopPropagation()}>
          {isSwitchable && (
            <button
              className="icon-btn"
              title={meta.supportsInAppLogin ? '添加新账号登录' : '保存当前本机 CLI 登录'}
              disabled={busy}
              onClick={() => (meta.supportsInAppLogin ? onStartSignIn() : onSaveCurrent())}
            >
              <Plus size={15} />
            </button>
          )}
          {(meta.configFields.length > 0 || isSwitchable) && (
            <button className="icon-btn" title="提供商设置与凭据配置" onClick={onOpenSettings}>
              <SlidersHorizontal size={14} />
            </button>
          )}
          <button
            className="icon-btn"
            title={expanded ? '收起' : '展开'}
            onClick={onToggleExpand}
          >
            {expanded ? <ChevronUp size={15} /> : <ChevronDown size={15} />}
          </button>
        </div>
      </div>

      {expanded && (
        <div className="provider-body">
          <div className="provider-note-row">
            <span>{meta.description}</span>
            <button
              className="icon-btn"
              title="刷新该提供商状态与用量"
              disabled={refreshing}
              onClick={onRefresh}
            >
              <RefreshCw size={14} className={refreshing ? 'spin' : undefined} />
            </button>
          </div>

          {unsavedNative && (
            <div className="native-banner">
              <div style={{ display: 'flex', flexDirection: 'column', gap: 4, minWidth: 0 }}>
                <span>
                  检测到当前主机已登录 <strong>{state.nativeLogin?.email || meta.name}</strong>
                  {state.nativeLogin?.slot ? ` (${state.nativeLogin.slot})` : ''}，尚未保存到多账号库。
                </span>
                {state.usage && state.usage.windows.length > 0 && (
                  <div style={{ marginTop: 4 }}>
                    <UsageBars usage={state.usage} />
                  </div>
                )}
              </div>
              <div style={{ display: 'flex', gap: 8, flexShrink: 0 }}>
                <button className="btn primary" disabled={busy} onClick={onSaveCurrent}>
                  <Save size={13} style={{ verticalAlign: '-2px', marginRight: 5 }} />
                  保存当前登录
                </button>
                {state.accounts.length === 0 && meta.supportsInAppLogin && (
                  <button className="btn" disabled={busy} onClick={onStartSignIn}>
                    登录新账号
                  </button>
                )}
              </div>
            </div>
          )}

          {isSwitchable ? (
            <>
              {state.accounts.length === 0 && !unsavedNative ? (
                <div className="native-banner" style={{ justifyContent: 'space-between' }}>
                  <span style={{ color: 'var(--text-secondary)' }}>
                    {meta.loginHint || '暂无已保存账号。'}
                  </span>
                  <div style={{ display: 'flex', gap: 8 }}>
                    {meta.supportsSaveCurrent && (
                      <button className="btn" disabled={busy} onClick={onSaveCurrent}>
                        保存当前登录
                      </button>
                    )}
                    {meta.supportsInAppLogin && (
                      <button className="btn primary" disabled={busy} onClick={onStartSignIn}>
                        登录新账号
                      </button>
                    )}
                  </div>
                </div>
              ) : (
                state.accounts.map((acc, idx) => (
                  <AccountRow
                    key={acc.id}
                    account={acc}
                    index={idx}
                    total={state.accounts.length}
                    busy={busy}
                    onSelect={() => onSelectAccount(acc.id)}
                    onRename={(name) => onRenameAccount(acc.id, name)}
                    onTogglePause={(paused) => onTogglePauseAccount(acc.id, paused)}
                    onMove={(delta) => onMoveAccount(acc.id, delta)}
                    onRemove={() => onRemoveAccount(acc.id)}
                  />
                ))
              )}
            </>
          ) : (
            <div className="account-row" style={{ borderTop: '1px solid var(--border)' }}>
              <div className="account-info">
                <div className="account-title">
                  {state.usage?.accountLabel || state.usage?.planLabel || `${meta.name} 用量状态`}
                </div>
                <div className="account-sub">
                  {state.usage?.errorMessage || state.usage?.balanceText || state.usage?.summaryText || '点击右侧刷新或配置凭据'}
                </div>
              </div>
              <div className="account-right">
                <UsageBars usage={state.usage} />
                {meta.configFields.length > 0 && (
                  <button className="btn" onClick={onOpenSettings}>
                    配置凭据
                  </button>
                )}
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  )
}
