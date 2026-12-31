import { randomUUID } from 'node:crypto'
import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process'
import { mkdtemp, rm } from 'node:fs/promises'
import os from 'node:os'
import { join } from 'node:path'
import type { ProviderId, RuntimeLocation, SignInFlowStatus } from '../../../shared/types'
import { readTextSafe } from '../platform/fs-utils'
import { resolveCommandPath } from '../platform/exec'
import {
  isMuseDesktopSignInSettled,
  prepareMuseDesktopForNewSignIn,
  restoreMuseDesktopSlotAndLaunch
} from '../providers/muse-desktop/service'

type ActiveFlow = {
  status: SignInFlowStatus
  child: ChildProcessWithoutNullStreams | null
  tempDir: string | null
  timer: ReturnType<typeof setTimeout> | null
  pollTimer?: ReturnType<typeof setInterval> | null
  museRollback?: { profilesRoot: string; slotId: string | null }
}

export type SignInCompletedPayload = {
  provider: ProviderId
  rawCredential: string | null
  capturedInHost: boolean
}

const URL_REGEX = /https?:\/\/[^\s"'<>)\]]+/g
const DEVICE_CODE_REGEX = /\b[A-Z0-9]{4}-[A-Z0-9]{4,5}\b/

export class SignInManager {
  private active: ActiveFlow | null = null

  constructor(
    private readonly emitStatus: (status: SignInFlowStatus) => void,
    private readonly onCompleted: (payload: SignInCompletedPayload) => Promise<void>
  ) {}

  getStatus(): SignInFlowStatus | null {
    return this.active?.status ?? null
  }

  async start(
    provider: ProviderId,
    location: RuntimeLocation,
    options: {
      deviceAuth?: boolean
      forceFileStorage?: boolean
      museProfilesDir?: string
      musePreviousSlotId?: string | null
    } = {}
  ): Promise<SignInFlowStatus> {
    if (provider === 'muse-desktop') {
      return this.startMuseDesktopFlow(
        options.museProfilesDir || '',
        options.musePreviousSlotId ?? null
      )
    }
    if (location.runtime === 'wsl') {
      throw new Error('WSL 环境请先在对应 WSL 终端内完成 CLI 登录，然后点击“保存当前登录”导入。')
    }
    if (this.active && !['signedIn', 'failed', 'cancelled', 'idle'].includes(this.active.status.phase)) {
      throw new Error('已有正在进行的登录流程，请先完成或取消。')
    }

    const binName = provider === 'antigravity' ? 'agy' : provider === 'codex' ? 'codex' : provider === 'claude' ? 'claude' : null
    if (!binName) {
      throw new Error(`提供商 ${provider} 不支持应用内登录，请先在终端登录后点击“保存当前登录”。`)
    }
    const binPath = await resolveCommandPath(binName)
    if (!binPath) {
      throw new Error(`本机未找到 ${binName} 命令，请先安装对应 CLI。`)
    }

    const flowId = randomUUID()
    const status: SignInFlowStatus = {
      flowId,
      provider,
      phase: 'starting',
      authUrl: null,
      deviceCode: null,
      needsCodePaste: provider === 'antigravity' || provider === 'claude',
      message: `正在启动 ${binName} 登录流程...`,
      error: null
    }

    let tempDir: string | null = null
    const env: NodeJS.ProcessEnv = { ...process.env }
    let args: string[] = []

    if (provider === 'antigravity') {
      args = ['login', '--no-browser']
      env.AGY_CLI_DISABLE_AUTO_UPDATE = 'true'
      if (options.forceFileStorage) env.AGY_CLI_FORCE_FILE_TOKEN_STORAGE = '1'
    } else if (provider === 'codex') {
      tempDir = await mkdtemp(join(os.tmpdir(), 'agentswitch-codex-'))
      env.CODEX_HOME = tempDir
      args = options.deviceAuth ? ['login', '--device-auth'] : ['login']
    } else if (provider === 'claude') {
      tempDir = await mkdtemp(join(os.tmpdir(), 'agentswitch-claude-'))
      env.CLAUDE_CONFIG_DIR = tempDir
      args = ['auth', 'login', '--claudeai']
    }

    const useShell = process.platform === 'win32' && /\.(cmd|bat|ps1)$/i.test(binPath)
    const child = spawn(binPath, args, {
      env,
      shell: useShell,
      windowsHide: true,
      stdio: ['pipe', 'pipe', 'pipe']
    })

    const flow: ActiveFlow = { status, child, tempDir, timer: null }
    this.active = flow
    this.emitStatus({ ...status })

    flow.timer = setTimeout(() => {
      if (this.active?.status.flowId === flowId) {
        this.failFlow(flow, '登录超时（5 分钟内未完成授权）。')
      }
    }, 300_000)

    const onOutput = (chunk: Buffer) => {
      const text = chunk.toString('utf8')
      const urls = text.match(URL_REGEX)
      if (urls && urls.length > 0 && !flow.status.authUrl) {
        const best = urls.find((u) => /google|openai|anthropic|claude|auth|login/i.test(u)) ?? urls[0]
        flow.status.authUrl = best
        flow.status.phase = 'waiting'
        flow.status.message = '请在浏览器打开授权链接完成登录；若 CLI 提示输入授权码，请粘贴到下方提交。'
        this.emitStatus({ ...flow.status })
      }
      const codeMatch = text.match(DEVICE_CODE_REGEX)
      if (codeMatch && !flow.status.deviceCode) {
        flow.status.deviceCode = codeMatch[0]
        flow.status.phase = 'waiting'
        this.emitStatus({ ...flow.status })
      }
    }

    child.stdout.on('data', onOutput)
    child.stderr.on('data', onOutput)

    child.on('error', (err) => {
      this.failFlow(flow, `启动登录进程失败：${err.message}`)
    })

    child.on('close', async (code) => {
      if (flow.timer) clearTimeout(flow.timer)
      if (flow.status.phase === 'cancelled' || flow.status.phase === 'failed') {
        await this.cleanupTemp(flow)
        return
      }
      if (code !== 0) {
        this.failFlow(flow, `${binName} 登录进程退出（退出码 ${code ?? 'null'}）。`)
        await this.cleanupTemp(flow)
        return
      }
      try {
        flow.status.phase = 'verifying'
        flow.status.message = '正在读取并加密保存新登录凭据...'
        this.emitStatus({ ...flow.status })

        let rawCredential: string | null = null
        if (provider === 'codex' && tempDir) {
          rawCredential = await readTextSafe(join(tempDir, 'auth.json'))
        } else if (provider === 'claude' && tempDir) {
          rawCredential = await readTextSafe(join(tempDir, '.credentials.json'))
        }

        await this.onCompleted({
          provider,
          rawCredential,
          capturedInHost: provider === 'antigravity'
        })
        flow.status.phase = 'signedIn'
        flow.status.message = '登录成功并已保存到加密保险库！'
        this.emitStatus({ ...flow.status })
      } catch (err) {
        this.failFlow(flow, err instanceof Error ? err.message : '保存新凭据失败')
      } finally {
        await this.cleanupTemp(flow)
      }
    })

    return { ...status }
  }

  submitCode(flowId: string, input: string): { ok: boolean; error?: string } {
    if (!this.active || this.active.status.flowId !== flowId || !this.active.child) {
      return { ok: false, error: '当前没有活跃的登录流程。' }
    }
    try {
      this.active.child.stdin.write(`${input.trim()}\n`)
      this.active.status.phase = 'verifying'
      this.active.status.message = '已提交授权信息，正在等待 CLI 验证...'
      this.emitStatus({ ...this.active.status })
      return { ok: true }
    } catch (err) {
      return { ok: false, error: err instanceof Error ? err.message : '写入失败' }
    }
  }

  dispose(): void {
    if (!this.active) return
    if (this.active.timer) clearTimeout(this.active.timer)
    if (this.active.pollTimer) clearInterval(this.active.pollTimer)
    try {
      this.active.child?.kill()
    } catch {
      // ignore
    }
    this.active = null
  }

  async cancel(flowId: string): Promise<void> {
    if (!this.active || this.active.status.flowId !== flowId) return
    const flow = this.active
    flow.status.phase = 'cancelled'
    flow.status.message = '已取消登录。'
    if (flow.timer) clearTimeout(flow.timer)
    if (flow.pollTimer) clearInterval(flow.pollTimer)
    try {
      flow.child?.kill()
    } catch {
      // ignore
    }
    if (flow.museRollback?.slotId && flow.museRollback.profilesRoot) {
      flow.status.message = '已取消登录，正在恢复原 Muse 桌面端账号...'
      this.emitStatus({ ...flow.status })
      await restoreMuseDesktopSlotAndLaunch(
        flow.museRollback.profilesRoot,
        flow.museRollback.slotId
      ).catch(() => undefined)
      flow.status.message = '已取消登录并恢复原 Muse 桌面端账号。'
    }
    this.emitStatus({ ...flow.status })
    await this.cleanupTemp(flow)
    this.active = null
  }

  private async startMuseDesktopFlow(
    profilesRoot: string,
    previousSlotId: string | null
  ): Promise<SignInFlowStatus> {
    if (this.active && !['signedIn', 'failed', 'cancelled', 'idle'].includes(this.active.status.phase)) {
      throw new Error('已有正在进行的登录流程，请先完成或取消。')
    }
    const flowId = randomUUID()
    const status: SignInFlowStatus = {
      flowId,
      provider: 'muse-desktop',
      phase: 'starting',
      authUrl: null,
      deviceCode: null,
      needsCodePaste: false,
      message: '正在关闭并重置 Muse 桌面端为未登录状态...',
      error: null
    }
    const flow: ActiveFlow = {
      status,
      child: null,
      tempDir: null,
      timer: null,
      pollTimer: null,
      museRollback: { profilesRoot, slotId: previousSlotId }
    }
    this.active = flow
    this.emitStatus({ ...status })

    let localStateDir = ''
    try {
      const prep = await prepareMuseDesktopForNewSignIn()
      localStateDir = prep.localStateDir
    } catch (err) {
      this.failFlow(flow, err instanceof Error ? err.message : '启动 Muse 桌面端失败')
      return { ...flow.status }
    }

    flow.status.phase = 'waiting'
    flow.status.message = previousSlotId
      ? '已自动备份原账号并打开 Muse 桌面端未登录界面。请在 Muse 窗口完成新账号登录，完成后将自动捕获保存（点击取消可恢复原账号）。'
      : '已打开 Muse 桌面端未登录界面。请在 Muse 窗口完成登录，完成后将自动捕获保存。'
    this.emitStatus({ ...flow.status })

    flow.timer = setTimeout(() => {
      if (this.active?.status.flowId === flowId) {
        if (flow.pollTimer) clearInterval(flow.pollTimer)
        this.failFlow(flow, '等待 Muse 桌面端登录超时（5 分钟内未检测到登录完成）。')
      }
    }, 300_000)

    let checking = false
    flow.pollTimer = setInterval(() => {
      if (checking || this.active?.status.flowId !== flowId || flow.status.phase !== 'waiting') return
      checking = true
      void (async () => {
        try {
          const settled = await isMuseDesktopSignInSettled(localStateDir)
          if (!settled || this.active?.status.flowId !== flowId || flow.status.phase !== 'waiting') {
            return
          }
          if (flow.pollTimer) clearInterval(flow.pollTimer)
          if (flow.timer) clearTimeout(flow.timer)
          flow.status.phase = 'verifying'
          flow.status.message = `检测到已登录 ${settled.label}，正在保存账号快照...`
          this.emitStatus({ ...flow.status })
          await this.onCompleted({
            provider: 'muse-desktop',
            rawCredential: null,
            capturedInHost: true
          })
          flow.status.phase = 'signedIn'
          flow.status.message = `新账号 ${settled.label} 已登录并保存到多账号库！`
          this.emitStatus({ ...flow.status })
        } catch (err) {
          if (flow.pollTimer) clearInterval(flow.pollTimer)
          if (flow.timer) clearTimeout(flow.timer)
          this.failFlow(flow, err instanceof Error ? err.message : '保存 Muse 桌面端新账号失败')
        } finally {
          checking = false
        }
      })()
    }, 1_500)

    return { ...flow.status }
  }

  private failFlow(flow: ActiveFlow, error: string): void {
    if (flow.timer) clearTimeout(flow.timer)
    if (flow.pollTimer) clearInterval(flow.pollTimer)
    flow.status.phase = 'failed'
    flow.status.error = error
    flow.status.message = error
    this.emitStatus({ ...flow.status })
  }

  private async cleanupTemp(flow: ActiveFlow): Promise<void> {
    if (flow.tempDir) {
      await rm(flow.tempDir, { recursive: true, force: true }).catch(() => undefined)
      flow.tempDir = null
    }
  }
}
