import React, { useState } from 'react'
import type { LibraryMcpAsset, LibraryMcpSecretSlot, McpServerConfig, Member } from '@magic-agents/dsh-team-craft/shared'
import { useI18n } from '../i18n.js'
import { Icon } from '../Management.js'
import type { TeamCraftClientApi } from '../types.js'
import { accountsFor, boundAccountId } from './library-accounts.js'
import { McpLogo, presets } from './McpPresets.js'
import ui from '../management.module.css'
import css from './library.module.css'

type Preset = typeof presets[number]
interface Props {
  asset?: LibraryMcpAsset
  preset?: Preset
  existingIds?: readonly string[]
  linked: readonly Member[]
  api: TeamCraftClientApi
  onClose: () => void
  onSaved: (asset: LibraryMcpAsset) => void
  onDirty: () => void
}

function uniquePresetId(base: string, existingIds?: readonly string[]): string {
  const taken = new Set((existingIds ?? []).map(s => s.toLowerCase()))
  if (!taken.has(base.toLowerCase())) return base
  let n = 2
  while (taken.has(`${base}-${n}`.toLowerCase())) n += 1
  return `${base}-${n}`
}

function credential(slot: LibraryMcpSecretSlot) {
  return { ...slot, token: '', useEnv: !slot.configured && !!slot.fallbackEnvVar }
}

function newAccount(stdio: boolean) {
  const id = 'a-' + Array.from(crypto.getRandomValues(new Uint32Array(4)), n => n.toString(16)).join('-')
  return { id, name: '', login: '', slots: [credential({
    secretId: 'mcp:' + id,
    target: stdio ? 'env' : 'header',
    fieldName: stdio ? 'API_KEY' : 'Authorization',
    prefix: stdio ? '' : 'Bearer ',
  })] }
}

function parseConfig(text: string, key: string): { readonly config: McpServerConfig; readonly inferredKey?: string } {
  const json = JSON.parse(text)
  if (!json || typeof json !== 'object' || Array.isArray(json)) throw Error()
  if (json.mcpServers) {
    if (typeof json.mcpServers !== 'object' || Array.isArray(json.mcpServers)) throw Error()
    const entries = Object.entries(json.mcpServers)
    if (entries.length !== 1) throw Error()
    const [onlyKey, onlyVal] = entries[0]!
    const raw = (key && json.mcpServers[key]) ? json.mcpServers[key] : onlyVal
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) throw Error()
    return {
      config: { ...raw, transport: raw.transport ?? (raw.url ? 'http' : 'stdio') },
      inferredKey: onlyKey,
    }
  }
  return { config: { ...json, transport: json.transport ?? (json.url ? 'http' : 'stdio') } }
}

export function LibraryMcpEditor({ asset, preset, existingIds, api, linked, onClose, onSaved, onDirty }: Props) {
  const { t } = useI18n()
  const github = preset?.key === 'github'
  const [id, setId] = useState(() => asset?.id ?? (preset ? uniquePresetId(preset.key, existingIds) : ''))
  const [name, setName] = useState(asset?.name ?? preset?.name ?? '')
  const [key, setKey] = useState(asset?.serverKey ?? preset?.key ?? '')
  const [description, setDescription] = useState(asset?.description ?? (preset ? t(preset.description) : ''))
  const [configText, setConfigText] = useState(() => JSON.stringify(asset?.config ?? (
    preset?.key === 'github' ? { transport: 'http', url: preset.config.url } :
      preset?.config ?? { transport: 'http', url: '' }
  ), null, 2))
  const [accounts, setAccounts] = useState(() => asset?.secretSlots?.length ? accountsFor(asset).map(a => ({
    ...a, login: a.login || a.name, slots: a.slots.map(credential),
  })) : github ? [newAccount(false)] : [])
  const [expanded, setExpanded] = useState(asset?.secretSlots?.length ? '' : accounts[0]?.id)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const title = asset ? t('libEditMcpHeading', { name: asset.name }) : preset ? t('libAdd') + ' ' + preset.name : t('libCustom')
  const rawServerKey = key.trim() || id.trim().toLowerCase()
  const lockAuth = linked.length > 0
  let parsed: ReturnType<typeof parseConfig> | undefined
  try { parsed = parseConfig(configText, rawServerKey) } catch { /* Errors are shown on submit. */ }
  const config = parsed?.config
  const serverKey = rawServerKey || parsed?.inferredKey?.trim() || ''
  const stdio = config?.transport === 'stdio'

  function handleConfigChange(nextText: string) {
    setConfigText(nextText)
    let nextStdio: boolean | undefined
    try { nextStdio = parseConfig(nextText, rawServerKey).config.transport === 'stdio' } catch { return }
    if (nextStdio === stdio) return
    setAccounts(prev => prev.map(account => ({
      ...account,
      slots: account.slots.map(slot => {
        if (nextStdio) {
          const isDefaultHttp = slot.fieldName === 'Authorization' && (slot.prefix ?? '') === 'Bearer '
          return {
            ...slot,
            target: 'env',
            ...(isDefaultHttp ? { fieldName: 'API_KEY', prefix: '' } : {}),
            ...(!isDefaultHttp && slot.prefix === 'Bearer ' ? { prefix: '' } : {}),
          }
        }
        const isDefaultStdio = slot.fieldName === 'API_KEY' && !(slot.prefix ?? '')
        return {
          ...slot,
          target: 'header',
          ...(isDefaultStdio ? { fieldName: 'Authorization', prefix: 'Bearer ' } : {}),
        }
      }),
    })))
  }

  function addAccount() {
    const next = newAccount(stdio)
    setAccounts([...accounts, next])
    setExpanded(next.id)
    onDirty()
  }

  async function save(e: React.FormEvent) {
    e.preventDefault()
    if (busy || !api.saveLibraryMcpAsset) return
    const cleanId = id.trim().toLowerCase()
    if (!/^[a-z0-9][a-z0-9_-]{0,63}$/.test(cleanId)) return setError(t('libAssetIdHint'))
    if (!name.trim()) return setError(t('roleRequired'))
    if (!serverKey || serverKey === 'team') return setError(t('mgServerProblem'))
    if (!config) return setError(t('mcpSyntax'))
    if (stdio ? !config.command : !config.url) return setError(t(stdio ? 'mcpNeedCommand' : 'mcpNeedUrl'))
    const secretSlots: LibraryMcpSecretSlot[] = []
    const secretValues: Record<string, string | null> = {}
    const names = new Set<string>()
    for (const account of accounts) {
      const accountName = account.name.trim()
      const accountLogin = account.login.trim()
      if (!accountName || !accountLogin || names.has(accountName)) {
        setExpanded(account.id)
        return setError(t('libAccountNeed'))
      }
      names.add(accountName)
      for (const slot of account.slots) {
        const fieldName = slot.fieldName.trim()
        const fallbackEnvVar = slot.fallbackEnvVar?.trim()
        if (!fieldName || (slot.useEnv ? !fallbackEnvVar : !slot.configured && !slot.token.trim())) {
          setExpanded(account.id)
          return setError(t('libAccountNeed'))
        }
        secretSlots.push({
          accountId: account.id, accountName, accountLogin, secretId: slot.secretId,
          fieldName, target: stdio ? 'env' : 'header', prefix: slot.prefix, fallbackEnvVar,
        })
        if (slot.useEnv) secretValues[slot.secretId] = null
        else if (slot.token.trim()) secretValues[slot.secretId] = slot.token.trim()
      }
    }
    setBusy(true)
    setError('')
    try {
      const saved = await api.saveLibraryMcpAsset({
        id: cleanId, sourceId: asset?.id, name: name.trim(), description: description.trim() || undefined,
        presetKey: preset?.key, serverKey, config, secretSlots, secretValues, mode: asset ? 'edit' : 'create',
      })
      onSaved(saved)
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err)
      setError(message.includes('Use a connected account') ? t('libNoRawSecret') : message)
    } finally {
      setBusy(false)
    }
  }

  return <form className={ui.editor} noValidate aria-label={title} onChange={onDirty} onSubmit={save}>
    <fieldset disabled={busy} className={ui.fieldset}>
      <div className={ui.fields}>
        <div className={css.hero}><McpLogo preset={preset} /><h2>{title}</h2></div>
        <div className={ui.pair}>
          <label>{t('libAssetNameLabel')}<input maxLength={120} value={name} onChange={e => setName(e.target.value)} /></label>
          <label>{t('libServerKeyLabel')}<input maxLength={64} disabled={lockAuth} value={key} onChange={e => setKey(e.target.value)} /></label>
        </div>
        <details className={ui.advanced} open={!preset || undefined}>
          <summary>{t('libConnection')} · mcp.json</summary>
          <div className={ui.advancedBody}>
            <div className={ui.pair}>
              <label>{t('libAssetIdLabel')}<input maxLength={64} placeholder="team-docs" value={id}
                onChange={e => {
                  if (!asset && (!key || key === id)) setKey(e.target.value.toLowerCase())
                  setId(e.target.value)
                }} /></label>
              <label>{t('roleDescription')}<input maxLength={240} value={description} onChange={e => setDescription(e.target.value)} /></label>
            </div>
            <p className={ui.sub}>{t('libAssetIdHint')} {t('libServerKeyHint')}</p>
            <label>mcp.json<textarea spellCheck={false} rows={7} value={configText} onChange={e => handleConfigChange(e.target.value)} /></label>
            <p className={ui.sub}>{t('libConfigHint')}</p>
          </div>
        </details>
        <div className={css.groupTitle}>
          <h3>{t('libAccounts')} {accounts.length || ''}</h3>
          {!github && <label className={ui.check}><input type="checkbox" checked={!!accounts.length}
            disabled={lockAuth} onChange={e => e.target.checked ? addAccount() : setAccounts([])} />{t('libAuthEnable')}</label>}
          {accounts.length > 0 && <button type="button" className={ui.accent} onClick={addAccount}>
            <Icon name="plus" />{t('libAddAccount')}
          </button>}
        </div>
        {!accounts.length && <p className={ui.sub}>{t('libNoAccount')}</p>}
        {accounts.map((account, i) => {
          const count = asset ? linked.filter(member => boundAccountId(member.libraryBindings, asset.id) === account.id).length : 0
          const showHeader = Boolean(asset) || accounts.length > 1
          const open = account.id === expanded || (!showHeader && accounts.length === 1)
          const update = (patch: Partial<typeof account>) => setAccounts(accounts.map(a => a === account ? { ...a, ...patch } : a))
          return <div key={account.id} className={open ? css.accountForm : css.accountRow}>
            {showHeader && <div className={css.flex}>
              <div className={css.meta}>
                <strong>{account.name || t('libDefaultAccount') + ' ' + (i + 1)}</strong>
                {!open && <small>{account.login} · {account.slots.map(slot => slot.useEnv ? slot.fallbackEnvVar : slot.maskedHint ?? '••••').join(', ')}</small>}
              </div>
              {count > 0 && <span className={ui.sub}>{t('libBoundMembers', { count })}</span>}
              <button type="button" aria-expanded={open} onClick={() => setExpanded(open ? '' : account.id)}>
                {t(open ? 'libFold' : 'rolesEditBtn')}
              </button>
              {accounts.length > 1 && <button type="button" aria-label={t('mcpRemove', { name: account.name })}
                disabled={!!count} title={count ? t('libAccountBusy') : t('rolesDeleteBtn')}
                onClick={() => {
                  const remaining = accounts.filter(a => a !== account)
                  setAccounts(remaining)
                  if (!asset && remaining.length === 1) setExpanded(remaining[0]!.id)
                  else if (expanded === account.id) setExpanded('')
                  onDirty()
                }}><Icon name="trash" /></button>}
            </div>}
            {open && <>
              <div className={ui.pair}>
                <label>{t('libAccountName')}<input maxLength={64} value={account.name} onChange={e => update({ name: e.target.value })} /></label>
                <label>{t('libAccountLogin')}<input maxLength={120} disabled={!!count && !!account.slots[0]?.accountLogin}
                  value={account.login} onChange={e => update({ login: e.target.value })} /></label>
              </div>
              {account.slots.map(slot => {
                const modify = (patch: Partial<typeof slot>) => update({ slots: account.slots.map(s => s === slot ? { ...s, ...patch } : s) })
                return <React.Fragment key={slot.secretId}>
                  <div className={ui.pair}>
                    <label>{t('libAuth')}<select value={slot.useEnv ? 'env' : 'token'}
                      onChange={e => modify({ useEnv: e.target.value === 'env', token: '' })}>
                      <option value="token">{t('libToken')}</option><option value="env">{t('libEnv')}</option>
                    </select></label>
                    {slot.useEnv ? <label>{t('libEnv')}<input placeholder={github ? 'GITHUB_MCP_TOKEN' : 'API_KEY'}
                      value={slot.fallbackEnvVar ?? ''} onChange={e => modify({ fallbackEnvVar: e.target.value })} /></label> :
                      <label>{t('libSecretTokenLabel')}<input autoComplete="new-password" type="password"
                        placeholder={slot.configured ? t('libSecretPlaceholderSaved', { hint: slot.maskedHint ?? '••••' }) : t('libToken')}
                        value={slot.token} onChange={e => modify({ token: e.target.value })} /></label>}
                  </div>
                  {slot.useEnv && <small className={ui.sub}>{slot.configured ? t('libSecretClearLabel') : t('libEnvHint')}</small>}
                  <details className={ui.advanced}>
                    <summary>{stdio ? 'env' : 'headers'} · {slot.fieldName}</summary>
                    <div className={ui.advancedBody}>
                      <div className={ui.pair}>
                        <label>{stdio ? 'Env Var Name' : 'Header Name'}<input value={slot.fieldName} onChange={e => modify({ fieldName: e.target.value })} /></label>
                        <label>{t('libSecretPrefix')}<input value={slot.prefix ?? ''} onChange={e => modify({ prefix: e.target.value })} /></label>
                      </div>
                      {!slot.useEnv && <label>{t('libSecretFallbackEnvLabel')}<input value={slot.fallbackEnvVar ?? ''}
                        onChange={e => modify({ fallbackEnvVar: e.target.value })} /></label>}
                    </div>
                  </details>
                </React.Fragment>
              })}
            </>}
          </div>
        })}
        {!!accounts.length && <p className={ui.sub}>{t('libSecretVaultNote')} {t('libAccountHint')}</p>}
      </div>
    </fieldset>
    {error && <div role="alert" className={ui.error}>{error}</div>}
    <div className={ui.footer}>
      <button type="button" disabled={busy} onClick={onClose}>{t('cancel')}</button>
      <button className={css.primary} disabled={busy || !api.saveLibraryMcpAsset} type="submit">{t(asset ? 'rolesUpdateBtn' : 'libCreateConnection')}</button>
    </div>
  </form>
}
