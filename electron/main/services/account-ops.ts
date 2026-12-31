import { randomUUID } from 'node:crypto'
import type {
  ManagedDataProviderId,
  NativeLoginDetection,
  ProviderConfigValues,
  ProviderId,
  ProviderUsageSnapshot,
  RuntimeLocation,
  UsageOnlyProviderId
} from '../../../shared/types'
import { PROVIDER_META } from '../../../shared/providers'
import { scopeKeyFor, type StoredAccountRecord, type VaultData } from '../storage/vault'
import {
  readActiveAntigravityCredential,
  writeAntigravityCredential
} from '../providers/antigravity/backend'
import { parseAntigravityCredential } from '../providers/antigravity/codec'
import { fetchAntigravityUsage } from '../providers/antigravity/service'
import {
  fetchCodexUsageFromAuth,
  parseCodexAuth,
  readActiveCodexAuth,
  writeActiveCodexAuth
} from '../providers/codex/service'
import {
  fetchClaudeUsageFromAuth,
  parseClaudeCredential,
  readActiveClaudeAuth,
  writeActiveClaudeAuth
} from '../providers/claude/service'
import {
  captureManagedCredential,
  fetchMuseUsage,
  restoreManagedCredential
} from '../providers/managed/service'
import {
  fetchMuseDesktopStatus,
  parseMuseDesktopPayload,
  readActiveMuseDesktopIdentity,
  switchMuseDesktopProfile
} from '../providers/muse-desktop/service'
import { fetchUsageOnlyProvider } from '../providers/usage/usage-providers-b'

export function matchAccountInList(
  accounts: StoredAccountRecord[],
  identity: { subject: string | null; email: string | null; payload?: string }
): StoredAccountRecord | undefined {
  if (identity.subject) {
    const bySub = accounts.find((a) => a.subject && a.subject === identity.subject)
    if (bySub) return bySub
  }
  if (identity.email) {
    const lower = identity.email.toLowerCase()
    const byEmail = accounts.find((a) => a.email && a.email.toLowerCase() === lower)
    if (byEmail) return byEmail
  }
  if (identity.payload) {
    return accounts.find((a) => a.payload === identity.payload)
  }
  return undefined
}

export async function detectNativeLogin(
  provider: ProviderId,
  location: RuntimeLocation,
  accounts: StoredAccountRecord[],
  config: ProviderConfigValues
): Promise<NativeLoginDetection | null> {
  if (provider === 'antigravity') {
    const active = await readActiveAntigravityCredential({
      location,
      forceFileStorage: config.forceFileStorage === true
    }).catch(() => null)
    if (!active) return { detected: false, email: null, subject: null, planLabel: null, authMethod: null, matchedAccountId: null }
    const matched = matchAccountInList(accounts, {
      subject: active.credential.subject,
      email: active.credential.email,
      payload: active.credential.contents
    })
    return {
      detected: true,
      email: active.credential.email,
      subject: active.credential.subject,
      planLabel: active.slot === 'unified' ? 'Unified' : 'Legacy',
      authMethod: active.credential.authMethod,
      matchedAccountId: matched?.id ?? null,
      slot: active.slot
    }
  }
  if (provider === 'codex') {
    const active = await readActiveCodexAuth(location).catch(() => null)
    if (!active) return { detected: false, email: null, subject: null, planLabel: null, authMethod: null, matchedAccountId: null }
    const matched = matchAccountInList(accounts, {
      subject: active.subject,
      email: active.email,
      payload: active.contents
    })
    return {
      detected: true,
      email: active.email,
      subject: active.subject,
      planLabel: active.planLabel,
      authMethod: active.authMethod,
      matchedAccountId: matched?.id ?? null
    }
  }
  if (provider === 'claude') {
    const active = await readActiveClaudeAuth(location).catch(() => null)
    if (!active) return { detected: false, email: null, subject: null, planLabel: null, authMethod: null, matchedAccountId: null }
    const matched = matchAccountInList(accounts, {
      subject: active.subject,
      email: active.email,
      payload: active.contents
    })
    return {
      detected: true,
      email: active.email,
      subject: active.subject,
      planLabel: active.planLabel,
      authMethod: active.authMethod,
      matchedAccountId: matched?.id ?? null
    }
  }
  if (provider === 'muse-desktop') {
    const active = await readActiveMuseDesktopIdentity().catch(() => null)
    if (!active) {
      return {
        detected: false,
        email: null,
        subject: null,
        planLabel: null,
        authMethod: null,
        matchedAccountId: null
      }
    }
    const matched = matchAccountInList(accounts, {
      subject: active.userId,
      email: active.label
    })
    return {
      detected: true,
      email: active.label,
      subject: active.userId,
      planLabel: '桌面端',
      authMethod: 'desktop-profile',
      matchedAccountId: matched?.id ?? null
    }
  }
  if (PROVIDER_META[provider].category === 'managed-data') {
    const snap = await captureManagedCredential(provider as ManagedDataProviderId).catch(() => null)
    if (!snap) return { detected: false, email: null, subject: null, planLabel: null, authMethod: null, matchedAccountId: null }
    const payload = JSON.stringify(snap)
    const matched = accounts.find((a) => a.payload === payload)
    return {
      detected: true,
      email: snap.label,
      subject: null,
      planLabel: null,
      authMethod: 'managed-file',
      matchedAccountId: matched?.id ?? null
    }
  }
  return null
}

export function upsertAccountRecord(
  vault: VaultData,
  provider: ProviderId,
  location: RuntimeLocation,
  data: {
    email: string | null
    subject: string | null
    planLabel: string | null
    authMethod: string
    payload: string
    meta?: Record<string, string | boolean | null>
  },
  select = true
): StoredAccountRecord {
  const scopeKey = scopeKeyFor(provider, location)
  const scoped = vault.accounts.filter((a) => a.scopeKey === scopeKey)
  const existing = matchAccountInList(scoped, {
    subject: data.subject,
    email: data.email,
    payload: data.payload
  })
  const now = Date.now()
  if (existing) {
    existing.email = data.email ?? existing.email
    existing.subject = data.subject ?? existing.subject
    existing.planLabel = data.planLabel ?? existing.planLabel
    existing.authMethod = data.authMethod
    existing.payload = data.payload
    existing.updatedAt = now
    if (data.meta) existing.meta = { ...existing.meta, ...data.meta }
    if (select) vault.selectedByScope[scopeKey] = existing.id
    return existing
  }
  const created: StoredAccountRecord = {
    id: randomUUID(),
    provider,
    scopeKey,
    email: data.email,
    subject: data.subject,
    displayName: null,
    planLabel: data.planLabel,
    authMethod: data.authMethod,
    createdAt: now,
    updatedAt: now,
    paused: false,
    payload: data.payload,
    usage: null,
    meta: data.meta
  }
  vault.accounts.push(created)
  if (select) vault.selectedByScope[scopeKey] = created.id
  return created
}

export async function switchNativeCredential(
  vault: VaultData,
  provider: ProviderId,
  location: RuntimeLocation,
  target: StoredAccountRecord,
  options: { museProfilesDir?: string } = {}
): Promise<void> {
  const config = vault.providerConfigs[provider] ?? {}
  if (provider === 'antigravity') {
    const opts = { location, forceFileStorage: config.forceFileStorage === true }
    const current = await readActiveAntigravityCredential(opts).catch(() => null)
    if (current) {
      upsertAccountRecord(
        vault,
        provider,
        location,
        {
          email: current.credential.email,
          subject: current.credential.subject,
          planLabel: current.slot === 'unified' ? 'Unified' : 'Legacy',
          authMethod: current.credential.authMethod,
          payload: current.credential.contents,
          meta: { slot: current.slot }
        },
        false
      )
    }
    await writeAntigravityCredential(opts, target.payload, current?.credential.contents ?? null)
    return
  }

  if (provider === 'codex') {
    const current = await readActiveCodexAuth(location).catch(() => null)
    if (current) {
      upsertAccountRecord(
        vault,
        provider,
        location,
        {
          email: current.email,
          subject: current.subject,
          planLabel: current.planLabel,
          authMethod: current.authMethod,
          payload: current.contents
        },
        false
      )
    }
    await writeActiveCodexAuth(location, target.payload)
    return
  }

  if (provider === 'claude') {
    const current = await readActiveClaudeAuth(location).catch(() => null)
    if (current) {
      upsertAccountRecord(
        vault,
        provider,
        location,
        {
          email: current.email,
          subject: current.subject,
          planLabel: current.planLabel,
          authMethod: current.authMethod,
          payload: current.contents
        },
        false
      )
    }
    await writeActiveClaudeAuth(location, target.payload)
    return
  }

  if (provider === 'muse-desktop') {
    if (!options.museProfilesDir) {
      throw new Error('缺少 Muse 桌面端快照存储目录。')
    }
    const scopeKey = scopeKeyFor(provider, location)
    const scoped = vault.accounts.filter((a) => a.scopeKey === scopeKey)
    await switchMuseDesktopProfile(options.museProfilesDir, target.payload, {
      autoRelaunch: config.disableAutoRelaunch !== true,
      existingSlotForUser: (uid) => {
        const hit = scoped.find((a) => a.subject === uid)
        return hit ? parseMuseDesktopPayload(hit.payload)?.slotId : undefined
      },
      beforeSwitchAutoSave: (current, payload) => {
        upsertAccountRecord(
          vault,
          provider,
          location,
          {
            email: current.label,
            subject: current.userId,
            planLabel: '桌面端',
            authMethod: 'desktop-profile',
            payload: JSON.stringify(payload)
          },
          false
        )
      }
    })
    return
  }

  if (PROVIDER_META[provider].category === 'managed-data') {
    await restoreManagedCredential(target.payload)
  }
}

export async function refreshProviderUsageData(
  vault: VaultData,
  provider: ProviderId,
  location: RuntimeLocation
): Promise<ProviderUsageSnapshot | null> {
  const scopeKey = scopeKeyFor(provider, location)
  const config = vault.providerConfigs[provider] ?? {}
  const scoped = vault.accounts.filter((a) => a.scopeKey === scopeKey)

  if (provider === 'antigravity') {
    const snap = await fetchAntigravityUsage(location, config.forceFileStorage === true)
    vault.providerUsageCache[scopeKey] = snap
    const active = await readActiveAntigravityCredential({
      location,
      forceFileStorage: config.forceFileStorage === true
    }).catch(() => null)
    if (active) {
      const matched = matchAccountInList(scoped, {
        subject: active.credential.subject,
        email: active.credential.email,
        payload: active.credential.contents
      })
      if (matched && snap.status === 'ok') {
        matched.usage = snap
        matched.payload = active.credential.contents
      }
    }
    return snap
  }

  if (provider === 'codex') {
    let activeSnap: ProviderUsageSnapshot | null = null
    for (const acc of scoped) {
      try {
        const parsed = parseCodexAuth(acc.payload)
        acc.usage = await fetchCodexUsageFromAuth(parsed)
        if (acc.id === vault.selectedByScope[scopeKey]) activeSnap = acc.usage
      } catch {
        // skip corrupted snapshot
      }
    }
    if (!activeSnap) {
      const native = await readActiveCodexAuth(location).catch(() => null)
      activeSnap = native
        ? await fetchCodexUsageFromAuth(native)
        : { status: 'signed-out', updatedAt: Date.now(), windows: [], summaryText: '未登录' }
    }
    vault.providerUsageCache[scopeKey] = activeSnap
    return activeSnap
  }

  if (provider === 'claude') {
    let activeSnap: ProviderUsageSnapshot | null = null
    for (const acc of scoped) {
      try {
        const parsed = parseClaudeCredential(acc.payload, acc.email)
        acc.usage = await fetchClaudeUsageFromAuth(parsed)
        if (acc.id === vault.selectedByScope[scopeKey]) activeSnap = acc.usage
      } catch {
        // skip
      }
    }
    if (!activeSnap) {
      const native = await readActiveClaudeAuth(location).catch(() => null)
      activeSnap = native
        ? await fetchClaudeUsageFromAuth(native)
        : { status: 'signed-out', updatedAt: Date.now(), windows: [], summaryText: '未登录' }
    }
    vault.providerUsageCache[scopeKey] = activeSnap
    return activeSnap
  }

  if (provider === 'muse-desktop') {
    const snap = await fetchMuseDesktopStatus()
    vault.providerUsageCache[scopeKey] = snap
    const active = await readActiveMuseDesktopIdentity().catch(() => null)
    const now = Date.now()
    for (const acc of scoped) {
      const isCurrent = Boolean(active && acc.subject === active.userId)
      acc.usage = {
        status: 'ok',
        updatedAt: now,
        summaryText: isCurrent ? snap.summaryText || '运行中 · 仅切号' : '快照已就绪',
        windows: []
      }
    }
    return snap
  }

  if (provider === 'muse') {
    const snap = await fetchMuseUsage()
    vault.providerUsageCache[scopeKey] = snap
    return snap
  }

  if (PROVIDER_META[provider].category === 'usage-only') {
    const snap = await fetchUsageOnlyProvider(provider as UsageOnlyProviderId, config)
    vault.providerUsageCache[scopeKey] = snap
    return snap
  }

  return null
}

export function parseCredentialForProvider(
  provider: ProviderId,
  raw: string
): {
  email: string | null
  subject: string | null
  planLabel: string | null
  authMethod: string
  payload: string
  meta?: Record<string, string | boolean | null>
} {
  if (provider === 'antigravity') {
    const p = parseAntigravityCredential(raw)
    return {
      email: p.email,
      subject: p.subject,
      planLabel: p.unified ? 'Unified' : 'Legacy',
      authMethod: p.authMethod,
      payload: p.contents,
      meta: { slot: p.unified ? 'unified' : 'legacy' }
    }
  }
  if (provider === 'codex') {
    const p = parseCodexAuth(raw)
    return {
      email: p.email,
      subject: p.subject,
      planLabel: p.planLabel,
      authMethod: p.authMethod,
      payload: p.contents
    }
  }
  const p = parseClaudeCredential(raw)
  return {
    email: p.email,
    subject: p.subject,
    planLabel: p.planLabel,
    authMethod: p.authMethod,
    payload: p.contents
  }
}
