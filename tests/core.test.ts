import { describe, expect, it } from 'vitest'
import { mkdtemp, rm } from 'node:fs/promises'
import os from 'node:os'
import { join } from 'node:path'
import {
  createLocalAesFallbackSealer,
  EncryptedVaultStore,
  scopeKeyFor,
  type StoredAccountRecord
} from '../electron/main/storage/vault'
import {
  parseAntigravityCredential,
  parseAntigravityUsageJson
} from '../electron/main/providers/antigravity/codec'
import { parseCodexAuth, parseCodexWhamUsage } from '../electron/main/providers/codex/service'
import { parseClaudeCredential, parseClaudeUsageJson } from '../electron/main/providers/claude/service'
import { decodeGoKeyringValue, encodeGoKeyringValue } from '../electron/main/platform/macos-keychain'
import { parseWslListOutput } from '../electron/main/platform/wsl-bridge'
import { pickNextAutoSwitchCandidate } from '../electron/main/services/auto-switch'

function makeJwt(payload: Record<string, unknown>): string {
  const head = Buffer.from(JSON.stringify({ alg: 'RS256', typ: 'JWT' })).toString('base64url')
  const body = Buffer.from(JSON.stringify(payload)).toString('base64url')
  return `${head}.${body}.signature`
}

describe('EncryptedVaultStore', () => {
  it('encrypts, persists, and reads back vault data losslessly', async () => {
    const dir = await mkdtemp(join(os.tmpdir(), 'agentswitch-test-'))
    try {
      const vaultFile = join(dir, 'vault.enc')
      const store = new EncryptedVaultStore(vaultFile, createLocalAesFallbackSealer(vaultFile))
      const initial = await store.read()
      expect(initial.accounts).toEqual([])

      await store.mutate((v) => {
        v.settings.autoSwitch.enabled = true
        v.settings.autoSwitch.thresholdPercent = 88
        v.selectedByScope[scopeKeyFor('antigravity', { runtime: 'host', wslDistro: null })] = 'acc-1'
      })

      const reloaded = await store.read()
      expect(reloaded.settings.autoSwitch.enabled).toBe(true)
      expect(reloaded.settings.autoSwitch.thresholdPercent).toBe(88)
      expect(reloaded.selectedByScope['antigravity:host']).toBe('acc-1')
    } finally {
      await rm(dir, { recursive: true, force: true })
    }
  })

  it('recovers gracefully by backing up corrupted vault files instead of crashing', async () => {
    const dir = await mkdtemp(join(os.tmpdir(), 'agentswitch-corrupt-'))
    try {
      const vaultFile = join(dir, 'vault.enc')
      const { writeFile, readdir } = await import('node:fs/promises')
      await writeFile(vaultFile, Buffer.from('not-valid-ciphertext'))
      const store = new EncryptedVaultStore(vaultFile, createLocalAesFallbackSealer(vaultFile))
      const recovered = await store.read()
      expect(recovered.accounts).toEqual([])
      const files = await readdir(dir)
      expect(files.some((f) => f.includes('.corrupt.') && f.endsWith('.bak'))).toBe(true)
    } finally {
      await rm(dir, { recursive: true, force: true })
    }
  })
})

describe('Antigravity codec & usage parser', () => {
  it('parses unified credential with JWT email and subject', () => {
    const idToken = makeJwt({ sub: 'google-sub-1', email: 'alice@example.com' })
    const raw = JSON.stringify({
      unified: true,
      auth_method: 'oauth',
      id_token: idToken,
      token: {
        access_token: 'ya29.test',
        refresh_token: '1//refresh',
        expiry: '2027-01-01T00:00:00Z'
      }
    })
    const parsed = parseAntigravityCredential(raw)
    expect(parsed.unified).toBe(true)
    expect(parsed.email).toBe('alice@example.com')
    expect(parsed.subject).toBe('google-sub-1')
    expect(parsed.refreshToken).toBe('1//refresh')
  })

  it('parses agy usage JSON output into 5h and weekly windows', () => {
    const stdout = JSON.stringify({
      status: 'SUCCESS',
      command: {
        name: 'usage',
        data: {
          groups: [
            {
              name: 'Gemini Models',
              buckets: [
                { id: 'g5h', window: '5h', remaining_fraction: 0.98, reset_time: '2026-12-31T14:00:00Z' },
                { id: 'gw', window: 'weekly', remaining_fraction: 0.25, reset_time: '2027-01-05T00:00:00Z' },
                { id: 'off', window: '5h', remaining_fraction: 0.1, disabled: true }
              ]
            }
          ]
        }
      }
    })
    const snap = parseAntigravityUsageJson(stdout, 1000)
    expect(snap?.status).toBe('ok')
    expect(snap?.windows).toHaveLength(2)
    expect(snap?.windows[0]).toMatchObject({ label: 'Gemini 5h', usedPercent: 2 })
    expect(snap?.windows[1]).toMatchObject({ label: 'Gemini 周', usedPercent: 75 })
  })
})

describe('Codex & Claude parsers', () => {
  it('parses Codex auth.json and wham/usage response', () => {
    const idToken = makeJwt({
      email: 'dev@example.com',
      'https://api.openai.com/auth': {
        chatgpt_user_id: 'user_123',
        chatgpt_account_id: 'acct_456',
        chatgpt_plan_type: 'pro'
      }
    })
    const auth = parseCodexAuth(
      JSON.stringify({ tokens: { access_token: 'tok', id_token: idToken } })
    )
    expect(auth.email).toBe('dev@example.com')
    expect(auth.accountId).toBe('acct_456')
    expect(auth.planLabel).toBe('PRO')

    const usage = parseCodexWhamUsage({
      plan_type: 'pro',
      rate_limit: {
        primary_window: { used_percent: 12.4, limit_window_seconds: 18000, reset_at: 1800000000 },
        secondary_window: { used_percent: 44.6, limit_window_seconds: 604800, reset_at: 1800500000 }
      }
    })
    expect(usage.windows[0]).toMatchObject({ label: '5h', usedPercent: 12 })
    expect(usage.windows[1]).toMatchObject({ label: '周', usedPercent: 45 })
  })

  it('parses Claude credentials and oauth usage response', () => {
    const auth = parseClaudeCredential(
      JSON.stringify({ claudeAiOauth: { accessToken: 'sk-ant-1', subscriptionType: 'max' } }),
      'claude@example.com'
    )
    expect(auth.email).toBe('claude@example.com')
    expect(auth.planLabel).toBe('max')

    const usage = parseClaudeUsageJson({
      five_hour: { utilization: 33.2, resets_at: '2026-12-31T15:00:00Z' },
      seven_day: { used_percentage: 68.7, resets_at: '2027-01-04T00:00:00Z' }
    })
    expect(usage.windows[0]).toMatchObject({ label: '5h', usedPercent: 33 })
    expect(usage.windows[1]).toMatchObject({ label: '周', usedPercent: 69 })
  })
})

describe('Platform helpers & Auto-switch', () => {
  it('round-trips macOS/Linux go-keyring-base64 values', () => {
    const original = '{"token":{"access_token":"abc"}}'
    expect(decodeGoKeyringValue(encodeGoKeyringValue(original))).toBe(original)
  })

  it('parses wsl -l -v output accurately', () => {
    const text = `  NAME            STATE           VERSION\n* Ubuntu-24.04    Stopped         2\n  Debian          Running         2\n`
    const distros = parseWslListOutput(text)
    expect(distros).toEqual([
      { name: 'Ubuntu-24.04', state: 'Stopped', version: 2, isDefault: true },
      { name: 'Debian', state: 'Running', version: 2, isDefault: false }
    ])
  })

  it('picks next unpaused available account when active exceeds threshold', () => {
    const base = (id: string, pct: number, paused = false): StoredAccountRecord => ({
      id,
      provider: 'antigravity',
      scopeKey: 'antigravity:host',
      email: `${id}@example.com`,
      subject: id,
      displayName: null,
      planLabel: null,
      authMethod: 'oauth',
      createdAt: 1,
      updatedAt: 1,
      paused,
      payload: '{}',
      usage: { status: 'ok', updatedAt: 1, windows: [{ id: 'w1', label: '5h', usedPercent: pct, resetAt: null }] }
    })

    const list = [base('a1', 96), base('a2', 10, true), base('a3', 98), base('a4', 22)]
    const picked = pickNextAutoSwitchCandidate(list, 'a1', 95)
    expect(picked?.id).toBe('a4')
  })
})
