import { app, BrowserWindow, ipcMain, Notification, shell } from 'electron'
import { execFileSync } from 'node:child_process'
import { dirname, join } from 'node:path'
import { IPC_CHANNELS } from '../../shared/ipc'
import { PROVIDER_META } from '../../shared/providers'
import { EncryptedVaultStore } from './storage/vault'
import { createElectronSecretSealer } from './storage/electron-sealer'
import { AccountManager } from './services/account-manager'
import { loadIconFromAssets, TrayManager } from './tray/tray-manager'

/**
 * Electron 35 (Chromium 134+) runs Windows GPU & Renderer processes inside an AppContainer
 * sandbox that requires read+execute access for ALL APPLICATION PACKAGES (S-1-15-2-1) on the
 * executable directory. Per-user AppData\Local\Programs and %TEMP% (portable) folders often
 * omit this ACE, causing GPU/Renderer crashes (-2147483645). Grant RX before spawning children.
 */
function ensureWindowsAppContainerReadAccess(): void {
  if (process.platform !== 'win32' || !app.isPackaged) return
  try {
    const execDir = dirname(process.execPath)
    const acl = execFileSync('icacls.exe', [execDir], {
      encoding: 'utf8',
      timeout: 3_000,
      windowsHide: true
    })
    if (/ALL APPLICATION PACKAGES|S-1-15-2-1|BUILTIN\\Users/i.test(acl)) {
      return
    }
    execFileSync(
      'icacls.exe',
      [execDir, '/grant', '*S-1-15-2-1:(OI)(CI)(RX)', '/T', '/C', '/Q'],
      { stdio: 'ignore', timeout: 10_000, windowsHide: true }
    )
  } catch {
    // Non-fatal: continue startup if ACL inspection or grant is restricted.
  }
}

ensureWindowsAppContainerReadAccess()

let mainWindow: BrowserWindow | null = null
let manager: AccountManager | null = null
let trayManager: TrayManager | null = null
let isQuitting = false
let minimizeToTray = true

const gotLock = app.requestSingleInstanceLock()
if (!gotLock) {
  app.quit()
}

function getAssetsDir(): string {
  return app.isPackaged ? join(process.resourcesPath, 'app.asar', 'assets') : join(app.getAppPath(), 'assets')
}

function showMainWindow(): void {
  if (!mainWindow) {
    createWindow()
    return
  }
  if (mainWindow.isMinimized()) mainWindow.restore()
  mainWindow.show()
  mainWindow.focus()
}

function createWindow(): void {
  mainWindow = new BrowserWindow({
    width: 960,
    height: 760,
    minWidth: 680,
    minHeight: 540,
    title: 'AgentSwitch — AI 账户与用量管理',
    icon: loadIconFromAssets(getAssetsDir(), 'icon.png'),
    backgroundColor: '#f7f8fa',
    autoHideMenuBar: true,
    webPreferences: {
      preload: join(__dirname, '..', 'preload', 'index.js'),
      contextIsolation: true,
      nodeIntegration: false
    }
  })

  // Must call e.preventDefault() synchronously — async handlers miss the close tick and quit the app.
  mainWindow.on('close', (e) => {
    if (!isQuitting && minimizeToTray) {
      e.preventDefault()
      mainWindow?.hide()
    }
  })

  mainWindow.on('closed', () => {
    mainWindow = null
  })

  const devUrl = process.env.VITE_DEV_SERVER_URL
  if (devUrl) {
    void mainWindow.loadURL(devUrl)
  } else {
    void mainWindow.loadFile(join(app.getAppPath(), 'dist', 'index.html'))
  }
}

function registerIpc(mgr: AccountManager): void {
  ipcMain.handle(IPC_CHANNELS.getSnapshot, () => mgr.getSnapshot())
  ipcMain.handle(IPC_CHANNELS.refreshAll, () => mgr.refreshAll())
  ipcMain.handle(IPC_CHANNELS.refreshProvider, (_e, p) => mgr.refreshProvider(p))
  ipcMain.handle(IPC_CHANNELS.setLocation, (_e, loc) => mgr.setLocation(loc))
  ipcMain.handle(IPC_CHANNELS.updateSettings, async (_e, patch) => {
    const snap = await mgr.updateSettings(patch)
    minimizeToTray = snap.settings.minimizeToTray !== false
    if (typeof patch?.launchAtLogin === 'boolean') {
      try {
        app.setLoginItemSettings({ openAtLogin: patch.launchAtLogin })
      } catch {
        // ignore unsupported platform error
      }
    }
    return snap
  })
  ipcMain.handle(IPC_CHANNELS.saveProviderConfig, (_e, p, cfg) => mgr.saveProviderConfig(p, cfg))
  ipcMain.handle(IPC_CHANNELS.saveCurrentLogin, (_e, p) => mgr.saveCurrentLogin(p))
  ipcMain.handle(IPC_CHANNELS.selectAccount, (_e, p, id) => mgr.selectAccount(p, id))
  ipcMain.handle(IPC_CHANNELS.renameAccount, (_e, p, id, name) => mgr.renameAccount(p, id, name))
  ipcMain.handle(IPC_CHANNELS.togglePauseAccount, (_e, p, id, paused) =>
    mgr.togglePauseAccount(p, id, paused)
  )
  ipcMain.handle(IPC_CHANNELS.reorderAccounts, (_e, p, ids) => mgr.reorderAccounts(p, ids))
  ipcMain.handle(IPC_CHANNELS.removeAccount, (_e, p, id) => mgr.removeAccount(p, id))
  ipcMain.handle(IPC_CHANNELS.startSignIn, (_e, p, opts) => mgr.startSignIn(p, opts))
  ipcMain.handle(IPC_CHANNELS.submitSignInCode, (_e, flowId, input) =>
    mgr.signIn.submitCode(flowId, input)
  )
  ipcMain.handle(IPC_CHANNELS.cancelSignIn, (_e, flowId) => mgr.signIn.cancel(flowId))
  ipcMain.handle(IPC_CHANNELS.openExternalUrl, (_e, url: string) => {
    if (/^https?:\/\//i.test(url)) return shell.openExternal(url)
    return Promise.resolve()
  })
}

app.on('second-instance', () => showMainWindow())

app.whenReady().then(async () => {
  try {
    const vaultPath = join(app.getPath('userData'), 'vault.enc')
    const store = new EncryptedVaultStore(vaultPath, createElectronSecretSealer(vaultPath))
    manager = new AccountManager(
      store,
      (status) => mainWindow?.webContents.send(IPC_CHANNELS.signInStatusUpdated, status),
      (ev) => {
        if (Notification.isSupported()) {
          new Notification({
            title: `已自动切换 ${PROVIDER_META[ev.provider].name} 账户`,
            body: `${ev.fromLabel} 剩余仅 ${Math.max(0, 100 - ev.reasonPercent)}%，已自动切换至 ${ev.toLabel}`
          }).show()
        }
      }
    )
    registerIpc(manager)
    trayManager = new TrayManager(getAssetsDir(), {
      onOpenWindow: () => showMainWindow(),
      onSelectAccount: async (provider, accountId) => {
        await manager?.selectAccount(provider, accountId)
      },
      onRefreshAll: async () => {
        await manager?.refreshAll()
      },
      onToggleAutoSwitch: async (enabled) => {
        const latest = await manager?.getSnapshot()
        if (!latest) return
        await manager?.updateSettings({
          autoSwitch: { ...latest.settings.autoSwitch, enabled }
        })
      },
      onQuit: () => {
        isQuitting = true
        app.quit()
      }
    })
    trayManager.init()
    createWindow()

    await manager.init()
    const initialSnap = await manager.getSnapshot(true)
    minimizeToTray = initialSnap.settings.minimizeToTray !== false
    trayManager.update(initialSnap)
    mainWindow?.webContents.send(IPC_CHANNELS.snapshotUpdated, initialSnap)

    manager.onSnapshot((snap) => {
      minimizeToTray = snap.settings.minimizeToTray !== false
      trayManager?.update(snap)
      mainWindow?.webContents.send(IPC_CHANNELS.snapshotUpdated, snap)
    })

    void manager.refreshProvider('antigravity').catch(() => undefined)
    void manager.refreshProvider('muse-desktop').catch(() => undefined)
    void manager.refreshProvider('codex').catch(() => undefined)
  } catch (err) {
    console.error('[AgentSwitch] Startup error:', err)
    if (!mainWindow) createWindow()
  }
})

app.on('window-all-closed', () => {
  if (!minimizeToTray && process.platform !== 'darwin') {
    app.quit()
  }
})

app.on('activate', () => showMainWindow())
app.on('before-quit', () => {
  isQuitting = true
  manager?.dispose()
  trayManager?.destroy()
})
