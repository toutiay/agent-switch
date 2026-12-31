export type AccountSwitchProviderId = 'codex' | 'claude' | 'antigravity'
export type ManagedDataProviderId = 'opencode' | 'devin' | 'muse' | 'muse-desktop'
export type UsageOnlyProviderId =
  | 'gemini'
  | 'grok'
  | 'opencode-go'
  | 'minimax'
  | 'cursor'
  | 'copilot'
  | 'mistral-vibe'
  | 'zcode'
  | 'deepseek'
  | 'kimi'

export type ProviderId =
  | AccountSwitchProviderId
  | ManagedDataProviderId
  | UsageOnlyProviderId

export type ProviderCategory = 'multi-account' | 'managed-data' | 'usage-only'

export type RuntimeLocation = {
  runtime: 'host' | 'wsl'
  wslDistro: string | null
}

export type WslDistroInfo = {
  name: string
  state: 'Running' | 'Stopped' | 'Unknown'
  version: number
  isDefault: boolean
}

export type UsageWindow = {
  id: string
  label: string
  usedPercent: number
  resetAt: string | null
  windowMinutes?: number
  detail?: string
}

export type ProviderUsageSnapshot = {
  status: 'ok' | 'signed-out' | 'unavailable' | 'error'
  updatedAt: number
  planLabel?: string
  accountLabel?: string
  summaryText?: string
  windows: UsageWindow[]
  balanceText?: string
  errorMessage?: string
}

export type SavedAccountSummary = {
  id: string
  provider: ProviderId
  email: string | null
  subject: string | null
  displayName: string | null
  planLabel: string | null
  authMethod: string
  createdAt: number
  updatedAt: number
  paused: boolean
  isActive: boolean
  usage: ProviderUsageSnapshot | null
  meta?: Record<string, string | boolean | null>
}

export type NativeLoginDetection = {
  detected: boolean
  email: string | null
  subject: string | null
  planLabel: string | null
  authMethod: string | null
  matchedAccountId: string | null
  slot?: 'legacy' | 'unified'
  note?: string
}

export type ProviderConfigValues = Record<string, string | boolean>

export type ProviderState = {
  id: ProviderId
  category: ProviderCategory
  accounts: SavedAccountSummary[]
  nativeLogin: NativeLoginDetection | null
  usage: ProviderUsageSnapshot | null
  autoSwitchEnabled: boolean
  config: ProviderConfigValues
  loading?: boolean
}

export type AutoSwitchSettings = {
  enabled: boolean
  thresholdPercent: number
  pollIntervalSeconds: number
  notifyOnSwitch: boolean
  disabledProviders: ProviderId[]
}

export type AppSettings = {
  location: RuntimeLocation
  autoSwitch: AutoSwitchSettings
  minimizeToTray: boolean
  launchAtLogin: boolean
  theme: 'light' | 'dark' | 'system'
}

export type AppSnapshot = {
  platform: 'win32' | 'darwin' | 'linux'
  hostLabel: string
  wslAvailable: boolean
  wslDistros: WslDistroInfo[]
  settings: AppSettings
  providers: Record<ProviderId, ProviderState>
  encryptionKind: string
}

export type SignInFlowPhase =
  | 'idle'
  | 'starting'
  | 'waiting'
  | 'verifying'
  | 'signedIn'
  | 'failed'
  | 'cancelled'

export type SignInFlowStatus = {
  flowId: string
  provider: ProviderId
  phase: SignInFlowPhase
  authUrl: string | null
  deviceCode: string | null
  needsCodePaste: boolean
  message: string
  error: string | null
}
