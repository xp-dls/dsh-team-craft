import React, { useEffect, useMemo, useRef, useState } from 'react'
import type {
  LibraryMcpAsset,
  LibrarySkillAsset,
  LibrarySnapshot,
  LoadedRolePack,
  McpStatusSnapshot,
  MemberLibraryBindings,
} from '@magic-agents/dsh-team-craft/shared'
import type { TeamCraftClientApi } from '../types.js'
import { useI18n } from '../i18n.js'
import { accountFor, accountsFor } from './library-accounts.js'
import { Icon } from '../Management.js'
import { McpLogo, presets } from './McpPresets.js'
import {
  importSkillDirectoryFiles,
  SkillAssetsEditor,
  toRolePackSkillSaveItem,
  type EditableSkill,
} from './RoleSkillFiles.js'
import ui from '../management.module.css'
import libCss from './library.module.css'

function uniqueAssetId(base: string, existingIds: readonly string[]): string {
  const used = new Set(existingIds.map(id => id.toLowerCase()))
  if (!used.has(base)) return base
  let i = 2
  while (used.has(`${base}-${i}`)) i += 1
  return `${base}-${i}`
}

interface LibrarySkillEditorProps {
  readonly asset?: LibrarySkillAsset
  readonly existingIds: readonly string[]
  readonly api: TeamCraftClientApi
  readonly onClose: () => void
  readonly onDirty: () => void
  readonly onSaved: (asset: LibrarySkillAsset) => void
}

export function LibrarySkillEditor({ asset, existingIds, api, onClose, onSaved, onDirty }: LibrarySkillEditorProps) {
  const { t } = useI18n()
  const isEdit = Boolean(asset)
  const importInputRef = useRef<HTMLInputElement | null>(null)
  const template = (dir: string) => [
    '---', 'name: ' + dir, 'description: Reusable team skill', '---', '', '# Steps', '1. Describe reusable instructions here.', '',
  ].join('\n')
  const initialName = uniqueAssetId('shared-skill', existingIds)
  const [skill, setSkill] = useState<EditableSkill>(() =>
    asset
      ? {
          name: asset.id,
          sourceName: asset.id,
          content: asset.content,
          assets: asset.files.map(f => ({
            relativePath: f.relativePath,
            sizeBytes: f.sizeBytes,
            isText: f.isText,
            source: 'existing' as const,
          })),
          deletedPaths: [],
        }
      : {
          name: initialName,
          content: template(initialName),
          assets: [],
          deletedPaths: [],
        },
  )
  const [pendingOp, setPendingOp] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  // Adapt library readSkillFile API to SkillAssetsEditor's `api.readRoleSkillFile` contract
  const libraryAdaptedApi = useMemo<TeamCraftClientApi>(
    () => ({
      ...api,
      readRoleSkillFile: api.readLibrarySkillFile
        ? async req => api.readLibrarySkillFile!({ assetId: req.skillDirName, relativePath: req.relativePath })
        : undefined,
    }),
    [api],
  )

  async function handleSave(e: React.FormEvent) {
    e.preventDefault()
    if (busy || !api.saveLibrarySkillAsset) return
    if (pendingOp) return setError(t('skillNewFilePending'))
    const payload = toRolePackSkillSaveItem(skill)
    if (!payload.name || !payload.content.trim()) return setError(t('mgSkillProblem'))
    setBusy(true)
    setError('')
    try {
      const saved = await api.saveLibrarySkillAsset({
        id: payload.name,
        sourceId: asset?.id,
        content: payload.content,
        upsertFiles: payload.upsertFiles,
        deleteFiles: payload.deleteFiles,
        mode: isEdit ? 'edit' : 'create',
      })
      onSaved(saved)
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
    } finally {
      setBusy(false)
    }
  }

  const title = isEdit ? t('libEditSkillHeading', { id: asset!.id }) : t('libCreateSkillHeading')
  return (
    <>
      <form onChange={onDirty} noValidate aria-label={title} onSubmit={e => void handleSave(e)} className={ui.editor}>
        <fieldset className={ui.fieldset} disabled={busy}>
          <div className={`${ui.fields} ${ui.skillsTab}`}>
            <h2>{title}</h2>
            {!isEdit && (
              <div className={ui.between}>
                <label style={{ flex: 1 }}>
                  {t('mgSkillDir')}
                  <input
                    value={skill.name}
                    placeholder="workbuddy-pptx"
                    onChange={e => {
                      const name = e.target.value
                      setSkill(prev => ({ ...prev, name, content: prev.content === template(prev.name) ? template(name) : prev.content }))
                    }}
                  />
                </label>
                <button
                  type="button"
                  className={ui.accent}
                  style={{ alignSelf: 'flex-end' }}
                  disabled={pendingOp}
                  onClick={() => importInputRef.current?.click()}
                >
                  <Icon name="import" />
                  {t('skillImportFolderBtn')}
                </button>
                <input
                  ref={importInputRef}
                  type="file"
                  hidden
                  multiple
                  aria-label={t('skillImportFolderBtn')}
                  {...({ webkitdirectory: '' } as React.InputHTMLAttributes<HTMLInputElement>)}
                  onChange={e => {
                    const input = e.currentTarget
                    const files = input.files ? Array.from(input.files) : []
                    if (!files.length) return
                    setError('')
                    void importSkillDirectoryFiles(files, existingIds)
                      .then(imported => setSkill(imported))
                      .catch(err => setError(err instanceof Error ? err.message : String(err)))
                      .finally(() => {
                        input.value = ''
                      })
                  }}
                />
              </div>
            )}
            <SkillAssetsEditor
              skills={[skill]}
              index={0}
              startAdding={false}
              singleSkillMode={true}
              inlineActionClass={libCss.fileAction}
              inherit={true}
              onInherit={() => undefined}
              onSelect={() => undefined}
              roleRef={asset ? { teamId: 'library', roleId: asset.id, scope: 'global' } : undefined}
              api={libraryAdaptedApi}
              disabled={busy}
              onError={setError}
              onPendingChange={setPendingOp}
              onChange={next => {
                const updated = next[0]
                if (!updated) return
                setSkill(!asset && updated.name !== skill.name && updated.content === template(skill.name)
                  ? { ...updated, content: template(updated.name) } : updated)
                onDirty()
              }}
            />
          </div>
        </fieldset>
        {error && <div role="alert" className={ui.error}>{error}</div>}
        <div className={ui.footer}>
          <button type="button" disabled={busy} onClick={onClose}>{t('cancel')}</button>
          <button type="submit" className={libCss.primary} disabled={busy || !skill.name.trim()}>
            {t(isEdit ? 'rolesUpdateBtn' : 'libCreateSubmitBtn')}
          </button>
        </div>
      </form>
    </>
  )
}

interface MemberLibraryBindingsSectionProps {
  readonly role?: LoadedRolePack
  readonly api: TeamCraftClientApi
  readonly value: MemberLibraryBindings
  readonly onChange: (next: MemberLibraryBindings) => void
  readonly disabled?: boolean
}

export function MemberLibraryBindingsSection({
  role,
  api,
  value,
  onChange,
  disabled = false,
}: MemberLibraryBindingsSectionProps): React.ReactElement | null {
  const { t } = useI18n()
  const [expanded, setExpanded] = useState<'mcp' | 'skills'>()
  const [query, setQuery] = useState('')
  const [loadError, setLoadError] = useState('')
  const [library, setLibrary] = useState<LibrarySnapshot | null>(null)
  const [mcpStatus, setMcpStatus] = useState<McpStatusSnapshot | undefined>(undefined)

  useEffect(() => {
    const loader = api.listLibraryAssets
    if (!loader) return
    let stale = false
    void loader({ includeStatus: true })
      .then(res => {
        if (!stale) {
          setLibrary(res.library)
          setMcpStatus(res.mcpStatus)
        }
      })
      .catch(err => { if (!stale) setLoadError(String(err)) })
    return () => {
      stale = true
    }
  }, [api])

  const roleExternalMcps = useMemo(
    () =>
      (role?.config.capabilities.mcp ?? []).filter(
        name => name !== 'team' && Boolean(role?.mcp.mcpServers[name]),
      ),
    [role],
  )
  const roleSkills = useMemo(
    () => (role?.skills ?? []).filter(s => s.source === 'role'),
    [role],
  )

  if (!api.listLibraryAssets && !roleExternalMcps.length && !roleSkills.length) return null
  const mcpAssets = library?.mcpAssets ?? []
  const skillAssets = library?.skillAssets ?? []
  const selectedMcpSet = new Set(value.mcpAssetIds)
  const selectedSkillSet = new Set(value.skillAssetIds)
  const disabledRoleSet = new Set(value.disabledRoleMcps ?? [])

  const updateMcp = (ids: string[], account?: [string, string], restoreKey?: string) => {
    const entries = Object.entries(value.mcpAccountIds ?? {}).filter(([id]) => ids.includes(id))
    if (account) entries.push(account)
    const next = { ...value, mcpAssetIds: ids }
    const enabled = value.disabledRoleMcps?.filter(key => key !== restoreKey)
    onChange({
      ...next,
      mcpAccountIds: entries.length ? Object.fromEntries(entries) : undefined,
      disabledRoleMcps: enabled?.length ? enabled : undefined,
    })
  }
  const remove = (id: string) => updateMcp(value.mcpAssetIds.filter(x => x !== id))
  const attach = (item: LibraryMcpAsset, account?: string) => {
    const ids = value.mcpAssetIds.filter(id => mcpAssets.find(a => a.id === id)?.serverKey !== item.serverKey)
    updateMcp([...ids, item.id], account ? [item.id, account] : undefined)
  }
  const toggleSkillAsset = (skillId: string) => {
    if (selectedSkillSet.has(skillId)) {
      onChange({ ...value, skillAssetIds: value.skillAssetIds.filter(id => id !== skillId) })
    } else {
      onChange({ ...value, skillAssetIds: [...value.skillAssetIds, skillId] })
    }
  }

  const toggleRoleMcp = (mcpName: string) => {
    const next = new Set(disabledRoleSet)
    if (next.has(mcpName)) next.delete(mcpName)
    else next.add(mcpName)
    onChange({
      ...value,
      disabledRoleMcps: next.size > 0 ? [...next] : undefined,
    })
  }

  const matches = (...terms: (string | undefined)[]) => terms.join(' ').toLowerCase().includes(query.toLowerCase().trim())
  const selected = mcpAssets.filter(a => selectedMcpSet.has(a.id))
  const inheritedSkills = roleSkills.filter(skill => !skillAssets.some(a => selectedSkillSet.has(a.id) &&
    a.name.toLowerCase() === skill.name.toLowerCase()))

  function chip(id: string, name: string, drop?: () => void, expandedIcon: 'plug' | 'blocks' = 'plug') {
    return <span key={id} className={libCss.chip} data-role={!drop}>
      <Icon name={drop ? expandedIcon : 'lock'} />{name}
      {drop && <button type="button" disabled={disabled} aria-label={t('mcpRemove', { name })} onClick={drop}>
        <Icon name="close" />
      </button>}
    </span>
  }

  function row(kind: 'mcp' | 'skills') {
    const mcp = kind === 'mcp'
    const open = expanded === kind
    const inherited = mcp ? roleExternalMcps.filter(key => !disabledRoleSet.has(key) &&
      !selected.some(a => a.serverKey === key)) : inheritedSkills.map(a => a.name)
    const ids = mcp ? value.mcpAssetIds : value.skillAssetIds
    const title = t(mcp ? 'libMcpTab' : 'libSkillTab')
    const available = (mcp ? mcpAssets : skillAssets).filter(item =>
      matches(item.id, item.name, item.description, 'serverKey' in item ? item.serverKey : ''))
    return <div className={libCss.bind}>
      <div className={libCss.flex}>
        <strong>{title} <small>{ids.length + inherited.length}</small></strong>
        <div className={libCss.chips}>
          {inherited.map(key => chip('role:' + key, key))}
          {ids.map(id => {
            const item = (mcp ? mcpAssets : skillAssets).find(a => a.id === id)
            const account = item && 'serverKey' in item ? accountFor(item, value) : undefined
            const name = item ? item.name + (account && account.name !== item.name ? ' · ' + account.name : '') :
              library ? t('memberLibraryMissingAsset', { id }) : id
            return chip(id, name, () => mcp ? remove(id) : toggleSkillAsset(id), mcp ? 'plug' : 'blocks')
          })}
          {!inherited.length && !ids.length && <small>{t('libNoItems')}</small>}
        </div>
        <button type="button" aria-expanded={open} disabled={disabled} aria-label={t(open ? 'libFold' : 'libChoose') + ' ' + title}
          onClick={() => { setExpanded(open ? undefined : kind); setQuery('') }}>
          {t(open ? 'libFold' : 'libChoose')}<Icon name={open ? 'down' : 'right'} />
        </button>
      </div>
      {open && <div className={libCss.options}>
        <label className={libCss.search}><Icon name="search" />
          <input type="search" value={query} placeholder={t('libSearchPlaceholder')} aria-label={t('libSearchPlaceholder')}
            onKeyDown={e => { if (e.key === 'Enter') e.preventDefault() }} onChange={e => setQuery(e.target.value)} />
        </label>
        {(mcp ? roleExternalMcps.length : roleSkills.length) > 0 && <small>{t('memberLibrarySourceRole')}</small>}
        {mcp ? roleExternalMcps.filter(key => matches(key)).map(key => {
          const override = selected.find(a => a.serverKey === key)
          const off = disabledRoleSet.has(key)
          return <div className={libCss.option} key={key}>
            <Icon name="plug" />
            <span className={libCss.meta}><strong>{key}</strong>
              <small>{override ? t('libOverride', { name: override.name }) : role?.mcp.mcpServers[key]?.transport}</small>
            </span>
            {override ? <button type="button" disabled={disabled} onClick={() =>
              updateMcp(value.mcpAssetIds.filter(id => id !== override.id), undefined, key)}>{t('libRestore')}</button> :
              <input type="checkbox" role="switch" aria-label={key} checked={!off} disabled={disabled} onChange={() => toggleRoleMcp(key)} />}
          </div>
        }) : roleSkills.filter(a => matches(a.name, a.description)).map(a =>
          <div key={a.skillDir} className={libCss.option}><Icon name="blocks" /><span className={libCss.meta}>
            <strong>{a.name}</strong><small>{inheritedSkills.includes(a) ? a.description : t('libOverride', { name: a.name })}</small>
          </span><Icon name="lock" /></div>)}
        <small>{t('tabLibrary')} · {available.length}</small>
        {loadError && <div role="alert" className={ui.error}>{loadError}</div>}
        {!available.length && !loadError && <p className={ui.sub}>
          {t(!library && api.listLibraryAssets ? 'mgLoading' : query.trim() ? 'libNoMatches' : 'memberLibraryEmpty')}
        </p>}
        {available.map(item => {
          const service = 'serverKey' in item ? item : undefined
          const checked = ids.includes(item.id)
          const conflict = service && !checked && selected.find(a => a.serverKey === service.serverKey)
          const accounts = accountsFor(service)
          const status = service && mcpStatus?.servers[item.id]
          return <div className={libCss.option} key={item.id}>
            {service ? <McpLogo preset={presets.find(p => p.key === service.presetKey)} /> : <Icon name="blocks" />}
            <div className={libCss.meta}>
              <strong>{item.name}</strong>
              <small>{conflict ? t('memberLibraryConflictHint', { key: conflict.serverKey, other: conflict.name }) :
                service ? service.serverKey + ' · ' + service.config.transport : item.description}</small>
              {status && status.state !== 'ready' && <small className={libCss.badge} data-tone="warn">
                {status.state === 'needs-auth' ? t('mcpStatusNeedsAuth', { secret: status.missingSecret ?? 'Token' }) :
                  t(status.state === 'needs-cache' ? 'mcpPreinstall' : status.state === 'preparing' ? 'mcpStatusPreparing' :
                    status.state === 'missing-dependency' ? status.missingBrowser ? 'mcpStatusMissingBrowser' : 'mcpStatusMissingCmd' : 'mcpStatusError')}
              </small>}
            </div>
            {service && !!accounts.length && <select aria-label={t('libSelectAccount') + ' · ' + item.name}
              value={accountFor(service, value)?.id ?? ''} disabled={disabled} onChange={e => attach(service, e.target.value)}>
              <option value="" disabled>{t('libSelectAccount')}</option>
              {accounts.map(a => <option key={a.id} value={a.id} disabled={service.unavailableAccountIds?.includes(a.id)}>
                {a.name}{a.login && ' · ' + a.login}{service.unavailableAccountIds?.includes(a.id) ? ' · ' + t('libSecretNotConfiguredNoEnv') : ''}
              </option>)}
            </select>}
            {(checked || !accounts.length) && <button type="button" disabled={disabled} aria-pressed={checked}
              aria-label={t(checked ? 'libUnbind' : 'libChoose') + ' ' + item.name}
              onClick={() => service ? checked ? remove(item.id) : attach(service) : toggleSkillAsset(item.id)}>
              {t(checked ? 'libUnbind' : 'libChoose')}
            </button>}
          </div>
        })}
      </div>}
    </div>
  }

  return <section className={libCss.bindingBox}>
    <div className={libCss.bindHeading}><strong>{t('memberLibraryHeading')}</strong><small>{t('libOnlyMember')}</small></div>
    {row('mcp')}
    {row('skills')}
  </section>
}
