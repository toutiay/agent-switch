import React, { useEffect, useMemo, useState } from 'react'
import { ChevronDown, ChevronRight, RefreshCw, Search, Settings, ShieldCheck, X } from 'lucide-react'
import type { AppSnapshot, ProviderId, SignInFlowStatus } from '../shared/types'
import { PROVIDER_META, PROVIDER_ORDER } from '../shared/providers'
import { ProviderSection } from './components/ProviderSection'
import { AppPreferencesModal, ProviderSettingsModal, SignInModal } from './components/Modals'

const DEFAULT_PINNED: readonly ProviderId[] = [
  'codex',
  'claude',
  'antigravity',
  'muse-desktop',
  'grok',
  'opencode-go',
  'minimax',
  'cursor',
  'copilot'
]

export default function App() {
  const [snapshot, setSnapshot] = useState<AppSnapshot | null>(null)
  const [query, setQuery] = useState('')
  const [expanded, setExpanded] = useState<Record<string, boolean>>({ antigravity: true, 'muse-desktop': true })
  const [showMore, setShowMore] = useState(false)
  const [refreshingAll, setRefreshingAll] = useState(false)
  const [refreshingMap, setRefreshingMap] = useState<Record<string, boolean>>({})
  const [busy, setBusy] = useState(false)
  const [settingsProvider, setSettingsProvider] = useState<ProviderId | null>(null)
  const [showPrefs, setShowPrefs] = useState(false)
  const [signInStatus, setSignInStatus] = useState<SignInFlowStatus | null>(null)
  const [toast, setToast] = useState<{ text: string; isError?: boolean } | null>(null)

  const notify = (text: string, isError = false) => {
    setToast({ text, isError })
    setTimeout(() => {
      setToast((curr) => (curr?.text === text ? null : curr))
    }, 3600)
  }

  useEffect(() => {
    let active = true
    void window.agentSwitch.getSnapshot().then((snap) => {
      if (active) setSnapshot(snap)
    })
    const offSnap = window.agentSwitch.onSnapshotUpdated((snap) => {
      if (active) setSnapshot(snap)
    })
    const offSignIn = window.agentSwitch.onSignInStatusUpdated((status) => {
      if (active) setSignInStatus(status)
    })
    return () => {
      active = false
      offSnap()
      offSignIn()
    }
  }, [])

  useEffect(() => {
    const theme = snapshot?.settings.theme ?? 'light'
    const resolved =
      theme === 'system'
        ? window.matchMedia('(prefers-color-scheme: dark)').matches
          ? 'dark'
          : 'light'
        : theme
    document.documentElement.setAttribute('data-theme', resolved)
  }, [snapshot?.settings.theme])

  const runAction = async (fn: () => Promise<AppSnapshot>, okMsg?: string) => {
    setBusy(true)
    try {
      const next = await fn()
      setSnapshot(next)
      if (okMsg) notify(okMsg)
    } catch (err) {
      notify(err instanceof Error ? err.message : String(err), true)
    } finally {
      setBusy(false)
    }
  }

  const filteredIds = useMemo(() => {
    if (!snapshot) return []
    const q = query.trim().toLowerCase()
    if (!q) return [...PROVIDER_ORDER]
    return PROVIDER_ORDER.filter((id) => {
      const meta = PROVIDER_META[id]
      const state = snapshot.providers[id]
      if (meta.name.toLowerCase().includes(q) || id.includes(q) || meta.description.toLowerCase().includes(q)) {
        return true
      }
      return state.accounts.some(
        (a) =>
          a.email?.toLowerCase().includes(q) ||
          a.displayName?.toLowerCase().includes(q) ||
          a.planLabel?.toLowerCase().includes(q)
      )
    })
  }, [snapshot, query])

  const { primaryIds, secondaryIds } = useMemo(() => {
    if (!snapshot || query.trim()) {
      return { primaryIds: filteredIds, secondaryIds: [] as ProviderId[] }
    }
    const primary: ProviderId[] = []
    const secondary: ProviderId[] = []
    for (const id of filteredIds) {
      const st = snapshot.providers[id]
      const hasData =
        st.accounts.length > 0 ||
        st.nativeLogin?.detected ||
        st.usage?.status === 'ok' ||
        DEFAULT_PINNED.includes(id)
      if (hasData) primary.push(id)
      else secondary.push(id)
    }
    return { primaryIds: primary, secondaryIds: secondary }
  }, [snapshot, filteredIds, query])

  if (!snapshot) {
    return (
      <div className="page-shell">
        <div className="control-card">正在读取本地 AI 账户与加密保险库...</div>
      </div>
    )
  }

  const loc = snapshot.settings.location
  const autoSwitch = snapshot.settings.autoSwitch

  const handleRefreshAll = async () => {
    setRefreshingAll(true)
    try {
      const next = await window.agentSwitch.refreshAll()
      setSnapshot(next)
      notify('已刷新全部提供商状态与用量')
    } catch (err) {
      notify(err instanceof Error ? err.message : '刷新失败', true)
    } finally {
      setRefreshingAll(false)
    }
  }

  const handleRefreshOne = async (id: ProviderId) => {
    setRefreshingMap((m) => ({ ...m, [id]: true }))
    try {
      const next = await window.agentSwitch.refreshProvider(id)
      setSnapshot(next)
    } catch (err) {
      notify(err instanceof Error ? err.message : '刷新失败', true)
    } finally {
      setRefreshingMap((m) => ({ ...m, [id]: false }))
    }
  }

  const renderSection = (id: ProviderId) => {
    const st = snapshot.providers[id]
    return (
      <ProviderSection
        key={id}
        state={st}
        expanded={Boolean(expanded[id])}
        refreshing={Boolean(refreshingMap[id])}
        busy={busy}
        onToggleExpand={() => setExpanded((e) => ({ ...e, [id]: !e[id] }))}
        onRefresh={() => void handleRefreshOne(id)}
        onStartSignIn={() => {
          void window.agentSwitch
            .startSignIn(id)
            .then((status) => setSignInStatus(status))
            .catch((err) => notify(err instanceof Error ? err.message : String(err), true))
        }}
        onSaveCurrent={() =>
          void runAction(() => window.agentSwitch.saveCurrentLogin(id), `已保存当前 ${PROVIDER_META[id].name} 登录`)
        }
        onOpenSettings={() => setSettingsProvider(id)}
        onSelectAccount={(accountId) =>
          void runAction(
            () => window.agentSwitch.selectAccount(id, accountId),
            `已切换 ${PROVIDER_META[id].name} 默认登录`
          )
        }
        onRenameAccount={(accountId, name) =>
          void runAction(() => window.agentSwitch.renameAccount(id, accountId, name), '已更新备注名')
        }
        onTogglePauseAccount={(accountId, paused) =>
          void runAction(
            () => window.agentSwitch.togglePauseAccount(id, accountId, paused),
            paused ? '已暂停自动切换' : '已恢复自动切换'
          )
        }
        onMoveAccount={(accountId, delta) => {
          const ids = st.accounts.map((a) => a.id)
          const idx = ids.indexOf(accountId)
          const nextIdx = idx + delta
          if (idx < 0 || nextIdx < 0 || nextIdx >= ids.length) return
          ;[ids[idx], ids[nextIdx]] = [ids[nextIdx], ids[idx]]
          void runAction(() => window.agentSwitch.reorderAccounts(id, ids))
        }}
        onRemoveAccount={(accountId) =>
          void runAction(() => window.agentSwitch.removeAccount(id, accountId), '已从多账号库移除')
        }
      />
    )
  }

  return (
    <div className="page-shell">
      <div className="top-breadcrumb">
        <div className="top-breadcrumb-left">
          <span>AgentSwitch</span>
          <ChevronRight size={13} />
          <span className="top-breadcrumb-current">AI 提供商账户</span>
        </div>
        <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
          <span title={`加密保险库：${snapshot.encryptionKind}`} style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}>
            <ShieldCheck size={14} color="var(--ok)" />
            已加密
          </span>
          <button className="icon-btn" title="应用偏好设置" onClick={() => setShowPrefs(true)}>
            <Settings size={15} />
          </button>
        </div>
      </div>

      <div className="page-header">
        <h1 className="page-title">AI 账户</h1>
        <span className="host-badge">
          {loc.runtime === 'wsl' ? `WSL · ${loc.wslDistro || '未选择'}` : snapshot.hostLabel}
        </span>
      </div>

      <div className="control-card">
        <div>
          <div className="control-title">账户位置</div>
          <div className="control-desc">选择查看和切换 Codex、Claude 与 Antigravity 账户的环境</div>
        </div>
        <div style={{ display: 'flex', alignItems: 'center' }}>
          <div className="segmented">
            <button
              className={`segmented-btn ${loc.runtime === 'host' ? 'active' : ''}`}
              onClick={() => void runAction(() => window.agentSwitch.setLocation({ runtime: 'host', wslDistro: null }))}
            >
              {snapshot.hostLabel}
            </button>
            {snapshot.platform === 'win32' && (
              <button
                className={`segmented-btn ${loc.runtime === 'wsl' ? 'active' : ''}`}
                disabled={!snapshot.wslAvailable}
                title={snapshot.wslAvailable ? '切换至 WSL 环境' : '本机未检测到 WSL 发行版'}
                onClick={() => {
                  const preferred =
                    snapshot.wslDistros.find((d) => d.isDefault)?.name ?? snapshot.wslDistros[0]?.name ?? null
                  void runAction(() => window.agentSwitch.setLocation({ runtime: 'wsl', wslDistro: preferred }))
                }}
              >
                WSL
              </button>
            )}
          </div>
          {loc.runtime === 'wsl' && snapshot.wslDistros.length > 0 && (
            <select
              className="wsl-select"
              value={loc.wslDistro ?? ''}
              onChange={(e) =>
                void runAction(() => window.agentSwitch.setLocation({ runtime: 'wsl', wslDistro: e.target.value }))
              }
            >
              {snapshot.wslDistros.map((d) => (
                <option key={d.name} value={d.name}>
                  {d.name} ({d.state === 'Running' ? '运行中' : '已停止'})
                </option>
              ))}
            </select>
          )}
        </div>
      </div>

      <div className="control-card">
        <div>
          <div className="control-title">
            自动切换账户 <span className="pill-tag">测试版</span>
          </div>
          <div className="control-desc">
            剩余额度低于 {Math.max(0, 100 - autoSwitch.thresholdPercent)}% 时自动尝试切换至下一个可用账户
          </div>
        </div>
        <button
          className={`switch ${autoSwitch.enabled ? 'on' : ''}`}
          aria-label="切换自动换号开关"
          onClick={() =>
            void runAction(() =>
              window.agentSwitch.updateSettings({
                autoSwitch: { ...autoSwitch, enabled: !autoSwitch.enabled }
              })
            )
          }
        >
          <span className="switch-knob" />
        </button>
      </div>

      <div className="search-row">
        <div className="search-box">
          <Search size={15} color="var(--text-muted)" />
          <input
            className="search-input"
            placeholder="搜索所有提供商和账户..."
            value={query}
            onChange={(e) => setQuery(e.target.value)}
          />
          {query && (
            <button className="icon-btn" style={{ width: 22, height: 22 }} onClick={() => setQuery('')}>
              <X size={13} />
            </button>
          )}
        </div>
        <button
          className="icon-btn bordered"
          title="刷新全部提供商状态与用量"
          disabled={refreshingAll}
          onClick={() => void handleRefreshAll()}
        >
          <RefreshCw size={15} className={refreshingAll ? 'spin' : undefined} />
        </button>
      </div>

      <div className="provider-list">{primaryIds.map(renderSection)}</div>

      {secondaryIds.length > 0 && (
        <>
          <button className="more-toggle" onClick={() => setShowMore((v) => !v)}>
            {showMore ? <ChevronDown size={14} /> : <ChevronRight size={14} />}
            更多提供商（{secondaryIds.length}）
          </button>
          {showMore && (
            <div className="provider-list" style={{ marginTop: 10 }}>
              {secondaryIds.map(renderSection)}
            </div>
          )}
        </>
      )}

      {settingsProvider && (
        <ProviderSettingsModal
          state={snapshot.providers[settingsProvider]}
          onClose={() => setSettingsProvider(null)}
          onSaveConfig={async (cfg) => {
            await runAction(
              () => window.agentSwitch.saveProviderConfig(settingsProvider, cfg),
              `已保存 ${PROVIDER_META[settingsProvider].name} 配置`
            )
          }}
          onToggleProviderAutoSwitch={async (enabled) => {
            const set = new Set(autoSwitch.disabledProviders)
            if (enabled) set.delete(settingsProvider)
            else set.add(settingsProvider)
            await runAction(() =>
              window.agentSwitch.updateSettings({
                autoSwitch: { ...autoSwitch, disabledProviders: [...set] }
              })
            )
          }}
        />
      )}

      {signInStatus && (
        <SignInModal
          status={signInStatus}
          onOpenUrl={(url) => void window.agentSwitch.openExternalUrl(url)}
          onSubmitCode={async (code) => {
            const res = await window.agentSwitch.submitSignInCode(signInStatus.flowId, code)
            if (!res.ok) notify(res.error || '提交失败', true)
          }}
          onCancel={async () => {
            await window.agentSwitch.cancelSignIn(signInStatus.flowId)
            setSignInStatus(null)
          }}
          onClose={() => setSignInStatus(null)}
        />
      )}

      {showPrefs && (
        <AppPreferencesModal
          settings={snapshot.settings}
          encryptionKind={snapshot.encryptionKind}
          onClose={() => setShowPrefs(false)}
          onSave={(patch) => runAction(() => window.agentSwitch.updateSettings(patch), '偏好设置已保存')}
        />
      )}

      {toast && <div className={`toast ${toast.isError ? 'error' : ''}`}>{toast.text}</div>}
    </div>
  )
}
