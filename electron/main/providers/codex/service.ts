import os from 'node:os'
import { join } from 'node:path'
import type { ProviderUsageSnapshot, RuntimeLocation, UsageWindow } from '../../../../shared/types'
import { asRecord, decodeJwtClaims, fetchJsonWithTimeout, readTextSafe, writeFileAtomic } from '../../platform/fs-utils'
import { getWslHome, readWslFile, writeWslFile } from '../../platform/wsl-bridge'

export type ParsedCodexAuth = {
  contents: string
  email: string | null
  subject: string | null
  accountId: string | null
  planLabel: string | null
  accessToken: string | null
  authMethod: string
}

export function getCodexHostAuthPath(): string {
  const codexHome = process.env.CODEX_HOME?.trim() || join(os.homedir(), '.codex')
  return join(codexHome, 'auth.json')
}

export function parseCodexAuth(raw: string): ParsedCodexAuth {
  const root = asRecord(JSON.parse(raw))
  if (!root) throw new Error('Invalid Codex auth.json')

  const tokens = asRecord(root.tokens)
  const accessToken = typeof tokens?.access_token === 'string' && tokens.access_token ? tokens.access_token : null
  const idToken = tokens?.id_token ?? tokens?.idToken
  const claims = decodeJwtClaims(idToken)
  const authClaims = asRecord(claims?.['https://api.openai.com/auth'])

  const email = typeof claims?.email === 'string' ? claims.email.trim() : null
  const subject =
    (typeof authClaims?.chatgpt_user_id === 'string' && authClaims.chatgpt_user_id) ||
    (typeof authClaims?.user_id === 'string' && authClaims.user_id) ||
    (typeof claims?.sub === 'string' && claims.sub) ||
    null
  const accountId =
    (typeof tokens?.account_id === 'string' && tokens.account_id) ||
    (typeof tokens?.accountId === 'string' && tokens.accountId) ||
    (typeof authClaims?.chatgpt_account_id === 'string' && authClaims.chatgpt_account_id) ||
    (typeof authClaims?.workspace_account_id === 'string' && authClaims.workspace_account_id) ||
    null
  const planRaw =
    (typeof authClaims?.chatgpt_plan_type === 'string' && authClaims.chatgpt_plan_type) ||
    (typeof authClaims?.workspace_name === 'string' && authClaims.workspace_name) ||
    null

  const hasApiKey = typeof root.OPENAI_API_KEY === 'string' && root.OPENAI_API_KEY.trim().length > 0
  if (!accessToken && !hasApiKey) {
    throw new Error('Codex auth.json does not contain active tokens or API key.')
  }

  return {
    contents: raw,
    email,
    subject,
    accountId,
    planLabel: planRaw ? planRaw.toUpperCase() : hasApiKey ? 'API Key' : null,
    accessToken,
    authMethod: typeof root.auth_mode === 'string' ? root.auth_mode : accessToken ? 'chatgpt' : 'api_key'
  }
}

export async function readActiveCodexAuth(location: RuntimeLocation): Promise<ParsedCodexAuth | null> {
  let raw: string | null = null
  if (location.runtime === 'wsl') {
    if (!location.wslDistro) return null
    const home = await getWslHome(location.wslDistro, false)
    if (!home) return null
    raw = await readWslFile(location.wslDistro, `${home}/.codex/auth.json`, false)
  } else {
    raw = await readTextSafe(getCodexHostAuthPath())
  }
  if (!raw) return null
  try {
    return parseCodexAuth(raw)
  } catch {
    return null
  }
}

export async function writeActiveCodexAuth(location: RuntimeLocation, contents: string): Promise<void> {
  parseCodexAuth(contents)
  if (location.runtime === 'wsl') {
    if (!location.wslDistro) throw new Error('未选择有效的 WSL 发行版。')
    const home = await getWslHome(location.wslDistro, false)
    if (!home) throw new Error(`WSL 发行版 ${location.wslDistro} 未运行。`)
    await writeWslFile(location.wslDistro, `${home}/.codex/auth.json`, contents, false)
    return
  }
  await writeFileAtomic(getCodexHostAuthPath(), contents)
}

export function parseCodexWhamUsage(data: unknown, now = Date.now()): ProviderUsageSnapshot {
  const root = asRecord(data)
  if (!root) {
    return { status: 'error', updatedAt: now, windows: [], errorMessage: 'Codex 用量返回格式无效' }
  }
  const windows: UsageWindow[] = []
  const rateLimit = asRecord(root.rate_limit)
  const pushWindow = (raw: unknown, fallbackLabel: string, fallbackMinutes: number) => {
    const w = asRecord(raw)
    if (!w || typeof w.used_percent !== 'number') return
    const sec = typeof w.limit_window_seconds === 'number' ? w.limit_window_seconds : fallbackMinutes * 60
    const mins = Math.round(sec / 60)
    const label = mins === 300 ? '5h' : mins === 10080 ? '周' : fallbackLabel
    const resetAt = typeof w.reset_at === 'number' ? new Date(w.reset_at * 1000).toISOString() : null
    windows.push({
      id: `codex-${mins}`,
      label,
      usedPercent: Math.max(0, Math.min(100, Math.round(w.used_percent))),
      resetAt,
      windowMinutes: mins
    })
  }
  pushWindow(rateLimit?.primary_window, '5h', 300)
  pushWindow(rateLimit?.secondary_window, '周', 10080)

  const planLabel = typeof root.plan_type === 'string' ? root.plan_type : undefined
  const credits = asRecord(root.credits)
  const balanceText =
    credits?.unlimited === true
      ? 'Unlimited'
      : credits?.has_credits && credits.balance !== undefined
        ? `Credits: ${String(credits.balance)}`
        : undefined

  return {
    status: 'ok',
    updatedAt: now,
    planLabel,
    balanceText,
    windows
  }
}

export async function fetchCodexUsageFromAuth(auth: ParsedCodexAuth): Promise<ProviderUsageSnapshot> {
  const now = Date.now()
  if (!auth.accessToken) {
    return {
      status: 'unavailable',
      updatedAt: now,
      planLabel: auth.planLabel ?? undefined,
      windows: [],
      errorMessage: '当前使用 API Key 模式，无订阅配额窗口'
    }
  }
  const headers: Record<string, string> = {
    Authorization: `Bearer ${auth.accessToken}`,
    'User-Agent': 'AgentSwitch',
    'OpenAI-Beta': 'codex-1',
    originator: 'agentswitch',
    Accept: 'application/json'
  }
  if (auth.accountId) {
    headers['ChatGPT-Account-Id'] = auth.accountId
  }
  try {
    const res = await fetchJsonWithTimeout('https://chatgpt.com/backend-api/wham/usage', { headers })
    if (res.status === 401 || res.status === 403) {
      return { status: 'signed-out', updatedAt: now, windows: [], errorMessage: 'Codex 登录已过期，请重新登录' }
    }
    if (!res.ok) {
      return { status: 'error', updatedAt: now, windows: [], errorMessage: `HTTP ${res.status}` }
    }
    return parseCodexWhamUsage(res.data, now)
  } catch (err) {
    return {
      status: 'error',
      updatedAt: now,
      windows: [],
      errorMessage: err instanceof Error ? err.message : '网络请求失败'
    }
  }
}
