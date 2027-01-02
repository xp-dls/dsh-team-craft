import React, { useCallback, useEffect, useMemo, useState } from 'react'
import type {
  BuiltinSkillPresetKey,
  LibraryMcpAsset,
  LibrarySkillAsset,
  LibrarySnapshot,
  McpServerStatusEntry,
  McpStatusSnapshot,
  McpToolCatalogEntry,
  Member,
  TeamSnapshot,
} from '@magic-agents/dsh-team-craft/shared'

const SKILL_PRESETS: readonly {
  readonly key: BuiltinSkillPresetKey
  readonly id: string
  readonly name: string
  readonly repository: string
}[] = [
  {
    key: 'archify',
    id: 'archify',
    name: 'Archify',
    repository: 'https://github.com/tt-a1i/archify',
  },
] as const
import type { LibrarySubTab, TeamCraftClientApi } from '../types.js'
import { useI18n } from '../i18n.js'
import { Icon } from '../Management.js'
import { McpLogo, presets } from './McpPresets.js'
import { LibrarySkillEditor } from './LibraryEditors.js'
import { LibraryMcpEditor } from './LibraryMcpEditor.js'
import { accountFor, accountsFor, boundAccountId } from './library-accounts.js'
import { MemberAvatar, resolveMemberAvatarId } from '../MemberAvatar.js'
import { CLIENT_SKILL_MAX_INLINE_EDIT_BYTES, formatBytes } from './RoleSkillFiles.js'
import { ENTRY, SkillMenu, SkillText, SkillWorkspace, folderPaths } from './SkillWorkspace.js'
import ui from '../management.module.css'
import libCss from './library.module.css'
import styles from '../styles.module.css'

export interface LibraryPageProps {
  readonly snapshots: readonly TeamSnapshot[]
  readonly subTab: LibrarySubTab
  readonly api: TeamCraftClientApi
  readonly onSelectSubTab: (subTab: LibrarySubTab) => void
  readonly onRefreshAll: () => Promise<void>
}

interface LinkedMemberEntry {
  readonly teamName: string
  readonly member: Member
}

export function LibraryPage({
  snapshots,
  subTab,
  api,
  onSelectSubTab,
  onRefreshAll,
}: LibraryPageProps): React.ReactElement {
  const { t } = useI18n()
  const [library, setLibrary] = useState<LibrarySnapshot>({ mcpAssets: [], skillAssets: [] })
  const [mcpStatus, setMcpStatus] = useState<McpStatusSnapshot | undefined>(undefined)
  const [loading, setLoading] = useState(true)
  const [query, setQuery] = useState('')
  const [view, setView] = useState<{
    asset?: LibraryMcpAsset | LibrarySkillAsset
    preset?: typeof presets[number]
    skillPreset?: typeof SKILL_PRESETS[number]
    editing: boolean
  } | null>(null)
  const scroll = React.useRef<HTMLDivElement>(null)
  const [dirty, setDirty] = useState(false)
  const [discard, setDiscard] = useState<'list' | 'detail' | null>(null)
  const [confirmDelete, setConfirmDelete] = useState(false)
  const [deleting, setDeleting] = useState(false)
  const [preparingId, setPreparingId] = useState<string | null>(null)
  const [quickInstallingMcpKey, setQuickInstallingMcpKey] = useState<string | null>(null)
  const [installingSkillKey, setInstallingSkillKey] = useState<BuiltinSkillPresetKey | null>(null)
  const [toolCatalog, setToolCatalog] = useState<Record<string, McpToolCatalogEntry>>({})
  const [toolsLoadingId, setToolsLoadingId] = useState<string | null>(null)
  const autoInspectedRef = React.useRef<Set<string>>(new Set())
  const [error, setError] = useState('')

  useEffect(() => {
    setQuery('')
    setError('')
  }, [subTab])

  const loadLibrary = useCallback(async () => {
    if (!api.listLibraryAssets) {
      setLoading(false)
      return
    }
    try {
      const res = await api.listLibraryAssets({ includeStatus: true })
      setLibrary(res.library)
      setMcpStatus(res.mcpStatus)
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
    } finally {
      setLoading(false)
    }
  }, [api])

  useEffect(() => {
    void loadLibrary()
  }, [loadLibrary])

  const visibleMcps = useMemo(() => {
    const term = query.trim().toLowerCase()
    if (!term) return library.mcpAssets
    return library.mcpAssets.filter(asset =>
      [asset.id, asset.name, asset.serverKey, asset.description ?? ''].join(' ').toLowerCase().includes(term),
    )
  }, [library.mcpAssets, query])

  const visibleSkills = useMemo(() => {
    const term = query.trim().toLowerCase()
    if (!term) return library.skillAssets
    return library.skillAssets.filter(asset =>
      [asset.id, asset.name, asset.description].join(' ').toLowerCase().includes(term),
    )
  }, [library.skillAssets, query])
  const linkedMembersFor = useCallback(
    (kind: 'mcp' | 'skill', assetId: string): LinkedMemberEntry[] => {
      const hits: LinkedMemberEntry[] = []
      for (const snap of snapshots) {
        for (const member of snap.members) {
          if (member.state === 'archived') continue
          const list = kind === 'mcp' ? member.libraryBindings?.mcpAssetIds : member.libraryBindings?.skillAssetIds
          if (list?.includes(assetId)) {
            hits.push({ teamName: snap.team.name, member })
          }
        }
      }
      return hits
    },
    [snapshots],
  )

  const loadMcpTools = useCallback(async (assetId: string, forceRefresh = false) => {
    if (!api.inspectLibraryMcpTools) return
    setToolsLoadingId(assetId)
    try {
      const entry = await api.inspectLibraryMcpTools({ assetId, forceRefresh })
      setToolCatalog(prev => ({ ...prev, [assetId]: entry }))
    } catch (err) {
      setToolCatalog(prev => ({
        ...prev,
        [assetId]: {
          assetId,
          contentHash: '',
          tools: [],
          discoveredAt: new Date().toISOString(),
          error: err instanceof Error ? err.message : String(err),
        },
      }))
    } finally {
      setToolsLoadingId(curr => (curr === assetId ? null : curr))
    }
  }, [api])

  async function handlePrepareCache(assetId: string, forceUpdate: boolean) {
    if (!api.prepareMcpCache || preparingId) return
    setPreparingId(assetId)
    setError('')
    try {
      const nextStatus = await api.prepareMcpCache({ libraryAssetId: assetId, forceUpdate })
      setMcpStatus(nextStatus)
      if (nextStatus.servers[assetId]?.state === 'ready' && api.inspectLibraryMcpTools) {
        void loadMcpTools(assetId, forceUpdate)
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
    } finally {
      setPreparingId(null)
    }
  }

  async function handleQuickInstallMcpPreset(preset: typeof presets[number]) {
    if (preset.key === 'github') {
      navigate({ preset, editing: true })
      return
    }
    if (!api.saveLibraryMcpAsset || quickInstallingMcpKey) return
    setQuickInstallingMcpKey(preset.key)
    setError('')
    try {
      const taken = new Set(library.mcpAssets.map(a => a.id.toLowerCase()))
      let id: string = preset.key
      if (taken.has(id)) {
        let n = 2
        while (taken.has(`${preset.key}-${n}`)) n += 1
        id = `${preset.key}-${n}`
      }
      const saved = await api.saveLibraryMcpAsset({
        id,
        name: preset.name,
        description: t(preset.description),
        presetKey: preset.key,
        serverKey: preset.key,
        config: preset.config,
        mode: 'create',
      })
      afterSave(saved)
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
    } finally {
      setQuickInstallingMcpKey(null)
    }
  }

  async function handleInstallSkillPreset(presetKey: BuiltinSkillPresetKey, forceUpdate: boolean) {
    if (!api.installLibrarySkillPreset || installingSkillKey) return
    setInstallingSkillKey(presetKey)
    setError('')
    try {
      const saved = await api.installLibrarySkillPreset({ presetKey, forceUpdate })
      navigate({ asset: saved, editing: false })
      void loadLibrary()
      void onRefreshAll().catch(err => setError(String(err)))
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
    } finally {
      setInstallingSkillKey(null)
    }
  }
  const isMcp = subTab === 'mcp'
  const rawAsset = view?.asset
  const asset = rawAsset
    ? ('serverKey' in rawAsset
        ? library.mcpAssets.find(a => a.id === rawAsset.id)
        : library.skillAssets.find(a => a.id === rawAsset.id)) ?? rawAsset
    : undefined
  const mcp = asset && 'serverKey' in asset ? asset : undefined
  const skill = asset && 'files' in asset ? asset : undefined
  const linked = asset ? linkedMembersFor(mcp ? 'mcp' : 'skill', asset.id) : []
  const accounts = accountsFor(mcp)
  const st = mcp ? mcpStatus?.servers[mcp.id] : undefined
  const cached = st?.source === 'global' || st?.source === 'npx-cache' || st?.source === 'managed-cache'
  const toolsEntry = mcp ? toolCatalog[mcp.id] : undefined

  useEffect(() => {
    if (!mcp || view?.editing || !api.inspectLibraryMcpTools) return
    if (preparingId === mcp.id || toolsLoadingId === mcp.id) return
    if (st?.state !== 'ready') return
    const key = `${mcp.id}:${mcp.contentHash}:${st.version ?? ''}`
    if (autoInspectedRef.current.has(key)) return
    autoInspectedRef.current.add(key)
    void loadMcpTools(mcp.id, false)
  }, [mcp, view?.editing, st?.state, st?.version, preparingId, toolsLoadingId, api.inspectLibraryMcpTools, loadMcpTools])

  useEffect(() => {
    if (!confirmDelete || deleting) return
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setConfirmDelete(false)
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [confirmDelete, deleting])

  function navigate(next: typeof view) {
    setView(next)
    setDirty(false)
    setDiscard(null)
    setConfirmDelete(false)
    setError('')
  }

  function back(destination: 'list' | 'detail', force = false) {
    if (!force && dirty) {
      if (scroll.current) scroll.current.scrollTop = 0
      return setDiscard(destination)
    }
    navigate(destination === 'detail' && asset ? { asset, editing: false } : null)
  }

  function afterSave(saved: LibraryMcpAsset | LibrarySkillAsset) {
    const wasCreating = !view?.asset
    const prevHash = rawAsset?.contentHash
    navigate({ asset: saved, editing: false })
    void loadLibrary()
    void onRefreshAll().catch(err => setError(String(err)))
    if ('serverKey' in saved) {
      if (saved.config.transport === 'stdio' && api.prepareMcpCache && (wasCreating || saved.contentHash !== prevHash)) {
        void handlePrepareCache(saved.id, false)
      } else if (api.inspectLibraryMcpTools && (wasCreating || saved.contentHash !== prevHash)) {
        void loadMcpTools(saved.id, true)
      }
    }
  }

  async function remove() {
    if (!asset || linked.length || deleting) return
    setDeleting(true)
    try {
      if (mcp) await api.deleteLibraryMcpAsset?.({ assetId: asset.id })
      else await api.deleteLibrarySkillAsset?.({ assetId: asset.id })
      navigate(null)
      await loadLibrary()
      await onRefreshAll()
    } catch (err) {
      setError(String(err))
    } finally {
      setDeleting(false)
    }
  }
  function renderMcpStatusBadge(st: McpServerStatusEntry | undefined, assetId: string) {
    if (!st) return null
    const isPrep = preparingId === assetId || st.state === 'preparing'
    const ver = st.version ? `v${st.version}` : ''
    let tone: 'ok' | 'warn' | 'info' | 'err' = 'ok'
    let label = t('mcpStatusReady')
    if (isPrep) {
      tone = 'info'
      label = t('mcpStatusPreparing')
    } else if (st.state === 'ready') {
      tone = 'ok'
      if (st.source === 'global') label = t('mcpStatusGlobal', { version: ver }).trim()
      else if (st.source === 'npx-cache') label = t('mcpStatusNpxCache', { version: ver }).trim()
      else if (st.source === 'managed-cache') label = t('mcpStatusManagedCache', { version: ver }).trim()
      else label = t('mcpStatusReady')
    } else if (st.state === 'needs-cache') {
      tone = 'warn'
      label = t('mcpStatusNeedsCache')
    } else if (st.state === 'needs-auth') {
      tone = 'warn'
      label = t('mcpStatusNeedsAuth', { secret: st.missingSecret ?? 'Token' })
    } else if (st.state === 'missing-dependency') {
      tone = 'warn'
      label = st.missingBrowser ? t('mcpStatusMissingBrowser') : t('mcpStatusMissingCmd')
    } else {
      tone = 'err'
      label = t('mcpStatusError')
    }
    return <span className={libCss.badge} data-tone={tone}>{label}</span>
  }
  function newMcp() {
    onSelectSubTab('mcp')
    navigate({ editing: true })
  }

  function newSkill() {
    onSelectSubTab('skills')
    navigate({ editing: true })
  }

  function catalog() {
    const q = query.trim().toLowerCase()
    const uninstalledMcps = presets.filter(preset =>
      !library.mcpAssets.some(a => a.presetKey === preset.key) &&
      [preset.name, preset.key, t(preset.description)].join(' ').toLowerCase().includes(q),
    )
    const uninstalledSkills = SKILL_PRESETS.filter(preset =>
      !library.skillAssets.some(a => a.id === preset.id || a.installSource?.presetKey === preset.key) &&
      [preset.name, preset.id, preset.repository, t('libSkillPresetArchifyDesc')].join(' ').toLowerCase().includes(q),
    )
    const rows = isMcp ? visibleMcps : visibleSkills
    const hasUninstalled = isMcp ? uninstalledMcps.length > 0 : uninstalledSkills.length > 0
    const searchPlaceholder = t(isMcp ? 'libSearchMcpPlaceholder' : 'libSearchSkillPlaceholder')
    return <>
      <div className={libCss.head}>
        <h1>{t('tabLibrary')}</h1>
        <div className={libCss.tools}>
          <SkillMenu label={t('libAdd')} trigger={<>{t('libAdd')}<Icon name="down" /></>} alignEnd>
            <button type="button" onClick={newMcp}><Icon name="plug" />{t('libCustom')}</button>
            <button type="button" onClick={newSkill}><Icon name="blocks" />{t('libNewSkillBtn')}</button>
          </SkillMenu>
        </div>
      </div>
      <div className={libCss.tabBar}>
        <nav className={libCss.tabs} aria-label={t('libHeading')}>
          {(['mcp','skills'] as const).map(tab => {
            const label = t(tab === 'mcp' ? 'libMcpTab' : 'libSkillTab')
            const count = tab === 'mcp' ? library.mcpAssets.length : library.skillAssets.length
            return <button type="button" key={tab} aria-pressed={tab === subTab} aria-label={label + ' (' + count + ')'}
              onClick={() => onSelectSubTab(tab)}>{label}</button>
          })}
        </nav>
        <label className={libCss.search}>
          <Icon name="search" />
          <input
            type="search"
            aria-label={searchPlaceholder}
            placeholder={searchPlaceholder}
            value={query}
            onChange={e => setQuery(e.target.value)}
          />
        </label>
      </div>
      <div className={libCss.notice} role="note">
        <Icon name="info" />
        <span>{t(isMcp ? 'libMcpNotice' : 'libSkillNotice')}</span>
      </div>
      {loading ? <p className={ui.sub} style={{ marginTop: 16 }}>{t('mgLoading')}</p> :
        !rows.length && !hasUninstalled ? <p className={ui.sub} style={{ marginTop: 16 }}>{t(q ? 'libNoMatches' : 'libEmpty')}</p> :
        <div className={`${libCss.grid} ${libCss.catalogGrid}`}>
          {rows.map(item => {
            const count = linkedMembersFor(isMcp ? 'mcp' : 'skill', item.id).length
            const num = 'serverKey' in item ? accountsFor(item).length : 0
            return <button key={item.id} type="button" className={libCss.entry} onClick={() => navigate({ asset: item, editing: false })}>
              <AssetIcon asset={item} />
              <span className={libCss.meta}><strong>{item.name}</strong>
                {'files' in item && item.description && <small>{item.description}</small>}
                <small>{'files' in item ? t('skillCount', { count: item.files.length + 1 }) :
                  num ? t('libAccountCount', { count: num }) : t('libNoAccount')} · {t('libBoundMembers', { count })}</small>
                {'serverKey' in item && mcpStatus?.servers[item.id]?.state !== 'ready' && renderMcpStatusBadge(mcpStatus?.servers[item.id], item.id)}
                {'files' in item && item.installSource?.version && (
                  <span className={libCss.badge} data-tone="ok">v{item.installSource.version}</span>
                )}
              </span>
              <Icon name="right" />
            </button>
          })}
          {isMcp && uninstalledMcps.map(preset => {
            const busy = quickInstallingMcpKey === preset.key
            return <div key={`preset:${preset.key}`} className={`${libCss.entry} ${libCss.presetCard}`}
              onClick={() => navigate({ preset, editing: true })}>
              <McpLogo preset={preset} />
              <span className={libCss.meta}>
                <strong>{preset.name}</strong>
                <small>{t(preset.description)}</small>
                <span className={libCss.badge} data-tone={busy ? 'info' : undefined}>
                  {busy ? t('mcpStatusPreparing') : t('libFeatured')}
                </span>
              </span>
              <button
                type="button"
                className={libCss.presetAction}
                disabled={loading || Boolean(quickInstallingMcpKey) || (preset.key !== 'github' && !api.saveLibraryMcpAsset)}
                aria-label={t('libAdd') + ' ' + preset.name}
                title={t('libAdd') + ' ' + preset.name}
                onClick={e => { e.stopPropagation(); void handleQuickInstallMcpPreset(preset) }}
              >
                <Icon name="plus" />
              </button>
            </div>
          })}
          {!isMcp && uninstalledSkills.map(preset => {
            const busy = installingSkillKey === preset.key
            return <div key={`skill-preset:${preset.key}`} className={`${libCss.entry} ${libCss.presetCard}`}
              onClick={() => navigate({ skillPreset: preset, editing: false })}>
              <span className={libCss.skillIcon}><Icon name="layers" /></span>
              <span className={libCss.meta}>
                <strong>{preset.name}</strong>
                <small>{t('libSkillPresetArchifyDesc')}</small>
                <span className={libCss.badge} data-tone={busy ? 'info' : undefined}>
                  {busy ? t('libSkillInstalling') : t('libSkillInstallNpx')}
                </span>
              </span>
              <button
                type="button"
                className={libCss.presetAction}
                disabled={loading || Boolean(installingSkillKey) || !api.installLibrarySkillPreset}
                aria-label={`${t('libSkillInstallNpx')} ${preset.name}`}
                title={`${t('libSkillInstallNpx')} ${preset.name}`}
                onClick={e => { e.stopPropagation(); void handleInstallSkillPreset(preset.key, false) }}
              >
                <Icon name="plus" />
              </button>
            </div>
          })}
        </div>}
    </>
  }

  function skillPresetDetail(preset: typeof SKILL_PRESETS[number]) {
    const busy = installingSkillKey === preset.key
    return <>
      <div className={libCss.head}>
        <div className={libCss.hero}>
          <span className={libCss.skillIcon}><Icon name="layers" /></span>
          <div className={libCss.meta}>
            <h2>{preset.name}</h2>
            <small>{t('libSkillPresetArchifyDesc')}</small>
            <span className={libCss.badge} data-tone={busy ? 'info' : undefined}>
              {busy ? t('libSkillInstalling') : 'npx skills'}
            </span>
          </div>
        </div>
        <div className={ui.actions}>
          <button
            type="button"
            className={libCss.primary}
            disabled={Boolean(installingSkillKey) || !api.installLibrarySkillPreset}
            onClick={() => void handleInstallSkillPreset(preset.key, false)}
          >
            <Icon name="plus" />
            {t(busy ? 'libSkillInstalling' : 'libSkillInstallNpx')}
          </button>
        </div>
      </div>
      <div className={libCss.groupTitle}><h3>{t('libConnection')}</h3></div>
      <p className={ui.sub}>{preset.repository}</p>
      <pre>{`npx -y skills@latest add https://archify.si --skill ${preset.id}`}</pre>
    </>
  }

  function detail(item: LibraryMcpAsset | LibrarySkillAsset) {
    const skillUpdatePresetKey: BuiltinSkillPresetKey | undefined = skill
      ? skill.installSource?.presetKey ?? SKILL_PRESETS.find(p => p.id === skill.id)?.key
      : undefined
    const membersSection = <>
      <div className={libCss.groupTitle}>
        <h3>{t('libMembers')} {linked.length}</h3>
      </div>
      {!linked.length && <p className={ui.sub}>{t('libNoMembers')}</p>}
      {linked.map(({ member, teamName }, i) => <div className={libCss.accountRow} key={member.id}>
        <MemberAvatar avatarId={resolveMemberAvatarId(member, i)} runtime={member.runtime} size={38} />
        <div className={libCss.meta}><strong>{member.displayName || member.handle}</strong><small>@{member.handle} · {teamName}</small></div>
        {mcp && <span className={ui.sub}>{accountFor(mcp, member.libraryBindings)?.name}</span>}
      </div>)}
    </>
    return <>
      <div className={libCss.head}>
        <div className={libCss.hero}><AssetIcon asset={item} />
          <div className={libCss.meta}>
            <h2>{item.name}</h2>
            <small>{item.description || item.id}</small>
            {skill?.installSource && (
              <span className={libCss.badge} data-tone="info">
                npx skills{skill.installSource.version ? ` · v${skill.installSource.version}` : ''}
              </span>
            )}
          </div>
        </div>
        <div className={ui.actions}>
          {mcp && st?.canPrepare && api.prepareMcpCache && <button type="button" disabled={!!preparingId}
            onClick={() => void handlePrepareCache(mcp.id, cached)}>
            {t(preparingId ? 'mcpStatusPreparing' : cached ? 'mcpUpdateCache' : 'mcpPreinstall')}
          </button>}
          {skill && skillUpdatePresetKey && api.installLibrarySkillPreset && (
            <button
              type="button"
              disabled={Boolean(installingSkillKey)}
              onClick={() => void handleInstallSkillPreset(skillUpdatePresetKey, true)}
            >
              <Icon name="refresh" />
              {t(installingSkillKey === skillUpdatePresetKey ? 'libSkillUpdating' : 'libSkillUpdateNpx')}
            </button>
          )}
          <button type="button" className={libCss.primary} onClick={() => navigate({ asset: item, editing: true })}>
            <Icon name="pencil" />{t('rolesEditBtn')}
          </button>
          <SkillMenu label={t('tasksMoreActions')} trigger={<Icon name="more" />} alignEnd>
            <button
              type="button"
              className={libCss.danger}
              disabled={!!linked.length}
              title={linked.length ? t('libDeleteInUseHint') : undefined}
              onClick={() => setConfirmDelete(true)}
            >
              <Icon name="trash" />{t('rolesDeleteBtn')}
            </button>
          </SkillMenu>
        </div>
      </div>
      {mcp && <>
        {accounts.length > 0 && <>
          <div className={libCss.groupTitle}><h3>{t('libAccounts')} {accounts.length}</h3></div>
          {accounts.map(a => <div className={libCss.accountRow} key={a.id}>
            <Icon name="lock" />
            <div className={libCss.meta}><strong>{a.name}</strong>
              {a.slots.map(slot => <small key={slot.secretId}>{a.login && a.login + ' · '}
                {mcp.unavailableAccountIds?.includes(a.id) ? t('libSecretNotConfiguredNoEnv') :
                  slot.configured ? t('libSecretConfigured', { hint: slot.maskedHint ?? '••••' }) :
                  slot.fallbackEnvVar ? t('libSecretNotConfigured', { env: slot.fallbackEnvVar }) : t('libSecretNotConfiguredNoEnv')}
              </small>)}
            </div>
            <span className={ui.sub}>{t('libBoundMembers', { count: linked.filter(r => boundAccountId(r.member.libraryBindings, mcp.id) === a.id).length })}</span>
          </div>)}
        </>}
        {membersSection}
        <div className={libCss.groupTitle}>
          <h3>{t('libToolsHeading')} {toolsEntry?.tools.length || ''}</h3>
          {api.inspectLibraryMcpTools && st?.state === 'ready' && (
            <button
              type="button"
              disabled={toolsLoadingId === mcp.id || preparingId === mcp.id}
              onClick={() => void loadMcpTools(mcp.id, true)}
            >
              <Icon name="refresh" />{t('libToolsRefresh')}
            </button>
          )}
        </div>
        {preparingId === mcp.id || st?.state === 'preparing' ? (
          <p className={ui.sub}>{t('mcpStatusPreparing')}</p>
        ) : toolsLoadingId === mcp.id ? (
          <p className={ui.sub}>{t('libToolsLoading')}</p>
        ) : st?.state === 'needs-cache' || toolsEntry?.error === 'not-installed' ? (
          <p className={ui.sub}>{t('libToolsNotInstalled')}</p>
        ) : st?.state === 'needs-auth' || toolsEntry?.error === 'needs-auth' ? (
          <p className={ui.sub}>{t('libToolsNeedsAuth')}</p>
        ) : toolsEntry?.error ? (
          <p className={ui.error}>{t('libToolsFailed', { error: toolsEntry.error })}</p>
        ) : toolsEntry && toolsEntry.tools.length > 0 ? (
          <div className={libCss.toolList}>
            {toolsEntry.tools.map(tool => (
              <div key={tool.name} className={libCss.toolItem}>
                <code className={libCss.toolName}>{tool.name}</code>
                <small className={libCss.toolDesc}>{tool.description || t('libToolsNoDesc')}</small>
              </div>
            ))}
          </div>
        ) : toolsEntry ? (
          <p className={ui.sub}>{t('libToolsEmpty')}</p>
        ) : (
          <p className={ui.sub}>{t(st?.state === 'ready' ? 'libToolsLoading' : 'libToolsNotInstalled')}</p>
        )}
        <div className={libCss.groupTitle}><h3>{t('libConnection')}</h3>{renderMcpStatusBadge(st, mcp.id)}</div>
        <p className={ui.sub}>{mcp.serverKey} · {mcp.config.transport} · {mcp.config.url || mcp.config.command}</p>
        <details><summary>mcp.json</summary><pre>{JSON.stringify(mcp.config, null, 2)}</pre></details>
      </>}
      {skill && <>
        <SkillPreview skill={skill} api={api} />
        {membersSection}
      </>}
      {confirmDelete && (
        <div
          className={libCss.modalBackdrop}
          role="presentation"
          onClick={() => { if (!deleting) setConfirmDelete(false) }}
        >
          <div
            className={libCss.modalCard}
            role="dialog"
            aria-modal="true"
            aria-labelledby="tc-lib-del-title"
            onClick={e => e.stopPropagation()}
          >
            <h3 id="tc-lib-del-title">{t('rolesDeleteBtn')}</h3>
            <p>{t(mcp ? 'libDeleteMcpConfirm' : 'libDeleteSkillConfirm', { name: item.name })}</p>
            <div className={libCss.modalActions}>
              <button type="button" onClick={() => setConfirmDelete(false)} disabled={deleting}>{t('cancel')}</button>
              <button type="button" className={libCss.dangerSolid} onClick={() => void remove()} disabled={deleting}>
                {t('rolesDeleteBtn')}
              </button>
            </div>
          </div>
        </div>
      )}
    </>
  }

  const editorProps = { api, onClose: () => back('detail'), onSaved: afterSave, onDirty: () => setDirty(true) }
  return <div className={styles.shell + ' ' + ui.management}>
    <div ref={scroll} className={libCss.scroll} key={view?.editing ? 'editor' : asset || view?.skillPreset ? 'detail' : 'list'}>
      <div className={libCss.page}>
        {view && <nav className={libCss.trail}>
          <button type="button" aria-label={t('sidebarBackToDsh') + ' · ' + t('tabLibrary')} onClick={() => back('list')}><Icon name="back" />{t('tabLibrary')}</button>
          <Icon name="right" />{t(isMcp ? 'libMcpTab' : 'libSkillTab')}<Icon name="right" />
          {view.editing ? t(asset ? 'rolesEditBtn' : isMcp ? 'libNewMcpBtn' : 'libNewSkillBtn') : (asset?.name ?? view.skillPreset?.name)}
        </nav>}
        {discard && <div className={libCss.prompt}>
          {t('libChanges')}
          <button type="button" onClick={() => setDiscard(null)}>{t('cancel')}</button>
          <button type="button" className={libCss.danger} onClick={() => back(discard, true)}>{t('libDiscard')}</button>
        </div>}
        {error && <div role="alert" className={ui.error}>{error}</div>}
        {!view ? catalog() : view.editing ? isMcp ?
          <LibraryMcpEditor {...editorProps} asset={mcp} existingIds={library.mcpAssets.map(a => a.id)}
            linked={linked.map(row => row.member)}
            preset={view.preset ?? presets.find(p => p.key === mcp?.presetKey)} /> :
          <LibrarySkillEditor {...editorProps} asset={skill} existingIds={library.skillAssets.map(a => a.id)} /> :
          asset ? detail(asset) : view.skillPreset && skillPresetDetail(view.skillPreset)}
      </div>
    </div>
  </div>
}

function AssetIcon({ asset }: { asset: LibrarySkillAsset | LibraryMcpAsset }) {
  return 'files' in asset ? <span className={libCss.skillIcon}><Icon name="blocks" /></span> :
    <McpLogo preset={presets.find(p => p.key === asset.presetKey)} />
}

function SkillPreview({ skill, api }: { skill: LibrarySkillAsset; api: TeamCraftClientApi }) {
  const { t } = useI18n()
  const paths = skill.files.map(f => f.relativePath)
  const [active, setActive] = useState(ENTRY)
  const [text, setText] = useState<string>()
  const [error, setError] = useState('')
  const file = skill.files.find(f => f.relativePath === active)
  const binary = file && (!file.isText || file.sizeBytes > CLIENT_SKILL_MAX_INLINE_EDIT_BYTES)
  useEffect(() => {
    if (active === ENTRY || binary || !api.readLibrarySkillFile) return
    let stale = false
    void api.readLibrarySkillFile({ assetId: skill.id, relativePath: active })
      .then(result => { if (!stale) setText(result.content) })
      .catch(err => { if (!stale) setError(String(err)) })
    return () => { stale = true }
  }, [api, active, skill.id, binary])
  return <>
    <p className={ui.sub}>{skill.id} · {t('skillCount', { count: paths.length + 1 })} · hash {skill.contentHash}</p>
    <div className={libCss.preview}>
      <SkillWorkspace active={active} paths={paths} skillName={skill.id} folders={folderPaths(paths)} modified={new Set()}
        onSelect={path => { if (path !== active) { setText(undefined); setError(''); setActive(path) } }}>
        {binary ? <p className={ui.sub}>{t('skillBinaryFileHint', { size: formatBytes(file.sizeBytes) })}</p> :
          active === ENTRY || text !== undefined ? <SkillText path={active} modified={false} text={active === ENTRY ? skill.content : text!} /> :
            <p className={ui.sub}>{error || t(api.readLibrarySkillFile ? 'mgLoading' : 'skillReadError')}</p>}
      </SkillWorkspace>
    </div>
  </>
}
