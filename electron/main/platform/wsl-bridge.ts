import { spawn } from 'node:child_process'
import type { WslDistroInfo } from '../../../shared/types'
import { runCommand, type CommandResult } from './exec'

export async function listWslDistros(): Promise<WslDistroInfo[]> {
  if (process.platform !== 'win32') return []
  return new Promise((resolve) => {
    const child = spawn('wsl.exe', ['-l', '-v'], {
      windowsHide: true,
      stdio: ['ignore', 'pipe', 'pipe']
    })
    const chunks: Buffer[] = []
    const timer = setTimeout(() => {
      try {
        child.kill()
      } catch {
        // ignore
      }
      resolve([])
    }, 5_000)
    timer.unref?.()

    child.stdout.on('data', (chunk: Buffer) => chunks.push(chunk))
    child.on('error', () => {
      clearTimeout(timer)
      resolve([])
    })
    child.on('close', (code) => {
      clearTimeout(timer)
      if (code !== 0) {
        resolve([])
        return
      }
      const raw = Buffer.concat(chunks)
      // wsl.exe outputs UTF-16LE on Windows
      const hasNullBytes = raw.includes(0)
      const text = (hasNullBytes ? raw.toString('utf16le') : raw.toString('utf8')).replace(
        /^\uFEFF/,
        ''
      )
      resolve(parseWslListOutput(text))
    })
  })
}

export function parseWslListOutput(text: string): WslDistroInfo[] {
  const lines = text
    .split(/\r?\n/)
    .map((line) => line.replace(/\0/g, '').trimEnd())
    .filter((line) => line.trim().length > 0)
  if (lines.length <= 1) return []
  const distros: WslDistroInfo[] = []
  for (const line of lines.slice(1)) {
    const isDefault = line.trimStart().startsWith('*')
    const cleaned = line.replace(/^\s*\*\s*/, '').trim()
    const match = cleaned.match(/^(.+?)\s{2,}(Running|Stopped|Installing|Converting)\s+(\d+)\s*$/i)
    if (!match) continue
    const stateRaw = match[2].toLowerCase()
    const state: WslDistroInfo['state'] =
      stateRaw === 'running' ? 'Running' : stateRaw === 'stopped' ? 'Stopped' : 'Unknown'
    distros.push({
      name: match[1].trim(),
      state,
      version: Number(match[3]) || 2,
      isDefault
    })
  }
  return distros
}

export async function isWslDistroRunning(distro: string): Promise<boolean> {
  const list = await listWslDistros()
  const found = list.find((d) => d.name.toLowerCase() === distro.toLowerCase())
  return found?.state === 'Running'
}

export async function runWslShell(
  distro: string,
  shellScript: string,
  options: { timeoutMs?: number; allowStopped?: boolean; input?: string } = {}
): Promise<CommandResult> {
  if (process.platform !== 'win32') {
    return { code: -1, stdout: '', stderr: 'WSL is only available on Windows.', timedOut: false }
  }
  if (!options.allowStopped) {
    const running = await isWslDistroRunning(distro)
    if (!running) {
      return {
        code: -2,
        stdout: '',
        stderr: `WSL distro "${distro}" is stopped. Start it first before managing WSL accounts.`,
        timedOut: false
      }
    }
  }
  return runCommand('wsl.exe', ['-d', distro, '--', 'bash', '-lc', shellScript], {
    timeoutMs: options.timeoutMs ?? 20_000,
    input: options.input
  })
}

export async function readWslFile(
  distro: string,
  linuxPath: string,
  allowStopped = false
): Promise<string | null> {
  const escaped = linuxPath.replace(/'/g, "'\\''")
  const res = await runWslShell(
    distro,
    `if [ -f '${escaped}' ]; then cat '${escaped}'; else exit 44; fi`,
    { timeoutMs: 8_000, allowStopped }
  )
  if (res.code === 44 || res.code !== 0) return null
  return res.stdout
}

export async function writeWslFile(
  distro: string,
  linuxPath: string,
  contents: string,
  allowStopped = false
): Promise<void> {
  const escaped = linuxPath.replace(/'/g, "'\\''")
  const script = `dir=$(dirname '${escaped}'); mkdir -p "$dir" && chmod 700 "$dir" && tmp="${escaped}.tmp.$$" && cat > "$tmp" && chmod 600 "$tmp" && mv -f "$tmp" '${escaped}'`
  const res = await runWslShell(distro, script, {
    timeoutMs: 10_000,
    allowStopped,
    input: contents
  })
  if (res.code !== 0) {
    throw new Error(res.stderr.trim() || `Failed to write WSL file ${linuxPath}`)
  }
}

export async function removeWslFile(
  distro: string,
  linuxPath: string,
  allowStopped = false
): Promise<void> {
  const escaped = linuxPath.replace(/'/g, "'\\''")
  await runWslShell(distro, `rm -f '${escaped}'`, { timeoutMs: 8_000, allowStopped })
}

export async function getWslHome(distro: string, allowStopped = false): Promise<string | null> {
  const res = await runWslShell(distro, 'printf "%s" "$HOME"', { timeoutMs: 8_000, allowStopped })
  if (res.code !== 0) return null
  return res.stdout.trim() || null
}
