import os from 'node:os'
import { join } from 'node:path'
import type { ProviderConfigValues, ProviderUsageSnapshot, UsageWindow } from '../../../../shared/types'
import { asRecord, fetchJsonWithTimeout, readJsonSafe, readTextSafe } from '../../platform/fs-utils'
import { readMacOSKeychainPassword } from '../../platform/macos-keychain'
import { readLinuxSecret } from '../../platform/linux-keyring'
import { resolveCommandPath, runCommand } from '../../platform/exec'

const pct = (v: number) => Math.max(0, Math.min(100, Math.round(v)))

export async function fetchGeminiLegacyUsage(config: ProviderConfigValues): Promise<ProviderUsageSnapshot> {
  const now = Date.now()
  if (config.enabled !== true) {
    return { status: 'unavailable', updatedAt: now, windows: [], summaryText: '未开启读取' }
  }
  const creds = await readJsonSafe(join(os.homedir(), '.gemini', 'oauth_creds.json'))
  const token = typeof creds?.access_token === 'string' ? creds.access_token : null
  if (!token) {
    return { status: 'signed-out', updatedAt: now, windows: [], summaryText: '未登录' }
  }
  try {
    const headers = { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' }
    const assist = await fetchJsonWithTimeout('https://cloudcode-pa.googleapis.com/v1internal:loadCodeAssist', {
      method: 'POST',
      headers,
      body: JSON.stringify({ metadata: { ideType: 'GEMINI_CLI' } })
    })
    const project = asRecord(assist.data)?.cloudaicompanionProject
    const quota = await fetchJsonWithTimeout('https://cloudcode-pa.googleapis.com/v1internal:retrieveUserQuota', {
      method: 'POST',
      headers,
      body: JSON.stringify(typeof project === 'string' ? { project } : {})
    })
    if (!quota.ok) {
      return { status: quota.status === 401 ? 'signed-out' : 'error', updatedAt: now, windows: [], errorMessage: `HTTP ${quota.status}` }
    }
    const rawBuckets = Array.isArray(quota.data) ? quota.data : asRecord(quota.data)?.buckets
    const windows: UsageWindow[] = []
    if (Array.isArray(rawBuckets)) {
      for (const bRaw of rawBuckets) {
        const b = asRecord(bRaw)
        if (!b || typeof b.remainingFraction !== 'number') continue
        windows.push({
          id: `gemini-${String(b.modelId ?? windows.length)}`,
          label: typeof b.modelId === 'string' ? b.modelId : 'Gemini',
          usedPercent: pct((1 - b.remainingFraction) * 100),
          resetAt: typeof b.resetTime === 'string' ? b.resetTime : null
        })
      }
    }
    return { status: 'ok', updatedAt: now, windows: windows.slice(0, 4) }
  } catch (err) {
    return { status: 'error', updatedAt: now, windows: [], errorMessage: err instanceof Error ? err.message : '查询失败' }
  }
}

export async function fetchGrokUsage(): Promise<ProviderUsageSnapshot> {
  const now = Date.now()
  const auth = await readJsonSafe(join(os.homedir(), '.grok', 'auth.json'))
  if (!auth) return { status: 'signed-out', updatedAt: now, windows: [], summaryText: '未登录' }

  const entry = asRecord(auth['https://auth.x.ai']) ?? asRecord(Object.values(auth)[0])
  const token =
    (typeof entry?.access_token === 'string' && entry.access_token) ||
    (typeof auth.access_token === 'string' && auth.access_token) ||
    null
  if (!token) return { status: 'signed-out', updatedAt: now, windows: [], summaryText: '未登录' }

  if (token.startsWith('cursor::')) {
    const bin = await resolveCommandPath('grok')
    if (!bin) return { status: 'unavailable', updatedAt: now, windows: [], errorMessage: '未找到 grok CLI' }
    const res = await runCommand(bin, ['usage', '--json'], { timeoutMs: 12_000 })
    if (res.code === 0) {
      const parsed = asRecord(JSON.parse(res.stdout || '{}'))
      const p = typeof parsed?.creditUsagePercent === 'number' ? parsed.creditUsagePercent : null
      return {
        status: 'ok',
        updatedAt: now,
        windows: p !== null ? [{ id: 'grok-credits', label: 'Credits', usedPercent: pct(p), resetAt: null }] : []
      }
    }
  }

  try {
    const headers: Record<string, string> = {
      Authorization: `Bearer ${token}`,
      'X-XAI-Token-Auth': 'xai-grok-cli',
      Accept: 'application/json'
    }
    let res = await fetchJsonWithTimeout('https://cli-chat-proxy.grok.com/v1/billing?format=credits', { headers })
    if (!res.ok) {
      res = await fetchJsonWithTimeout('https://cli-chat-proxy.grok.com/v1/billing', { headers })
    }
    if (!res.ok) {
      return { status: res.status === 401 ? 'signed-out' : 'error', updatedAt: now, windows: [], errorMessage: `HTTP ${res.status}` }
    }
    const root = asRecord(res.data)
    const cfg = asRecord(root?.config) ?? root
    const windows: UsageWindow[] = []
    if (typeof cfg?.creditUsagePercent === 'number') {
      const period = asRecord(cfg.currentPeriod)
      windows.push({
        id: 'grok-cycle',
        label: '周期额度',
        usedPercent: pct(cfg.creditUsagePercent),
        resetAt: typeof period?.end === 'string' ? period.end : typeof cfg.billingPeriodEnd === 'string' ? cfg.billingPeriodEnd : null
      })
    }
    return {
      status: 'ok',
      updatedAt: now,
      planLabel: typeof cfg?.subscriptionTier === 'string' ? cfg.subscriptionTier : undefined,
      windows
    }
  } catch (err) {
    return { status: 'error', updatedAt: now, windows: [], errorMessage: err instanceof Error ? err.message : '请求失败' }
  }
}

export async function fetchOpenCodeGoUsage(config: ProviderConfigValues): Promise<ProviderUsageSnapshot> {
  const now = Date.now()
  const apiKey = (typeof config.apiKey === 'string' && config.apiKey.trim()) || process.env.OPENCODE_API_KEY?.trim() || ''
  const cookie = typeof config.sessionCookie === 'string' ? config.sessionCookie.trim() : ''
  const orgId = typeof config.orgId === 'string' ? config.orgId.trim() : ''

  if (apiKey) {
    try {
      const headers: Record<string, string> = { Authorization: `Bearer ${apiKey}`, Accept: 'application/json' }
      if (orgId) headers['x-opencode-org-id'] = orgId
      const res = await fetchJsonWithTimeout('https://opencode.ai/zen/go/v1/usage', { headers })
      if (!res.ok) {
        return { status: res.status === 401 ? 'signed-out' : 'error', updatedAt: now, windows: [], errorMessage: `HTTP ${res.status}` }
      }
      const usage = asRecord(asRecord(res.data)?.usage)
      const windows: UsageWindow[] = []
      for (const [k, label] of [
        ['rolling', '5h'],
        ['weekly', '周'],
        ['monthly', '月']
      ] as const) {
        const w = asRecord(usage?.[k])
        if (w && typeof w.percent === 'number') {
          windows.push({ id: `ocg-${k}`, label, usedPercent: pct(w.percent), resetAt: typeof w.resetsAt === 'string' ? w.resetsAt : null })
        }
      }
      return { status: 'ok', updatedAt: now, windows }
    } catch (err) {
      return { status: 'error', updatedAt: now, windows: [], errorMessage: err instanceof Error ? err.message : '请求失败' }
    }
  }

  if (cookie) {
    try {
      const headers: Record<string, string> = {
        Cookie: cookie,
        Origin: 'https://opencode.ai',
        Referer: 'https://opencode.ai/console',
        Accept: 'application/json'
      }
      if (orgId) headers['x-org-id'] = orgId
      const res = await fetchJsonWithTimeout('https://opencode.ai/console/api/go/status', { headers })
      if (!res.ok) return { status: 'error', updatedAt: now, windows: [], errorMessage: `HTTP ${res.status}` }
      const meters = asRecord(asRecord(asRecord(res.data)?.access)?.meters)
      const windows: UsageWindow[] = []
      for (const [k, label] of [
        ['fiveHour', '5h'],
        ['week', '周'],
        ['month', '月']
      ] as const) {
        const m = asRecord(meters?.[k])
        if (m && typeof m.usedMicroCents === 'number' && typeof m.limitMicroCents === 'number' && m.limitMicroCents > 0) {
          windows.push({
            id: `ocg-c-${k}`,
            label,
            usedPercent: pct((m.usedMicroCents / m.limitMicroCents) * 100),
            resetAt: typeof m.resetsAt === 'string' ? m.resetsAt : null
          })
        }
      }
      return { status: 'ok', updatedAt: now, windows }
    } catch (err) {
      return { status: 'error', updatedAt: now, windows: [], errorMessage: err instanceof Error ? err.message : '请求失败' }
    }
  }

  return { status: 'signed-out', updatedAt: now, windows: [], summaryText: '未登录' }
}

export async function fetchMiniMaxUsage(config: ProviderConfigValues): Promise<ProviderUsageSnapshot> {
  const now = Date.now()
  const apiKey = typeof config.apiKey === 'string' ? config.apiKey.trim() : ''
  const cookie = typeof config.cookie === 'string' ? config.cookie.trim() : ''
  const region = config.region === 'cn' ? 'cn' : 'global'
  const groupId = typeof config.groupId === 'string' ? config.groupId.trim() : ''
  const modelPref = typeof config.modelName === 'string' ? config.modelName.trim().toLowerCase() : ''

  if (!apiKey && !cookie) {
    return { status: 'signed-out', updatedAt: now, windows: [], summaryText: '未登录' }
  }

  const url =
    region === 'cn' && cookie && !apiKey
      ? 'https://www.minimax.cn/backend/account/token_plan/remains_percent'
      : region === 'cn'
        ? 'https://www.minimaxi.com/v1/api/openplatform/coding_plan/remains'
        : 'https://platform.minimax.io/v1/api/openplatform/coding_plan/remains'

  const headers: Record<string, string> = { Accept: 'application/json' }
  if (apiKey) headers.Authorization = `Bearer ${apiKey}`
  else headers.Cookie = cookie
  if (groupId) headers['X-Group-Id'] = groupId

  try {
    const res = await fetchJsonWithTimeout(url, { headers })
    if (!res.ok) return { status: 'error', updatedAt: now, windows: [], errorMessage: `HTTP ${res.status}` }
    const root = asRecord(res.data)
    const list = Array.isArray(root?.model_remains) ? root.model_remains : []
    const picked =
      list.find((m) => modelPref && String(asRecord(m)?.model_name ?? '').toLowerCase().includes(modelPref)) ??
      list[0]
    const item = asRecord(picked)
    const windows: UsageWindow[] = []
    if (item) {
      const used =
        typeof item.current_interval_used_percent === 'number'
          ? item.current_interval_used_percent
          : typeof item.current_interval_remaining_percent === 'number'
            ? 100 - item.current_interval_remaining_percent
            : null
      if (used !== null) {
        windows.push({ id: 'minimax-interval', label: '周期', usedPercent: pct(used), resetAt: null })
      }
      const weeklyUsed =
        typeof item.current_weekly_used_percent === 'number'
          ? item.current_weekly_used_percent
          : typeof item.current_weekly_remaining_percent === 'number'
            ? 100 - item.current_weekly_remaining_percent
            : null
      if (weeklyUsed !== null) {
        windows.push({ id: 'minimax-weekly', label: '周', usedPercent: pct(weeklyUsed), resetAt: null })
      }
    }
    return { status: 'ok', updatedAt: now, windows }
  } catch (err) {
    return { status: 'error', updatedAt: now, windows: [], errorMessage: err instanceof Error ? err.message : '请求失败' }
  }
}

export async function fetchCursorUsage(config: ProviderConfigValues): Promise<ProviderUsageSnapshot> {
  const now = Date.now()
  let token = typeof config.sessionToken === 'string' ? config.sessionToken.trim() : ''

  if (!token && process.platform === 'darwin') {
    token = (await readMacOSKeychainPassword('cursor-access-token')) ?? ''
  } else if (!token && process.platform === 'linux') {
    token = (await readLinuxSecret('cursor-access-token', 'cursor')) ?? ''
  }
  if (!token) {
    const cliAuth = await readJsonSafe(join(os.homedir(), '.cursor', 'auth.json'))
    if (typeof cliAuth?.accessToken === 'string') token = cliAuth.accessToken
  }
  if (!token) {
    const rawText = await readTextSafe(join(os.homedir(), '.cursor', 'session-token'))
    if (rawText?.trim()) token = rawText.trim()
  }
  if (!token) {
    return { status: 'signed-out', updatedAt: now, windows: [], summaryText: '未登录' }
  }

  try {
    const res = await fetchJsonWithTimeout('https://cursor.com/api/usage-summary', {
      headers: {
        Cookie: `WorkosCursorSessionToken=${token}`,
        Origin: 'https://cursor.com',
        Referer: 'https://cursor.com/dashboard',
        Accept: 'application/json'
      }
    })
    if (!res.ok) {
      return { status: res.status === 401 ? 'signed-out' : 'error', updatedAt: now, windows: [], errorMessage: `HTTP ${res.status}` }
    }
    const root = asRecord(res.data)
    const ind = asRecord(root?.individualUsage)
    const plan = asRecord(ind?.plan) ?? asRecord(ind?.overall)
    const windows: UsageWindow[] = []
    if (typeof plan?.totalPercentUsed === 'number') {
      windows.push({
        id: 'cursor-plan',
        label: '周期',
        usedPercent: pct(plan.totalPercentUsed),
        resetAt: typeof root?.billingCycleEnd === 'string' ? root.billingCycleEnd : null
      })
    } else if (typeof plan?.used === 'number' && typeof plan?.limit === 'number' && plan.limit > 0) {
      windows.push({
        id: 'cursor-plan',
        label: '周期',
        usedPercent: pct((plan.used / plan.limit) * 100),
        resetAt: typeof root?.billingCycleEnd === 'string' ? root.billingCycleEnd : null
      })
    }
    return {
      status: 'ok',
      updatedAt: now,
      planLabel: typeof root?.membershipType === 'string' ? root.membershipType : undefined,
      windows
    }
  } catch (err) {
    return { status: 'error', updatedAt: now, windows: [], errorMessage: err instanceof Error ? err.message : '请求失败' }
  }
}
