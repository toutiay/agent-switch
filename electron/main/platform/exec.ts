import { execFile, spawn } from 'node:child_process'
import { promisify } from 'node:util'

const execFileAsync = promisify(execFile)

export type CommandResult = {
  code: number | null
  stdout: string
  stderr: string
  timedOut: boolean
}

export async function runCommand(
  command: string,
  args: readonly string[],
  options: {
    timeoutMs?: number
    env?: NodeJS.ProcessEnv
    cwd?: string
    input?: string
  } = {}
): Promise<CommandResult> {
  const timeoutMs = options.timeoutMs ?? 20_000
  const env = options.env ?? process.env
  return new Promise((resolve) => {
    let stdout = ''
    let stderr = ''
    let timedOut = false
    let settled = false

    const useShell = process.platform === 'win32' && /\.(cmd|bat|ps1)$/i.test(command)
    const child = spawn(command, [...args], {
      cwd: options.cwd,
      env,
      shell: useShell,
      windowsHide: true,
      stdio: ['pipe', 'pipe', 'pipe']
    })

    const timer = setTimeout(() => {
      timedOut = true
      try {
        child.kill()
      } catch {
        // ignore
      }
    }, timeoutMs)
    timer.unref?.()

    child.stdout.on('data', (chunk: Buffer) => {
      if (stdout.length < 512 * 1024) {
        stdout += chunk.toString('utf8')
      }
    })
    child.stderr.on('data', (chunk: Buffer) => {
      if (stderr.length < 256 * 1024) {
        stderr += chunk.toString('utf8')
      }
    })

    if (options.input !== undefined) {
      child.stdin.write(options.input)
    }
    child.stdin.end()

    const finish = (code: number | null) => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      resolve({ code, stdout, stderr, timedOut })
    }

    child.on('error', (err) => {
      stderr += err.message
      finish(-1)
    })
    child.on('close', (code) => finish(code))
  })
}

export async function resolveCommandPath(name: string): Promise<string | null> {
  try {
    const cmd = process.platform === 'win32' ? 'where.exe' : 'which'
    const { stdout } = await execFileAsync(cmd, [name], {
      timeout: 4_000,
      windowsHide: true
    })
    const lines = stdout
      .split(/\r?\n/)
      .map((line) => line.trim())
      .filter(Boolean)
    if (lines.length === 0) return null
    if (process.platform === 'win32') {
      const exe = lines.find((l) => /\.(exe|cmd|bat)$/i.test(l))
      return exe ?? lines[0]
    }
    return lines[0]
  } catch {
    return null
  }
}
