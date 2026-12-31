import { runCommand } from './exec'

export function decodeGoKeyringValue(raw: string): string {
  const trimmed = raw.trim()
  if (trimmed.startsWith('go-keyring-base64:')) {
    const encoded = trimmed.slice('go-keyring-base64:'.length)
    return Buffer.from(encoded, 'base64').toString('utf8')
  }
  if (trimmed.startsWith('go-keyring-encoded:')) {
    const encoded = trimmed.slice('go-keyring-encoded:'.length)
    return Buffer.from(encoded, 'hex').toString('utf8')
  }
  return trimmed
}

export function encodeGoKeyringValue(contents: string): string {
  return `go-keyring-base64:${Buffer.from(contents, 'utf8').toString('base64')}`
}

export async function readMacOSKeychainPassword(
  service: string,
  account?: string
): Promise<string | null> {
  if (process.platform !== 'darwin') return null
  const args = ['find-generic-password', '-s', service]
  if (account) {
    args.push('-a', account)
  }
  args.push('-w')
  const res = await runCommand('/usr/bin/security', args, { timeoutMs: 8_000 })
  if (res.code !== 0) return null
  return res.stdout.replace(/\r?\n$/, '')
}

export async function writeMacOSKeychainPassword(
  service: string,
  account: string,
  secret: string
): Promise<void> {
  if (process.platform !== 'darwin') {
    throw new Error('macOS Keychain is only available on darwin.')
  }
  const res = await runCommand(
    '/usr/bin/security',
    ['add-generic-password', '-U', '-s', service, '-a', account, '-w', secret],
    { timeoutMs: 10_000 }
  )
  if (res.code !== 0) {
    throw new Error(res.stderr.trim() || `security add-generic-password failed (${service})`)
  }
}

export async function deleteMacOSKeychainPassword(
  service: string,
  account?: string
): Promise<void> {
  if (process.platform !== 'darwin') return
  const args = ['delete-generic-password', '-s', service]
  if (account) {
    args.push('-a', account)
  }
  await runCommand('/usr/bin/security', args, { timeoutMs: 8_000 })
}
