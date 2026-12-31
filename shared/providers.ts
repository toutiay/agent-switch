import type { ProviderCategory, ProviderId } from './types'

export type ProviderConfigField = {
  key: string
  label: string
  type: 'text' | 'password' | 'select' | 'boolean'
  placeholder?: string
  options?: { value: string; label: string }[]
  help?: string
}

export type ProviderMeta = {
  id: ProviderId
  name: string
  category: ProviderCategory
  description: string
  accentColor: string
  supportsWsl: boolean
  supportsInAppLogin: boolean
  supportsSaveCurrent: boolean
  loginHint?: string
  configFields: ProviderConfigField[]
}

export const PROVIDER_ORDER: readonly ProviderId[] = [
  'codex',
  'claude',
  'antigravity',
  'muse-desktop',
  'gemini',
  'grok',
  'opencode',
  'opencode-go',
  'devin',
  'muse',
  'minimax',
  'cursor',
  'copilot',
  'mistral-vibe',
  'zcode',
  'deepseek',
  'kimi'
]

export const PROVIDER_META: Record<ProviderId, ProviderMeta> = {
  codex: {
    id: 'codex',
    name: 'Codex',
    category: 'multi-account',
    description: '管理多个 OpenAI Codex CLI 账号，通过快照无缝切换默认 auth.json 并实时监控 5h / 周额度。',
    accentColor: '#111827',
    supportsWsl: true,
    supportsInAppLogin: true,
    supportsSaveCurrent: true,
    loginHint: '支持隔离环境运行 codex login 或一键保存当前 ~/.codex/auth.json',
    configFields: []
  },
  claude: {
    id: 'claude',
    name: 'Claude',
    category: 'multi-account',
    description: '管理多个 Claude Code 账号，支持 Windows/WSL 凭据文件与 macOS Keychain 切换及 OAuth 用量监控。',
    accentColor: '#d97757',
    supportsWsl: true,
    supportsInAppLogin: true,
    supportsSaveCurrent: true,
    loginHint: '支持隔离环境运行 claude auth login --claudeai 或保存当前本机登录',
    configFields: []
  },
  antigravity: {
    id: 'antigravity',
    name: 'Antigravity',
    category: 'multi-account',
    description: '与 agy CLI 共用 Google 账户。切换会更改主机默认 agy 登录（支持 legacy / unified 双槽位与文件模式）。',
    accentColor: '#4285f4',
    supportsWsl: true,
    supportsInAppLogin: true,
    supportsSaveCurrent: true,
    loginHint: '调用 agy login --no-browser 添加新账号，或保存当前 agy 登录',
    configFields: [
      {
        key: 'forceFileStorage',
        label: '强制使用文件存储模式 (AGY_CLI_FORCE_FILE_TOKEN_STORAGE)',
        type: 'boolean',
        help: '开启后读写 ~/.gemini/antigravity-cli/ 凭据文件而非系统凭据管理器'
      }
    ]
  },
  gemini: {
    id: 'gemini',
    name: 'Gemini CLI',
    category: 'usage-only',
    description: '仅用量。开启后读取本地 ~/.gemini/oauth_creds.json 或 OpenCode 凭据并查询云端配额。',
    accentColor: '#2563eb',
    supportsWsl: false,
    supportsInAppLogin: false,
    supportsSaveCurrent: false,
    configFields: [
      {
        key: 'enabled',
        label: '启用本地 Gemini CLI OAuth 用量读取',
        type: 'boolean'
      }
    ]
  },
  grok: {
    id: 'grok',
    name: 'Grok (xAI)',
    category: 'usage-only',
    description: '仅用量。自动读取 ~/.grok/auth.json 查询 xAI CLI 额度与计费周期。',
    accentColor: '#18181b',
    supportsWsl: false,
    supportsInAppLogin: false,
    supportsSaveCurrent: false,
    configFields: []
  },
  opencode: {
    id: 'opencode',
    name: 'OpenCode',
    category: 'managed-data',
    description: '托管多账号。保存与切换本地 OpenCode 凭据库（opencode.db / auth.json）。',
    accentColor: '#0f172a',
    supportsWsl: false,
    supportsInAppLogin: false,
    supportsSaveCurrent: true,
    loginHint: '在终端登录 OpenCode 后点击“保存当前登录”存入多账号库',
    configFields: []
  },
  'opencode-go': {
    id: 'opencode-go',
    name: 'OpenCode Go',
    category: 'usage-only',
    description: '仅用量。读取本机 OpenCode Key 或通过 API Key / Session Cookie 查询 Zen Go 滚动与周/月配额。',
    accentColor: '#334155',
    supportsWsl: false,
    supportsInAppLogin: false,
    supportsSaveCurrent: false,
    configFields: [
      { key: 'apiKey', label: 'API Key', type: 'password', placeholder: '选填，覆盖自动检测的 Key' },
      { key: 'sessionCookie', label: 'Console Session Cookie', type: 'password', placeholder: '选填，含 __Host-console_session' },
      { key: 'orgId', label: 'Workspace / Org ID', type: 'text', placeholder: '选填' }
    ]
  },
  devin: {
    id: 'devin',
    name: 'Devin',
    category: 'managed-data',
    description: '托管多账号。捕获与切换本地 Devin credentials.toml 凭据快照。',
    accentColor: '#0ea5e9',
    supportsWsl: false,
    supportsInAppLogin: false,
    supportsSaveCurrent: true,
    loginHint: '登录本地 Devin CLI 后点击“保存当前登录”即可多账号切换',
    configFields: []
  },
  'muse-desktop': {
    id: 'muse-desktop',
    name: 'Muse 桌面端',
    category: 'managed-data',
    description: '管理多个 Muse from Meta 微软商店桌面端账号。通过 LocalState 凭据与 WebView2 会话快照一键切换并自动重启。',
    accentColor: '#0064e0',
    supportsWsl: false,
    supportsInAppLogin: true,
    supportsSaveCurrent: true,
    loginHint: '点击“保存当前登录”存入当前 Muse 桌面端账号，或点击“登录新账号”隔离登录其他 Meta 账号',
    configFields: [
      {
        key: 'disableAutoRelaunch',
        label: '切换账号后不自动重启 Muse 桌面端',
        type: 'boolean',
        help: '默认切换完账号会自动重新打开 Muse from Meta 桌面端；勾选后仅替换本地快照，需手动启动'
      }
    ]
  },
  muse: {
    id: 'muse',
    name: 'Muse CLI',
    category: 'managed-data',
    description: '托管多账号（Muse Code CLI）。捕获与切换本地 Muse CLI auth.json，并通过 muse usage --json 查询配额。',
    accentColor: '#7c3aed',
    supportsWsl: false,
    supportsInAppLogin: false,
    supportsSaveCurrent: true,
    loginHint: '登录本地 Muse Code CLI 后点击“保存当前登录”即可切换并查额度',
    configFields: []
  },
  minimax: {
    id: 'minimax',
    name: 'MiniMax',
    category: 'usage-only',
    description: '仅用量。通过 API Key 或控制台 Cookie 查询 MiniMax Coding Plan / Token Plan 剩余配额。',
    accentColor: '#f43f5e',
    supportsWsl: false,
    supportsInAppLogin: false,
    supportsSaveCurrent: false,
    configFields: [
      {
        key: 'region',
        label: '服务端点',
        type: 'select',
        options: [
          { value: 'global', label: '海外版 (platform.minimax.io)' },
          { value: 'cn', label: '国内版 (minimax.cn / minimaxi.com)' }
        ]
      },
      { key: 'apiKey', label: 'API Key', type: 'password', placeholder: 'Bearer API Key' },
      { key: 'cookie', label: '控制台 Cookie（含 _token）', type: 'password', placeholder: '选填，与 API Key 二选一' },
      { key: 'groupId', label: 'Group ID', type: 'text', placeholder: '选填，X-Group-Id' },
      { key: 'modelName', label: '优先展示模型名', type: 'text', placeholder: '选填，如 MiniMax-M1' }
    ]
  },
  cursor: {
    id: 'cursor',
    name: 'Cursor',
    category: 'usage-only',
    description: '仅用量。自动读取本机 Cursor IDE / CLI 会话凭据，或手动填写 WorkosCursorSessionToken 查询额度。',
    accentColor: '#111827',
    supportsWsl: false,
    supportsInAppLogin: false,
    supportsSaveCurrent: false,
    configFields: [
      {
        key: 'sessionToken',
        label: 'WorkosCursorSessionToken（手动覆盖）',
        type: 'password',
        placeholder: '留空则自动从系统 Keychain / state.vscdb 探测'
      }
    ]
  },
  copilot: {
    id: 'copilot',
    name: 'GitHub Copilot',
    category: 'usage-only',
    description: '仅用量。自动读取 ~/.copilot/config.json 并通过 gh CLI 或本地缓存查询 Premium / Chat 额度。',
    accentColor: '#24292f',
    supportsWsl: false,
    supportsInAppLogin: false,
    supportsSaveCurrent: false,
    configFields: []
  },
  'mistral-vibe': {
    id: 'mistral-vibe',
    name: 'Mistral Vibe',
    category: 'usage-only',
    description: '仅用量。读取 MISTRAL_API_KEY / ~/.vibe/.env 或手动 API Key 查询月度预算使用率。',
    accentColor: '#f97316',
    supportsWsl: false,
    supportsInAppLogin: false,
    supportsSaveCurrent: false,
    configFields: [
      { key: 'apiKey', label: 'Mistral API Key', type: 'password', placeholder: '留空自动读环境变量或 ~/.vibe/.env' }
    ]
  },
  zcode: {
    id: 'zcode',
    name: 'GLM Coding Plan',
    category: 'usage-only',
    description: '仅用量（ZCode / 智谱 BigModel / Z.AI）。读取本机 ~/.zcode/cli/config.json 或手动配置 Key 查询配额窗口。',
    accentColor: '#3b82f6',
    supportsWsl: false,
    supportsInAppLogin: false,
    supportsSaveCurrent: false,
    configFields: [
      {
        key: 'site',
        label: '站点',
        type: 'select',
        options: [
          { value: 'bigmodel', label: 'BigModel (open.bigmodel.cn)' },
          { value: 'zai', label: 'Z.AI (api.z.ai)' }
        ]
      },
      { key: 'apiKey', label: 'API Key', type: 'password', placeholder: '留空则自动读 ~/.zcode/cli/config.json' }
    ]
  },
  deepseek: {
    id: 'deepseek',
    name: 'DeepSeek API',
    category: 'usage-only',
    description: '仅用量。读取环境变量 DEEPSEEK_API_KEY 或手动配置 Key 查询预付余额。',
    accentColor: '#4f46e5',
    supportsWsl: false,
    supportsInAppLogin: false,
    supportsSaveCurrent: false,
    configFields: [
      { key: 'apiKey', label: 'DeepSeek API Key', type: 'password', placeholder: 'sk-...' }
    ]
  },
  kimi: {
    id: 'kimi',
    name: 'Kimi',
    category: 'usage-only',
    description: '仅用量。读取本机 ~/.kimi/config.toml 与凭据或手动配置 Usage URL / Token 查询 5h / 周 / 月配额。',
    accentColor: '#06b6d4',
    supportsWsl: false,
    supportsInAppLogin: false,
    supportsSaveCurrent: false,
    configFields: [
      { key: 'usageUrl', label: 'Usage URL（选填）', type: 'text', placeholder: '留空自动从 ~/.kimi/config.toml 解析' },
      { key: 'accessToken', label: 'Access Token（选填）', type: 'password', placeholder: '留空自动读取本地凭据' }
    ]
  }
}
