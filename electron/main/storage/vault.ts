import { randomBytes, createCipheriv, createDecipheriv, createHash } from 'node:crypto'
import { mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import os from 'node:os'
import type {
  AppSettings,
  ProviderConfigValues,
  ProviderId,
  ProviderUsageSnapshot,
  RuntimeLocation
} from '../../../shared/types'

export type StoredAccountRecord = {
  id: string
  provider: ProviderId
  scopeKey: string
  email: string | null
  subject: string | null
  displayName: string | null
  planLabel: string | null
  authMethod: string
  createdAt: number
  updatedAt: number
  paused: boolean
  payload: string
  usage: ProviderUsageSnapshot | null
  meta?: Record<string, string | boolean | null>
}

export type VaultData = {
  version: 1
  settings: AppSettings
  accounts: StoredAccountRecord[]
  selectedByScope: Record<string, string | null>
  providerConfigs: Partial<Record<ProviderId, ProviderConfigValues>>
  providerUsageCache: Partial<Record<string, ProviderUsageSnapshot>>
}

export type SecretSealer = {
  kind: string
  seal(plain: string): Buffer
  unseal(cipher: Buffer): string
}

export function defaultSettings(): AppSettings {
  return {
    location: { runtime: 'host', wslDistro: null },
    autoSwitch: {
      enabled: false,
      thresholdPercent: 95,
      pollIntervalSeconds: 300,
      notifyOnSwitch: true,
      disabledProviders: []
    },
    minimizeToTray: true,
    launchAtLogin: false,
    theme: 'light'
  }
}

export function createEmptyVault(): VaultData {
  return {
    version: 1,
    settings: defaultSettings(),
    accounts: [],
    selectedByScope: {},
    providerConfigs: {},
    providerUsageCache: {}
  }
}

export function scopeKeyFor(provider: ProviderId, location: RuntimeLocation): string {
  if (location.runtime === 'wsl' && location.wslDistro) {
    return `${provider}:wsl:${location.wslDistro.toLowerCase()}`
  }
  return `${provider}:host`
}

export function createLocalAesFallbackSealer(keySeedPath: string): SecretSealer {
  const deriveKey = () =>
    createHash('sha256')
      .update(`${os.hostname()}:${os.userInfo().username}:${keySeedPath}`)
      .digest()
  return {
    kind: 'aes-256-gcm-local',
    seal(plain: string): Buffer {
      const iv = randomBytes(12)
      const cipher = createCipheriv('aes-256-gcm', deriveKey(), iv)
      const encrypted = Buffer.concat([cipher.update(plain, 'utf8'), cipher.final()])
      const tag = cipher.getAuthTag()
      return Buffer.concat([Buffer.from('ASV1'), iv, tag, encrypted])
    },
    unseal(buf: Buffer): string {
      if (buf.subarray(0, 4).toString('utf8') !== 'ASV1') {
        throw new Error('Invalid local vault header')
      }
      const iv = buf.subarray(4, 16)
      const tag = buf.subarray(16, 32)
      const data = buf.subarray(32)
      const decipher = createDecipheriv('aes-256-gcm', deriveKey(), iv)
      decipher.setAuthTag(tag)
      return Buffer.concat([decipher.update(data), decipher.final()]).toString('utf8')
    }
  }
}

export class EncryptedVaultStore {
  private writeQueue: Promise<unknown> = Promise.resolve()

  constructor(
    private readonly filePath: string,
    private readonly sealer: SecretSealer
  ) {}

  get encryptionKind(): string {
    return this.sealer.kind
  }

  get baseDir(): string {
    return dirname(this.filePath)
  }

  async read(): Promise<VaultData> {
    try {
      const raw = await readFile(this.filePath)
      const parsed = JSON.parse(this.sealer.unseal(raw)) as Partial<VaultData>
      return {
        version: 1,
        settings: {
          ...defaultSettings(),
          ...parsed.settings,
          autoSwitch: {
            ...defaultSettings().autoSwitch,
            ...(parsed.settings?.autoSwitch ?? {})
          },
          location: {
            ...defaultSettings().location,
            ...(parsed.settings?.location ?? {})
          }
        },
        accounts: Array.isArray(parsed.accounts) ? parsed.accounts : [],
        selectedByScope: parsed.selectedByScope ?? {},
        providerConfigs: parsed.providerConfigs ?? {},
        providerUsageCache: parsed.providerUsageCache ?? {}
      }
    } catch (err) {
      const code = (err as NodeJS.ErrnoException)?.code
      if (code === 'ENOENT') {
        return createEmptyVault()
      }
      // Preserve unreadable/corrupted vault (e.g. OS key rotation or unclean kill) and recover cleanly.
      const backupPath = `${this.filePath}.corrupt.${Date.now()}.bak`
      await rename(this.filePath, backupPath).catch(() => undefined)
      return createEmptyVault()
    }
  }

  async mutate<T>(fn: (vault: VaultData) => Promise<T> | T): Promise<T> {
    const run = this.writeQueue.then(async () => {
      const vault = await this.read()
      const result = await fn(vault)
      await this.writeAtomic(vault)
      return result
    })
    this.writeQueue = run.catch(() => undefined)
    return run
  }

  private async writeAtomic(vault: VaultData): Promise<void> {
    await mkdir(dirname(this.filePath), { recursive: true, mode: 0o700 })
    const encrypted = this.sealer.seal(JSON.stringify(vault))
    const tmpPath = join(dirname(this.filePath), `.vault.${process.pid}.${Date.now()}.tmp`)
    await writeFile(tmpPath, encrypted, { mode: 0o600 })
    try {
      await rename(tmpPath, this.filePath)
    } catch (err) {
      await rm(tmpPath, { force: true }).catch(() => undefined)
      throw err
    }
  }
}
