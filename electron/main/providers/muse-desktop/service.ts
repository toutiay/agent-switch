import { spawn } from 'node:child_process'
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import type { ProviderUsageSnapshot } from '../../../../shared/types'
import { runCommand } from '../../platform/exec'
import { fileExists } from '../../platform/fs-utils'
import {
  clearLocalStateContents,
  deleteProfileSlot,
  parseMuseDesktopPayload,
  readMuseDesktopIdentityFromDir,
  resolveMuseDesktopPackage,
  restoreSlotToLocalState,
  snapshotLocalStateToSlot,
  type MuseDesktopIdentity,
  type MuseDesktopProfilePayload
} from './profile-fs'

export {
  deleteProfileSlot,
  parseMuseDesktopPayload,
  resolveMuseDesktopPackage,
  type MuseDesktopIdentity,
  type MuseDesktopProfilePayload
}

const STOP_MUSE_PS = `
$targets = Get-CimInstance Win32_Process | Where-Object {
  $_.Name -in @('Muse.Root.exe','Muse.ChromeHost.exe') -or
  ($_.Name -eq 'msedgewebview2.exe' -and $_.CommandLine -like '*Facebook.Muse*')
}
foreach ($t in $targets) {
  Stop-Process -Id $t.ProcessId -Force -ErrorAction SilentlyContinue
}
for ($i = 0; $i -lt 25; $i++) {
  $left = Get-CimInstance Win32_Process | Where-Object {
    $_.Name -in @('Muse.Root.exe','Muse.ChromeHost.exe') -or
    ($_.Name -eq 'msedgewebview2.exe' -and $_.CommandLine -like '*Facebook.Muse*')
  }
  if (-not $left) { break }
  Start-Sleep -Milliseconds 250
}
`

export async function isMuseDesktopRunning(): Promise<boolean> {
  if (process.platform !== 'win32') return false
  const res = await runCommand(
    'tasklist.exe',
    ['/FI', 'IMAGENAME eq Muse.Root.exe', '/NH'],
    { timeoutMs: 5_000 }
  )
  return /Muse\.Root\.exe/i.test(res.stdout)
}

export async function stopMuseDesktop(): Promise<void> {
  if (process.platform !== 'win32') return
  await runCommand(
    'powershell.exe',
    ['-NoProfile', '-NonInteractive', '-Command', STOP_MUSE_PS],
    { timeoutMs: 15_000 }
  )
}

export function launchMuseDesktop(appUserModelId: string): void {
  if (process.platform !== 'win32') return
  const child = spawn('explorer.exe', [`shell:AppsFolder\\${appUserModelId}`], {
    detached: true,
    stdio: 'ignore',
    windowsHide: false
  })
  child.unref()
}

export async function readActiveMuseDesktopIdentity(): Promise<
  (MuseDesktopIdentity & { packageFamilyName: string; localStateDir: string }) | null
> {
  const pkg = await resolveMuseDesktopPackage()
  if (!pkg) return null
  const identity = await readMuseDesktopIdentityFromDir(pkg.localStateDir)
  if (!identity) return null
  return {
    ...identity,
    packageFamilyName: pkg.packageFamilyName,
    localStateDir: pkg.localStateDir
  }
}

export async function isMuseDesktopSignInSettled(
  localStateDir: string,
  expectedUserId?: string
): Promise<MuseDesktopIdentity | null> {
  const identity = await readMuseDesktopIdentityFromDir(localStateDir)
  if (!identity) return null
  if (expectedUserId && identity.userId !== expectedUserId) return null

  const logPath = join(localStateDir, 'logs', 'debug.jsonl')
  try {
    const raw = await readFile(logPath, 'utf8')
    const tail = raw.slice(-32_768)
    if (/Signing-in cover lifted:\s*settled|account destination=application|cookie identity verified/i.test(tail)) {
      return identity
    }
  } catch {
    // fallback to sign-in timestamp check below
  }

  if (identity.signedInAt && Date.now() - identity.signedInAt >= 4_500) {
    return identity
  }
  return null
}

export async function captureMuseDesktopProfile(
  profilesRoot: string,
  slotIdOverride?: string,
  options: { relaunchIfWasRunning?: boolean } = {}
): Promise<{ identity: MuseDesktopIdentity; payload: MuseDesktopProfilePayload }> {
  const pkg = await resolveMuseDesktopPackage()
  if (!pkg) {
    throw new Error('未检测到本机安装的 Muse from Meta 桌面端（Microsoft Store 版本）。')
  }
  const preCheck = await readMuseDesktopIdentityFromDir(pkg.localStateDir)
  if (!preCheck) {
    throw new Error('未检测到 Muse 桌面端已登录账号，请先打开 Muse 桌面端完成登录后再保存。')
  }

  const wasRunning = await isMuseDesktopRunning()
  if (wasRunning) {
    await stopMuseDesktop()
  }

  try {
    const identity = (await readMuseDesktopIdentityFromDir(pkg.localStateDir)) ?? preCheck
    const slotId = slotIdOverride || `muse-${identity.userId}`
    await snapshotLocalStateToSlot(pkg.localStateDir, profilesRoot, slotId)
    const payload: MuseDesktopProfilePayload = {
      kind: 'muse-desktop-profile',
      slotId,
      userId: identity.userId,
      packageFamilyName: pkg.packageFamilyName,
      savedAt: Date.now()
    }
    return { identity, payload }
  } finally {
    if (wasRunning && options.relaunchIfWasRunning !== false) {
      launchMuseDesktop(pkg.appUserModelId)
    }
  }
}

export async function switchMuseDesktopProfile(
  profilesRoot: string,
  targetPayloadRaw: string,
  options: {
    autoRelaunch?: boolean
    beforeSwitchAutoSave?: (current: MuseDesktopIdentity, payload: MuseDesktopProfilePayload) => void
    existingSlotForUser?: (userId: string) => string | undefined
  } = {}
): Promise<void> {
  const pkg = await resolveMuseDesktopPackage()
  if (!pkg) {
    throw new Error('未检测到本机安装的 Muse from Meta 桌面端。')
  }
  const target = parseMuseDesktopPayload(targetPayloadRaw)
  if (!target) {
    throw new Error('Muse 桌面端账号快照元数据损坏，请删除后重新保存。')
  }
  const targetSlotDir = join(profilesRoot, target.slotId)
  if (!(await fileExists(join(targetSlotDir, 'auth', 'defaults.json')))) {
    throw new Error('找不到该账号的本地目录快照文件，可能已被手动清理。')
  }

  await stopMuseDesktop()

  const currentIdentity = await readMuseDesktopIdentityFromDir(pkg.localStateDir)
  if (currentIdentity && currentIdentity.userId !== target.userId) {
    const currentSlotId =
      options.existingSlotForUser?.(currentIdentity.userId) || `muse-${currentIdentity.userId}`
    await snapshotLocalStateToSlot(pkg.localStateDir, profilesRoot, currentSlotId)
    options.beforeSwitchAutoSave?.(currentIdentity, {
      kind: 'muse-desktop-profile',
      slotId: currentSlotId,
      userId: currentIdentity.userId,
      packageFamilyName: pkg.packageFamilyName,
      savedAt: Date.now()
    })
  }

  await restoreSlotToLocalState(pkg.localStateDir, profilesRoot, target.slotId)

  if (options.autoRelaunch !== false) {
    launchMuseDesktop(pkg.appUserModelId)
  }
}

export async function prepareMuseDesktopForNewSignIn(): Promise<{
  appUserModelId: string
  localStateDir: string
}> {
  const pkg = await resolveMuseDesktopPackage()
  if (!pkg) {
    throw new Error('未检测到本机安装的 Muse from Meta 桌面端（Microsoft Store 版本）。')
  }
  await stopMuseDesktop()
  await clearLocalStateContents(pkg.localStateDir)
  launchMuseDesktop(pkg.appUserModelId)
  return { appUserModelId: pkg.appUserModelId, localStateDir: pkg.localStateDir }
}

export async function restoreMuseDesktopSlotAndLaunch(
  profilesRoot: string,
  slotId: string
): Promise<void> {
  const pkg = await resolveMuseDesktopPackage()
  if (!pkg) return
  await stopMuseDesktop()
  await restoreSlotToLocalState(pkg.localStateDir, profilesRoot, slotId)
  launchMuseDesktop(pkg.appUserModelId)
}

export async function fetchMuseDesktopStatus(): Promise<ProviderUsageSnapshot> {
  const now = Date.now()
  if (process.platform !== 'win32') {
    return { status: 'unavailable', updatedAt: now, windows: [], errorMessage: 'Muse 桌面端切号目前仅支持 Windows' }
  }
  const pkg = await resolveMuseDesktopPackage()
  if (!pkg) {
    return { status: 'unavailable', updatedAt: now, windows: [], errorMessage: '未安装 Muse from Meta 桌面端' }
  }
  const [identity, running] = await Promise.all([
    readMuseDesktopIdentityFromDir(pkg.localStateDir),
    isMuseDesktopRunning()
  ])
  if (!identity) {
    return {
      status: 'signed-out',
      updatedAt: now,
      windows: [],
      summaryText: running ? '桌面端运行中 · 未登录' : '桌面端未登录'
    }
  }
  return {
    status: 'ok',
    updatedAt: now,
    accountLabel: identity.label,
    planLabel: running ? '运行中' : '已就绪',
    summaryText: running ? '桌面端运行中 · 会话有效' : '桌面端已登录 · 可一键切换',
    windows: []
  }
}
