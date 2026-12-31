import type { ProviderUsageSnapshot, UsageWindow } from '../../../../shared/types'
import { asRecord, decodeJwtClaims } from '../../platform/fs-utils'

export type AntigravitySlot = 'legacy' | 'unified'

export type ParsedAntigravityCredential = {
  contents: string
  email: string | null
  subject: string | null
  authMethod: string
  accessToken: string
  refreshToken: string | null
  unified: boolean
  expiresAt: number | null
}

export function parseAntigravityCredential(raw: string): ParsedAntigravityCredential {
  const parsed = JSON.parse(raw)
  const root = asRecord(parsed)
  if (!root) throw new Error('Invalid Antigravity credential JSON.')

  const isLegacyFlat = !('token' in root) && !('auth_method' in root) && root.unified !== true
  const tokenObj = asRecord(isLegacyFlat ? root : root.token)
  if (!tokenObj || typeof tokenObj.access_token !== 'string' || !tokenObj.access_token.trim()) {
    throw new Error('Antigravity credential is missing access_token.')
  }

  const idToken = root.id_token ?? tokenObj.id_token
  const claims = decodeJwtClaims(idToken)
  const claimsEmail = typeof claims?.email === 'string' ? claims.email.trim() : null
  const claimsSub = typeof claims?.sub === 'string' ? claims.sub.trim() : null
  const fallbackEmail =
    typeof root.id_token_email === 'string' && root.id_token_email.includes('@')
      ? root.id_token_email.trim()
      : typeof tokenObj.id_token_email === 'string' && tokenObj.id_token_email.includes('@')
        ? tokenObj.id_token_email.trim()
        : null

  const expiryRaw = typeof tokenObj.expiry === 'string' ? Date.parse(tokenObj.expiry) : Number.NaN
  const expiresAt = Number.isFinite(expiryRaw) && expiryRaw > 0 ? expiryRaw : null

  return {
    contents: raw,
    email: claimsEmail || fallbackEmail,
    subject: claimsSub,
    authMethod: typeof root.auth_method === 'string' ? root.auth_method : 'oauth',
    accessToken: tokenObj.access_token,
    refreshToken: typeof tokenObj.refresh_token === 'string' && tokenObj.refresh_token ? tokenObj.refresh_token : null,
    unified: root.unified === true,
    expiresAt
  }
}

export function parseAntigravityUsageJson(stdout: string, now = Date.now()): ProviderUsageSnapshot | null {
  const lines = stdout
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean)

  for (let i = lines.length - 1; i >= 0; i--) {
    let obj: unknown
    try {
      obj = JSON.parse(lines[i])
    } catch {
      continue
    }
    const env = asRecord(obj)
    if (!env) continue

    if (env.status === 'ERROR') {
      return {
        status: 'error',
        updatedAt: now,
        windows: [],
        errorMessage: typeof env.error === 'string' ? env.error : 'agy usage returned ERROR'
      }
    }

    const command = asRecord(env.command)
    const data = asRecord(command?.data)
    if (env.status !== 'SUCCESS' || command?.name !== 'usage' || !Array.isArray(data?.groups)) {
      continue
    }

    const windows: UsageWindow[] = []
    for (const groupRaw of data.groups) {
      const group = asRecord(groupRaw)
      if (!group || !Array.isArray(group.buckets)) continue
      const rawName = typeof group.name === 'string' ? group.name : 'Antigravity'
      const groupName = /^gemini\b/i.test(rawName)
        ? 'Gemini'
        : /^claude\b/i.test(rawName)
          ? 'Claude'
          : rawName.replace(/\s+models?$/i, '')
      for (const bucketRaw of group.buckets) {
        const bucket = asRecord(bucketRaw)
        if (!bucket || bucket.disabled === true) continue
        const remaining = typeof bucket.remaining_fraction === 'number' ? bucket.remaining_fraction : null
        if (remaining === null) continue
        const usedPercent = Math.max(0, Math.min(100, Math.round((1 - remaining) * 100)))
        const winKey = typeof bucket.window === 'string' ? bucket.window.toLowerCase() : ''
        const windowMinutes = winKey === '5h' ? 300 : winKey === 'weekly' ? 10080 : undefined
        const suffix = winKey === '5h' ? '5h' : winKey === 'weekly' ? '周' : winKey || ''
        const resetRaw = typeof bucket.reset_time === 'string' ? bucket.reset_time : null
        const resetAt = resetRaw && !resetRaw.startsWith('1970-01-01') ? resetRaw : null
        windows.push({
          id: String(bucket.id ?? `${groupName}-${winKey}-${windows.length}`),
          label: `${groupName} ${suffix}`.trim(),
          usedPercent,
          resetAt,
          windowMinutes
        })
      }
    }
    return {
      status: 'ok',
      updatedAt: now,
      windows
    }
  }
  return null
}
