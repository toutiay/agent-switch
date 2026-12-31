import React from 'react'
import type { ProviderId } from '../../shared/types'

export const ProviderIcon: React.FC<{ id: ProviderId; size?: number }> = ({ id, size = 18 }) => {
  const s = size
  switch (id) {
    case 'antigravity':
      return (
        <svg width={s} height={s} viewBox="0 0 24 24" fill="none">
          <defs>
            <linearGradient id="ag-grad" x1="3" y1="20" x2="21" y2="4" gradientUnits="userSpaceOnUse">
              <stop offset="0%" stopColor="#ef4444" />
              <stop offset="35%" stopColor="#f59e0b" />
              <stop offset="68%" stopColor="#22c55e" />
              <stop offset="100%" stopColor="#3b82f6" />
            </linearGradient>
          </defs>
          <path d="M12 3.5L19.5 19.5H15.8L12 11.1L8.2 19.5H4.5L12 3.5Z" fill="url(#ag-grad)" />
        </svg>
      )
    case 'codex':
      return (
        <svg width={s} height={s} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8">
          <circle cx="12" cy="12" r="8.5" />
          <path d="M12 3.5C15 6 15 18 12 20.5M12 3.5C9 6 9 18 12 20.5M4.5 9.5H19.5M4.5 14.5H19.5" />
        </svg>
      )
    case 'claude':
      return (
        <svg width={s} height={s} viewBox="0 0 24 24" fill="none">
          <path
            d="M12 2.5V21.5M2.5 12H21.5M5.3 5.3L18.7 18.7M18.7 5.3L5.3 18.7"
            stroke="#d97757"
            strokeWidth="2.3"
            strokeLinecap="round"
          />
        </svg>
      )
    case 'gemini':
      return (
        <svg width={s} height={s} viewBox="0 0 24 24" fill="none">
          <path d="M12 2.5C12.8 8.2 15.8 11.2 21.5 12C15.8 12.8 12.8 15.8 12 21.5C11.2 15.8 8.2 12.8 2.5 12C8.2 11.2 11.2 8.2 12 2.5Z" fill="#2563eb" />
        </svg>
      )
    case 'grok':
      return (
        <svg width={s} height={s} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.1">
          <circle cx="12" cy="12" r="7.5" />
          <path d="M6.5 17.5L18.5 5.5" strokeLinecap="round" />
        </svg>
      )
    case 'opencode':
    case 'opencode-go':
      return (
        <svg width={s} height={s} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
          <rect x="4" y="4" width="16" height="16" rx="3" />
          <rect x="9" y="9" width="6" height="6" rx="1" fill="currentColor" />
        </svg>
      )
    case 'minimax':
      return (
        <svg width={s} height={s} viewBox="0 0 24 24" fill="none" stroke="#f43f5e" strokeWidth="2.2" strokeLinecap="round">
          <path d="M4 15V9M8 18V6M12 16V8M16 18V6M20 15V9" />
        </svg>
      )
    case 'cursor':
      return (
        <svg width={s} height={s} viewBox="0 0 24 24" fill="none">
          <polygon points="12,2.5 20.5,7.3 20.5,16.7 12,21.5 3.5,16.7 3.5,7.3" fill="currentColor" opacity="0.9" />
          <polygon points="12,2.5 20.5,7.3 12,12" fill="#9ca3af" />
        </svg>
      )
    case 'copilot':
      return (
        <svg width={s} height={s} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9">
          <rect x="3.5" y="7" width="17" height="11" rx="5" />
          <circle cx="9" cy="12.5" r="1.4" fill="currentColor" />
          <circle cx="15" cy="12.5" r="1.4" fill="currentColor" />
          <path d="M8 7C8 4.8 10 3.5 12 3.5C14 3.5 16 4.8 16 7" />
        </svg>
      )
    case 'devin':
      return (
        <svg width={s} height={s} viewBox="0 0 24 24" fill="none" stroke="#0ea5e9" strokeWidth="2">
          <path d="M5 12L12 5L19 12L12 19L5 12Z" />
          <circle cx="12" cy="12" r="2.2" fill="#0ea5e9" />
        </svg>
      )
    case 'muse-desktop':
      return (
        <svg width={s} height={s} viewBox="0 0 24 24" fill="none">
          <rect x="2.5" y="2.5" width="19" height="19" rx="5" fill="#eff6ff" stroke="#bfdbfe" strokeWidth="1" />
          <path
            d="M5.5 16.5C6.5 12 7.8 7.5 9.1 7.5C10.1 7.5 10.2 14.2 11.2 14.2C12.3 14.2 13.7 7.5 14.9 7.5C16.1 7.5 15.9 15.5 17.2 15.5C17.9 15.5 18.4 14.3 18.8 13.2"
            stroke="#0064e0"
            strokeWidth="2.2"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </svg>
      )
    case 'muse':
      return (
        <svg width={s} height={s} viewBox="0 0 24 24" fill="none" stroke="#7c3aed" strokeWidth="2" strokeLinecap="round">
          <path d="M5 18V7L12 13L19 7V18" />
        </svg>
      )
    case 'mistral-vibe':
      return (
        <svg width={s} height={s} viewBox="0 0 24 24" fill="none">
          <rect x="3" y="5" width="4" height="4" fill="#f97316" />
          <rect x="17" y="5" width="4" height="4" fill="#f97316" />
          <rect x="3" y="10" width="8" height="4" fill="#fb923c" />
          <rect x="13" y="10" width="8" height="4" fill="#fb923c" />
          <rect x="3" y="15" width="4" height="4" fill="#ea580c" />
          <rect x="10" y="15" width="4" height="4" fill="#ea580c" />
          <rect x="17" y="15" width="4" height="4" fill="#ea580c" />
        </svg>
      )
    case 'zcode':
      return (
        <svg width={s} height={s} viewBox="0 0 24 24" fill="none" stroke="#3b82f6" strokeWidth="2.3" strokeLinecap="round" strokeLinejoin="round">
          <path d="M5 6H19L5 18H19" />
        </svg>
      )
    case 'deepseek':
      return (
        <svg width={s} height={s} viewBox="0 0 24 24" fill="none" stroke="#4f46e5" strokeWidth="2">
          <path d="M4 13C6 8 11 6 16 8C19 9.2 20 12 19 14.5C17.5 18 11 19 7 17L4 18.5V13Z" />
          <circle cx="14" cy="11.5" r="1.2" fill="#4f46e5" />
        </svg>
      )
    case 'kimi':
      return (
        <svg width={s} height={s} viewBox="0 0 24 24" fill="none" stroke="#06b6d4" strokeWidth="2.2" strokeLinecap="round">
          <path d="M6 5V19M17 5L8.5 12L17.5 19" />
        </svg>
      )
  }
}
