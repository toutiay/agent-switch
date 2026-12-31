import os from 'node:os'
import { join } from 'node:path'
import type { ProviderConfigValues, ProviderUsageSnapshot, UsageOnlyProviderId, UsageWindow } from '../../../../shared/types'
import { asRecord, fetchJsonWithTimeout, readJsonSafe, readTextSafe } from '../../platform/fs-utils'
import { resolveCommandPath, runCommand } from '../../platform/exec'
import {
  fetchCursorUsage,
  fetchGeminiLegacyUsage,
  fetchGrokUsage,
  fetchMiniMaxUsage,
  fetchOpenCodeGoUsage
} from './usage-providers-a'

const pct = (v: number) => Math.max(0, Math.min(100, Math.round(v)))

export async function fetchCopilotUsage(): Promise<ProviderUsageSnapshot> {
  const now = Date.now()
  const copilotHome = process.env.COPILOT_HOME?.trim() || join(os.homedir(), '.copilot')
  const cfg = await readJsonSafe(join(copilotHome, 'config.json'))
  const gh = await resolveCommandPath('gh')
  let data: unknown = null

  if (gh) {
    const res = await runCommand(gh, ['api', '/copilot_internal/user'], { timeoutMs: 12_000 })
    if (res.code === 0 && res.stdout.trim()) {
      try {
        data = JSON.parse(res.stdout)
      } catch {
        data = null
      }
    }
  }
  if (!data) {
    data = await readJsonSafe(join(copilotHome, 'copilot-user-cache.json'))
  }
  if (!data && !cfg) {
    return { status: 'signed-out', updatedAt: now, windows: [], summaryText: '未登录' }
  }
  const root = asRecord(data)
  if (!root) {
    return { status: 'unavailable', updatedAt: now, windows: [], summaryText: '需安装 gh CLI 授权读取' }
  }
  const snaps = asRecord(root.quota_snapshots)
  const windows: UsageWindow[] = []
  const resetAt =
    typeof root.quota_reset_date_utc === 'string'
      ? root.quota_reset_date_utc
      : typeof root.quota_reset_date === 'string'
        ? root.quota_reset_date
        : null

  for (const [key, label] of [
    ['premium_interactions', 'Premium'],
    ['chat', 'Chat'],
    ['completions', 'Completions']
  ] as const) {
    const q = asRecord(snaps?.[key])
    if (!q || q.unlimited === true) continue
    if (typeof q.percent_remaining === 'number') {
      windows.push({ id: `copilot-${key}`, label, usedPercent: pct(100 - q.percent_remaining), resetAt })
    }
  }
  return {
    status: 'ok',
    updatedAt: now,
    accountLabel: typeof root.login === 'string' ? root.login : undefined,
    planLabel: typeof root.copilot_plan === 'string' ? root.copilot_plan : undefined,
    windows
  }
}

export async function fetchMistralVibeUsage(config: ProviderConfigValues): Promise<ProviderUsageSnapshot> {
  const now = Date.now()
  let key = (typeof config.apiKey === 'string' && config.apiKey.trim()) || process.env.MISTRAL_API_KEY?.trim() || ''
  if (!key) {
    const envFile = await readTextSafe(join(os.homedir(), '.vibe', '.env'))
    const m = envFile?.match(/^\s*MISTRAL_API_KEY\s*=\s*["']?([^"'\r\n]+)["']?/m)
    if (m) key = m[1].trim()
  }
  if (!key) return { status: 'signed-out', updatedAt: now, windows: [], summaryText: '未登录' }

  try {
    const res = await fetchJsonWithTimeout('https://api.mistral.ai/v1/billing/budget', {
      headers: { Authorization: `Bearer ${key}`, Accept: 'application/json' }
    })
    if (!res.ok) return { status: res.status === 401 ? 'signed-out' : 'error', updatedAt: now, windows: [], errorMessage: `HTTP ${res.status}` }
    const budget = asRecord(asRecord(res.data)?.vibe_budget)
    const windows: UsageWindow[] = []
    if (typeof budget?.usage_percentage === 'number') {
      windows.push({
        id: 'mistral-budget',
        label: '月度预算',
        usedPercent: pct(budget.usage_percentage),
        resetAt: typeof budget.reset_at === 'string' ? budget.reset_at : null
      })
    }
    return { status: 'ok', updatedAt: now, windows }
  } catch (err) {
    return { status: 'error', updatedAt: now, windows: [], errorMessage: err instanceof Error ? err.message : '请求失败' }
  }
}

export async function fetchZCodeUsage(config: ProviderConfigValues): Promise<ProviderUsageSnapshot> {
  const now = Date.now()
  let apiKey = typeof config.apiKey === 'string' ? config.apiKey.trim() : ''
  let origin = config.site === 'zai' ? 'https://api.z.ai' : 'https://open.bigmodel.cn'

  if (!apiKey) {
    const cliCfg = await readJsonSafe(join(os.homedir(), '.zcode', 'cli', 'config.json'))
    if (typeof cliCfg?.apiKey === 'string') apiKey = cliCfg.apiKey
    if (typeof cliCfg?.baseURL === 'string' && cliCfg.baseURL.startsWith('http')) {
      try {
        origin = new URL(cliCfg.baseURL).origin
      } catch {
        // keep default
      }
    }
  }
  if (!apiKey) return { status: 'signed-out', updatedAt: now, windows: [], summaryText: '未登录' }

  try {
    const res = await fetchJsonWithTimeout(`${origin}/api/monitor/usage/quota/limit`, {
      headers: {
        Authorization: apiKey,
        'Accept-Language': 'en-US,en',
        'Content-Type': 'application/json'
      }
    })
    if (!res.ok) return { status: 'error', updatedAt: now, windows: [], errorMessage: `HTTP ${res.status}` }
    const data = asRecord(asRecord(res.data)?.data)
    const limits = Array.isArray(data?.limits) ? data.limits : []
    const windows: UsageWindow[] = []
    for (const limRaw of limits) {
      const lim = asRecord(limRaw)
      if (!lim || typeof lim.percentage !== 'number') continue
      const label = typeof lim.type === 'string' ? lim.type : `窗口 ${windows.length + 1}`
      const resetAt = typeof lim.nextResetTime === 'number' ? new Date(lim.nextResetTime).toISOString() : null
      windows.push({ id: `zcode-${windows.length}`, label, usedPercent: pct(lim.percentage), resetAt })
    }
    return {
      status: 'ok',
      updatedAt: now,
      planLabel: typeof data?.level === 'string' ? data.level : undefined,
      windows
    }
  } catch (err) {
    return { status: 'error', updatedAt: now, windows: [], errorMessage: err instanceof Error ? err.message : '请求失败' }
  }
}

export async function fetchDeepSeekUsage(config: ProviderConfigValues): Promise<ProviderUsageSnapshot> {
  const now = Date.now()
  const key = (typeof config.apiKey === 'string' && config.apiKey.trim()) || process.env.DEEPSEEK_API_KEY?.trim() || ''
  if (!key) return { status: 'signed-out', updatedAt: now, windows: [], summaryText: '未登录' }

  try {
    const res = await fetchJsonWithTimeout('https://api.deepseek.com/user/balance', {
      headers: { Authorization: `Bearer ${key}`, Accept: 'application/json' }
    })
    if (!res.ok) return { status: res.status === 401 ? 'signed-out' : 'error', updatedAt: now, windows: [], errorMessage: `HTTP ${res.status}` }
    const root = asRecord(res.data)
    const infos = Array.isArray(root?.balance_infos) ? root.balance_infos : []
    const first = asRecord(infos[0])
    const balanceText = first
      ? `${String(first.currency ?? 'CNY')} ${String(first.total_balance ?? '0')}`
      : root?.is_available === true
        ? '可用'
        : '余额不足'
    return { status: 'ok', updatedAt: now, balanceText, windows: [] }
  } catch (err) {
    return { status: 'error', updatedAt: now, windows: [], errorMessage: err instanceof Error ? err.message : '请求失败' }
  }
}

export async function fetchKimiUsage(config: ProviderConfigValues): Promise<ProviderUsageSnapshot> {
  const now = Date.now()
  let usageUrl = typeof config.usageUrl === 'string' ? config.usageUrl.trim() : ''
  let token = typeof config.accessToken === 'string' ? config.accessToken.trim() : ''

  if (!usageUrl || !token) {
    const kimiDir = join(os.homedir(), '.kimi')
    const toml = await readTextSafe(join(kimiDir, 'config.toml'))
    if (toml && !usageUrl) {
      const uMatch = toml.match(/usage_url\s*=\s*["']([^"']+)["']/i)
      if (uMatch) usageUrl = uMatch[1]
    }
    if (!token) {
      const cred = await readJsonSafe(join(kimiDir, 'credentials', 'default.json'))
      if (typeof cred?.access_token === 'string') token = cred.access_token
    }
  }
  if (!usageUrl || !token) {
    return { status: 'signed-out', updatedAt: now, windows: [], summaryText: '未登录' }
  }

  try {
    const res = await fetchJsonWithTimeout(usageUrl, {
      headers: { Authorization: `Bearer ${token}`, Accept: 'application/json' }
    })
    if (!res.ok) return { status: res.status === 401 ? 'signed-out' : 'error', updatedAt: now, windows: [], errorMessage: `HTTP ${res.status}` }
    const root = asRecord(res.data)
    const usages = asRecord(root?.usages)
    const windows: UsageWindow[] = []
    for (const [key, label] of [
      ['limit_5h', '5h'],
      ['limit_7d', '周'],
      ['limit_month_total', '月']
    ] as const) {
      const item = asRecord(usages?.[key])
      if (item && typeof item.used_ratio === 'number') {
        windows.push({
          id: `kimi-${key}`,
          label,
          usedPercent: pct(item.used_ratio * 100),
          resetAt: typeof item.reset_time === 'string' ? item.reset_time : null
        })
      }
    }
    return { status: 'ok', updatedAt: now, windows }
  } catch (err) {
    return { status: 'error', updatedAt: now, windows: [], errorMessage: err instanceof Error ? err.message : '请求失败' }
  }
}

export async function fetchUsageOnlyProvider(
  id: UsageOnlyProviderId,
  config: ProviderConfigValues
): Promise<ProviderUsageSnapshot> {
  switch (id) {
    case 'gemini':
      return fetchGeminiLegacyUsage(config)
    case 'grok':
      return fetchGrokUsage()
    case 'opencode-go':
      return fetchOpenCodeGoUsage(config)
    case 'minimax':
      return fetchMiniMaxUsage(config)
    case 'cursor':
      return fetchCursorUsage(config)
    case 'copilot':
      return fetchCopilotUsage()
    case 'mistral-vibe':
      return fetchMistralVibeUsage(config)
    case 'zcode':
      return fetchZCodeUsage(config)
    case 'deepseek':
      return fetchDeepSeekUsage(config)
    case 'kimi':
      return fetchKimiUsage(config)
  }
}
