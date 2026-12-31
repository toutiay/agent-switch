import React, { useEffect, useState } from 'react'
import { Copy, ExternalLink } from 'lucide-react'
import type {
  AppSettings,
  ProviderConfigValues,
  ProviderId,
  ProviderState,
  SignInFlowStatus
} from '../../shared/types'
import { PROVIDER_META } from '../../shared/providers'

export const ProviderSettingsModal: React.FC<{
  state: ProviderState
  onClose: () => void
  onSaveConfig: (cfg: ProviderConfigValues) => Promise<void>
  onToggleProviderAutoSwitch: (enabled: boolean) => Promise<void>
}> = ({ state, onClose, onSaveConfig, onToggleProviderAutoSwitch }) => {
  const meta = PROVIDER_META[state.id]
  const [draft, setDraft] = useState<ProviderConfigValues>({ ...state.config })
  const [saving, setSaving] = useState(false)

  useEffect(() => {
    setDraft({ ...state.config })
  }, [state.id, state.config])

  const submit = async (e: React.FormEvent) => {
    e.preventDefault()
    setSaving(true)
    try {
      await onSaveConfig(draft)
      onClose()
    } finally {
      setSaving(false)
    }
  }

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal-card" onClick={(e) => e.stopPropagation()}>
        <h3 className="modal-title">{meta.name} 设置</h3>
        <p className="modal-sub">{meta.description}</p>

        {meta.category === 'multi-account' && (
          <div className="control-card" style={{ marginBottom: 14, padding: '10px 14px' }}>
            <div>
              <div className="control-title" style={{ fontSize: 13 }}>参与自动切换</div>
              <div className="control-desc">达到用量阈值时自动切换至下一可用账号</div>
            </div>
            <button
              type="button"
              className={`switch ${state.autoSwitchEnabled ? 'on' : ''}`}
              onClick={() => void onToggleProviderAutoSwitch(!state.autoSwitchEnabled)}
            >
              <span className="switch-knob" />
            </button>
          </div>
        )}

        <form onSubmit={submit}>
          {meta.configFields.map((field) => (
            <div className="field-group" key={field.key}>
              {field.type === 'boolean' ? (
                <label style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 10 }}>
                  <span className="field-label" style={{ margin: 0 }}>{field.label}</span>
                  <input
                    type="checkbox"
                    checked={draft[field.key] === true}
                    onChange={(e) => setDraft({ ...draft, [field.key]: e.target.checked })}
                  />
                </label>
              ) : (
                <>
                  <label className="field-label">{field.label}</label>
                  {field.type === 'select' ? (
                    <select
                      className="field-input"
                      value={String(draft[field.key] ?? field.options?.[0]?.value ?? '')}
                      onChange={(e) => setDraft({ ...draft, [field.key]: e.target.value })}
                    >
                      {field.options?.map((o) => (
                        <option key={o.value} value={o.value}>{o.label}</option>
                      ))}
                    </select>
                  ) : (
                    <input
                      className="field-input"
                      type={field.type === 'password' ? 'password' : 'text'}
                      placeholder={field.placeholder}
                      value={String(draft[field.key] ?? '')}
                      onChange={(e) => setDraft({ ...draft, [field.key]: e.target.value })}
                    />
                  )}
                </>
              )}
              {field.help && <div className="field-help">{field.help}</div>}
            </div>
          ))}

          <div className="modal-footer">
            <button type="button" className="btn" onClick={onClose}>关闭</button>
            {meta.configFields.length > 0 && (
              <button type="submit" className="btn primary" disabled={saving}>
                {saving ? '保存中...' : '保存并刷新'}
              </button>
            )}
          </div>
        </form>
      </div>
    </div>
  )
}

export const SignInModal: React.FC<{
  status: SignInFlowStatus
  onOpenUrl: (url: string) => void
  onSubmitCode: (code: string) => Promise<void>
  onCancel: () => Promise<void>
  onClose: () => void
}> = ({ status, onOpenUrl, onSubmitCode, onCancel, onClose }) => {
  const [codeInput, setCodeInput] = useState('')
  const [submitting, setSubmitting] = useState(false)
  const meta = PROVIDER_META[status.provider as ProviderId]
  const done = status.phase === 'signedIn' || status.phase === 'failed' || status.phase === 'cancelled'

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!codeInput.trim()) return
    setSubmitting(true)
    try {
      await onSubmitCode(codeInput.trim())
      setCodeInput('')
    } finally {
      setSubmitting(false)
    }
  }

  return (
    <div className="modal-backdrop">
      <div className="modal-card">
        <h3 className="modal-title">登录 {meta.name} 新账号</h3>
        <p className="modal-sub">{status.message}</p>

        {status.deviceCode && (
          <div className="native-banner" style={{ marginBottom: 12 }}>
            <span>设备授权码：<strong>{status.deviceCode}</strong></span>
            <button className="btn" onClick={() => void navigator.clipboard.writeText(status.deviceCode || '')}>
              <Copy size={13} /> 复制
            </button>
          </div>
        )}

        {status.authUrl && (
          <div className="field-group">
            <label className="field-label">授权链接</label>
            <div style={{ display: 'flex', gap: 6 }}>
              <input className="field-input" readOnly value={status.authUrl} />
              <button className="btn primary" onClick={() => onOpenUrl(status.authUrl!)}>
                <ExternalLink size={13} style={{ verticalAlign: '-2px', marginRight: 4 }} />
                打开
              </button>
            </div>
          </div>
        )}

        {status.needsCodePaste && !done && (
          <form onSubmit={handleSubmit}>
            <div className="field-group">
              <label className="field-label">授权码或回调 URL（若浏览器跳转后 CLI 等待粘贴）</label>
              <div style={{ display: 'flex', gap: 6 }}>
                <input
                  className="field-input"
                  placeholder="粘贴授权码或 http://localhost/... 回调地址"
                  value={codeInput}
                  onChange={(e) => setCodeInput(e.target.value)}
                />
                <button type="submit" className="btn primary" disabled={submitting || !codeInput.trim()}>
                  提交
                </button>
              </div>
            </div>
          </form>
        )}

        {status.error && (
          <div className="field-help" style={{ color: 'var(--danger)', marginTop: 8 }}>{status.error}</div>
        )}

        <div className="modal-footer">
          {done ? (
            <button className="btn primary" onClick={onClose}>完成</button>
          ) : (
            <button className="btn danger" onClick={() => void onCancel()}>取消登录</button>
          )}
        </div>
      </div>
    </div>
  )
}

export const AppPreferencesModal: React.FC<{
  settings: AppSettings
  encryptionKind: string
  onClose: () => void
  onSave: (patch: Partial<AppSettings>) => Promise<void>
}> = ({ settings, encryptionKind, onClose, onSave }) => {
  const [minRemaining, setMinRemaining] = useState(Math.max(0, Math.min(50, 100 - settings.autoSwitch.thresholdPercent)))
  const [pollMin, setPollMin] = useState(Math.max(1, Math.round(settings.autoSwitch.pollIntervalSeconds / 60)))
  const [minimizeToTray, setMinimizeToTray] = useState(settings.minimizeToTray)
  const [launchAtLogin, setLaunchAtLogin] = useState(settings.launchAtLogin)
  const [theme, setTheme] = useState(settings.theme)

  const handleSave = async () => {
    await onSave({
      minimizeToTray,
      launchAtLogin,
      theme,
      autoSwitch: {
        ...settings.autoSwitch,
        thresholdPercent: 100 - Math.max(0, Math.min(50, minRemaining)),
        pollIntervalSeconds: Math.max(60, pollMin * 60)
      }
    })
    onClose()
  }

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal-card" onClick={(e) => e.stopPropagation()}>
        <h3 className="modal-title">应用偏好与安全存储</h3>
        <p className="modal-sub">本地加密后端：{encryptionKind}</p>

        <div className="field-group">
          <label className="field-label">界面外观</label>
          <select className="field-input" value={theme} onChange={(e) => setTheme(e.target.value as AppSettings['theme'])}>
            <option value="light">浅色模式</option>
            <option value="dark">深色模式</option>
            <option value="system">跟随系统</option>
          </select>
        </div>

        <div className="field-group">
          <label className="field-label">自动切换触发阈值（剩余额度低于 %）</label>
          <input
            className="field-input"
            type="number"
            min={0}
            max={50}
            value={minRemaining}
            onChange={(e) => setMinRemaining(Number(e.target.value))}
          />
        </div>

        <div className="field-group">
          <label className="field-label">后台用量轮询周期（分钟）</label>
          <input
            className="field-input"
            type="number"
            min={1}
            max={60}
            value={pollMin}
            onChange={(e) => setPollMin(Number(e.target.value))}
          />
        </div>

        <div className="field-group">
          <label style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
            <span className="field-label" style={{ margin: 0 }}>关闭窗口时最小化到系统托盘</span>
            <input type="checkbox" checked={minimizeToTray} onChange={(e) => setMinimizeToTray(e.target.checked)} />
          </label>
        </div>

        <div className="field-group">
          <label style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
            <span className="field-label" style={{ margin: 0 }}>开机自动启动</span>
            <input type="checkbox" checked={launchAtLogin} onChange={(e) => setLaunchAtLogin(e.target.checked)} />
          </label>
        </div>

        <div className="modal-footer">
          <button className="btn" onClick={onClose}>取消</button>
          <button className="btn primary" onClick={() => void handleSave()}>保存偏好</button>
        </div>
      </div>
    </div>
  )
}
