import React, { useEffect, useMemo, useRef, useState } from 'react'
import type {
  HumanGateMode,
  Team,
  TeamSnapshot,
  WorkMode,
  WorkflowTemplateId,
  WorkflowTemplateRecord,
} from '@magic-agents/dsh-team-craft/shared'
import type { ProjectSpecSubTab, TeamCraftClientApi } from '../types.js'
import { useI18n, type TranslateFn } from '../i18n.js'
import {
  CLIENT_BUILTIN_WORKFLOW_RECORDS,
  filterTemplatesForWorkMode,
  getClientWorkflowPreset,
  resolveProjectWorkMode,
} from '../workflow-presets.js'
import { ProjectPage, PageIcon } from './ProjectPage.js'
import ui from './project-page.module.css'

export interface WorkflowPageProps {
  readonly teams?: readonly Team[]
  readonly snapshot?: TeamSnapshot
  readonly subTab: ProjectSpecSubTab
  readonly globalTemplates?: readonly WorkflowTemplateRecord[]
  readonly api: TeamCraftClientApi
  readonly onSelectTeam?: (teamId: string) => void
  readonly onSelectSubTab: (subTab: ProjectSpecSubTab) => void
  readonly onRefresh: (teamId: string) => Promise<void>
  readonly onRefreshAll?: () => Promise<void>
}

export function formatWorkflowTemplateLabel(t: TranslateFn, tpl: WorkflowTemplateRecord): string {
  if (tpl.id === 'freeform') return t('settingsWorkflowTemplateFreeform')
  if (tpl.id === 'software-delivery') return t('settingsWorkflowTemplateSoftware')
  if (tpl.id === 'parallel-research') return t('settingsWorkflowTemplateResearch')
  if (tpl.id === 'triad-contract') return t('settingsWorkflowTemplateTriad')
  return tpl.name
}

export function WorkflowPage({
  teams,
  snapshot,
  subTab,
  globalTemplates,
  api,
  onSelectTeam,
  onSelectSubTab,
  onRefresh,
  onRefreshAll,
}: WorkflowPageProps): React.ReactElement {
  const { t } = useI18n()

  const templates: readonly WorkflowTemplateRecord[] = useMemo(() => {
    const src = snapshot?.workflowTemplates ?? globalTemplates
    if (src && src.length > 0) return src
    if (snapshot?.workspaceIsGitRepo === false) {
      return CLIENT_BUILTIN_WORKFLOW_RECORDS.map(tpl =>
        tpl.id === 'freeform' || tpl.id === 'triad-contract'
          ? { ...tpl, content: getClientWorkflowPreset(tpl.id, false) }
          : tpl,
      )
    }
    return CLIENT_BUILTIN_WORKFLOW_RECORDS
  }, [snapshot?.workflowTemplates, snapshot?.workspaceIsGitRepo, globalTemplates])

  // Sub-tab 1: Project Specification (.team-craft/PROJECT.md)
  const [editingSpec, setEditingSpec] = useState(false)
  const [projectSpecContent, setProjectSpecContent] = useState(snapshot?.projectSpecContent ?? '')
  const [savingSpec, setSavingSpec] = useState(false)
  const [scanningSpec, setScanningSpec] = useState(false)
  const [specStatusMsg, setSpecStatusMsg] = useState<string | null>(null)
  const [specError, setSpecError] = useState<string | null>(null)

  // Sub-tab 2: Collaboration Specification (.team-craft/WORKFLOW.md + Human Gate)
  const [editingWorkflow, setEditingWorkflow] = useState(false)
  const [workMode, setWorkMode] = useState<WorkMode>(() => resolveProjectWorkMode(snapshot?.settings))
  const [workflowTemplate, setWorkflowTemplate] = useState<WorkflowTemplateId>(
    snapshot?.settings.workflowTemplate ?? 'freeform',
  )
  const [humanGateMode, setHumanGateMode] = useState<HumanGateMode>(snapshot?.settings.humanGateMode ?? 'milestones')
  const [humanGateDescription, setHumanGateDescription] = useState(snapshot?.settings.humanGateDescription ?? '')
  const [maxAutoHandoffHops, setMaxAutoHandoffHops] = useState(snapshot?.settings.maxAutoHandoffHops ?? 8)
  const [maxTaskRejections, setMaxTaskRejections] = useState(snapshot?.settings.maxTaskRejections ?? 3)
  const [verificationCommandsText, setVerificationCommandsText] = useState(
    (snapshot?.settings.verificationCommands ?? []).join('\n'),
  )
  const [requireValidatorTests, setRequireValidatorTests] = useState(
    Boolean(snapshot?.settings.requireValidatorTests),
  )
  const [maxDebateRounds, setMaxDebateRounds] = useState(snapshot?.settings.maxDebateRounds ?? 2)
  const [detectingCommands, setDetectingCommands] = useState(false)
  const [workflowContent, setWorkflowContent] = useState(
    snapshot?.workflowContent ??
      snapshot?.settings.workflowContent ??
      getClientWorkflowPreset('freeform', snapshot?.workspaceIsGitRepo !== false),
  )
  const [savingWorkflow, setSavingWorkflow] = useState(false)
  const [workflowSavedMsg, setWorkflowSavedMsg] = useState<string | null>(null)
  const [workflowError, setWorkflowError] = useState<string | null>(null)

  // Save as global workflow template state
  const [tplName, setTplName] = useState('')
  const [tplDesc, setTplDesc] = useState('')
  const [savingTpl, setSavingTpl] = useState(false)
  const [tplStatusMsg, setTplStatusMsg] = useState<string | null>(null)
  const [tplError, setTplError] = useState<string | null>(null)

  const filteredTemplates = useMemo(
    () => filterTemplatesForWorkMode(templates, workMode),
    [templates, workMode],
  )

  const serverProjectSpecContent = snapshot?.projectSpecContent ?? ''
  const serverWorkflowSyncKey = useMemo(() => {
    if (!snapshot) return ''
    return JSON.stringify({
      workMode: resolveProjectWorkMode(snapshot.settings),
      workflowTemplate: snapshot.settings.workflowTemplate ?? 'freeform',
      humanGateMode: snapshot.settings.humanGateMode ?? 'milestones',
      humanGateDescription: snapshot.settings.humanGateDescription ?? '',
      maxAutoHandoffHops: snapshot.settings.maxAutoHandoffHops ?? 8,
      maxTaskRejections: snapshot.settings.maxTaskRejections ?? 3,
      verificationCommands: snapshot.settings.verificationCommands ?? [],
      requireValidatorTests: Boolean(snapshot.settings.requireValidatorTests),
      maxDebateRounds: snapshot.settings.maxDebateRounds ?? 2,
      workflowContent: snapshot.workflowContent ?? snapshot.settings.workflowContent ?? '',
    })
  }, [snapshot])

  const lastSyncedProjectSpecRef = useRef<{ readonly teamId: string; readonly content: string } | null>(
    snapshot ? { teamId: snapshot.team.id, content: serverProjectSpecContent } : null,
  )
  const lastSyncedWorkflowRef = useRef<{ readonly teamId: string; readonly key: string } | null>(
    snapshot ? { teamId: snapshot.team.id, key: serverWorkflowSyncKey } : null,
  )

  const resetWorkflowFieldsFromSnapshot = () => {
    if (!snapshot) return
    setWorkMode(resolveProjectWorkMode(snapshot.settings))
    const tplId = snapshot.settings.workflowTemplate ?? 'freeform'
    setWorkflowTemplate(tplId)
    setHumanGateMode(snapshot.settings.humanGateMode ?? 'milestones')
    setHumanGateDescription(snapshot.settings.humanGateDescription ?? '')
    setMaxAutoHandoffHops(snapshot.settings.maxAutoHandoffHops ?? 8)
    setMaxTaskRejections(snapshot.settings.maxTaskRejections ?? 3)
    setVerificationCommandsText((snapshot.settings.verificationCommands ?? []).join('\n'))
    setRequireValidatorTests(Boolean(snapshot.settings.requireValidatorTests))
    setMaxDebateRounds(snapshot.settings.maxDebateRounds ?? 2)
    const matched = templates.find(item => item.id === tplId)
    setWorkflowContent(
      snapshot.workflowContent ??
        snapshot.settings.workflowContent ??
        matched?.content ??
        getClientWorkflowPreset('freeform', snapshot.workspaceIsGitRepo !== false),
    )
  }

  useEffect(() => {
    if (!snapshot) return
    const prev = lastSyncedProjectSpecRef.current
    const teamChanged = prev?.teamId !== snapshot.team.id
    if (!teamChanged && (editingSpec || prev?.content === serverProjectSpecContent)) {
      return
    }
    lastSyncedProjectSpecRef.current = { teamId: snapshot.team.id, content: serverProjectSpecContent }
    setProjectSpecContent(serverProjectSpecContent)
    if (teamChanged) {
      setEditingSpec(false)
      setSpecStatusMsg(null)
      setSpecError(null)
    }
  }, [snapshot?.team.id, serverProjectSpecContent, editingSpec])

  useEffect(() => {
    if (!snapshot) return
    const prev = lastSyncedWorkflowRef.current
    const teamChanged = prev?.teamId !== snapshot.team.id
    if (!teamChanged && (editingWorkflow || prev?.key === serverWorkflowSyncKey)) {
      return
    }
    lastSyncedWorkflowRef.current = { teamId: snapshot.team.id, key: serverWorkflowSyncKey }
    resetWorkflowFieldsFromSnapshot()
    if (teamChanged) {
      setEditingWorkflow(false)
      setWorkflowSavedMsg(null)
      setWorkflowError(null)
    }
  }, [snapshot?.team.id, serverWorkflowSyncKey, templates, editingWorkflow])

  const handleCancelEditSpec = () => {
    setProjectSpecContent(serverProjectSpecContent)
    setSpecStatusMsg(null)
    setSpecError(null)
    setEditingSpec(false)
  }

  const handleCancelEditWorkflow = () => {
    resetWorkflowFieldsFromSnapshot()
    setWorkflowSavedMsg(null)
    setWorkflowError(null)
    setEditingWorkflow(false)
  }

  const handleSaveProjectSpec = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!snapshot || !editingSpec || typeof api.saveProjectSpec !== 'function') return
    setSavingSpec(true)
    setSpecStatusMsg(null)
    setSpecError(null)
    try {
      await api.saveProjectSpec({ teamId: snapshot.team.id, content: projectSpecContent })
      lastSyncedProjectSpecRef.current = { teamId: snapshot.team.id, content: serverProjectSpecContent }
      setEditingSpec(false)
      setSpecStatusMsg(t('projectSpecSavedMsg'))
      await onRefresh(snapshot.team.id)
    } catch (err) {
      setSpecError(err instanceof Error ? err.message : String(err))
    } finally {
      setSavingSpec(false)
    }
  }

  const handleScanProjectSpec = async () => {
    if (!snapshot || typeof api.scanProjectSpec !== 'function') return
    setScanningSpec(true)
    setSpecStatusMsg(null)
    setSpecError(null)
    try {
      const res = await api.scanProjectSpec({ teamId: snapshot.team.id, persist: false })
      setProjectSpecContent(res.content)
      setSpecStatusMsg(
        t('projectSpecScannedMsg', {
          dirs: res.summary.dirCount,
          files: res.summary.fileCount,
        }),
      )
    } catch (err) {
      setSpecError(err instanceof Error ? err.message : String(err))
    } finally {
      setScanningSpec(false)
    }
  }

  const applyTemplateToEditor = (tpl: WorkflowTemplateRecord) => {
    setWorkflowTemplate(tpl.id)
    setWorkflowContent(tpl.content)
    if (tpl.defaultHumanGateMode) {
      setHumanGateMode(tpl.defaultHumanGateMode)
    }
    if (tpl.defaultHumanGateDescription !== undefined) {
      setHumanGateDescription(tpl.defaultHumanGateDescription)
    }
    setWorkflowSavedMsg(null)
  }

  const handleSelectTemplate = (nextId: WorkflowTemplateId) => {
    setWorkflowTemplate(nextId)
    if (nextId === 'custom') {
      setWorkflowContent('')
      setWorkflowSavedMsg(null)
      return
    }
    const isGitRepo = snapshot?.workspaceIsGitRepo !== false
    const matched = templates.find(item => item.id === nextId)
    if (matched) {
      applyTemplateToEditor(matched)
    } else if (
      nextId === 'freeform' ||
      nextId === 'software-delivery' ||
      nextId === 'parallel-research' ||
      nextId === 'triad-contract'
    ) {
      setWorkflowContent(getClientWorkflowPreset(nextId, isGitRepo))
      setWorkflowSavedMsg(null)
    }
    if (
      nextId === 'triad-contract' &&
      workMode !== 'office' &&
      !verificationCommandsText.trim() &&
      snapshot?.team.workspacePath &&
      typeof api.detectProjectVerificationCommands === 'function'
    ) {
      void api
        .detectProjectVerificationCommands({ workspacePath: snapshot.team.workspacePath })
        .then(res => {
          const cmds = res?.commands ?? []
          if (cmds.length > 0) {
            setVerificationCommandsText(cmds.join('\n'))
            setRequireValidatorTests(true)
          }
        })
        .catch(() => undefined)
    }
  }

  const handleDetectCommands = async () => {
    if (!snapshot || typeof api.detectProjectVerificationCommands !== 'function') return
    setDetectingCommands(true)
    try {
      const res = await api.detectProjectVerificationCommands({ workspacePath: snapshot.team.workspacePath })
      const cmds = res?.commands ?? []
      setVerificationCommandsText(cmds.join('\n'))
      if (cmds.length > 0) setRequireValidatorTests(true)
    } catch {
      // ignore detection error
    } finally {
      setDetectingCommands(false)
    }
  }

  const handleSelectWorkMode = (nextMode: WorkMode) => {
    setWorkMode(nextMode)
    if (workflowTemplate !== 'custom') {
      const nextAllowed = filterTemplatesForWorkMode(templates, nextMode)
      if (!nextAllowed.some(tpl => tpl.id === workflowTemplate)) {
        const freeform = nextAllowed.find(tpl => tpl.id === 'freeform')
        if (freeform) {
          applyTemplateToEditor(freeform)
        } else {
          setWorkflowTemplate('freeform')
          setWorkflowContent(getClientWorkflowPreset('freeform', snapshot?.workspaceIsGitRepo !== false))
        }
      }
    }
    setWorkflowSavedMsg(null)
  }

  const handleSaveCollaborationWorkflow = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!snapshot || !editingWorkflow) return
    setSavingWorkflow(true)
    setWorkflowSavedMsg(null)
    setWorkflowError(null)
    try {
      const parsedCommands = verificationCommandsText
        .split(/\r?\n/)
        .map(line => line.trim())
        .filter(Boolean)
      await api.updateSettings(snapshot.team.id, {
        workMode,
        workflowTemplate,
        humanGateMode,
        humanGateDescription: humanGateMode === 'custom' ? humanGateDescription.trim() : '',
        maxAutoHandoffHops: Math.max(1, Math.min(50, Number.isFinite(maxAutoHandoffHops) ? Math.round(maxAutoHandoffHops) : 8)),
        maxTaskRejections: Math.max(1, Math.min(20, Number.isFinite(maxTaskRejections) ? Math.round(maxTaskRejections) : 3)),
        workflowContent,
        verificationCommands: parsedCommands,
        requireValidatorTests,
        maxDebateRounds: Math.max(1, Math.min(10, Number.isFinite(maxDebateRounds) ? Math.round(maxDebateRounds) : 2)),
      })
      lastSyncedWorkflowRef.current = { teamId: snapshot.team.id, key: serverWorkflowSyncKey }
      setEditingWorkflow(false)
      setWorkflowSavedMsg(t('workflowPageSavedMsg'))
      await onRefresh(snapshot.team.id)
    } catch (err) {
      setWorkflowError(err instanceof Error ? err.message : String(err))
    } finally {
      setSavingWorkflow(false)
    }
  }

  const handleSaveGlobalTemplate = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!tplName.trim() || !workflowContent.trim()) return
    if (typeof api.saveWorkflowTemplate !== 'function') return
    setSavingTpl(true)
    setTplStatusMsg(null)
    setTplError(null)
    try {
      const saved = await api.saveWorkflowTemplate({
        name: tplName.trim(),
        description: tplDesc.trim(),
        content: workflowContent,
        defaultHumanGateMode: humanGateMode,
        defaultHumanGateDescription: humanGateMode === 'custom' ? humanGateDescription.trim() : '',
      })
      // Only update the project's local template selector when actively editing the project's collaboration spec;
      // in read-only mode, saving a snapshot as a reusable global template does not alter the active project setting.
      if (editingWorkflow) {
        setWorkflowTemplate(saved.id)
      }
      setTplName('')
      setTplDesc('')
      setTplStatusMsg(t('workflowTemplateSavedMsg', { name: saved.name }))
      if (onRefreshAll) {
        await onRefreshAll()
      } else if (snapshot) {
        await onRefresh(snapshot.team.id)
      }
    } catch (err) {
      setTplError(err instanceof Error ? err.message : String(err))
    } finally {
      setSavingTpl(false)
    }
  }

  const formId = React.useId()
  const project = subTab === 'project'
  const editing = project ? editingSpec : editingWorkflow
  const saving = project ? savingSpec : savingWorkflow
  const status = project ? specStatusMsg : workflowSavedMsg
  const error = project ? specError : workflowError

  function startEditing() {
    if (project) {
      setSpecStatusMsg(null)
      setSpecError(null)
      setEditingSpec(true)
    } else {
      setWorkflowSavedMsg(null)
      setWorkflowError(null)
      setEditingWorkflow(true)
    }
  }

  return (
    <ProjectPage title={t('tabWorkflow')} selectId="tc-workflow-project-select" teams={teams}
      teamId={snapshot?.team.id} onSelectTeam={onSelectTeam} disableProjectSelect={editing || saving}>
      <div className={ui.toolbar}>
        <nav aria-label={t('tabWorkflow')}>
          <button type="button" aria-pressed={project} disabled={editing || saving} onClick={() => onSelectSubTab('project')}>
            {t('specSubTabProject')}
          </button>
          <button type="button" aria-pressed={!project} disabled={editing || saving} onClick={() => onSelectSubTab('collaboration')}>
            {t('specSubTabCollaboration')}
          </button>
        </nav>
        {snapshot && (
          <div className={ui.actions}>
            {project && (
              <button type="button" className={ui.soft} disabled={!editingSpec || scanningSpec || !api.scanProjectSpec}
                onClick={() => void handleScanProjectSpec()}>
                <PageIcon name="scan" />{t(scanningSpec ? 'projectSpecScanningBtn' : 'projectSpecScanBtn')}
              </button>
            )}
            {editing ? (
              <>
                <button type="button" disabled={saving} onClick={project ? handleCancelEditSpec : handleCancelEditWorkflow}>
                  {t('cancel')}
                </button>
                <button type="submit" form={formId} className={ui.primary} disabled={saving || (project && !api.saveProjectSpec)}>
                  <PageIcon name="save" />{t(project ? 'projectSpecSaveBtn' : 'workflowPageSaveProjectBtn')}
                </button>
              </>
            ) : (
              <button type="button" className={ui.primary} onClick={startEditing}>
                <PageIcon name="edit" />{t('workflowEditBtn')}
              </button>
            )}
          </div>
        )}
      </div>

      <div className={ui.scroll} key={subTab}>
        {!snapshot ? <p className={ui.empty}>{t('workflowNoProjects')}</p> : (
          <div className={project ? undefined : ui.workflowGrid}>
            <form id={formId} className={ui.document} onSubmit={project ? handleSaveProjectSpec : handleSaveCollaborationWorkflow}>
              <div className={ui.identity}>
                <span className={ui.mark} data-tone={project ? 'blue' : 'violet'}>
                  <PageIcon name={project ? 'file' : 'flow'} />
                </span>
                <div>
                  <h2>{t(project ? 'specSubTabProject' : 'settingsWorkflowHeading')}</h2>
                  <div className={ui.mono}>{project ? '.team-craft/PROJECT.md' : '.team-craft/WORKFLOW.md'}</div>
                </div>
              </div>
              {status && <p className={ui.notice} role="status">{status}</p>}
              {error && <p className={ui.error} role="alert">{error}</p>}
              {project ? (
                <>
                  <p className={ui.note}>{t('projectSpecHint')}</p>
                  <textarea className={ui.editor} id="tc-project-spec-content" aria-label={t('projectSpecHeading')}
                    rows={22} disabled={!editingSpec} value={projectSpecContent}
                    placeholder={t('projectSpecPlaceholder')} onChange={e => setProjectSpecContent(e.target.value)} />
                </>
              ) : (
                <>
                  <div className={ui.preset}>
                    <div className={ui.field}>
                      <label htmlFor="tc-workflow-work-mode">{t('settingsWorkModeLabel')}</label>
                      <select id="tc-workflow-work-mode" disabled={!editingWorkflow} value={workMode}
                        onChange={e => handleSelectWorkMode(e.target.value as WorkMode)}>
                        <option value="code">{t('workModeCode')}</option>
                        <option value="office">{t('workModeOffice')}</option>
                      </select>
                    </div>
                    <div className={ui.field}>
                      <label htmlFor="tc-workflow-template-select">{t('settingsWorkflowTemplateLabel')}</label>
                      <select id="tc-workflow-template-select" disabled={!editingWorkflow} value={workflowTemplate}
                        onChange={e => handleSelectTemplate(e.target.value)}>
                        {filteredTemplates.map(tpl => (
                          <option key={tpl.id} value={tpl.id}>
                            {formatWorkflowTemplateLabel(t, tpl)}
                            {!tpl.builtin ? ` (${t('workflowCustomGlobalBadge')})` : ''}
                          </option>
                        ))}
                        <option value="custom">{t('settingsWorkflowTemplateCustom')}</option>
                      </select>
                    </div>
                  </div>
                  <div className={ui.field}>
                    <label htmlFor="tc-workflow-content">{t('settingsWorkflowContentLabel')}</label>
                    <textarea id="tc-workflow-content" rows={14} disabled={!editingWorkflow}
                      value={workflowContent} onChange={e => setWorkflowContent(e.target.value)} />
                  </div>

                  {workflowTemplate === 'triad-contract' && (
                    <section className={ui.section}>
                      <div className={ui.between}>
                        <h3 data-tone="teal"><PageIcon name="shield" />{t('triadConfigBoxHeading')}</h3>
                        {api.detectProjectVerificationCommands && (
                          <button type="button" className={ui.soft} disabled={!editingWorkflow || detectingCommands}
                            onClick={() => void handleDetectCommands()}>
                            <PageIcon name="scan" />{t('triadDetectCmdsBtn')}
                          </button>
                        )}
                      </div>
                      <div className={ui.field}>
                        <label htmlFor="tc-workflow-verify-commands">{t('triadVerifyCmdsLabel')}</label>
                        <textarea id="tc-workflow-verify-commands" rows={3} disabled={!editingWorkflow}
                          value={verificationCommandsText} onChange={e => setVerificationCommandsText(e.target.value)}
                          placeholder={t('triadVerifyCmdsPlaceholder')} />
                      </div>
                      <label className={ui.check}>
                        <input id="tc-workflow-require-validator-tests" type="checkbox" disabled={!editingWorkflow}
                          checked={requireValidatorTests} onChange={e => setRequireValidatorTests(e.target.checked)} />
                        <span>{t('triadRequireValidatorTestsLabel')}</span>
                      </label>
                      <div className={ui.field}>
                        <label htmlFor="tc-workflow-max-debate-rounds">{t('triadMaxDebateRoundsLabel')}</label>
                        <input id="tc-workflow-max-debate-rounds" type="number" min={1} max={10}
                          disabled={!editingWorkflow} value={maxDebateRounds}
                          onChange={e => setMaxDebateRounds(Number(e.target.value))} />
                      </div>
                    </section>
                  )}

                  <section className={ui.section}>
                    <h3 data-tone="violet"><PageIcon name="flow" />{t('settingsHumanGateBoxHeading')}</h3>
                    <div className={ui.field}>
                      <label htmlFor="tc-workflow-human-gate-mode">{t('settingsHumanGateModeLabel')}</label>
                      <select id="tc-workflow-human-gate-mode" disabled={!editingWorkflow} value={humanGateMode}
                        onChange={e => setHumanGateMode(e.target.value as HumanGateMode)}>
                        <option value="milestones">
                          {t(workflowTemplate === 'triad-contract' ? 'settingsHumanGateMilestonesTriad' : 'settingsHumanGateMilestones')}
                        </option>
                        <option value="exceptions_only">{t('settingsHumanGateExceptions')}</option>
                        <option value="custom">{t('settingsHumanGateCustom')}</option>
                      </select>
                    </div>
                    {humanGateMode === 'custom' && (
                      <div className={ui.field}>
                        <label htmlFor="tc-workflow-human-gate-desc">{t('settingsHumanGateDescLabel')}</label>
                        <textarea id="tc-workflow-human-gate-desc" rows={3} disabled={!editingWorkflow}
                          value={humanGateDescription} onChange={e => setHumanGateDescription(e.target.value)}
                          placeholder={t('settingsHumanGateDescPlaceholder')} />
                        {!humanGateDescription.trim() && (
                          <div data-tc-human-gate-empty-hint="" className={ui.warning}>
                            {t('settingsHumanGateCustomEmptyHint')}
                          </div>
                        )}
                      </div>
                    )}
                    <div className={ui.limits}>
                      <div className={ui.field}>
                        <label htmlFor="tc-workflow-max-hops">{t('settingsMaxAutoHandoffHops')}</label>
                        <input id="tc-workflow-max-hops" type="number" min={1} max={50} disabled={!editingWorkflow}
                          value={maxAutoHandoffHops} onChange={e => setMaxAutoHandoffHops(Number(e.target.value))} />
                      </div>
                      <div className={ui.field}>
                        <label htmlFor="tc-workflow-max-rejections">{t('settingsMaxTaskRejections')}</label>
                        <input id="tc-workflow-max-rejections" type="number" min={1} max={20} disabled={!editingWorkflow}
                          value={maxTaskRejections} onChange={e => setMaxTaskRejections(Number(e.target.value))} />
                      </div>
                    </div>
                  </section>
                </>
              )}
            </form>
            {!project && (
              <aside className={ui.templates}>
                <form onSubmit={handleSaveGlobalTemplate}>
                  <h3 data-tone="violet"><PageIcon name="layers" />{t('workflowSaveTemplateHeading')}</h3>
                  <p className={ui.note}>{t('workflowGlobalTemplatesHint')}</p>
                  <div className={ui.field}>
                    <label htmlFor="tc-global-tpl-name">{t('workflowTemplateNameLabel')}</label>
                    <input id="tc-global-tpl-name" value={tplName} onChange={e => setTplName(e.target.value)}
                      placeholder={t('workflowTemplateNamePlaceholder')} />
                  </div>
                  <div className={ui.field}>
                    <label htmlFor="tc-global-tpl-desc">{t('workflowTemplateDescLabel')}</label>
                    <input id="tc-global-tpl-desc" value={tplDesc} onChange={e => setTplDesc(e.target.value)}
                      placeholder={t('workflowTemplateDescPlaceholder')} />
                  </div>
                  <button type="submit" className={ui.soft}
                    disabled={savingTpl || !tplName.trim() || !workflowContent.trim() || !api.saveWorkflowTemplate}>
                    <PageIcon name="save" />{t('workflowSaveTemplateBtn')}
                  </button>
                  {tplStatusMsg && <p className={ui.notice} role="status">{tplStatusMsg}</p>}
                  {tplError && <p className={ui.error} role="alert">{tplError}</p>}
                </form>
              </aside>
            )}
          </div>
        )}
      </div>
    </ProjectPage>
  )
}
