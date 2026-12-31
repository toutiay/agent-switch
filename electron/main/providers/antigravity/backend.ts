import os from 'node:os'
import { rm } from 'node:fs/promises'
import { join } from 'node:path'
import type { RuntimeLocation } from '../../../../shared/types'
import { fileExists, readTextSafe, writeFileAtomic } from '../../platform/fs-utils'
import {
  compareAndWriteWindowsGenericCredential,
  readWindowsGenericCredentialText,
  writeWindowsGenericCredential
} from '../../platform/win-cred'
import {
  decodeGoKeyringValue,
  encodeGoKeyringValue,
  readMacOSKeychainPassword,
  writeMacOSKeychainPassword
} from '../../platform/macos-keychain'
import { readLinuxSecret, writeLinuxSecret } from '../../platform/linux-keyring'
import { getWslHome, readWslFile, removeWslFile, writeWslFile } from '../../platform/wsl-bridge'
import { parseAntigravityCredential, type AntigravitySlot, type ParsedAntigravityCredential } from './codec'

const LEGACY_FILE = 'antigravity-oauth-token'
const UNIFIED_FILE = 'antigravity-oauth-token-unified'
const FILE_UNIFIED_FLAG = 'antigravity-oauth-token-unified-session'
const DESKTOP_UNIFIED_FLAG = 'antigravity-unified-session'

const slotFileName = (slot: AntigravitySlot) => (slot === 'unified' ? UNIFIED_FILE : LEGACY_FILE)
const slotKeyringAccount = (slot: AntigravitySlot) => (slot === 'unified' ? 'antigravity-unified' : 'antigravity')
const winTargetForSlot = (slot: AntigravitySlot) => ({
  target: `gemini:${slotKeyringAccount(slot)}`,
  user: slotKeyringAccount(slot)
})

export type AntigravityBackendOptions = {
  location: RuntimeLocation
  forceFileStorage?: boolean
}

export async function readActiveAntigravityCredential(
  opts: AntigravityBackendOptions
): Promise<{ credential: ParsedAntigravityCredential; slot: AntigravitySlot } | null> {
  if (opts.location.runtime === 'wsl') {
    const distro = opts.location.wslDistro
    if (!distro) return null
    const home = await getWslHome(distro, false)
    if (!home) return null
    const appDir = `${home}/.gemini/antigravity-cli`
    const hasUnifiedFlag = (await readWslFile(distro, `${appDir}/${FILE_UNIFIED_FLAG}`, false)) !== null
    const slot: AntigravitySlot = hasUnifiedFlag ? 'unified' : 'legacy'
    const raw = await readWslFile(distro, `${appDir}/${slotFileName(slot)}`, false)
    if (!raw) return null
    return { credential: parseAntigravityCredential(raw), slot }
  }

  const home = os.homedir()
  const appDir = join(home, '.gemini', 'antigravity-cli')
  const useFileOnly = opts.forceFileStorage || process.env.AGY_CLI_FORCE_FILE_TOKEN_STORAGE === '1'
  const flagPath = useFileOnly
    ? join(appDir, FILE_UNIFIED_FLAG)
    : join(home, '.gemini', DESKTOP_UNIFIED_FLAG)
  const slot: AntigravitySlot = (await fileExists(flagPath)) ? 'unified' : 'legacy'

  if (!useFileOnly) {
    if (process.platform === 'win32') {
      const text = readWindowsGenericCredentialText(winTargetForSlot(slot).target)
      if (text) return { credential: parseAntigravityCredential(text), slot }
    } else if (process.platform === 'darwin') {
      const secret = await readMacOSKeychainPassword('gemini', slotKeyringAccount(slot))
      if (secret) return { credential: parseAntigravityCredential(decodeGoKeyringValue(secret)), slot }
    } else if (process.platform === 'linux') {
      const secret = await readLinuxSecret('gemini', slotKeyringAccount(slot))
      if (secret) return { credential: parseAntigravityCredential(decodeGoKeyringValue(secret)), slot }
    }
  }

  const fileRaw = await readTextSafe(join(appDir, slotFileName(slot)))
  if (!fileRaw) return null
  return { credential: parseAntigravityCredential(fileRaw), slot }
}

export async function writeAntigravityCredential(
  opts: AntigravityBackendOptions,
  nextContents: string,
  expectedCurrent: string | null
): Promise<void> {
  const parsed = parseAntigravityCredential(nextContents)
  const targetSlot: AntigravitySlot = parsed.unified ? 'unified' : 'legacy'

  if (opts.location.runtime === 'wsl') {
    const distro = opts.location.wslDistro
    if (!distro) throw new Error('未选择有效的 WSL 发行版。')
    const home = await getWslHome(distro, false)
    if (!home) throw new Error(`WSL 发行版 ${distro} 未运行，请先启动后再切换账号。`)
    const appDir = `${home}/.gemini/antigravity-cli`
    await writeWslFile(distro, `${appDir}/${slotFileName(targetSlot)}`, nextContents, false)
    if (targetSlot === 'unified') {
      await writeWslFile(distro, `${appDir}/${FILE_UNIFIED_FLAG}`, '', false)
    } else {
      await removeWslFile(distro, `${appDir}/${FILE_UNIFIED_FLAG}`, false)
    }
    return
  }

  const home = os.homedir()
  const appDir = join(home, '.gemini', 'antigravity-cli')
  const useFileOnly = opts.forceFileStorage || process.env.AGY_CLI_FORCE_FILE_TOKEN_STORAGE === '1'
  const flagPath = useFileOnly
    ? join(appDir, FILE_UNIFIED_FLAG)
    : join(home, '.gemini', DESKTOP_UNIFIED_FLAG)

  if (useFileOnly) {
    await writeFileAtomic(join(appDir, slotFileName(targetSlot)), nextContents)
  } else if (process.platform === 'win32') {
    const winTarget = winTargetForSlot(targetSlot)
    const currentText = readWindowsGenericCredentialText(winTarget.target)
    if (currentText !== null && expectedCurrent !== null && currentText === expectedCurrent) {
      compareAndWriteWindowsGenericCredential(winTarget.target, winTarget.user, nextContents, expectedCurrent)
    } else {
      writeWindowsGenericCredential(winTarget.target, winTarget.user, nextContents)
    }
  } else if (process.platform === 'darwin') {
    await writeMacOSKeychainPassword('gemini', slotKeyringAccount(targetSlot), encodeGoKeyringValue(nextContents))
  } else {
    try {
      await writeLinuxSecret('gemini', slotKeyringAccount(targetSlot), 'Antigravity CLI', encodeGoKeyringValue(nextContents))
    } catch {
      await writeFileAtomic(join(appDir, slotFileName(targetSlot)), nextContents)
    }
  }

  if (targetSlot === 'unified') {
    await writeFileAtomic(flagPath, '')
  } else {
    await rm(flagPath, { force: true })
  }
}
