import { runCommand } from './exec'

export async function readLinuxSecret(
  service: string,
  account: string
): Promise<string | null> {
  if (process.platform !== 'linux') return null
  const res = await runCommand(
    'secret-tool',
    ['lookup', 'service', service, 'username', account],
    { timeoutMs: 5_000 }
  )
  if (res.code !== 0 || !res.stdout) return null
  return res.stdout.replace(/\r?\n$/, '')
}

export async function writeLinuxSecret(
  service: string,
  account: string,
  label: string,
  secret: string
): Promise<void> {
  if (process.platform !== 'linux') {
    throw new Error('Linux Secret Service is only available on linux.')
  }
  const res = await runCommand(
    'secret-tool',
    ['store', `--label=${label}`, 'service', service, 'username', account],
    { timeoutMs: 8_000, input: secret }
  )
  if (res.code !== 0) {
    throw new Error(res.stderr.trim() || 'secret-tool store failed')
  }
}
