import React, { useCallback, useEffect, useMemo, useState } from 'react'
import { createPortal } from 'react-dom'
import type {
  LibrarySnapshot,
  Member,
  MemberLibraryBindings,
  MemberScope,
  RoleScope,
  RuntimeKind,
  RuntimeModelInfo,
  TeamSnapshot,
} from '@magic-agents/dsh-team-craft/shared'
import type { TeamCraftClientApi } from '../types.js'
import {
  formatMemberState,
  formatReasoningEffort,
  formatRunStatus,
  formatRuntime,
  formatScope,
  useI18n,
} from '../i18n.js'
import { RolePackDropdown } from '../RolePackDropdown.js'
import {
  MEMBER_AVATAR_PRESETS,
  MemberAvatar,
  MemberAvatarPicker,
  resolveMemberAvatarId,
  type MemberAvatarId,
} from '../MemberAvatar.js'
import { buildMemberColorIndexMap } from '../member-colors.js'
import { EditMemberModal } from '../EditMemberModal.js'
import { accountFor } from './library-accounts.js'
import { MemberLibraryBindingsSection } from './LibraryEditors.js'
import { ModelOverrideDropdown, ReasoningEffortSelect } from '../ModelOverrideDropdown.js'
import { Directory, Drawer, Icon, useDirectoryFilter } from '../Management.js'
import ui from '../management.module.css'
import { MemberStatus } from '../MemberStatus.js'
import styles from '../styles.module.css'

export interface MembersPageProps {
  readonly tabs: React.ReactNode
  readonly snapshot: TeamSnapshot
  readonly api: TeamCraftClientApi
  readonly onRefresh: () => Promise<void>
  readonly onDrawerOpenChange?: (open: boolean) => void
}

export function MembersPage({ tabs, snapshot, api, onRefresh, onDrawerOpenChange }: MembersPageProps): React.ReactElement {
  const { t } = useI18n()
  const [selectedId, setSelectedId] = useState<string>(snapshot.members[0]?.id ?? '')
  const [addOpen, setAddOpen] = useState(false)
  const [handle, setHandle] = useState('')
  const [displayName, setDisplayName] = useState('')
  const [avatar, setAvatar] = useState<MemberAvatarId>('cyber-cat')
  const [memberScope, setMemberScope] = useState<MemberScope>('project')
  const [roleKey, setRoleKey] = useState('')
  const [runtime, setRuntime] = useState<RuntimeKind>(snapshot.settings.defaultRuntime)
  const [modelOverride, setModelOverride] = useState('')
  const [reasoningEffort, setReasoningEffort] = useState('')
  const [selectedModelInfo, setSelectedModelInfo] = useState<RuntimeModelInfo | undefined>(undefined)
  const [addBindings, setAddBindings] = useState<MemberLibraryBindings>({ mcpAssetIds: [], skillAssetIds: [] })
  const [librarySnapshot, setLibrarySnapshot] = useState<LibrarySnapshot | null>(null)
  const [addError, setAddError] = useState<string | null>(null)
  const [addBusy, setAddBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)

  const [confirmClear, setConfirmClear] = useState('')
  const queue = React.useRef<HTMLDivElement>(null)
  const [editingMemberId, setEditingMemberId] = useState<string | null>(null)

  const [deletingMember, setDeletingMember] = useState<Member | null>(null)
  const [deleteBusy, setDeleteBusy] = useState(false)
  const [deleteError, setDeleteError] = useState<string | null>(null)

  const editingMember = useMemo(
    () => (editingMemberId ? (snapshot.members.find(m => m.id === editingMemberId) ?? null) : null),
    [editingMemberId, snapshot.members],
  )

  useEffect(() => {
    if (!editingMemberId) return
    if (!editingMember || editingMember.state !== 'paused') {
      setEditingMemberId(null)
    }
  }, [editingMemberId, editingMember])

  useEffect(() => {
    onDrawerOpenChange?.(addOpen || editingMember !== null)
    return () => onDrawerOpenChange?.(false)
  }, [addOpen, editingMember, onDrawerOpenChange])

  useEffect(() => {
    if (!api.listLibraryAssets) return
    let stale = false
    void api
      .listLibraryAssets({ includeStatus: false })
      .then(res => {
        if (!stale) setLibrarySnapshot(res.library)
      })
      .catch(() => undefined)
    return () => {
      stale = true
    }
  }, [api, snapshot.members])

  useEffect(() => {
    if (!deletingMember) return
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !deleteBusy) {
        setDeletingMember(null)
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [deletingMember, deleteBusy])

  const selectableRoles = useMemo(() => {
    const active = snapshot.roles.filter(r => !r.archived)
    return memberScope === 'global' ? active.filter(r => r.scope === 'global') : active
  }, [snapshot.roles, memberScope])

  useEffect(() => {
    const validKeys = new Set(selectableRoles.map(r => `${r.scope}:${r.id}`))
    if (!roleKey || !validKeys.has(roleKey)) {
      const first = selectableRoles[0]
      setRoleKey(first ? `${first.scope}:${first.id}` : '')
      if (first) {
        setRuntime(first.config.runtime.default)
        setModelOverride('')
        setReasoningEffort('')
        setSelectedModelInfo(undefined)
      }
    }
  }, [selectableRoles, roleKey])

  const selectedRole = useMemo(
    () => selectableRoles.find(r => `${r.scope}:${r.id}` === roleKey),
    [selectableRoles, roleKey],
  )
  const allowedRuntimes: readonly RuntimeKind[] = selectedRole?.config.runtime.allowed ?? ['dsh', 'codex', 'antigravity', 'claude', 'qoder']

  useEffect(() => {
    if (selectedRole && !selectedRole.config.runtime.allowed.includes(runtime)) {
      setRuntime(selectedRole.config.runtime.default)
      setModelOverride('')
      setReasoningEffort('')
      setSelectedModelInfo(undefined)
    }
  }, [selectedRole, runtime])

  const handleSelectedModelInfoChange = useCallback((model: RuntimeModelInfo | undefined) => {
    setSelectedModelInfo(model)
    if (model?.supportedReasoningEfforts && model.supportedReasoningEfforts.length > 0) {
      const supported = new Set(model.supportedReasoningEfforts.map(e => e.id))
      setReasoningEffort(prev => (prev && !supported.has(prev) ? '' : prev))
    }
  }, [])

  const openAddModal = () => {
    setHandle('')
    setDisplayName('')
    setAvatar(MEMBER_AVATAR_PRESETS[snapshot.members.length % MEMBER_AVATAR_PRESETS.length]!.id)
    setMemberScope('project')
    setModelOverride('')
    setReasoningEffort('')
    setSelectedModelInfo(undefined)
    setAddBindings({ mcpAssetIds: [], skillAssetIds: [] })
    setAddError(null)
    const first = snapshot.roles.find(r => !r.archived)
    if (first) {
      setRoleKey(`${first.scope}:${first.id}`)
      setRuntime(first.config.runtime.default)
    }
    setAddOpen(true)
  }

  const closeAddModal = () => {
    if (addBusy) return
    setAddOpen(false)
    setAddError(null)
  }

  const roles = useMemo(
    () => new Map(snapshot.roles.map(r => [r.scope + ':' + r.id, r])),
    [snapshot.roles],
  )
  const lookupRole = useCallback((m: Member) => roles.get(m.roleScope + ':' + m.roleId), [roles])
  const memberGroup = useCallback(
    (m: Member) => (m.state === 'paused' || m.state === 'archived' ? m.state : 'active') as 'active' | 'paused' | 'archived',
    [],
  )
  const memberSearch = useCallback(
    (m: Member) =>
      ['@' + m.handle, m.displayName, m.roleId, lookupRole(m)?.config.name, formatRuntime(t, m.runtime)].join(' '),
    [lookupRole, t],
  )
  const dirState = useDirectoryFilter(snapshot.members, memberGroup, memberSearch)
  const selected = dirState.visibleItems.find(m => m.id === selectedId) ?? dirState.visibleItems[0]
  const memberRuns = selected ? snapshot.runs.filter(r => r.memberId === selected.id) : []

  const runAction = async (fn: () => Promise<unknown> | undefined) => {
    setBusy(true)
    setError(null)
    try {
      await fn()
      await onRefresh()
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
    } finally {
      setBusy(false)
    }
  }

  const handleAdd = async (e: React.FormEvent) => {
    e.preventDefault()
    const trimmedHandle = handle.trim().replace(/^@/, '')
    if (!trimmedHandle || !selectedRole || addBusy) return
    const lower = trimmedHandle.toLowerCase()
    if (['user', 'human', '用户'].includes(lower)) {
      setAddError(t('memberReservedHandleError', { handle: trimmedHandle }))
      return
    }
    if (snapshot.members.some(m => m.handle.toLowerCase() === lower)) {
      setAddError(t('memberDuplicateHandleError', { handle: trimmedHandle }))
      return
    }
    const [scope, roleId] = roleKey.split(':') as [RoleScope, string]
    setAddBusy(true)
    setAddError(null)
    try {
      const created = await api.addMember({
        teamId: snapshot.team.id,
        memberScope,
        roleId,
        roleScope: scope,
        runtime,
        handle: trimmedHandle,
        ...(displayName.trim() ? { displayName: displayName.trim() } : {}),
        ...(modelOverride.trim() ? { modelOverride: modelOverride.trim() } : {}),
        ...(reasoningEffort.trim() ? { reasoningEffort: reasoningEffort.trim() } : {}),
        avatar,
        ...(addBindings.mcpAssetIds.length > 0 || addBindings.skillAssetIds.length > 0 || (addBindings.disabledRoleMcps?.length ?? 0) > 0
          ? { libraryBindings: addBindings }
          : {}),
      })
      setAddOpen(false)
      setHandle('')
      setDisplayName('')
      setModelOverride('')
      setReasoningEffort('')
      setSelectedModelInfo(undefined)
      setAddBindings({ mcpAssetIds: [], skillAssetIds: [] })
      setSelectedId(created.id)
      dirState.reset()
      await onRefresh().catch(err => setError(String(err)))
    } catch (err) {
      setAddError(err instanceof Error ? err.message : String(err))
    } finally {
      setAddBusy(false)
    }
  }

  const confirmDelete = async () => {
    if (!deletingMember) return
    setDeleteBusy(true)
    setDeleteError(null)
    try {
      await api.deleteMember({
        teamId: snapshot.team.id,
        memberId: deletingMember.id,
      })
      await onRefresh()
      if (selectedId === deletingMember.id) {
        setSelectedId('')
      }
      setDeletingMember(null)
    } catch (err) {
      setDeleteError(err instanceof Error ? err.message : String(err))
    } finally {
      setDeleteBusy(false)
    }
  }

  const deleteModal = deletingMember ? (
    <div
      className={styles.modalBackdrop}
      role="presentation"
      onMouseDown={e => {
        if (e.target === e.currentTarget && !deleteBusy) setDeletingMember(null)
      }}
    >
      <div
        className={styles.modalDialog}
        role="alertdialog"
        aria-modal="true"
        aria-label={t('membersDeleteModalTitle')}
      >
        <div className={styles.modalHeader}>
          <h3 style={{ margin: 0, fontSize: 16 }}>{t('membersDeleteModalTitle')}</h3>
          <button
            type="button"
            className={styles.tcIconBtn}
            aria-label={t('cancel')}
            disabled={deleteBusy}
            onClick={() => setDeletingMember(null)}
          >
            ✕
          </button>
        </div>
        <p style={{ margin: '0 0 12px', lineHeight: 1.55 }}>
          {t('membersDeleteModalWarning', { handle: deletingMember.handle })}
        </p>
        {deleteError && (
          <p style={{ color: 'var(--dsw-alias-state-error-primary, #cf222e)', margin: '0 0 8px' }}>{deleteError}</p>
        )}
        <div className={styles.modalFooter}>
          <button type="button" className={styles.btn} disabled={deleteBusy} onClick={() => setDeletingMember(null)}>
            {t('cancel')}
          </button>
          <button
            type="button"
            className={`${styles.btn} ${styles.btnDanger}`}
            disabled={deleteBusy}
            onClick={() => void confirmDelete()}
          >
            {t('membersDeleteConfirmBtn')}
          </button>
        </div>
      </div>
    </div>
  ) : null


  const colors = buildMemberColorIndexMap(snapshot.members)
  const teamId = snapshot.team.id
  const avatarFor = (m: Member, size: number) => {
    const toneIdx = colors.get(m.handle.toLowerCase())
    return <MemberAvatar kind="member" avatarId={resolveMemberAvatarId(m, toneIdx)}
      runtime={m.runtime} size={size} toneIdx={toneIdx} />
  }
  const scope = (m: Member) => t(m.memberScope === 'global' ? 'memberScopeGlobal' : 'memberScopeProject')
  const role = selected && lookupRole(selected)
  const limit = role?.config.budget.maxTokensPerDay
  const pending = selected?.pendingQueueCount ?? 0
  const memberRef = { teamId, memberId: selected?.id ?? '' }
  const setState = (state: 'idle' | 'paused' | 'archived') =>
    runAction(() => api.setMemberState({ ...memberRef, state }))

  return (
    <>
      <div className={ui.toolbar}>
        {tabs}
        <button type="button" className={ui.primary} disabled={addOpen || !!editingMember} onClick={openAddModal}>+ {t('membersAddBtn')}</button>
      </div>
      <div className={ui.split} role="group" aria-label={t('tabMembers')}>
        <Directory members items={snapshot.members} state={dirState}
          group={memberGroup}
          search={memberSearch}
          renderRow={m => (
            <button type="button" key={m.id} className={ui.pick} aria-pressed={selected?.id === m.id}
              aria-label={['@' + m.handle, m.displayName, formatMemberState(t, m.state)].filter(Boolean).join(' · ')}
              onClick={() => { setSelectedId(m.id); setError(null); setConfirmClear('') }}>
              {avatarFor(m, 40)}
              <span className={ui.info}>
                <span className={ui.between}>
                  <span className={ui.ellipsis}><strong>{m.displayName || m.handle}</strong>　@{m.handle}</span>
                  <MemberStatus member={m} />
                </span>
                <span className={ui.ellipsis}>
                  {lookupRole(m)?.config.name || m.roleId} · {formatScope(t, m.roleScope)} · {formatRuntime(t, m.runtime)}
                  {m.modelOverride && ' · ' + m.modelOverride}
                </span>
                <span className={ui.facts}>
                  <span>{scope(m)}</span>
                  <span>{t('membersTodayTokens', { tokens: m.todayTokens })}</span>
                  <span>{t('membersTotalTokens', { tokens: m.totalTokens ?? m.todayTokens })}</span>
                </span>
                {(m.state === 'paused' || m.state === 'error') && m.lastError &&
                  <span className={ui.warning}>{t('memberDmPausedReason', { reason: m.lastError })}</span>}
                {!!m.pendingQueueCount && <span className={ui.warning}>{t('membersPendingQueue', { count: m.pendingQueueCount })}</span>}
                {m.waitingDirLockBy && <span className={ui.warning}>{t('membersWaitingDirLock', { holders: m.waitingDirLockBy })}</span>}
                {m.configStale && <span className={ui.warning}>{t('membersConfigStale')}</span>}
              </span>
            </button>
          )}
        />
        <aside className={ui.detail} key={selected?.id}>
          {error && <p role="alert" className={ui.error}>{error}</p>}
          {!selected ? <p className={ui.empty}>{t(snapshot.members.length ? 'mgNoMatch' : 'membersSelectHint')}</p> : <>
            <div className={ui.hero}>
              <div className={ui.identity}>
                {avatarFor(selected, 56)}
                <div>
                  <div className={ui.wrap}>
                    <MemberName member={selected} disabled={busy} onSave={async displayName => {
                      await api.renameMember({ ...memberRef, displayName })
                      await onRefresh()
                    }} />
                    <MemberStatus member={selected} />
                  </div>
                  <span className={ui.sub}>@{selected.handle} · {scope(selected)}</span>
                </div>
              </div>
              <div className={ui.actions}>
                {selected.runtime === 'dsh' && selected.binding?.sessionId && api.openNativeSession &&
                  <button type="button" className={ui.accent} onClick={() => api.openNativeSession?.(selected.binding!.sessionId!)}>
                    {t('membersOpenNativeSession')}
                  </button>}
                {selected.state === 'paused' && api.updateMember &&
                  <button type="button" className={ui.accent} disabled={busy} onClick={() => setEditingMemberId(selected.id)}>
                    {t('mgEditMember')}
                  </button>}
                {selected.state !== 'paused' && selected.state !== 'archived' &&
                  <button type="button" disabled={busy} onClick={() => void setState('paused')}>{t('membersPause')}</button>}
                {(selected.state === 'paused' || selected.state === 'error') &&
                  <button type="button" disabled={busy} onClick={() => void setState('idle')}>{t('membersResume')}</button>}
                {pending > 0 && <button type="button" onClick={() => queue.current?.scrollIntoView?.({ block: 'nearest' })}>
                  {t('membersViewQueueBtn', { count: pending })}
                </button>}
                <button type="button" disabled={busy} onClick={() => void runAction(() => api.rebuildMemberSession(teamId, selected.id))}>
                  {t('membersRebuildSession')}
                </button>
                {selected.state !== 'archived' &&
                  <button type="button" disabled={busy} onClick={() => void setState('archived')}>{t('membersArchive')}</button>}
                <button type="button" disabled={busy} className={ui.danger}
                  onClick={() => { setDeleteError(null); setDeletingMember(selected) }}>{t('membersDeleteBtn')}</button>
              </div>
            </div>
            {selected.lastError && <p className={ui.warning}>{t('membersDetailError', { message: selected.lastError })}</p>}
            {selected.configStale && <p className={ui.warning}>{t('membersConfigStale')}</p>}
            {selected.waitingDirLockBy && <p className={ui.warning}>{t('membersWaitingDirLock', { holders: selected.waitingDirLockBy })}</p>}
            <div className={ui.metrics}>
              <div>{t('mgToday')}<strong>{selected.todayTokens.toLocaleString()}</strong>
                {!!limit && <div className={ui.usage}>
                  <span>{(selected.todayTokens / limit * 100).toFixed(2)}%</span>
                  <progress max={limit} value={selected.todayTokens} aria-label={t('mgToday')} />
                </div>}
              </div>
              <div>{t('mgTotal')}<strong>{(selected.totalTokens ?? selected.todayTokens).toLocaleString()}</strong>
                {!!limit && <small>{t('mgDaily', { count: limit.toLocaleString() })}</small>}
              </div>
              <div data-pending={pending > 0}>{t('mgQueue')}<strong>{pending}</strong>
                {pending > 0 && api.clearMemberQueue &&
                  <button type="button" onClick={() => setConfirmClear(selected.id)} disabled={busy}>
                    {t('membersClearQueueBtn', { count: pending })}
                  </button>}
              </div>
            </div>
            {pending > 0 && confirmClear === selected.id && (
              <div role="alert" className={ui.warning}>
                {t('clearQueueModalWarning', { handle: selected.handle, count: pending })}
                <button type="button" disabled={busy} onClick={() => {
                  setConfirmClear('')
                  void runAction(() => api.clearMemberQueue?.(memberRef))
                }}>{t('clearQueueConfirmBtn')}</button>
                <button type="button" onClick={() => setConfirmClear('')}>{t('cancel')}</button>
              </div>
            )}
            <h3>{t('mgEnvironment')}</h3>
            <dl className={ui.props}>
              <dt>{t('memberRoleLabel')}</dt><dd>{role?.config.name} · {selected.roleId} · {formatScope(t, selected.roleScope)}</dd>
              <dt>{t('membersRuntimeAria')}</dt><dd>{formatRuntime(t, selected.runtime)}</dd>
              <dt>{t('mgModel')}</dt><dd>{selected.modelOverride || role?.config.runtime.model?.[selected.runtime] || t('na')}
                {selected.reasoningEffort && ' · ' + formatReasoningEffort(t, selected.reasoningEffort)}</dd>
              <dt>{t('mgTree')}</dt><dd>{selected.worktree?.path ?? t('na')} · {selected.worktree?.branch || t('na')}</dd>
            </dl>
            {(selected.pendingQueueCount ?? 0) > 0 && (
              <div ref={queue} className={ui.section}>
                <h3>
                  {t('membersPendingBucketsHeading', { count: selected.pendingQueueCount ?? 0 })}
                </h3>
                {(selected.pendingBuckets ?? []).length === 0 ? (
                  <div className={styles.muted}>{t('queueModalEmpty')}</div>
                ) : (
                  (selected.pendingBuckets ?? []).map(bucket => {
                    const linkedTask = bucket.taskId
                      ? snapshot.tasks.find(tk => tk.id === bucket.taskId)
                      : undefined
                    return (
                      <div key={bucket.queueId} className={styles.tcQueueBucketCard}>
                        <div className={styles.row} style={{ justifyContent: 'space-between', gap: 6, flexWrap: 'wrap' }}>
                          <div className={styles.row} style={{ gap: 6 }}>
                            <span
                              className={`${styles.badge} ${
                                bucket.priority === 0
                                  ? styles.tcQueueP0
                                  : bucket.priority === 1
                                    ? styles.tcQueueP1
                                    : styles.tcQueueP2
                              }`}
                            >
                              {bucket.priorityLabel}
                            </span>
                            <span className={styles.muted}>
                              {t('queueBucketFrom', { from: bucket.fromHandles.map(h => `@${h}`).join(', ') })}
                            </span>
                          </div>
                          <span className={styles.badge}>
                            {t('queueBucketMsgs', { count: bucket.messageCount })}
                          </span>
                        </div>
                        {bucket.taskId && (
                          <div className={`${styles.muted} ${styles.mono}`} style={{ marginTop: 3, fontSize: 11 }}>
                            {t('queueBucketTask', {
                              taskId: linkedTask ? `${linkedTask.title} (${bucket.taskId.slice(0, 12)})` : bucket.taskId,
                            })}
                          </div>
                        )}
                        <div className={styles.tcQueueBucketPreview}>{bucket.preview}</div>
                      </div>
                    )
                  })
                )}
              </div>
            )}
            {selected && (selected.libraryBindings || (role && (role.config.capabilities.mcp.some(m => m !== 'team') || role.skills.some(s => s.source === 'role')))) && (
              <section className={ui.section}>
                <h3><Icon name="plug" />{t('memberLibraryEffectiveHeading')}</h3>
                <div className={ui.wrap} style={{ marginTop: 8 }}>
                  {(role?.config.capabilities.mcp ?? [])
                    .filter(m => m !== 'team' && Boolean(role?.mcp.mcpServers[m]))
                    .map(m => {
                      if (librarySnapshot?.mcpAssets.some(a => a.serverKey === m && selected.libraryBindings?.mcpAssetIds.includes(a.id))) return null
                      const off = selected.libraryBindings?.disabledRoleMcps?.includes(m)
                      return (
                        <span key={`role-mcp:${m}`} className={ui.tag}>
                          MCP: {m} · {t(off ? 'memberLibrarySourceDisabled' : 'memberLibrarySourceRole')}
                        </span>
                      )
                    })}
                  {(selected.libraryBindings?.mcpAssetIds ?? []).map(assetId => {
                    const found = librarySnapshot?.mcpAssets.find(a => a.id === assetId)
                    const account = found && accountFor(found, selected.libraryBindings)
                    return (
                      <span key={`lib-mcp:${assetId}`} className={ui.tag} data-default="true">
                        {found
                          ? `MCP: ${found.name}${account?.login ? ` · ${account.name}` : ''} (${found.serverKey}) · ${t('memberLibrarySourceLibrary')}`
                          : t('memberLibraryMissingAsset', { id: assetId })}
                      </span>
                    )
                  })}
                  {(role?.skills ?? [])
                    .filter(s => s.source === 'role')
                    .map(s => {
                      const overridden = (selected.libraryBindings?.skillAssetIds ?? []).some(skillId => {
                        const found = librarySnapshot?.skillAssets.find(a => a.id === skillId)
                        return found ? found.name.toLowerCase() === s.name.toLowerCase() : skillId.toLowerCase() === s.name.toLowerCase()
                      })
                      if (overridden) return null
                      return (
                        <span key={`role-skill:${s.name}`} className={ui.tag}>
                          Skill: {s.name} · {t('memberLibrarySourceRole')}
                        </span>
                      )
                    })}
                  {(selected.libraryBindings?.skillAssetIds ?? []).map(skillId => {
                    const found = librarySnapshot?.skillAssets.find(s => s.id === skillId)
                    return (
                      <span key={`lib-skill:${skillId}`} className={ui.tag} data-default="true">
                        {found
                          ? `Skill: ${found.name} · ${t('memberLibrarySourceLibrary')}`
                          : t('memberLibraryMissingAsset', { id: skillId })}
                      </span>
                    )
                  })}
                </div>
              </section>
            )}
            <h3>{t('membersRecentRunsHeading', { count: memberRuns.length })}</h3>
            {memberRuns.slice(0, 6).map(r => (
              <div
                key={r.id}
                className={ui.run}
              >
                <div className={styles.row} style={{ justifyContent: 'space-between' }}>
                  <span className={styles.mono}>{r.id.slice(0, 12)}</span>
                  <span className={styles.badge}>{formatRunStatus(t, r.status)}</span>
                </div>
                {r.finalOutput && (
                  <div className={styles.muted} style={{ marginTop: 4 }}>
                    {r.finalOutput.slice(0, 120)}
                  </div>
                )}
              </div>
            ))}

          </>}
        </aside>
        {addOpen && <Drawer title={t('membersAddHeading')} busy={addBusy} onClose={closeAddModal}>
          <form className={ui.memberForm} aria-label={t('membersAddHeading')} onSubmit={e => void handleAdd(e)}>
            <div className={ui.pair}>
              <div className={styles.modalField}>
                <label className={styles.tcTaskFieldLabel} htmlFor="tc-members-modal-scope">
                  {t('memberScopeLabel')}
                </label>
                <select
                  id="tc-members-modal-scope"
                  aria-label={t('memberScopeLabel')}
                  className={styles.tcTaskSelect}
                  value={memberScope}
                  onChange={e => setMemberScope(e.target.value as MemberScope)}
                >
                  <option value="project">{t('memberScopeProject')}</option>
                  <option value="global">{t('memberScopeGlobal')}</option>
                </select>
              </div>

              <div className={styles.modalField}>
                <label className={styles.tcTaskFieldLabel} htmlFor="tc-member-project">{t('memberProjectLabel')}</label>
                <input id="tc-member-project" disabled className={styles.tcTaskInput}
                  value={memberScope === 'global' ? t('memberScopeGlobal') : snapshot.team.name} />
              </div>
            </div>

            <div className={ui.pair}>
              <div className={styles.modalField}>
                <label className={styles.tcTaskFieldLabel} htmlFor="tc-members-modal-handle">
                  {t('membersHandleAria')} *
                </label>
                <input
                  id="tc-members-modal-handle"
                  aria-label={t('membersHandleAria')}
                  className={styles.tcTaskInput}
                  placeholder={t('membersHandlePlaceholder')}
                  value={handle}
                  onChange={e => {
                    setHandle(e.target.value)
                    setAddError(null)
                  }}
                  autoFocus
                />
              </div>

              <div className={styles.modalField}>
                <label className={styles.tcTaskFieldLabel} htmlFor="tc-members-modal-display">
                  {t('membersDisplayNameAria')}
                </label>
                <input
                  id="tc-members-modal-display"
                  aria-label={t('membersDisplayNameAria')}
                  className={styles.tcTaskInput}
                  placeholder={t('memberDisplayNamePlaceholder')}
                  value={displayName}
                  onChange={e => setDisplayName(e.target.value)}
                />
              </div>
            </div>

            <div className={styles.modalField}>
              <label className={styles.tcTaskFieldLabel} htmlFor="tc-members-modal-role">
                {t('membersRolePackAria')}
              </label>
              <RolePackDropdown
                id="tc-members-modal-role"
                ariaLabel={t('membersRolePackAria')}
                roles={selectableRoles}
                value={roleKey}
                onChange={(nextKey, found) => {
                  setRoleKey(nextKey)
                  if (found.config.runtime.default !== runtime) {
                    setRuntime(found.config.runtime.default)
                    setModelOverride('')
                    setReasoningEffort('')
                    setSelectedModelInfo(undefined)
                  }
                }}
              />
            </div>

            <div className={styles.modalField}>
              <label className={styles.tcTaskFieldLabel} htmlFor="tc-members-modal-runtime">
                {t('membersRuntimeAria')}
              </label>
              <select
                id="tc-members-modal-runtime"
                aria-label={t('membersRuntimeAria')}
                className={styles.tcTaskSelect}
                value={runtime}
                onChange={e => {
                  setRuntime(e.target.value as RuntimeKind)
                  setModelOverride('')
                  setReasoningEffort('')
                  setSelectedModelInfo(undefined)
                }}
              >
                {allowedRuntimes.map(rt => (
                  <option key={rt} value={rt}>
                    {formatRuntime(t, rt)}
                  </option>
                ))}
              </select>
            </div>

            <div className={styles.modalField}>
              <span className={styles.tcTaskFieldLabel}>{t('memberAvatarLabel')}</span>
              <MemberAvatarPicker value={avatar} runtime={runtime} onChange={setAvatar} />
            </div>

            <div className={ui.pair}>
              <div className={styles.modalField}>
                <label className={styles.tcTaskFieldLabel} htmlFor="tc-members-modal-model">
                  {t('membersModelOverrideAria')}
                </label>
                <ModelOverrideDropdown
                  id="tc-members-modal-model"
                  ariaLabel={t('membersModelOverrideAria')}
                  runtime={runtime}
                  roleDefaultModel={selectedRole?.config.runtime.model?.[runtime]}
                  value={modelOverride}
                  api={api}
                  onChange={setModelOverride}
                  onSelectedModelInfoChange={handleSelectedModelInfoChange}
                />
              </div>

              <div className={styles.modalField}>
                <label className={styles.tcTaskFieldLabel} htmlFor="tc-members-modal-reasoning-effort">
                  {t('memberReasoningEffortLabel')}
                </label>
                <ReasoningEffortSelect
                  id="tc-members-modal-reasoning-effort"
                  ariaLabel={t('memberReasoningEffortLabel')}
                  className={styles.tcTaskSelect}
                  selectedModel={selectedModelInfo}
                  value={reasoningEffort}
                  onChange={setReasoningEffort}
                />
              </div>
            </div>

            <MemberLibraryBindingsSection
              role={selectedRole}
              api={api}
              value={addBindings}
              onChange={setAddBindings}
              disabled={addBusy}
            />

            {addError && (
              <p style={{ color: 'var(--dsw-alias-state-error-primary, #cf222e)', margin: '0 0 8px' }}>{addError}</p>
            )}

            <div className={ui.footer}>
              <button type="button" className={styles.btn} disabled={addBusy} onClick={closeAddModal}>
                {t('cancel')}
              </button>
              <button
                type="submit"
                className={ui.primary}
                disabled={addBusy || !handle.trim().replace(/^@/, '') || !selectedRole}
              >
                {addBusy ? t('membersCreating') : t('membersAddBtn')}
              </button>
            </div>
          </form>
        </Drawer>}
        <EditMemberModal drawer
          open={editingMember !== null}
          member={editingMember}
          toneIdx={
            editingMember
              ? colors.get(editingMember.handle.toLowerCase())
              : undefined
          }
          team={snapshot.team}
          roles={snapshot.roles}
          api={api}
          onClose={() => setEditingMemberId(null)}
          onSaved={onRefresh}
        />
      </div>
      {deleteModal && typeof document !== 'undefined' && document.body
        ? createPortal(deleteModal, document.body)
        : deleteModal}
    </>
  )
}

function MemberName({ member, disabled, onSave }: {
  member: Member
  disabled: boolean
  onSave: (name: string) => Promise<void>
}) {
  const { t } = useI18n()
  const [name, setName] = useState<string | null>(null)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const trigger = React.useRef<HTMLButtonElement>(null)
  const restoreFocus = React.useRef(false)
  useEffect(() => {
    if (name === null && restoreFocus.current) {
      trigger.current?.focus({ preventScroll: true })
      restoreFocus.current = false
    }
  }, [name])
  const current = member.displayName || member.handle
  const cancel = () => {
    setName(null)
    setError('')
    restoreFocus.current = true
  }
  const save = async () => {
    if (busy || disabled) return
    const next = name?.trim()
    if (!next) return setError(t('mgNameRequired'))
    if (next === current) return cancel()
    setBusy(true)
    try {
      await onSave(next)
      cancel()
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
    } finally {
      setBusy(false)
    }
  }
  return name === null ? (
    <div className={ui.name}>
      <h2>{current}</h2>
      <button type="button" disabled={disabled} ref={trigger} aria-label={t('membersRenameBtn')}
        title={t('membersRenameModalTitle')} onClick={() => setName(current)}><Icon name="pencil" /></button>
    </div>
  ) : (
    <div>
      <div className={ui.name}>
        <input autoFocus value={name} readOnly={busy} aria-label={t('membersDisplayNameAria')}
          aria-invalid={!!error} onFocus={e => e.currentTarget.select()}
          onChange={e => { setName(e.target.value); setError('') }}
          onKeyDown={e => {
            if (e.nativeEvent.isComposing || e.keyCode === 229 || busy) return
            if (e.key !== 'Escape' && e.key !== 'Enter') return
            e.preventDefault()
            e.stopPropagation()
            if (e.key === 'Escape') cancel()
            else void save()
          }} />
        <button type="button" className={ui.accent} aria-label={t('membersRenameSaveBtn')} disabled={busy || disabled} onClick={() => void save()}>✓</button>
        <button type="button" disabled={busy} aria-label={t('cancel')} onClick={cancel}>×</button>
      </div>
      <small aria-live="polite" className={error ? ui.error : ui.sub}>{error || t('mgNameTip')}</small>
    </div>
  )
}
