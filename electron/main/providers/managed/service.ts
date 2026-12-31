import os from 'node:os'
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import type { ManagedDataProviderId, ProviderUsageSnapshot, UsageWindow } from '../../../../shared/types'
import { asRecord, fileExists, readTextSafe, writeFileAtomic } from '../../platform/fs-utils'
import { resolveCommandPath, runCommand } from '../../platform/exec'

export type ManagedCredentialSnapshot = {
  provider: ManagedDataProviderId
  filePath: string
  encoding: 'utf8' | 'base64'
  content: string
  label: string
}

function resolveDataHome(): string {
  if (process.platform === 'win32') {
    return process.env.APPDATA || join(os.homedir(), 'AppData', 'Roaming')
  }
  if (process.platform === 'darwin') {
    return process.env.XDG_DATA_HOME || join(os.homedir(), 'Library', 'Application Support')
  }
  return process.env.XDG_DATA_HOME || join(os.homedir(), '.local', 'share')
}

function resolveConfigHome(): string {
  if (process.platform === 'win32') {
    return process.env.APPDATA || join(os.homedir(), 'AppData', 'Roaming')
  }
  return process.env.XDG_CONFIG_HOME || join(os.homedir(), '.config')
}

export async function getManagedDefaultFilePath(provider: ManagedDataProviderId): Promise<string> {
  const dataHome = resolveDataHome()
  if (provider === 'opencode') {
    const dbPath = join(dataHome, 'opencode', 'opencode.db')
    if (await fileExists(dbPath)) return dbPath
    const xdgFallback = join(os.homedir(), '.local', 'share', 'opencode', 'auth.json')
    const mainJson = join(dataHome, 'opencode', 'auth.json')
    if (await fileExists(mainJson)) return mainJson
    if (await fileExists(xdgFallback)) return xdgFallback
    return mainJson
  }
  if (provider === 'devin') {
    return join(dataHome, 'devin', 'credentials.toml')
  }
  const xdgMuse = join(os.homedir(), '.config', 'muse', 'auth.json')
  const appDataMuse = join(resolveConfigHome(), 'muse', 'auth.json')
  if (await fileExists(xdgMuse)) return xdgMuse
  if (await fileExists(appDataMuse)) return appDataMuse
  return xdgMuse
}

export async function captureManagedCredential(
  provider: ManagedDataProviderId
): Promise<ManagedCredentialSnapshot | null> {
  const filePath = await getManagedDefaultFilePath(provider)
  if (!(await fileExists(filePath))) return null

  if (provider === 'opencode' && filePath.endsWith('.db')) {
    const buf = await readFile(filePath)
    return {
      provider,
      filePath,
      encoding: 'base64',
      content: buf.toString('base64'),
      label: 'OpenCode SQLite 凭据库'
    }
  }

  const text = await readTextSafe(filePath)
  if (!text || !text.trim()) return null

  if (provider === 'devin') {
    if (!/windsurf_api_key\s*=\s*["'][^"']+["']/.test(text)) return null
    return { provider, filePath, encoding: 'utf8', content: text, label: 'Devin CLI 凭据' }
  }

  if (provider === 'muse') {
    try {
      const parsed = asRecord(JSON.parse(text))
      const providers = asRecord(parsed?.providers)
      const keys = providers ? Object.keys(providers) : []
      if (keys.length === 0) return null
      return {
        provider,
        filePath,
        encoding: 'utf8',
        content: text,
        label: `Muse (${keys.join(', ')})`
      }
    } catch {
      return null
    }
  }

  return { provider, filePath, encoding: 'utf8', content: text, label: 'OpenCode auth.json' }
}

export async function restoreManagedCredential(payloadJson: string): Promise<void> {
  const snap = JSON.parse(payloadJson) as ManagedCredentialSnapshot
  const target = await getManagedDefaultFilePath(snap.provider)
  const data = snap.encoding === 'base64' ? Buffer.from(snap.content, 'base64') : snap.content
  await writeFileAtomic(target, data)
}

export async function fetchMuseUsage(): Promise<ProviderUsageSnapshot> {
  const now = Date.now()
  const bin = await resolveCommandPath('muse')
  if (!bin) {
    return { status: 'unavailable', updatedAt: now, windows: [], errorMessage: '本机未安装 muse CLI' }
  }
  const res = await runCommand(bin, ['usage', '--json'], { timeoutMs: 15_000 })
  if (/not logged|signed in/i.test(res.stdout + res.stderr)) {
    return { status: 'signed-out', updatedAt: now, windows: [], errorMessage: 'Muse 未登录' }
  }
  try {
    const parsed = asRecord(JSON.parse(res.stdout))
    const windows: UsageWindow[] = []
    if (typeof parsed?.used_percent === 'number') {
      windows.push({
        id: 'muse-main',
        label: '当前周期',
        usedPercent: Math.round(parsed.used_percent),
        resetAt: typeof parsed.reset_at === 'string' ? parsed.reset_at : null
      })
    }
    return { status: 'ok', updatedAt: now, windows, summaryText: windows.length ? undefined : 'Muse 已连接' }
  } catch {
    return { status: 'error', updatedAt: now, windows: [], errorMessage: res.stderr.trim() || 'Muse 用量解析失败' }
  }
}
