import { cp, mkdir, readdir, rename, rm } from 'node:fs/promises'
import os from 'node:os'
import { join, relative } from 'node:path'
import { asRecord, fileExists, readJsonSafe } from '../../platform/fs-utils'

export const DEFAULT_MUSE_PFN = 'Facebook.Muse_8xx8rvfyw5nnt'

export type MuseDesktopPackageInfo = {
  packageFamilyName: string
  packageDir: string
  localStateDir: string
  appUserModelId: string
}

export type MuseDesktopIdentity = {
  userId: string
  label: string
  signedInAt: number | null
  hasTokens: boolean
}

export type MuseDesktopProfilePayload = {
  kind: 'muse-desktop-profile'
  slotId: string
  userId: string
  packageFamilyName: string
  savedAt: number
}

const EXCLUDED_TOP_LEVEL = new Set(['logs'])

const EXCLUDED_WEBVIEW_TOP = new Set([
  'crashpad',
  'browsermetrics',
  'grshadercache',
  'shadercache',
  'autolaunchprotocolscomponent',
  'certificaterevocation',
  'component_crx_cache',
  'extensions_crx_cache',
  'hyphen-data',
  'meipreload',
  'origintrials',
  'pkimetadata',
  'smartscreen',
  'speech recognition',
  'subresource filter',
  'trust protection lists',
  'trusttokenkeycommitments',
  'widevinecdm'
])

const EXCLUDED_PROFILE_CACHES = new Set([
  'cache',
  'code cache',
  'gpucache',
  'dawngraphitecache',
  'dawnwebgpucache'
])

export function shouldIncludeInMuseSnapshot(relPath: string): boolean {
  const norm = relPath.replace(/\\/g, '/').replace(/^\/+/, '')
  if (!norm) return true
  const parts = norm.split('/')
  const lower = parts.map((p) => p.toLowerCase())
  if (EXCLUDED_TOP_LEVEL.has(lower[0])) return false
  if (lower[0] === 'webview2' && lower[1] === 'ebwebview') {
    if (lower.length >= 3 && EXCLUDED_WEBVIEW_TOP.has(lower[2])) return false
    if (lower.length >= 4 && EXCLUDED_PROFILE_CACHES.has(lower[3])) return false
  }
  return true
}

export async function resolveMuseDesktopPackage(
  localAppDataOverride?: string
): Promise<MuseDesktopPackageInfo | null> {
  if (process.platform !== 'win32' && !localAppDataOverride) return null
  const localAppData =
    localAppDataOverride || process.env.LOCALAPPDATA || join(os.homedir(), 'AppData', 'Local')
  const packagesDir = join(localAppData, 'Packages')
  const defaultDir = join(packagesDir, DEFAULT_MUSE_PFN)
  if (await fileExists(defaultDir)) {
    return {
      packageFamilyName: DEFAULT_MUSE_PFN,
      packageDir: defaultDir,
      localStateDir: join(defaultDir, 'LocalState'),
      appUserModelId: `${DEFAULT_MUSE_PFN}!App`
    }
  }
  try {
    const entries = await readdir(packagesDir, { withFileTypes: true })
    const hit = entries.find((e) => e.isDirectory() && /^Facebook\.Muse_/i.test(e.name))
    if (!hit) return null
    const packageDir = join(packagesDir, hit.name)
    return {
      packageFamilyName: hit.name,
      packageDir,
      localStateDir: join(packageDir, 'LocalState'),
      appUserModelId: `${hit.name}!App`
    }
  } catch {
    return null
  }
}

export async function readMuseDesktopIdentityFromDir(
  localStateDir: string
): Promise<MuseDesktopIdentity | null> {
  const defaultsPath = join(localStateDir, 'auth', 'defaults.json')
  const raw = await readJsonSafe<Record<string, unknown>>(defaultsPath)
  const rec = asRecord(raw)
  if (!rec) return null
  const authenticated = rec.muse_has_authenticated === true
  const userId = typeof rec.muse_sign_in_user === 'string' ? rec.muse_sign_in_user.trim() : ''
  if (!authenticated || !userId) return null

  let hasTokens = false
  try {
    const files = await readdir(join(localStateDir, 'auth', 'muse.auth.tokens'))
    hasTokens = files.some((f) => f.toLowerCase().endsWith('.bin'))
  } catch {
    hasTokens = false
  }
  if (!hasTokens) return null

  const signedInAtRaw = Number(rec.muse_sign_in_at)
  const signedInAt = Number.isFinite(signedInAtRaw) && signedInAtRaw > 0 ? signedInAtRaw : null
  const shortId = userId.length > 10 ? `${userId.slice(0, 4)}…${userId.slice(-4)}` : userId
  return {
    userId,
    label: `Muse (${shortId})`,
    signedInAt,
    hasTokens
  }
}

export function parseMuseDesktopPayload(raw: string): MuseDesktopProfilePayload | null {
  try {
    const obj = asRecord(JSON.parse(raw))
    if (obj?.kind !== 'muse-desktop-profile') return null
    if (typeof obj.slotId !== 'string' || !obj.slotId.trim()) return null
    if (typeof obj.userId !== 'string' || !obj.userId.trim()) return null
    return {
      kind: 'muse-desktop-profile',
      slotId: obj.slotId,
      userId: obj.userId,
      packageFamilyName:
        typeof obj.packageFamilyName === 'string' ? obj.packageFamilyName : DEFAULT_MUSE_PFN,
      savedAt: typeof obj.savedAt === 'number' ? obj.savedAt : Date.now()
    }
  } catch {
    return null
  }
}

async function copyFilteredDir(srcRoot: string, destRoot: string): Promise<void> {
  await mkdir(destRoot, { recursive: true })
  await cp(srcRoot, destRoot, {
    recursive: true,
    force: true,
    filter: (srcPath) => {
      const rel = relative(srcRoot, srcPath)
      if (!rel) return true
      return shouldIncludeInMuseSnapshot(rel)
    }
  })
}

async function moveChildren(fromDir: string, toDir: string): Promise<void> {
  await mkdir(toDir, { recursive: true })
  const entries = await readdir(fromDir)
  for (const name of entries) {
    const src = join(fromDir, name)
    const dst = join(toDir, name)
    try {
      await rename(src, dst)
    } catch {
      await cp(src, dst, { recursive: true, force: true })
      await rm(src, { recursive: true, force: true })
    }
  }
}

export async function clearLocalStateContents(localStateDir: string): Promise<void> {
  await mkdir(localStateDir, { recursive: true })
  const entries = await readdir(localStateDir)
  for (const name of entries) {
    await rm(join(localStateDir, name), { recursive: true, force: true })
  }
}

export async function snapshotLocalStateToSlot(
  localStateDir: string,
  profilesRoot: string,
  slotId: string
): Promise<string> {
  await mkdir(profilesRoot, { recursive: true })
  const slotDir = join(profilesRoot, slotId)
  const stamp = `${process.pid}-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`
  const stagingDir = join(profilesRoot, `.stage-${slotId}-${stamp}`)
  const prevDir = join(profilesRoot, `.prev-${slotId}-${stamp}`)

  await copyFilteredDir(localStateDir, stagingDir)

  const hadPrev = await fileExists(slotDir)
  try {
    if (hadPrev) {
      await rename(slotDir, prevDir)
    }
    await rename(stagingDir, slotDir)
  } catch (err) {
    if (hadPrev && (await fileExists(prevDir)) && !(await fileExists(slotDir))) {
      await rename(prevDir, slotDir).catch(() => undefined)
    }
    await rm(stagingDir, { recursive: true, force: true }).catch(() => undefined)
    throw err
  }
  if (hadPrev) {
    await rm(prevDir, { recursive: true, force: true }).catch(() => undefined)
  }
  return slotDir
}

export async function restoreSlotToLocalState(
  localStateDir: string,
  profilesRoot: string,
  slotId: string
): Promise<void> {
  const slotDir = join(profilesRoot, slotId)
  if (!(await fileExists(slotDir))) {
    throw new Error(`找不到 Muse 桌面端账号快照目录：${slotId}`)
  }

  await mkdir(localStateDir, { recursive: true })
  await mkdir(profilesRoot, { recursive: true })
  const stamp = `${process.pid}-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`
  const rollbackDir = join(profilesRoot, `.rollback-${stamp}`)

  // Move current children out (keep LocalState folder itself so UWP AppContainer ACLs stay intact)
  await moveChildren(localStateDir, rollbackDir)

  try {
    // Copy snapshot children into LocalState so new files inherit LocalState AppContainer ACLs
    const entries = await readdir(slotDir)
    for (const name of entries) {
      await cp(join(slotDir, name), join(localStateDir, name), {
        recursive: true,
        force: true
      })
    }
  } catch (err) {
    await clearLocalStateContents(localStateDir).catch(() => undefined)
    await moveChildren(rollbackDir, localStateDir).catch(() => undefined)
    await rm(rollbackDir, { recursive: true, force: true }).catch(() => undefined)
    throw err
  }

  await rm(rollbackDir, { recursive: true, force: true }).catch(() => undefined)
}

export async function deleteProfileSlot(profilesRoot: string, slotId: string): Promise<void> {
  if (!slotId || /[\\/]|\.\./.test(slotId)) return
  await rm(join(profilesRoot, slotId), { recursive: true, force: true }).catch(() => undefined)
}
