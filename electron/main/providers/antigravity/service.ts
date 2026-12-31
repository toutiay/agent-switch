import type { ProviderUsageSnapshot, RuntimeLocation } from '../../../../shared/types'
import { resolveCommandPath, runCommand } from '../../platform/exec'
import { runWslShell } from '../../platform/wsl-bridge'
import { parseAntigravityUsageJson } from './codec'

const USAGE_ENV_EXTRA = {
  AGY_CLI_DISABLE_AUTO_UPDATE: 'true'
}

export async function fetchAntigravityUsage(
  location: RuntimeLocation,
  forceFileStorage = false
): Promise<ProviderUsageSnapshot> {
  const now = Date.now()
  if (location.runtime === 'wsl') {
    const distro = location.wslDistro
    if (!distro) {
      return { status: 'unavailable', updatedAt: now, windows: [], errorMessage: '未选择 WSL 发行版' }
    }
    const prefix = forceFileStorage ? 'AGY_CLI_FORCE_FILE_TOKEN_STORAGE=1 ' : ''
    const res = await runWslShell(
      distro,
      `${prefix}AGY_CLI_DISABLE_AUTO_UPDATE=true agy usage --output-format json`,
      { timeoutMs: 25_000, allowStopped: false }
    )
    if (res.code === -2) {
      return { status: 'unavailable', updatedAt: now, windows: [], errorMessage: res.stderr.trim() }
    }
    const parsed = parseAntigravityUsageJson(res.stdout, now)
    if (parsed) return parsed
    return {
      status: res.timedOut ? 'error' : 'unavailable',
      updatedAt: now,
      windows: [],
      errorMessage: res.stderr.trim() || 'WSL 中未能读取 agy 用量'
    }
  }

  const agyPath = await resolveCommandPath('agy')
  if (!agyPath) {
    return {
      status: 'unavailable',
      updatedAt: now,
      windows: [],
      errorMessage: '本机未检测到 agy CLI'
    }
  }

  const env: NodeJS.ProcessEnv = {
    ...process.env,
    ...USAGE_ENV_EXTRA,
    ...(forceFileStorage ? { AGY_CLI_FORCE_FILE_TOKEN_STORAGE: '1' } : {})
  }

  let res = await runCommand(agyPath, ['usage', '--output-format', 'json'], {
    timeoutMs: 25_000,
    env
  })
  let parsed = parseAntigravityUsageJson(res.stdout, now)
  if (!parsed && /unknown command|unrecognized/i.test(res.stderr + res.stdout)) {
    res = await runCommand(
      agyPath,
      ['-p', '/usage', '--output-format', 'json', '--print-timeout', '20s'],
      { timeoutMs: 25_000, env }
    )
    parsed = parseAntigravityUsageJson(res.stdout, now)
  }

  if (parsed) return parsed
  if (/sign in|login|authenticate|not logged/i.test(res.stderr + res.stdout)) {
    return { status: 'signed-out', updatedAt: now, windows: [], errorMessage: 'agy 未登录或会话已过期' }
  }
  return {
    status: 'error',
    updatedAt: now,
    windows: [],
    errorMessage: res.timedOut ? 'agy usage 超时' : res.stderr.trim() || '未能解析 agy 用量输出'
  }
}
