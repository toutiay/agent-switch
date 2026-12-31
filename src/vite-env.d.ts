/// <reference types="vite/client" />
import type { AgentSwitchApi } from '../shared/ipc'

declare global {
  interface Window {
    agentSwitch: AgentSwitchApi
  }
}
