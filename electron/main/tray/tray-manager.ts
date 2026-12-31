import { Menu, Tray, nativeImage, type MenuItemConstructorOptions } from 'electron'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import type { AppSnapshot, ProviderId } from '../../../shared/types'
import { PROVIDER_META } from '../../../shared/providers'

export type TrayCallbacks = {
  onOpenWindow: () => void
  onSelectAccount: (provider: ProviderId, accountId: string) => Promise<void>
  onRefreshAll: () => Promise<void>
  onToggleAutoSwitch: (enabled: boolean) => Promise<void>
  onQuit: () => void
}

export function loadIconFromAssets(assetsDir: string, fileName: string): Electron.NativeImage {
  const iconPath = join(assetsDir, fileName)
  try {
    const buf = readFileSync(iconPath)
    const img = nativeImage.createFromBuffer(buf)
    if (!img.isEmpty()) return img
  } catch {
    // fallback below
  }
  return nativeImage.createFromPath(iconPath)
}

export class TrayManager {
  private tray: Tray | null = null

  constructor(
    private readonly assetsDir: string,
    private readonly callbacks: TrayCallbacks
  ) {}

  init(initialSnapshot?: AppSnapshot | null): void {
    if (this.tray) {
      if (initialSnapshot) this.update(initialSnapshot)
      return
    }
    const img = loadIconFromAssets(this.assetsDir, 'tray-icon.png')
    const trayImg =
      process.platform === 'darwin'
        ? img.resize({ width: 18, height: 18 })
        : img.resize({ width: 16, height: 16 })
    this.tray = new Tray(trayImg)
    this.tray.setToolTip('AgentSwitch — AI 账户快速切换')
    this.tray.on('click', () => this.callbacks.onOpenWindow())
    this.tray.on('double-click', () => this.callbacks.onOpenWindow())
    if (initialSnapshot) {
      this.update(initialSnapshot)
    } else {
      this.tray.setContextMenu(
        Menu.buildFromTemplate([
          { label: '打开 AgentSwitch 主界面', click: () => this.callbacks.onOpenWindow() },
          { type: 'separator' },
          { label: '正在加载账户...', enabled: false },
          { type: 'separator' },
          { label: '退出 AgentSwitch', click: () => this.callbacks.onQuit() }
        ])
      )
    }
  }

  update(snapshot: AppSnapshot): void {
    if (!this.tray) return
    const items: MenuItemConstructorOptions[] = [
      { label: '打开 AgentSwitch 主界面', click: () => this.callbacks.onOpenWindow() },
      { label: '立即刷新全部用量', click: () => void this.callbacks.onRefreshAll() },
      { type: 'separator' }
    ]

    const switchable: ProviderId[] = ['antigravity', 'muse-desktop', 'codex', 'claude', 'opencode', 'devin', 'muse']
    let addedAny = false

    for (const id of switchable) {
      const state = snapshot.providers[id]
      if (!state || state.accounts.length === 0) continue
      addedAny = true
      const active = state.accounts.find((a) => a.isActive)
      const activeName = active?.displayName || active?.email || '未选中'
      const topWin = active?.usage?.windows?.[0] ?? state.usage?.windows?.[0]
      const pctSuffix = topWin
        ? ` · ${topWin.label} 剩余 ${Math.max(0, Math.min(100, 100 - topWin.usedPercent))}%`
        : ''

      items.push({
        label: `${PROVIDER_META[id].name} (${activeName}${pctSuffix})`,
        submenu: state.accounts.map((acc) => {
          const w = acc.usage?.windows?.[0]
          const uStr = w
            ? `  [${w.label} 剩余 ${Math.max(0, Math.min(100, 100 - w.usedPercent))}%]`
            : ''
          return {
            label: `${acc.displayName || acc.email || acc.id.slice(0, 8)}${uStr}`,
            type: 'radio',
            checked: acc.isActive,
            click: () => void this.callbacks.onSelectAccount(id, acc.id)
          }
        })
      })
    }

    if (!addedAny) {
      items.push({ label: '尚未保存多账号（点击主界面添加）', enabled: false })
    }

    items.push(
      { type: 'separator' },
      {
        label: '自动切换账户（测试版）',
        type: 'checkbox',
        checked: snapshot.settings.autoSwitch.enabled,
        click: (menuItem) => void this.callbacks.onToggleAutoSwitch(menuItem.checked)
      },
      { type: 'separator' },
      { label: '退出 AgentSwitch', click: () => this.callbacks.onQuit() }
    )

    this.tray.setContextMenu(Menu.buildFromTemplate(items))
  }

  destroy(): void {
    this.tray?.destroy()
    this.tray = null
  }
}
