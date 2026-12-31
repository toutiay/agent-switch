import type {
  AppSettings,
  AppSnapshot,
  ProviderConfigValues,
  ProviderId,
  RuntimeLocation,
  SignInFlowStatus
} from './types'

export const IPC_CHANNELS = {
  getSnapshot: 'app:get-snapshot',
  refreshAll: 'app:refresh-all',
  refreshProvider: 'provider:refresh',
  setLocation: 'settings:set-location',
  updateSettings: 'settings:update',
  saveProviderConfig: 'provider:save-config',
  saveCurrentLogin: 'account:save-current',
  selectAccount: 'account:select',
  renameAccount: 'account:rename',
  togglePauseAccount: 'account:toggle-pause',
  reorderAccounts: 'account:reorder',
  removeAccount: 'account:remove',
  startSignIn: 'signin:start',
  submitSignInCode: 'signin:submit-code',
  cancelSignIn: 'signin:cancel',
  openExternalUrl: 'app:open-external',
  snapshotUpdated: 'event:snapshot-updated',
  signInStatusUpdated: 'event:signin-status'
} as const

export interface AgentSwitchApi {
  getSnapshot(): Promise<AppSnapshot>
  refreshAll(): Promise<AppSnapshot>
  refreshProvider(provider: ProviderId): Promise<AppSnapshot>
  setLocation(location: RuntimeLocation): Promise<AppSnapshot>
  updateSettings(patch: Partial<AppSettings>): Promise<AppSnapshot>
  saveProviderConfig(provider: ProviderId, config: ProviderConfigValues): Promise<AppSnapshot>
  saveCurrentLogin(provider: ProviderId): Promise<AppSnapshot>
  selectAccount(provider: ProviderId, accountId: string): Promise<AppSnapshot>
  renameAccount(provider: ProviderId, accountId: string, displayName: string | null): Promise<AppSnapshot>
  togglePauseAccount(provider: ProviderId, accountId: string, paused: boolean): Promise<AppSnapshot>
  reorderAccounts(provider: ProviderId, orderedIds: string[]): Promise<AppSnapshot>
  removeAccount(provider: ProviderId, accountId: string): Promise<AppSnapshot>
  startSignIn(provider: ProviderId, options?: { deviceAuth?: boolean; reauthAccountId?: string }): Promise<SignInFlowStatus>
  submitSignInCode(flowId: string, input: string): Promise<{ ok: boolean; error?: string }>
  cancelSignIn(flowId: string): Promise<void>
  openExternalUrl(url: string): Promise<void>
  onSnapshotUpdated(listener: (snapshot: AppSnapshot) => void): () => void
  onSignInStatusUpdated(listener: (status: SignInFlowStatus) => void): () => void
}
