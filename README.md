# AgentSwitch

轻量、跨平台的 **AI Coding Agent 多账号切换与额度监控** 桌面 / 系统托盘工具（支持 **Windows / macOS / WSL / Linux**）。

将开源项目 [stablyai/orca](https://github.com/stablyai/orca) 中的「AI 提供商账户管理、一键切换与用量监控」能力独立剥离并重构为专注、轻量的桌面托盘应用。

## 核心特性

- **多账号登录、保存与一键切换**
  - **Antigravity (`agy`)**：原生读写 Windows 凭据管理器（`gemini:antigravity` / `gemini:antigravity-unified`）、macOS Keychain、Linux Secret Service 与文件模式 / WSL，支持 legacy / unified 双槽位切换，应用内 `agy login --no-browser` 登录与 `agy usage --output-format json` 用量监控。
  - **Codex (`codex`)**：隔离临时 `CODEX_HOME` 登录新账号（不覆盖当前登录）、保存与原子切换 `~/.codex/auth.json`（含 WSL），支持并发查询所有已保存账号的 5h / 周额度。
  - **Claude (`claude`)**：支持 Windows / WSL `.credentials.json` 与 macOS Keychain（`Claude Code-credentials`），隔离 `CLAUDE_CONFIG_DIR` 登录与 OAuth 5h / 周用量查询。
  - **托管多账号**：支持 **OpenCode**（`opencode.db` / `auth.json`）、**Devin**（`credentials.toml`）、**Muse**（`auth.json` + `muse usage --json`）的快照保存与一键切换。
- **全量“仅用量”提供商监控**
  - 内置 **Gemini CLI、Grok (xAI)、OpenCode Go、MiniMax、Cursor、GitHub Copilot、Mistral Vibe、GLM Coding Plan (ZCode)、DeepSeek API、Kimi** 的本地自动探测、加密凭据配置弹窗与用量 / 余额拉取。
- **Windows / WSL 环境切换**
  - 自动发现已安装的 WSL 发行版及运行状态，**严守不自动唤醒已停止发行版**原则。
- **自动切换账户（测试版）**
  - 可配置触发阈值（默认 95%）与轮询间隔，当当前账号用量达到阈值时自动切换至排序中下一个未暂停、有余量的账号并弹出系统通知。
- **系统托盘极速切号**
  - 关闭主窗口最小化至托盘；右键托盘菜单直接查看活跃账号和实时百分比，二级菜单一键秒切账号。
- **本地加密安全存储**
  - 所有保存的凭据快照与 API Key 均通过系统级加密（Windows DPAPI / macOS Keychain / Linux Secret Service，降级为 AES-256-GCM）写入本地加密保险库 `vault.enc`，绝不上传至任何第三方服务器。

## 本地开发与构建

```bash
# 安装依赖
npm install

# 开发模式（Vite 热重载 + Electron）
npm run build && npm start

# 类型检查与单元测试
npm run typecheck
npm test

# 打包安装包
npm run package:win   # Windows NSIS + Portable
npm run package:mac   # macOS DMG + ZIP
```

## 注意事项

- 本工具切换的是各 CLI 的**本机默认登录凭据**，并非多账号并发代理。切换后新启动的终端/会话立即使用目标账号，已运行中的旧会话通常需重启生效。
- 在切换账号前，本工具会自动回读并同步当前系统的最新 Token 到本地保险库，避免 `access_token` 续期丢失。
- 请遵守各 AI 提供商的服务条款，勿将多账号切换用于高频自动化绕限或滥用。

## 开源致谢与协议

本项目采用 [MIT License](./LICENSE) 开源。  
凭据槽位设计、各 AI 提供商探测路径与用量协议参考了 MIT 开源项目 [stablyai/orca](https://github.com/stablyai/orca)（Copyright © 2026 Lovecast Inc.）。
