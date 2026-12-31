import { contextBridge, ipcRenderer } from 'electron'
import type { AgentSwitchApi } from '../../shared/ipc'
import type { AppSnapshot, SignInFlowStatus } from '../../shared/types'

// Sandboxed Electron preloads cannot require relative JS modules at runtime; keep channel names inline.
const CH = {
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

const api: AgentSwitchApi = {
  getSnapshot: () => ipcRenderer.invoke(CH.getSnapshot),
  refreshAll: () => ipcRenderer.invoke(CH.refreshAll),
  refreshProvider: (provider) => ipcRenderer.invoke(CH.refreshProvider, provider),
  setLocation: (location) => ipcRenderer.invoke(CH.setLocation, location),
  updateSettings: (patch) => ipcRenderer.invoke(CH.updateSettings, patch),
  saveProviderConfig: (provider, config) => ipcRenderer.invoke(CH.saveProviderConfig, provider, config),
  saveCurrentLogin: (provider) => ipcRenderer.invoke(CH.saveCurrentLogin, provider),
  selectAccount: (provider, accountId) => ipcRenderer.invoke(CH.selectAccount, provider, accountId),
  renameAccount: (provider, accountId, displayName) =>
    ipcRenderer.invoke(CH.renameAccount, provider, accountId, displayName),
  togglePauseAccount: (provider, accountId, paused) =>
    ipcRenderer.invoke(CH.togglePauseAccount, provider, accountId, paused),
  reorderAccounts: (provider, orderedIds) => ipcRenderer.invoke(CH.reorderAccounts, provider, orderedIds),
  removeAccount: (provider, accountId) => ipcRenderer.invoke(CH.removeAccount, provider, accountId),
  startSignIn: (provider, options) => ipcRenderer.invoke(CH.startSignIn, provider, options),
  submitSignInCode: (flowId, input) => ipcRenderer.invoke(CH.submitSignInCode, flowId, input),
  cancelSignIn: (flowId) => ipcRenderer.invoke(CH.cancelSignIn, flowId),
  openExternalUrl: (url) => ipcRenderer.invoke(CH.openExternalUrl, url),
  onSnapshotUpdated: (listener) => {
    const wrapped = (_event: Electron.IpcRendererEvent, snap: AppSnapshot) => listener(snap)
    ipcRenderer.on(CH.snapshotUpdated, wrapped)
    return () => ipcRenderer.removeListener(CH.snapshotUpdated, wrapped)
  },
  onSignInStatusUpdated: (listener) => {
    const wrapped = (_event: Electron.IpcRendererEvent, status: SignInFlowStatus) => listener(status)
    ipcRenderer.on(CH.signInStatusUpdated, wrapped)
    return () => ipcRenderer.removeListener(CH.signInStatusUpdated, wrapped)
  }
}

contextBridge.exposeInMainWorld('agentSwitch', api)
