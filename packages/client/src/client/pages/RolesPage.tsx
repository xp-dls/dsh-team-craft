import React, { useEffect, useState } from 'react'
import type { LoadedRolePack, MaterializationPreview, TeamSnapshot } from '@magic-agents/dsh-team-craft/shared'
import type { TeamCraftClientApi } from '../types.js'
import { formatRuntime, formatScope, useI18n } from '../i18n.js'
import { Directory, Icon, useDirectoryFilter } from '../Management.js'
import { RoleEditor, localSkills, type EditRequest } from './RoleEditor.js'
import ui from '../management.module.css'

export interface RolesPageProps {
  readonly tabs: React.ReactNode
  readonly snapshot: TeamSnapshot
  readonly api: TeamCraftClientApi
  readonly onRefresh: () => Promise<void>
  readonly onDrawerOpenChange?: (open: boolean) => void
}

const keyOf = (role: LoadedRolePack) => role.scope + ':' + role.id

// Keep the same accent for a role across sorting, filtering and the detail pane.
const tones = ['blue', 'teal', 'violet', 'amber', 'rose'] as const

function Letter({ role }: { role: LoadedRolePack }) {
  const symbol = (role.config.triadTrack || role.config.name || role.id).slice(0, 1).toUpperCase()
  let hash = 0
  for (const ch of role.id) hash = (hash * 31 + ch.charCodeAt(0)) >>> 0
  return <span className={ui.letter} data-tone={tones[hash % tones.length]} aria-hidden="true">{symbol}</span>
}

export function RolesPage({ tabs, snapshot, api, onRefresh, onDrawerOpenChange }: RolesPageProps) {
  const { t } = useI18n()
  const [selected, setSelected] = useState('')
  const [section, setSection] = useState<'overview' | 'charter' | 'preview'>('overview')
  const [edit, setEdit] = useState<EditRequest | null>(null)
  const [confirm, setConfirm] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [status, setStatus] = useState('')
  const teamId = snapshot.team.id

  useEffect(() => {
    onDrawerOpenChange?.(edit !== null)
    return () => onDrawerOpenChange?.(false)
  }, [edit, onDrawerOpenChange])

  const counts = new Map<string, number>()
  for (const member of snapshot.members) {
    if (member.state === 'archived') continue
    const key = member.roleScope + ':' + member.roleId
    counts.set(key, (counts.get(key) ?? 0) + 1)
  }
  const count = (r: LoadedRolePack) => counts.get(keyOf(r)) ?? 0
  const group = (r: LoadedRolePack) => r.archived ? t('rolesArchivedBadge') :
    r.scope === 'project' ? t('mgLocal') : r.config.triadTrack ? t('mgTriad') : t('mgGlobal')
  const roleGroup = (r: LoadedRolePack) => (r.archived ? 'archived' : r.scope) as 'archived' | 'project' | 'global'
  const roleSearch = (r: LoadedRolePack) =>
    [r.id, r.config.name, r.config.description, group(r), ...r.skills.map(s => s.name)].join(' ')
  const dirState = useDirectoryFilter(snapshot.roles, roleGroup, roleSearch)
  const role = dirState.visibleItems.find(r => keyOf(r) === selected) ?? dirState.visibleItems[0]
  const linked = role ? count(role) : 0

  function select(key: string) {
    setSelected(key)
    setConfirm('')
    setStatus('')
    setError('')
  }

  async function action(r: LoadedRolePack, remove: boolean) {
    if (busy) return
    setBusy(true)
    setError('')
    setStatus('')
    const ref = { teamId, roleId: r.id, scope: r.scope }
    try {
      if (remove) await api.deleteRolePack(ref)
      else await api.setRoleArchived({ ...ref, archived: !r.archived })
      setConfirm('')
      setStatus(t(remove ? 'rolesDeletedMsg' : r.archived ? 'rolesRestoredMsg' : 'rolesArchivedMsg', { id: r.id }))
      await onRefresh()
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
    } finally {
      setBusy(false)
    }
  }

  const onSaved = (r: LoadedRolePack) => {
    if (!edit?.role) dirState.reset()
    setEdit(null)
    select(keyOf(r))
    setSection('overview')
    setStatus(t('rolesSavedMsg', { id: r.id, scope: formatScope(t, r.scope), hash: r.packHash }))
    void onRefresh().catch(err => setError(String(err)))
  }

  return (
    <>
      <div className={ui.toolbar}>
        {tabs}
        <button type="button" className={ui.primary} disabled={!!edit} onClick={() => setEdit({})}>+ {t('rolesCreateHeading')}</button>
      </div>
      <div className={ui.split} role="group" aria-label={t('tabRoles')}>
        <Directory items={snapshot.roles} heading={group} state={dirState}
          group={roleGroup}
          search={roleSearch}
          renderRow={r => (
            <button type="button" key={keyOf(r)} className={ui.pick} aria-pressed={role === r}
              aria-label={r.config.name + ' (' + r.id + ')'} onClick={() => select(keyOf(r))}>
              <Letter role={r} />
              <span className={ui.info}>
                <span className={ui.between}>
                  <strong className={ui.ellipsis}>{r.config.name}</strong>
                  <span>{formatScope(t, r.scope)} · {formatRuntime(t, r.config.runtime.default)}</span>
                </span>
                <span className={ui.facts}>
                  <span className={ui.ellipsis}>{r.id}</span>
                  {count(r) > 0 && <span>{t('rolesAssociatedMembers', { count: count(r) })}</span>}
                  <span>{t('rolesMetaSummary', { skills: localSkills(r).length, mcp: r.config.capabilities.mcp.length })}</span>
                </span>
                <span className={ui.ellipsis} title={r.config.description}>{r.config.description}</span>
              </span>
            </button>
          )}
        />
        <aside key={role && keyOf(role)} className={ui.detail}>
          {status && <p role="status" className={ui.success}>{status}</p>}
          {error && <p role="alert" className={ui.error}>{error}</p>}
          {!role ? <p className={ui.empty}>{t('rolesNoMatches')}</p> : <>
            <div className={ui.hero}>
              <div className={ui.identity}>
                <Letter role={role} />
                <div>
                  <div className={ui.wrap}>
                    <h2>{role.config.name}</h2>
                    <span className={ui.tag}>{formatScope(t, role.scope)}{role.archived && ' · ' + t('rolesArchivedBadge')}</span>
                  </div>
                  <code className={ui.sub}>{role.id} · hash {role.packHash.slice(0, 9)}</code>
                </div>
              </div>
              <div className={ui.actions}>
                <button type="button" className={ui.accent} disabled={busy} onClick={() => setEdit({ role })}>
                  <Icon name="pencil" />{t('mgEditRole')}
                </button>
                <button type="button" disabled={busy || (!!linked && !role.archived)}
                  title={linked && !role.archived ? t('rolesInUseHint') : undefined}
                  onClick={() => void action(role, false)}>{t(role.archived ? 'rolesRestoreBtn' : 'rolesArchiveBtn')}</button>
                <button type="button" className={ui.danger} disabled={busy || !!linked}
                  title={linked ? t('rolesInUseHint') : undefined}
                  onClick={() => setConfirm(keyOf(role))}>{t('rolesDeleteBtn')}</button>
              </div>
            </div>
            <p>{role.config.description}</p>
            {!!linked && <p className={ui.sub}>{t('rolesAssociatedMembers', { count: linked })} · {t('rolesInUseHint')}</p>}
            {confirm === keyOf(role) && <div className={ui.warning}>
              {role.config.name}
              <button type="button" className={ui.danger} disabled={busy || !!linked}
                onClick={() => void action(role, true)}>{t('rolesConfirmDeleteBtn')}</button>
              <button type="button" disabled={busy} onClick={() => setConfirm('')}>{t('cancel')}</button>
            </div>}
            <div className={ui.tabs}>
              {(['overview', 'charter', 'preview'] as const).map(key => (
                <button type="button" key={key} aria-pressed={section === key} onClick={() => setSection(key)}>
                  {t(key === 'overview' ? 'mgOverview' : key === 'charter' ? 'mgCharter' : 'mgPreview')}
                </button>
              ))}
            </div>
            {section === 'overview' && <Overview role={role} linked={linked} open={setEdit} />}
            {section === 'charter' && <pre>{role.charterContent}</pre>}
            {section === 'preview' && <Preview key={role.packHash} role={role} api={api} teamId={teamId} />}
          </>}
        </aside>
        {edit && <RoleEditor request={edit} api={api} teamId={teamId} onSaved={onSaved} onClose={() => setEdit(null)} />}
      </div>
    </>
  )
}

function Overview({ role, linked, open }: { role: LoadedRolePack; linked: number; open: (req: EditRequest) => void }) {
  const { t } = useI18n()
  const files = localSkills(role)
  const { runtime, skills, capabilities, workspace, budget } = role.config
  return <>
    <section className={ui.section} data-tone="violet">
      <div className={ui.between}>
        <h3><Icon name="blocks" />{t('mgSkills')} · {files.length}</h3>
        <button type="button" className={ui.accent} onClick={() => open({ role, tab: 'skills', skill: 'add' })}>+ {t('mgNewSkill')}</button>
      </div>
      <div className={ui.wrap}>
        {!files.length && <span className={ui.sub}>{t('mgNoSkills')}</span>}
        {files.map((file, i) => (
          <button type="button" key={file.skillDir} title={file.description}
            onClick={() => open({ role, tab: 'skills', skill: i })}>{file.name}</button>
        ))}
        <span className={ui.tag}>{t(skills.inheritWorkspaceSkills ? 'mgInherit' : 'mgIndependent')}</span>
      </div>
    </section>
    <section className={ui.section} data-tone="teal">
      <div className={ui.between}>
        <h3><Icon name="plug" />{t('mgMcp')} · {capabilities.mcp.length}</h3>
        <button type="button" className={ui.accent} onClick={() => open({ role, tab: 'mcp', server: '' })}>+ {t('mgAddMcp')}</button>
      </div>
      <div className={ui.wrap}>
        {capabilities.mcp.includes('team') && <span className={ui.tag}>team · {t('mgBuiltIn')}</span>}
        {Object.entries(role.mcp.mcpServers).map(([key, entry]) => (
          <button type="button" key={key} onClick={() => open({ role, tab: 'mcp', server: key })}>
            {key} · {entry.transport}{!capabilities.mcp.includes(key) && ' · ' + t('mgOff')}
          </button>
        ))}
        <button type="button" onClick={() => open({ role, tab: 'mcp' })}>mcp.json</button>
      </div>
    </section>
    <dl className={ui.props}>
      <dt>{t('mgRuntime')}</dt><dd>{formatRuntime(t, runtime.default)}</dd>
      <dt>{t('mgAllowed')}</dt><dd className={ui.wrap}>{runtime.allowed.map(kind => (
        <span key={kind} className={ui.tag} data-default={kind === runtime.default}>{formatRuntime(t, kind)}</span>
      ))}</dd>
      <dt>{t('mgAccess')}</dt><dd>{capabilities.fs} · {capabilities.shell} · {t(capabilities.network ? 'mgEnabled' : 'mgOff')}</dd>
      <dt>{t('mgWorkspace')}</dt><dd>{workspace.mode} · {workspace.branchPrefix} · {workspace.cleanup}</dd>
      <dt>{t('mgBudget')}</dt><dd>{budget.maxTurnsPerRun} / {budget.maxTokensPerDay.toLocaleString()} Tokens</dd>
      <dt>{t('mgLinked')}</dt><dd>{linked}</dd>
    </dl>
  </>
}

function Preview({ role, teamId, api }: { role: LoadedRolePack; teamId: string; api: TeamCraftClientApi }) {
  const { t } = useI18n()
  const [preview, setPreview] = useState<MaterializationPreview>()
  const [error, setError] = useState('')
  const [target, setTarget] = useState('DSH')
  const [copied, setCopied] = useState(false)
  const code = React.useRef<HTMLPreElement>(null)
  useEffect(() => {
    let current = true
    api.previewRolePack(teamId, role.id, role.scope).then(
      result => { if (current) setPreview(result) },
      err => { if (current) setError(String(err)) },
    )
    return () => { current = false }
  }, [api, teamId, role.id, role.scope, role.packHash])

  const outputs: Record<string, string | undefined> = {
    DSH: preview?.dshPresetYaml, Codex: preview?.codexConfigPreview,
    Antigravity: preview?.antigravityAgentMd, Claude: preview?.claudeConfigPreview,
    Qoder: preview?.qoderConfigPreview, Exclude: preview?.antigravityExcludeEntries.join('\n') || t('none'),
  }
  async function copy() {
    try {
      await navigator.clipboard.writeText(outputs[target] ?? '')
      setCopied(true)
    } catch {
      if (code.current) window.getSelection()?.selectAllChildren(code.current)
    }
  }
  return <>
    <h3>{t('rolesPreviewHeading')}</h3>
    {error && <p className={ui.error} role="alert">{error}</p>}
    {!preview && !error && <p className={ui.sub}>{t('mgLoading')}</p>}
    {preview?.warnings.map(w => <p key={w} className={ui.warning}>{w}</p>)}
    {preview && <>
      <div className={ui.wrap}>
        {Object.keys(outputs).map(key => outputs[key] !== undefined &&
          <button type="button" key={key} aria-pressed={target === key}
            onClick={() => { setTarget(key); setCopied(false) }}>{key}</button>)}
        <button type="button" onClick={() => void copy()}>{t(copied ? 'mgCopied' : 'mgCopy')}</button>
      </div>
      <pre ref={code}>{outputs[target]}</pre>
    </>}
  </>
}
