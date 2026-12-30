import React, { useState } from 'react'
import { z } from 'zod'
import type { McpServerConfig } from '@magic-agents/dsh-team-craft/shared'
import { useI18n } from '../i18n.js'
import ui from '../management.module.css'

// Browser-safe mirror of `mcpJsonSchema` from shared/rolepack-schema.ts (avoids pulling Node-only
// helpers from the shared barrel or fragile relative cross-package paths into the client bundle).
const clientMcpServerEntrySchema = z
  .object({
    transport: z.enum(['stdio', 'http', 'streamable-http']).default('stdio'),
    command: z.string().min(1).optional(),
    args: z.array(z.string()).optional(),
    url: z.string().url().optional(),
    headers: z.record(z.string(), z.string()).optional(),
    env: z.record(z.string(), z.string()).optional(),
  })
  .superRefine((val, ctx) => {
    if (val.transport === 'stdio' && !val.command) {
      ctx.addIssue({ code: 'custom', message: 'stdio MCP server requires a non-empty command' })
    }
    if ((val.transport === 'http' || val.transport === 'streamable-http') && !val.url) {
      ctx.addIssue({ code: 'custom', message: 'HTTP MCP server requires a valid url' })
    }
  })

const clientMcpJsonSchema = z.object({
  mcpServers: z.record(z.string().min(1), clientMcpServerEntrySchema).default({}),
})

function serverDraft(original: string, server?: McpServerConfig, enabled = true) {
  return {
    original, name: original, enabled, transport: server?.transport ?? 'stdio',
    command: server?.command ?? '', url: server?.url ?? '',
    args: JSON.stringify(server?.args ?? []),
    env: JSON.stringify(server?.env ?? {}, null, 2),
    headers: JSON.stringify(server?.headers ?? {}, null, 2),
  }
}

interface McpEditorProps {
  json: string
  enabled: string[]
  initial?: string
  onJson: (json: string) => void
  onApply: (json: string, enabled: string[]) => void
  onPending: (pending: boolean) => void
  onError: (message: string) => void
}

function readServers(json: string) {
  try {
    const raw = JSON.parse(json.trim() || '{"mcpServers":{}}')
    const parsed = clientMcpJsonSchema.safeParse(raw)
    if (parsed.success && (raw.mcpServers || !Object.keys(raw).length)) {
      return { raw, servers: parsed.data.mcpServers }
    }
  } catch {
    // Let the user finish typing raw JSON before enabling structured edits.
  }
  return null
}

function hasExtraConfig(d: ReturnType<typeof serverDraft> | null): boolean {
  if (!d) return false
  return d.transport === 'stdio' ? d.env.trim() !== '{}' : d.headers.trim() !== '{}'
}

export function McpEditor({ json, enabled, initial, onJson, onApply, onPending, onError }: McpEditorProps) {
  const { t } = useI18n()
  const config = React.useMemo(() => readServers(json), [json])
  const [draft, setDraft] = useState(() => initial === undefined ? null :
    serverDraft(initial, config?.servers[initial], !initial || enabled.includes(initial)))
  const [moreOpen, setMoreOpen] = useState(() => hasExtraConfig(draft))
  const names = Object.keys(config?.servers ?? {})
  const openDraft = (next: typeof draft) => {
    onError('')
    setDraft(next)
    setMoreOpen(hasExtraConfig(next))
    onPending(next !== null)
  }
  const updateDraft = (next: NonNullable<typeof draft>) => {
    onError('')
    setDraft(next)
    onPending(true)
  }

  function apply(action: 'save' | 'remove' | 'sync', remove?: string) {
    if (!config) return onError(t('mgServerInvalid'))
    try {
      const servers = { ...config.raw.mcpServers }
      const refs = new Set(enabled)
      if (action === 'sync') {
        onApply(json, [...new Set([...enabled.filter(k => k === 'team'), ...names])])
        return
      }
      if (action === 'remove' && remove) {
        delete servers[remove]
        refs.delete(remove)
      }
      if (action === 'save' && draft) {
        const name = draft.name.trim()
        if (!name || ['team', '__proto__', 'constructor', 'prototype'].includes(name)
          || (draft.original !== name && Object.hasOwn(servers, name))) {
          return onError(t('mgServerProblem'))
        }
        const entry = { ...servers[draft.original], transport: draft.transport }
        for (const field of ['url', 'args', 'command', 'env', 'headers']) delete entry[field]
        if (draft.transport === 'stdio') {
          entry.command = draft.command.trim()
          const parsedArgs = JSON.parse(draft.args.trim() || '[]')
          if (!Array.isArray(parsedArgs)) throw new Error('args · ' + t('mgServerInvalid'))
          entry.args = parsedArgs
          const envValue = JSON.parse(draft.env.trim() || '{}')
          if (!envValue || Array.isArray(envValue) || typeof envValue !== 'object') {
            throw new Error('env · ' + t('mgServerInvalid'))
          }
          if (Object.keys(envValue).length) entry.env = envValue
        } else {
          entry.url = draft.url.trim()
          const headersValue = JSON.parse(draft.headers.trim() || '{}')
          if (!headersValue || Array.isArray(headersValue) || typeof headersValue !== 'object') {
            throw new Error('headers · ' + t('mgServerInvalid'))
          }
          if (Object.keys(headersValue).length) entry.headers = headersValue
        }
        if (draft.original && draft.original !== name) {
          delete servers[draft.original]
          refs.delete(draft.original)
        }
        servers[name] = entry
        if (draft.enabled) refs.add(name)
        else refs.delete(name)
      }
      const next = { ...config.raw, mcpServers: servers }
      const checked = clientMcpJsonSchema.safeParse(next)
      if (!checked.success) {
        return onError(checked.error.issues.map(i => i.path.join('.') + ' · ' + i.message).join('\n'))
      }
      onApply(JSON.stringify(next, null, 2) + '\n', [...refs])
      openDraft(null)
    } catch (err) {
      onError(err instanceof Error ? err.message : String(err))
    }
  }

  const extraField: 'env' | 'headers' = draft?.transport === 'stdio' ? 'env' : 'headers'

  return <>
    <div className={ui.between}>
      <h3>{t('mgMcp')}</h3>
      <button type="button" className={ui.accent} disabled={!!draft || !config}
        onClick={() => openDraft(serverDraft(''))}>+ {t('mgAddMcp')}</button>
    </div>
    {!config && <p className={ui.warning}>{t('mgServerInvalid')}</p>}
    {names.map(key => (
      <div key={key} className={ui.between}>
        <button type="button" disabled={!!draft}
          onClick={() => openDraft(serverDraft(key, config?.servers[key], enabled.includes(key)))}>
          {key} · {config?.servers[key]?.transport} · {t(enabled.includes(key) ? 'mgEnabled' : 'mgOff')}
        </button>
        <button type="button" className={ui.danger} disabled={!!draft}
          onClick={() => apply('remove', key)}>{t('rolesRemoveSkillBtn')}</button>
      </div>
    ))}
    {draft && <div className={ui.server}>
      <div className={ui.pair}>
        <label>{t('mgServerName')}<input autoFocus value={draft.name}
          onChange={e => updateDraft({ ...draft, name: e.target.value })} /></label>
        <label>{t('mgTransport')}<select value={draft.transport}
          onChange={e => updateDraft({ ...draft, transport: e.target.value as McpServerConfig['transport'] })}>
          <option>stdio</option><option>http</option><option>streamable-http</option>
        </select></label>
      </div>
      {draft.transport === 'stdio' ? <>
        <label>{t('mgCommand')}<input value={draft.command} onChange={e => updateDraft({ ...draft, command: e.target.value })} /></label>
        <label>args · JSON<input value={draft.args} onChange={e => updateDraft({ ...draft, args: e.target.value })} /></label>
      </> : <label>URL<input value={draft.url} onChange={e => updateDraft({ ...draft, url: e.target.value })} /></label>}
      <details open={moreOpen} onToggle={e => setMoreOpen(e.currentTarget.open)}>
        <summary>{t('mgServerMore')}</summary>
        <label>{extraField} · JSON<textarea rows={3} value={draft[extraField]} spellCheck={false}
          onChange={e => updateDraft({ ...draft, [extraField]: e.target.value })} /></label>
      </details>
      <label className={ui.check}><input type="checkbox" checked={draft.enabled}
        onChange={e => updateDraft({ ...draft, enabled: e.target.checked })} />{t('mgEnable')}</label>
      <div className={ui.wrap}>
        <button type="button" onClick={() => updateDraft({ ...draft, name: draft.name || 'docs',
          command: 'docs-server', args: '["--stdio"]', url: 'https://example.org/mcp' })}>{t('mgServerExample')}</button>
        <button type="button" onClick={() => openDraft(null)}>{t('cancel')}</button>
        <button type="button" className={ui.accent} onClick={() => apply('save')}>{t('mgApply')}</button>
      </div>
    </div>}
    <label>{t('rolesMcpLabel')}
      <textarea spellCheck={false} rows={8} value={json} readOnly={!!draft} onChange={e => onJson(e.target.value)} />
    </label>
    <div className={ui.between}>
      <span>{t('mgRefs')} · {enabled.join(', ') || t('none')}</span>
      <button type="button" className={ui.accent} disabled={!!draft || !config}
        onClick={() => apply('sync')}>{t('mgSync')}</button>
    </div>
  </>
}
