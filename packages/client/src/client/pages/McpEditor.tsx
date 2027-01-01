import React, { useEffect, useState } from 'react'
import { z } from 'zod'
import type { McpServerConfig, McpServerStatusEntry, McpStatusSnapshot } from '@magic-agents/dsh-team-craft/shared'
import type { TeamCraftClientApi } from '../types.js'
import { useI18n } from '../i18n.js'
import { Icon } from '../Management.js'
import { SkillDialog } from './SkillWorkspace.js'
import { McpLogo, matchPreset, presets } from './McpPresets.js'
import css from './role-mcp.module.css'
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
    if (val.transport === 'stdio' && !val.command?.trim()) {
      ctx.addIssue({ code: 'custom', path: ['command'], message: 'mcpNeedCommand' })
    }
    if ((val.transport === 'http' || val.transport === 'streamable-http') && !val.url) {
      ctx.addIssue({ code: 'custom', path: ['url'], message: 'mcpNeedUrl' })
    }
  })

const clientMcpJsonSchema = z.object({
  mcpServers: z.record(z.string().min(1), clientMcpServerEntrySchema).default({}),
})

function serverDraft(original: string, server?: McpServerConfig) {
  return {
    original, name: original, transport: server?.transport ?? 'stdio',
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
  api?: TeamCraftClientApi
  onApply: (json: string, enabled: string[]) => void
  onPending: (pending: boolean) => void
  onError: (message: string) => void
}

export function hasReservedTeamMcp(json: string): boolean {
  try {
    const raw = JSON.parse(json.trim() || '{}') as { mcpServers?: unknown } | null
    return Boolean(raw && typeof raw === 'object' && raw.mcpServers && typeof raw.mcpServers === 'object' && !Array.isArray(raw.mcpServers) && Object.hasOwn(raw.mcpServers, 'team'))
  } catch {
    return false
  }
}

export function readMcpServers(json: string) {
  try {
    const raw = JSON.parse(json.trim() || '{"mcpServers":{}}')
    if (raw?.mcpServers && Object.keys(raw.mcpServers).some(invalidName)) return null
    const parsed = clientMcpJsonSchema.safeParse(raw)
    if (parsed.success && (raw.mcpServers || !Object.keys(raw).length)) {
      return { raw, servers: parsed.data.mcpServers }
    }
  } catch {
    // Let the user finish typing raw JSON before enabling structured edits.
  }
  return null
}

function hasExtraConfig(d: ReturnType<typeof serverDraft>): boolean {
  return d.transport === 'stdio' ? d.env.trim() !== '{}' : d.headers.trim() !== '{}'
}

function invalidName(name: string) {
  return !name.trim() || name.trim() !== name || ['team', '__proto__', 'constructor', 'prototype'].includes(name)
}

// Keep disabled definitions when saving or making unrelated changes.
export function syncMcpRefs(enabled: readonly string[], names: readonly string[]) {
  return [...new Set(enabled.filter(name => name === 'team' || names.includes(name)))]
}

type Action = 'add' | 'raw' | 'form' | 'remove' | 'auth'
const example = JSON.stringify({ mcpServers: { docs: { transport: 'http', url: 'https://example.org/mcp' } } }, null, 2)

export function McpEditor({ json, enabled, initial, api, onApply, onPending, onError }: McpEditorProps) {
  const { t } = useI18n()
  const config = React.useMemo(() => readMcpServers(json), [json])
  const names = Object.keys(config?.servers ?? {})
  const [action, setAction] = useState<Action | null>(() =>
    initial === undefined ? null : initial && config ? 'form' : 'raw')
  const [draft, setDraft] = useState(() => serverDraft(initial ?? '', config?.servers[initial ?? '']))
  const [moreOpen, setMoreOpen] = useState(() => hasExtraConfig(draft))
  const [text, setText] = useState(json)
  const [error, setError] = useState('')
  const [status, setStatus] = useState<McpStatusSnapshot | null>(null)
  const [preparingServer, setPreparingServer] = useState<string | null>(null)
  const inputId = React.useId()

  useEffect(() => {
    const probe = api?.probeMcpStatus
    if (!probe || !config) {
      setStatus(null)
      return
    }
    let stale = false
    void probe({ mcpJsonText: json })
      .then(snap => {
        if (!stale) setStatus(snap)
      })
      .catch(() => {
        // Status probe is advisory; never block MCP editing if host is older or offline.
      })
    return () => {
      stale = true
    }
  }, [api, config, json])

  const hasBackgroundPreparing =
    preparingServer === null &&
    Boolean(status && Object.values(status.servers).some(s => s.state === 'preparing'))

  useEffect(() => {
    const probe = api?.probeMcpStatus
    if (!hasBackgroundPreparing || !probe || !config) return
    let stale = false
    const timer = window.setTimeout(() => {
      void probe({ mcpJsonText: json })
        .then(snap => {
          if (!stale) setStatus(snap)
        })
        .catch(() => undefined)
    }, 2000)
    return () => {
      stale = true
      window.clearTimeout(timer)
    }
  }, [api, config, hasBackgroundPreparing, json, status])

  async function handlePrepare(serverName: string, forceUpdate: boolean) {
    if (!api?.prepareMcpCache || preparingServer) return
    setPreparingServer(serverName)
    onError('')
    try {
      const next = await api.prepareMcpCache({ mcpJsonText: json, serverName, forceUpdate })
      setStatus(next)
    } catch (err) {
      onError(err instanceof Error ? err.message : String(err))
      if (api.probeMcpStatus) {
        void api.probeMcpStatus({ mcpJsonText: json }).then(setStatus).catch(() => undefined)
      }
    } finally {
      setPreparingServer(prev => (prev === serverName ? null : prev))
    }
  }

  function renderServerBadge(entryStatus: McpServerStatusEntry | undefined, key: string) {
    if (!entryStatus) return null
    const isPreparing = preparingServer === key || entryStatus.state === 'preparing'
    const version = entryStatus.version ? `v${entryStatus.version}` : ''
    let tone: 'ok' | 'warn' | 'info' | 'err' = 'ok'
    let label = t('mcpStatusReady')
    if (isPreparing) {
      tone = 'info'
      label = t('mcpStatusPreparing')
    } else if (entryStatus.state === 'ready') {
      tone = 'ok'
      if (entryStatus.source === 'global') label = t('mcpStatusGlobal', { version }).trim()
      else if (entryStatus.source === 'npx-cache') label = t('mcpStatusNpxCache', { version }).trim()
      else if (entryStatus.source === 'managed-cache') label = t('mcpStatusManagedCache', { version }).trim()
      else label = t('mcpStatusReady')
    } else if (entryStatus.state === 'needs-cache') {
      tone = 'warn'
      label = t('mcpStatusNeedsCache')
    } else if (entryStatus.state === 'needs-auth') {
      tone = 'warn'
      label = t('mcpStatusNeedsAuth', { secret: entryStatus.missingSecret ?? 'GITHUB_MCP_TOKEN' })
    } else if (entryStatus.state === 'missing-dependency') {
      tone = 'warn'
      label = entryStatus.missingBrowser ? t('mcpStatusMissingBrowser') : t('mcpStatusMissingCmd')
    } else {
      tone = 'err'
      label = t('mcpStatusError')
    }
    return (
      <span className={css.status} data-tone={tone} title={entryStatus.detail ?? label}>
        {label}
      </span>
    )
  }

  function open(next: Action | null, name = '') {
    const fields = serverDraft(name, config?.servers[name])
    setDraft(fields)
    setMoreOpen(hasExtraConfig(fields))
    setText(next === 'raw' ? json : '')
    setError('')
    onError('')
    setAction(next)
    onPending(next !== null)
  }
  function updateDraft(next: typeof draft) {
    setError('')
    setDraft(next)
  }

  function commit(nextJson: string, refs: string[]) {
    try {
      onApply(nextJson, refs)
      open(null)
    } catch (err) {
      if (action) setError(String(err))
      else onError(String(err))
    }
  }

  function formatSchemaError(parsedError: z.ZodError) {
    const issue = parsedError.issues[0]
    const path = issue?.path.join('.')
    if (issue?.message === 'mcpNeedCommand' || issue?.message === 'mcpNeedUrl') {
      return [path, t(issue.message)].filter(Boolean).join(' · ')
    }
    return [path, t('mgServerInvalid')].filter(Boolean).join(' · ')
  }

  function replaceServers(servers: Record<string, unknown>, refs: string[]) {
    const next = { ...config?.raw, mcpServers: servers }
    const parsed = clientMcpJsonSchema.safeParse(next)
    if (!parsed.success) return setError(formatSchemaError(parsed.error))
    commit(JSON.stringify(next, null, 2) + '\n', syncMcpRefs(refs, Object.keys(servers)))
  }

  function applyForm() {
    if (!config) return setError(t('mgServerInvalid'))
    const servers = { ...config.raw.mcpServers }
    const name = draft.name.trim()
    if (invalidName(name) || (draft.original !== name && Object.hasOwn(servers, name))) {
      return setError(t('mgServerProblem'))
    }
    try {
      const entry = { ...servers[draft.original], transport: draft.transport }
      for (const field of ['url', 'args', 'command', 'env', 'headers']) delete entry[field]
      if (draft.transport === 'stdio') {
        const command = draft.command.trim()
        if (!command) return setError('command · ' + t('mcpNeedCommand'))
        entry.command = command
        const parsedArgs = JSON.parse(draft.args.trim() || '[]')
        if (!Array.isArray(parsedArgs)) return setError('args · ' + t('mgServerInvalid'))
        entry.args = parsedArgs
        const envValue = JSON.parse(draft.env.trim() || '{}')
        if (!envValue || Array.isArray(envValue) || typeof envValue !== 'object') {
          return setError('env · ' + t('mgServerInvalid'))
        }
        if (Object.keys(envValue).length) entry.env = envValue
      } else {
        const url = draft.url.trim()
        if (!url) return setError('url · ' + t('mcpNeedUrl'))
        entry.url = url
        const headersValue = JSON.parse(draft.headers.trim() || '{}')
        if (!headersValue || Array.isArray(headersValue) || typeof headersValue !== 'object') {
          return setError('headers · ' + t('mgServerInvalid'))
        }
        if (Object.keys(headersValue).length) entry.headers = headersValue
      }
      if (draft.original && draft.original !== name) {
        delete servers[draft.original]
      }
      servers[name] = entry
      replaceServers(servers, draft.original
        ? enabled.map(ref => ref === draft.original ? name : ref)
        : [...enabled, name])
    } catch {
      setError(t('mcpSyntax'))
    }
  }

  function validateJson() {
    if (action !== 'add' && action !== 'raw') return null
    if (!text.trim()) return { error: t('mcpRequired') }
    let raw
    try { raw = JSON.parse(text) } catch { return { error: t('mcpSyntax') } }
    if (action === 'raw' && raw && !Array.isArray(raw) && typeof raw === 'object' && !Object.keys(raw).length) {
      return { keys: [] as string[], raw: { mcpServers: {} }, normalizedEmpty: true }
    }
    if (!raw?.mcpServers || Array.isArray(raw.mcpServers) || typeof raw.mcpServers !== 'object') {
      return { error: t('mgServerInvalid') }
    }
    const keys = Object.keys(raw.mcpServers)
    if (keys.some(invalidName)) return { error: t('mgServerProblem') }
    const parsed = clientMcpJsonSchema.safeParse(raw)
    if (!parsed.success) {
      return { error: formatSchemaError(parsed.error) }
    }
    if (action === 'add') {
      if (!keys.length) return { error: t('mcpRequired') }
      const duplicate = keys.find(key => names.includes(key))
      if (duplicate) return { error: t('mcpDuplicate', { name: duplicate }) }
    }
    return { keys, raw, normalizedEmpty: false }
  }
  const result = validateJson()
  function applyJson() {
    if (!result?.keys) return setError(result?.error || t('mgServerInvalid'))
    const refs = [...enabled, ...result.keys.filter(key => !names.includes(key))]
    if (action === 'raw') {
      commit(result.normalizedEmpty ? '{\n  "mcpServers": {}\n}\n' : text, syncMcpRefs(refs, result.keys))
    } else {
      replaceServers({ ...config?.raw.mcpServers, ...result.raw.mcpServers }, refs)
    }
  }

  const extraField = draft.transport === 'stdio' ? 'env' : 'headers'
  return <>
    <section className={css.section}>
      <div className={ui.between}>
        <h3>{t('mcpRole')}</h3>
        <div className={ui.actions}>
          <span className={ui.stat} aria-live="polite">{t('mcpCount', {
            count: names.length, active: names.filter(key => enabled.includes(key)).length,
          })}</span>
          <button type="button" onClick={() => open('raw')}><Icon name="code" />mcp.json</button>
        </div>
      </div>
      {!config ? <p className={ui.warning}>{t('mgServerInvalid')}</p>
        : !names.length ? <div className={css.empty}><Icon name="plug" />{t('mcpEmpty')}</div>
        : <div className={css.list}>
          {names.map(key => {
            const entry = config.servers[key]!
            const preset = matchPreset(key, entry)
            const name = preset?.name ?? key
            const active = enabled.includes(key)
            const entryStatus = status?.servers[key]
            const isCachedNpx =
              entryStatus?.source === 'global' ||
              entryStatus?.source === 'npx-cache' ||
              entryStatus?.source === 'managed-cache'
            const canPrepare = Boolean(api?.prepareMcpCache && entryStatus?.canPrepare)
            return <div key={key} className={css.row}>
              <McpLogo preset={preset} />
              <div className={css.copy}>
                <strong>{name}</strong>
                <div className={css.metaLine}>
                  <span className={ui.sub}>{t(preset ? 'mcpPreset' : 'mcpSource')} · {entry.transport}</span>
                  {renderServerBadge(entryStatus, key)}
                </div>
              </div>
              <div className={css.tools}>
                {preset?.key === 'github' && <button type="button" className={css.auth}
                  onClick={() => open('auth')}>{t('mcpAuth')}</button>}
                {canPrepare && (
                  <button
                    type="button"
                    className={css.cacheAction}
                    disabled={preparingServer !== null || entryStatus?.state === 'preparing'}
                    aria-label={t(isCachedNpx ? 'mcpUpdateCacheName' : 'mcpPreinstallName', { name })}
                    onClick={() => void handlePrepare(key, isCachedNpx)}
                  >
                    {preparingServer === key || entryStatus?.state === 'preparing'
                      ? t('mcpStatusPreparing')
                      : t(isCachedNpx ? 'mcpUpdateCache' : 'mcpPreinstall')}
                  </button>
                )}
                <label className={css.toggle}>
                  <input type="checkbox" role="switch" checked={active} aria-label={t('mcpToggle', { name })}
                    onChange={() => commit(json, active ? enabled.filter(ref => ref !== key) : [...enabled, key])} />
                  {t(active ? 'mgEnabled' : 'mgOff')}
                </label>
                <button type="button" aria-label={t('mcpEdit', { name })} onClick={() => open('form', key)}><Icon name="pencil" /></button>
                <button type="button" aria-label={t('mcpRemove', { name })} onClick={() => open('remove', key)}><Icon name="trash" /></button>
              </div>
            </div>
          })}
        </div>}
    </section>
    <section className={css.section}>
      <div className={ui.between}>
        <h3>{t('mcpCatalog')}</h3>
        <button type="button" className={ui.accent} disabled={!config} onClick={() => open('add')}>
          <Icon name="code" />{t('mcpCustom')}
        </button>
      </div>
      <div className={css.cards}>
        {presets.filter(p => p.key !== 'github').map(p => {
          const entry = config?.servers[p.key]
          const added = entry && matchPreset(p.key, entry)
          return <div className={css.card} key={p.key}>
            <McpLogo preset={p} />
            <div className={css.copy}><strong>{p.name}</strong><p className={ui.sub}>{t(p.description)}</p></div>
            <button type="button" className={entry ? undefined : ui.accent} disabled={!config || !!entry}
              aria-label={entry ? p.name + ' · ' + t(added ? 'mcpAdded' : 'mcpConflict') : t('mcpAddName', { name: p.name })}
              onClick={() => replaceServers({ ...config?.raw.mcpServers, [p.key]: p.config }, [...enabled, p.key])}>
              {entry ? t(added ? 'mcpAdded' : 'mcpConflict') : <><Icon name="plus" />{t('mcpAdd')}</>}
            </button>
          </div>
        })}
      </div>
      <p className={ui.sub}>{t('mcpBrowserHint')}</p>
      <p className={ui.sub}>{t('mcpGithubLibraryHint')}</p>
    </section>

    {(action === 'raw' || action === 'add') && <SkillDialog className={css.dialog}
      title={action === 'raw' ? 'mcp.json' : t('mcpAddCustom')} submit={t('mgApply')}
      onSubmit={applyJson} onCancel={() => open(null)}>
      <p>{t(action === 'raw' ? 'mcpRawHint' : 'mcpNewHint')}</p>
      <div className={ui.between}>
        <label htmlFor={inputId}>mcp.json</label>
        <div className={ui.actions}>
          {action === 'add' && <button type="button" onClick={() => open('form')}>{t('mcpForm')}</button>}
          {action === 'add' && !text.trim() && (
            <button type="button" onClick={() => { setText(example); setError('') }}>{t('mgServerExample')}</button>
          )}
          <button type="button" disabled={!text.trim()} onClick={() => {
            try { setText(JSON.stringify(JSON.parse(text), null, 2)); setError('') }
            catch { setError(t('mcpSyntax')) }
          }}>{t('mcpFormat')}</button>
        </div>
      </div>
      <textarea id={inputId} rows={11} spellCheck={false} value={text} placeholder={example}
        onChange={e => { setText(e.target.value); setError('') }} />
      {error || (text.trim() && result?.error)
        ? <p role="alert" className={css.error}>{error || result?.error}</p>
        : result?.keys && <p role="status">{action === 'raw' ? t('mcpValid') : t('mcpReady', { count: result.keys.length })}</p>}
    </SkillDialog>}
    {action === 'remove' && <SkillDialog title={t('mcpRemove', { name: draft.original })}
      submit={t('rolesRemoveSkillBtn')} danger onCancel={() => open(null)} onSubmit={() => {
        const servers = { ...config?.raw.mcpServers }
        delete servers[draft.original]
        replaceServers(servers, enabled)
      }}>
      <p>{t('mcpRemoveHint')}</p>
      {error && <p role="alert" className={css.error}>{error}</p>}
    </SkillDialog>}
    {action === 'auth' && <SkillDialog title={'GitHub MCP · ' + t('mcpAuth')}
      submit={t('mcpOK')} onSubmit={() => open(null)} onCancel={() => open(null)}>
      <p>{t('mcpAuthHint')}</p>
    </SkillDialog>}
    {action === 'form' && <SkillDialog className={css.dialog}
      title={draft.original ? t('mcpEdit', { name: draft.original }) : t('mcpAddCustom')}
      submit={t('mgApply')} onSubmit={applyForm} onCancel={() => open(null)}>
      <div className={ui.pair}>
        <label>{t('mgServerName')}<input autoFocus value={draft.name}
          onChange={e => updateDraft({ ...draft, name: e.target.value })} /></label>
        <label>{t('mgTransport')}<select value={draft.transport}
          onChange={e => {
            const nextDraft = { ...draft, transport: e.target.value as McpServerConfig['transport'] }
            updateDraft(nextDraft)
            setMoreOpen(hasExtraConfig(nextDraft))
          }}>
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
      <div className={ui.wrap}>
        <button type="button" onClick={() => updateDraft({ ...draft, name: draft.name || 'docs',
          command: 'docs-server', args: '["--stdio"]', url: 'https://example.org/mcp' })}>{t('mgServerExample')}</button>
      </div>
      {error && <p role="alert" className={css.error}>{error}</p>}
    </SkillDialog>}
  </>
}
