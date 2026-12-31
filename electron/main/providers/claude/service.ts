import os from 'node:os'
import { join } from 'node:path'
import type { ProviderUsageSnapshot, RuntimeLocation, UsageWindow } from '../../../../shared/types'
import { asRecord, fetchJsonWithTimeout, readJsonSafe, readTextSafe, writeFileAtomic } from '../../platform/fs-utils'
import { readMacOSKeychainPassword, writeMacOSKeychainPassword } from '../../platform/macos-keychain'
import { getWslHome, readWslFile, writeWslFile } from '../../platform/wsl-bridge'

export type ParsedClaudeAuth = {
  contents: string
  email: string | null
  subject: string | null
  planLabel: string | null
  accessToken: string
  expiresAt: number | null
  authMethod: string
}

export function getClaudeHostConfigDir(): string {
  return process.env.CLAUDE_CONFIG_DIR?.trim() || join(os.homedir(), '.claude')
}

export function parseClaudeCredential(raw: string, fallbackEmail: string | null = null): ParsedClaudeAuth {
  const root = asRecord(JSON.parse(raw))
  const oauth = asRecord(root?.claudeAiOauth)
  const accessToken = typeof oauth?.accessToken === 'string' ? oauth.accessToken.trim() : ''
  if (!accessToken) {
    throw new Error('Claude credentials missing claudeAiOauth.accessToken')
  }
  const expiresAt = typeof oauth?.expiresAt === 'number' ? oauth.expiresAt : null
  const planLabel =
    (typeof oauth?.subscriptionType === 'string' && oauth.subscriptionType) ||
    (typeof oauth?.rateLimitTier === 'string' && oauth.rateLimitTier) ||
    null

  return {
    contents: raw,
    email: fallbackEmail,
    subject: null,
    planLabel,
    accessToken,
    expiresAt,
    authMethod: 'claudeai-oauth'
  }
}

async function readClaudeHostEmail(): Promise<{ email: string | null; subject: string | null }> {
  const statePath = join(os.homedir(), '.claude.json')
  const state = await readJsonSafe(statePath)
  const acct = asRecord(state?.oauthAccount)
  const email = typeof acct?.emailAddress === 'string' ? acct.emailAddress.trim() : null
  const subject = typeof acct?.accountUuid === 'string' ? acct.accountUuid.trim() : null
  return { email, subject }
}

export async function readActiveClaudeAuth(location: RuntimeLocation): Promise<ParsedClaudeAuth | null> {
  if (location.runtime === 'wsl') {
    if (!location.wslDistro) return null
    const home = await getWslHome(location.wslDistro, false)
    if (!home) return null
    const raw = await readWslFile(location.wslDistro, `${home}/.claude/.credentials.json`, false)
    if (!raw) return null
    const stateRaw = await readWslFile(location.wslDistro, `${home}/.claude.json`, false)
    let email: string | null = null
    let subject: string | null = null
    if (stateRaw) {
      try {
        const acct = asRecord(asRecord(JSON.parse(stateRaw))?.oauthAccount)
        email = typeof acct?.emailAddress === 'string' ? acct.emailAddress : null
        subject = typeof acct?.accountUuid === 'string' ? acct.accountUuid : null
      } catch {
        // ignore
      }
    }
    try {
      const parsed = parseClaudeCredential(raw, email)
      return { ...parsed, subject }
    } catch {
      return null
    }
  }

  let raw: string | null = null
  if (process.platform === 'darwin') {
    const user = os.userInfo().username
    raw =
      (await readMacOSKeychainPassword('Claude Code-credentials', user)) ??
      (await readMacOSKeychainPassword('Claude Code-credentials', 'claude-code-user')) ??
      (await readMacOSKeychainPassword('Claude Code-credentials'))
  }
  if (!raw) {
    raw = await readTextSafe(join(getClaudeHostConfigDir(), '.credentials.json'))
  }
  if (!raw) return null
  try {
    const info = await readClaudeHostEmail()
    const parsed = parseClaudeCredential(raw, info.email)
    return { ...parsed, subject: info.subject }
  } catch {
    return null
  }
}

export async function writeActiveClaudeAuth(location: RuntimeLocation, contents: string): Promise<void> {
  parseClaudeCredential(contents)
  if (location.runtime === 'wsl') {
    if (!location.wslDistro) throw new Error('未选择有效的 WSL 发行版。')
    const home = await getWslHome(location.wslDistro, false)
    if (!home) throw new Error(`WSL 发行版 ${location.wslDistro} 未运行。`)
    await writeWslFile(location.wslDistro, `${home}/.claude/.credentials.json`, contents, false)
    return
  }
  if (process.platform === 'darwin') {
    const user = os.userInfo().username
    await writeMacOSKeychainPassword('Claude Code-credentials', user, contents)
  }
  await writeFileAtomic(join(getClaudeHostConfigDir(), '.credentials.json'), contents)
}

export function parseClaudeUsageJson(data: unknown, now = Date.now()): ProviderUsageSnapshot {
  const root = asRecord(data)
  if (!root) {
    return { status: 'error', updatedAt: now, windows: [], errorMessage: 'Claude 用量返回格式无效' }
  }
  const windows: UsageWindow[] = []
  const addBucket = (key: string, label: string, windowMinutes: number) => {
    const b = asRecord(root[key])
    if (!b) return
    const pct =
      typeof b.utilization === 'number'
        ? b.utilization
        : typeof b.used_percentage === 'number'
          ? b.used_percentage
          : null
    if (pct === null) return
    windows.push({
      id: `claude-${key}`,
      label,
      usedPercent: Math.max(0, Math.min(100, Math.round(pct))),
      resetAt: typeof b.resets_at === 'string' ? b.resets_at : null,
      windowMinutes
    })
  }
  addBucket('five_hour', '5h', 300)
  addBucket('seven_day', '周', 10080)
  addBucket('seven_day_opus', 'Opus 周', 10080)
  addBucket('seven_day_sonnet', 'Sonnet 周', 10080)

  if (Array.isArray(root.limits)) {
    for (const item of root.limits) {
      const lim = asRecord(item)
      if (!lim || typeof lim.percent !== 'number') continue
      const scope = asRecord(lim.scope)
      const model = asRecord(scope?.model)
      const label = typeof model?.display_name === 'string' ? `${model.display_name} 周` : '模型周限额'
      windows.push({
        id: `claude-scoped-${windows.length}`,
        label,
        usedPercent: Math.max(0, Math.min(100, Math.round(lim.percent))),
        resetAt: typeof lim.resets_at === 'string' ? lim.resets_at : null,
        windowMinutes: 10080
      })
    }
  }

  return { status: 'ok', updatedAt: now, windows }
}

export async function fetchClaudeUsageFromAuth(auth: ParsedClaudeAuth): Promise<ProviderUsageSnapshot> {
  const now = Date.now()
  try {
    const res = await fetchJsonWithTimeout('https://api.anthropic.com/api/oauth/usage', {
      headers: {
        Authorization: `Bearer ${auth.accessToken}`,
        'anthropic-beta': 'oauth-2025-04-20',
        Accept: 'application/json'
      }
    })
    if (res.status === 401 || res.status === 403) {
      return { status: 'signed-out', updatedAt: now, windows: [], errorMessage: 'Claude OAuth 令牌已失效，请重新登录' }
    }
    if (!res.ok) {
      return { status: 'error', updatedAt: now, windows: [], errorMessage: `HTTP ${res.status}` }
    }
    return parseClaudeUsageJson(res.data, now)
  } catch (err) {
    return {
      status: 'error',
      updatedAt: now,
      windows: [],
      errorMessage: err instanceof Error ? err.message : '网络请求失败'
    }
  }
}
