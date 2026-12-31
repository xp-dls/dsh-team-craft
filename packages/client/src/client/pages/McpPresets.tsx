import React from 'react'
import type { McpServerConfig } from '@magic-agents/dsh-team-craft/shared'
import { Icon } from '../Management.js'
import css from './role-mcp.module.css'

export const presets = [
  {
    key: 'github', name: 'GitHub MCP', description: 'mcpGithub',
    config: {
      transport: 'http', url: 'https://api.githubcopilot.com/mcp/',
      headers: { Authorization: 'Bearer ${secret:GITHUB_MCP_TOKEN}' },
    },
  },
  {
    key: 'chrome-devtools', name: 'Chrome DevTools MCP', description: 'mcpChrome',
    config: { transport: 'stdio', command: 'npx', args: ['-y', 'chrome-devtools-mcp@latest', '--isolated', '--no-usage-statistics'] },
  },
  {
    key: 'playwright', name: 'Playwright MCP', description: 'mcpPlaywright',
    config: { transport: 'stdio', command: 'npx', args: ['-y', '@playwright/mcp@latest', '--isolated'] },
  },
] as const

// A custom server with the same key must not be presented as a trusted preset.
export function matchPreset(key: string, entry: McpServerConfig) {
  return presets.find(p => p.key === key && (p.key === 'github'
    ? entry.url === p.config.url && entry.headers?.Authorization === p.config.headers.Authorization
      && (entry.transport === 'http' || entry.transport === 'streamable-http')
    : entry.transport === 'stdio' && entry.command === p.config.command
      && JSON.stringify(entry.args) === JSON.stringify(p.config.args)))
}

export function McpLogo({ preset }: { preset?: typeof presets[number] }) {
  return <span className={css.logo}>
    {!preset ? <Icon name="code" /> : <svg viewBox="0 0 24 24" aria-hidden="true">
      {preset.key === 'github' && <path stroke="none" fill="currentColor" d="M12 .7a11.6 11.6 0 0 0-3.67 22.6c.58.1.79-.25.79-.56v-2.16c-3.23.7-3.91-1.37-3.91-1.37-.53-1.34-1.29-1.7-1.29-1.7-1.05-.72.08-.71.08-.71 1.17.08 1.78 1.2 1.78 1.2 1.04 1.77 2.72 1.26 3.38.96.1-.75.4-1.26.73-1.55-2.58-.29-5.29-1.29-5.29-5.73 0-1.27.45-2.3 1.19-3.12-.12-.29-.51-1.47.11-3.07 0 0 .98-.31 3.19 1.19a11.3 11.3 0 0 1 5.82 0c2.21-1.5 3.18-1.19 3.18-1.19.63 1.6.24 2.78.12 3.07.74.82 1.18 1.85 1.18 3.12 0 4.46-2.72 5.43-5.31 5.72.42.36.79 1.06.79 2.14v3.2c0 .31.21.67.8.56A11.6 11.6 0 0 0 12 .7Z"/>}
      {preset.key === 'chrome-devtools' && <g stroke="none">
        <path fill="#e43b33" d="M2.04 6.25a11.5 11.5 0 0 1 19.92 0L12 12 7 15Z"/>
        <path fill="#f8bc08" d="M12 6.25h9.96A11.5 11.5 0 0 1 12 23.5L12 12Z"/>
        <path fill="#12a462" d="M2.04 6.25 7 14.88l10-5.76L12 23.5A11.5 11.5 0 0 1 2.04 6.25Z"/>
        <circle cx="12" cy="12" r="5.75" fill="#fff"/>
        <circle cx="12" cy="12" r="4.6" fill="#3282ed"/>
        </g>}
      {preset.key === 'playwright' && <g stroke="none">
        <g transform="rotate(-13 8 14)">
        <path fill="#e24838" d="M1 7q6 2 12 0v6q0 7-6 9-6-2-6-9Z"/>
        <path fill="#fff" d="M3 12q2-3 4 0zm4.5 0q2-3 4 0zM3.5 18q3-6 7 0-4-2-7 0"/>
        </g>
        <g transform="rotate(14 15 10)">
        <path fill="#32a946" d="M8 2q7 2.5 14 0v7q0 8-7 10-7-2-7-10Z"/>
        <path fill="#fff" d="M10 8q2-3 4 0zm6 0q2-3 4 0zM10.5 11q5 2 9 0-4 8-9 0"/>
        </g>
        </g>}
    </svg>}
  </span>
}
