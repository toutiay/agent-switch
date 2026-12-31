import { join } from 'node:path'
import type {
  AppSettings,
  AppSnapshot,
  ManagedDataProviderId,
  ProviderConfigValues,
  ProviderId,
  ProviderState,
  RuntimeLocation,
  SavedAccountSummary,
  SignInFlowStatus,
  WslDistroInfo
} from '../../../shared/types'
import { PROVIDER_META, PROVIDER_ORDER } from '../../../shared/providers'
import { listWslDistros } from '../platform/wsl-bridge'
import { EncryptedVaultStore, scopeKeyFor, type StoredAccountRecord } from '../storage/vault'
import { readActiveAntigravityCredential } from '../providers/antigravity/backend'
import { readActiveCodexAuth } from '../providers/codex/service'
import { readActiveClaudeAuth } from '../providers/claude/service'
import { captureManagedCredential } from '../providers/managed/service'
import {
  captureMuseDesktopProfile,
  deleteProfileSlot,
  parseMuseDesktopPayload,
  readActiveMuseDesktopIdentity
} from '../providers/muse-desktop/service'
import {
  detectNativeLogin,
  parseCredentialForProvider,
  refreshProviderUsageData,
  switchNativeCredential,
  upsertAccountRecord
} from './account-ops'
import {
  AutoSwitchScheduler,
  maxWindowPercent,
  pickNextAutoSwitchCandidate,
  type AutoSwitchEvent
} from './auto-switch'
import { SignInManager } from './sign-in-manager'

export class AccountManager {
  readonly signIn: SignInManager
  private readonly scheduler: AutoSwitchScheduler
  private cachedDistros: WslDistroInfo[] = []
  private readonly snapshotListeners = new Set<(snapshot: AppSnapshot) => void>()

  constructor(
    private readonly store: EncryptedVaultStore,
    private readonly emitSignInStatus: (status: SignInFlowStatus) => void,
    private readonly onAutoSwitched: (event: AutoSwitchEvent) => void
  ) {
    this.signIn = new SignInManager(emitSignInStatus, async (payload) => {
      const vault = await this.store.read()
      const loc = vault.settings.location
      if (payload.capturedInHost) {
        await this.saveCurrentLogin(payload.provider)
      } else if (payload.rawCredential) {
        const parsed = parseCredentialForProvider(payload.provider, payload.rawCredential)
        await this.store.mutate((v) => {
          upsertAccountRecord(v, payload.provider, loc, parsed, false)
        })
        await this.refreshProvider(payload.provider)
      }
      await this.broadcastSnapshot()
    })

    this.scheduler = new AutoSwitchScheduler(
      () => this.runAutoSwitchCheck(),
      async () => (await this.store.read()).settings.autoSwitch.pollIntervalSeconds,
      async () => (await this.store.read()).settings.autoSwitch.enabled
    )
  }

  async init(): Promise<void> {
    this.cachedDistros = await listWslDistros()
    await this.scheduler.reconfigure()
  }

  dispose(): void {
    this.scheduler.stop()
    this.signIn.dispose()
  }

  private getMuseProfilesDir(): string {
    return join(this.store.baseDir, 'muse-desktop-profiles')
  }

  onSnapshot(listener: (snapshot: AppSnapshot) => void): () => void {
    this.snapshotListeners.add(listener)
    return () => this.snapshotListeners.delete(listener)
  }

  private async broadcastSnapshot(): Promise<AppSnapshot> {
    const snap = await this.getSnapshot()
    for (const listener of this.snapshotListeners) {
      listener(snap)
    }
    return snap
  }

  async getSnapshot(refreshWsl = false): Promise<AppSnapshot> {
    const vault = await this.store.read()
    if (process.platform === 'win32' && (refreshWsl || this.cachedDistros.length === 0)) {
      this.cachedDistros = await listWslDistros()
    }
    const loc = vault.settings.location
    const providers = {} as Record<ProviderId, ProviderState>

    await Promise.all(
      PROVIDER_ORDER.map(async (id) => {
        const meta = PROVIDER_META[id]
        const effLoc: RuntimeLocation = meta.supportsWsl ? loc : { runtime: 'host', wslDistro: null }
        const scopeKey = scopeKeyFor(id, effLoc)
        const scoped = vault.accounts.filter((a) => a.scopeKey === scopeKey)
        const cfg = vault.providerConfigs[id] ?? {}
        const nativeLogin = await detectNativeLogin(id, effLoc, scoped, cfg)
        const activeId = nativeLogin?.matchedAccountId ?? vault.selectedByScope[scopeKey] ?? null

        const summaries: SavedAccountSummary[] = scoped.map((a) => this.toSummary(a, activeId))
        providers[id] = {
          id,
          category: meta.category,
          accounts: summaries,
          nativeLogin,
          usage: vault.providerUsageCache[scopeKey] ?? null,
          autoSwitchEnabled: !vault.settings.autoSwitch.disabledProviders.includes(id),
          config: cfg
        }
      })
    )

    const hostLabel =
      process.platform === 'win32' ? 'Windows' : process.platform === 'darwin' ? 'macOS' : 'Linux'
    return {
      platform: process.platform === 'win32' || process.platform === 'darwin' ? process.platform : 'linux',
      hostLabel,
      wslAvailable: process.platform === 'win32' && this.cachedDistros.length > 0,
      wslDistros: this.cachedDistros,
      settings: vault.settings,
      providers,
      encryptionKind: this.store.encryptionKind
    }
  }

  async setLocation(location: RuntimeLocation): Promise<AppSnapshot> {
    await this.store.mutate((v) => {
      v.settings.location = location
    })
    return this.broadcastSnapshot()
  }

  async updateSettings(patch: Partial<AppSettings>): Promise<AppSnapshot> {
    await this.store.mutate((v) => {
      v.settings = {
        ...v.settings,
        ...patch,
        autoSwitch: {
          ...v.settings.autoSwitch,
          ...(patch.autoSwitch ?? {})
        },
        location: {
          ...v.settings.location,
          ...(patch.location ?? {})
        }
      }
    })
    await this.scheduler.reconfigure()
    return this.broadcastSnapshot()
  }

  async saveProviderConfig(provider: ProviderId, config: ProviderConfigValues): Promise<AppSnapshot> {
    await this.store.mutate((v) => {
      v.providerConfigs[provider] = { ...config }
    })
    await this.refreshProvider(provider)
    return this.broadcastSnapshot()
  }

  async saveCurrentLogin(provider: ProviderId): Promise<AppSnapshot> {
    const vault = await this.store.read()
    const loc = PROVIDER_META[provider].supportsWsl
      ? vault.settings.location
      : { runtime: 'host' as const, wslDistro: null }
    const cfg = vault.providerConfigs[provider] ?? {}

    if (provider === 'antigravity') {
      const active = await readActiveAntigravityCredential({
        location: loc,
        forceFileStorage: cfg.forceFileStorage === true
      })
      if (!active) throw new Error('未检测到当前 agy 登录，请先运行 agy 完成登录后再保存。')
      await this.store.mutate((v) => {
        upsertAccountRecord(v, provider, loc, {
          email: active.credential.email,
          subject: active.credential.subject,
          planLabel: active.slot === 'unified' ? 'Unified' : 'Legacy',
          authMethod: active.credential.authMethod,
          payload: active.credential.contents,
          meta: { slot: active.slot }
        })
      })
    } else if (provider === 'codex') {
      const active = await readActiveCodexAuth(loc)
      if (!active) throw new Error('未检测到当前 Codex 登录（~/.codex/auth.json）。')
      await this.store.mutate((v) => {
        upsertAccountRecord(v, provider, loc, {
          email: active.email,
          subject: active.subject,
          planLabel: active.planLabel,
          authMethod: active.authMethod,
          payload: active.contents
        })
      })
    } else if (provider === 'claude') {
      const active = await readActiveClaudeAuth(loc)
      if (!active) throw new Error('未检测到当前 Claude Code 登录凭据。')
      await this.store.mutate((v) => {
        upsertAccountRecord(v, provider, loc, {
          email: active.email,
          subject: active.subject,
          planLabel: active.planLabel,
          authMethod: active.authMethod,
          payload: active.contents
        })
      })
    } else if (provider === 'muse-desktop') {
      const scopeKey = scopeKeyFor(provider, loc)
      const activeIdCheck = await readActiveMuseDesktopIdentity()
      const existingSlotId = activeIdCheck
        ? vault.accounts
            .filter((a) => a.scopeKey === scopeKey && a.subject === activeIdCheck.userId)
            .map((a) => parseMuseDesktopPayload(a.payload)?.slotId)
            .find(Boolean)
        : undefined
      const captured = await captureMuseDesktopProfile(this.getMuseProfilesDir(), existingSlotId)
      await this.store.mutate((v) => {
        upsertAccountRecord(v, provider, loc, {
          email: captured.identity.label,
          subject: captured.identity.userId,
          planLabel: '桌面端',
          authMethod: 'desktop-profile',
          payload: JSON.stringify(captured.payload)
        })
      })
    } else if (PROVIDER_META[provider].category === 'managed-data') {
      const snap = await captureManagedCredential(provider as ManagedDataProviderId)
      if (!snap) throw new Error(`未检测到本机 ${PROVIDER_META[provider].name} 凭据文件。`)
      await this.store.mutate((v) => {
        upsertAccountRecord(v, provider, loc, {
          email: snap.label,
          subject: null,
          planLabel: null,
          authMethod: 'managed-file',
          payload: JSON.stringify(snap)
        })
      })
    }

    await this.refreshProvider(provider)
    return this.broadcastSnapshot()
  }

  async selectAccount(provider: ProviderId, accountId: string): Promise<AppSnapshot> {
    await this.store.mutate(async (v) => {
      const loc = PROVIDER_META[provider].supportsWsl
        ? v.settings.location
        : { runtime: 'host' as const, wslDistro: null }
      const scopeKey = scopeKeyFor(provider, loc)
      const target = v.accounts.find((a) => a.id === accountId && a.scopeKey === scopeKey)
      if (!target) throw new Error('未找到指定的已保存账号。')
      await switchNativeCredential(v, provider, loc, target, {
        museProfilesDir: this.getMuseProfilesDir()
      })
      v.selectedByScope[scopeKey] = target.id
    })
    return this.broadcastSnapshot()
  }

  async renameAccount(provider: ProviderId, accountId: string, displayName: string | null): Promise<AppSnapshot> {
    await this.store.mutate((v) => {
      const acc = v.accounts.find((a) => a.id === accountId && a.provider === provider)
      if (!acc) throw new Error('账号不存在。')
      const cleaned = displayName?.trim() || null
      acc.displayName = cleaned
    })
    return this.broadcastSnapshot()
  }

  async togglePauseAccount(provider: ProviderId, accountId: string, paused: boolean): Promise<AppSnapshot> {
    await this.store.mutate((v) => {
      const acc = v.accounts.find((a) => a.id === accountId && a.provider === provider)
      if (!acc) throw new Error('账号不存在。')
      acc.paused = paused
    })
    return this.broadcastSnapshot()
  }

  async reorderAccounts(provider: ProviderId, orderedIds: string[]): Promise<AppSnapshot> {
    await this.store.mutate((v) => {
      const loc = PROVIDER_META[provider].supportsWsl
        ? v.settings.location
        : { runtime: 'host' as const, wslDistro: null }
      const scopeKey = scopeKeyFor(provider, loc)
      const inScope = v.accounts.filter((a) => a.scopeKey === scopeKey)
      const others = v.accounts.filter((a) => a.scopeKey !== scopeKey)
      const byId = new Map(inScope.map((a) => [a.id, a]))
      const reordered: StoredAccountRecord[] = []
      for (const id of orderedIds) {
        const hit = byId.get(id)
        if (hit) {
          reordered.push(hit)
          byId.delete(id)
        }
      }
      for (const rest of byId.values()) reordered.push(rest)
      v.accounts = [...others, ...reordered]
    })
    return this.broadcastSnapshot()
  }

  async removeAccount(provider: ProviderId, accountId: string): Promise<AppSnapshot> {
    let removedMuseSlotId: string | null = null
    await this.store.mutate((v) => {
      const idx = v.accounts.findIndex((a) => a.id === accountId && a.provider === provider)
      if (idx === -1) throw new Error('账号不存在。')
      const [removed] = v.accounts.splice(idx, 1)
      if (removed.provider === 'muse-desktop') {
        removedMuseSlotId = parseMuseDesktopPayload(removed.payload)?.slotId ?? null
      }
      if (v.selectedByScope[removed.scopeKey] === accountId) {
        v.selectedByScope[removed.scopeKey] = null
      }
    })
    if (removedMuseSlotId) {
      await deleteProfileSlot(this.getMuseProfilesDir(), removedMuseSlotId)
    }
    return this.broadcastSnapshot()
  }

  async refreshProvider(provider: ProviderId): Promise<AppSnapshot> {
    await this.store.mutate(async (v) => {
      const loc = PROVIDER_META[provider].supportsWsl
        ? v.settings.location
        : { runtime: 'host' as const, wslDistro: null }
      await refreshProviderUsageData(v, provider, loc)
    })
    return this.broadcastSnapshot()
  }

  async refreshAll(): Promise<AppSnapshot> {
    const snap = await this.store.read()
    const targets: ProviderId[] = [
      'codex',
      'claude',
      'antigravity',
      'muse-desktop',
      ...PROVIDER_ORDER.filter((id) => PROVIDER_META[id].category === 'usage-only' || id === 'muse')
    ]
    for (const id of targets) {
      await this.store.mutate(async (v) => {
        const loc = PROVIDER_META[id].supportsWsl
          ? v.settings.location
          : { runtime: 'host' as const, wslDistro: null }
        await refreshProviderUsageData(v, id, loc)
      }).catch(() => undefined)
    }
    if (snap.settings.autoSwitch.enabled) {
      await this.evaluateAutoSwitchOnly()
    }
    return this.broadcastSnapshot()
  }

  async startSignIn(provider: ProviderId, options?: { deviceAuth?: boolean }): Promise<SignInFlowStatus> {
    const vault = await this.store.read()
    const loc = vault.settings.location
    if (provider === 'antigravity') {
      const cfg = vault.providerConfigs.antigravity ?? {}
      const active = await readActiveAntigravityCredential({
        location: loc,
        forceFileStorage: cfg.forceFileStorage === true
      }).catch(() => null)
      if (active) {
        await this.store.mutate((v) => {
          upsertAccountRecord(
            v,
            'antigravity',
            loc,
            {
              email: active.credential.email,
              subject: active.credential.subject,
              planLabel: active.slot === 'unified' ? 'Unified' : 'Legacy',
              authMethod: active.credential.authMethod,
              payload: active.credential.contents,
              meta: { slot: active.slot }
            },
            false
          )
        })
      }
      return this.signIn.start('antigravity', loc, {
        forceFileStorage: cfg.forceFileStorage === true
      })
    }
    if (provider === 'muse-desktop') {
      const hostLoc: RuntimeLocation = { runtime: 'host', wslDistro: null }
      const profilesDir = this.getMuseProfilesDir()
      let previousSlotId: string | null = null
      const active = await readActiveMuseDesktopIdentity().catch(() => null)
      if (active) {
        const scopeKey = scopeKeyFor('muse-desktop', hostLoc)
        const existingSlotId = vault.accounts
          .filter((a) => a.scopeKey === scopeKey && a.subject === active.userId)
          .map((a) => parseMuseDesktopPayload(a.payload)?.slotId)
          .find(Boolean)
        const captured = await captureMuseDesktopProfile(profilesDir, existingSlotId, {
          relaunchIfWasRunning: false
        })
        previousSlotId = captured.payload.slotId
        await this.store.mutate((v) => {
          upsertAccountRecord(
            v,
            'muse-desktop',
            hostLoc,
            {
              email: captured.identity.label,
              subject: captured.identity.userId,
              planLabel: '桌面端',
              authMethod: 'desktop-profile',
              payload: JSON.stringify(captured.payload)
            },
            false
          )
        })
        await this.broadcastSnapshot()
      }
      return this.signIn.start('muse-desktop', hostLoc, {
        museProfilesDir: profilesDir,
        musePreviousSlotId: previousSlotId
      })
    }
    return this.signIn.start(provider, loc, { deviceAuth: options?.deviceAuth })
  }

  private async runAutoSwitchCheck(): Promise<void> {
    for (const id of ['codex', 'claude', 'antigravity'] as const) {
      await this.refreshProvider(id).catch(() => undefined)
    }
    await this.evaluateAutoSwitchOnly()
  }

  private async evaluateAutoSwitchOnly(): Promise<void> {
    const vault = await this.store.read()
    const { autoSwitch, location } = vault.settings
    if (!autoSwitch.enabled) return

    for (const id of ['codex', 'claude', 'antigravity'] as const) {
      if (autoSwitch.disabledProviders.includes(id)) continue
      const scopeKey = scopeKeyFor(id, location)
      const scoped = vault.accounts.filter((a) => a.scopeKey === scopeKey)
      const activeId = vault.selectedByScope[scopeKey] ?? null
      const candidate = pickNextAutoSwitchCandidate(scoped, activeId, autoSwitch.thresholdPercent)
      if (!candidate) continue
      const active = scoped.find((a) => a.id === activeId)
      const reasonPercent = maxWindowPercent(active?.usage) ?? autoSwitch.thresholdPercent
      try {
        await this.selectAccount(id, candidate.id)
        this.onAutoSwitched({
          provider: id,
          fromLabel: active?.displayName || active?.email || '当前账号',
          toLabel: candidate.displayName || candidate.email || candidate.id,
          reasonPercent
        })
      } catch {
        // ignore switch failure during background poll
      }
    }
  }

  private toSummary(a: StoredAccountRecord, activeId: string | null): SavedAccountSummary {
    const isActive = a.id === activeId
    const fallbackUsage =
      a.provider === 'muse-desktop' && !a.usage
        ? {
            status: 'ok' as const,
            updatedAt: a.updatedAt,
            summaryText: isActive ? '已登录 · 仅切号' : '快照已就绪',
            windows: []
          }
        : a.usage
    return {
      id: a.id,
      provider: a.provider,
      email: a.email,
      subject: a.subject,
      displayName: a.displayName,
      planLabel: a.planLabel,
      authMethod: a.authMethod,
      createdAt: a.createdAt,
      updatedAt: a.updatedAt,
      paused: a.paused,
      isActive,
      usage: fallbackUsage,
      meta: a.meta
    }
  }
}
