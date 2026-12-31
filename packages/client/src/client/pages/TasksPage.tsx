import React, { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import type { Task, TeamSnapshot } from '@magic-agents/dsh-team-craft/shared'
import { CLIENT_HUMAN_ACTOR_ID as HUMAN, type TeamCraftClientApi } from '../types.js'
import { useI18n, type I18nKey } from '../i18n.js'
import {
  EMPTY_PROJECT_TASK_FILTER,
  matchesProjectTaskFilter,
  ProjectTaskFilters,
  type ProjectTaskFilter,
} from './ProjectTaskFilters.js'
import { PageIcon, ProjectPage } from './ProjectPage.js'
import { ProjectBar, useBoardProjects } from './ProjectBoard.js'
import {
  CreateTaskPanel, EvidenceBadges, isTaskMergeableToMain, TaskDetails, TaskFlags, TaskMeta, TaskPanel,
} from './TaskPanels.js'
import theme from '../management.module.css'
import ui from './project-page.module.css'
import board from './project-board.module.css'

export interface TasksPageProps {
  readonly snapshots: readonly TeamSnapshot[]
  readonly activeTeamId?: string
  readonly api: TeamCraftClientApi
  readonly onRefresh: (teamId: string) => Promise<void>
}

const columns = [
  { status: 'open', label: 'tasksColOpen', tone: 'gray' },
  { status: 'in_progress', label: 'tasksColInProgress', tone: 'blue' },
  { status: 'review', label: 'tasksColReview', tone: 'violet' },
  { status: 'done', label: 'tasksColDone', tone: 'teal' },
] as const

const labels = {
  start: 'taskStartWork', pause: 'tasksPauseBtn', wake: 'tasksWakeOwnerBtn',
  submit: 'taskSubmitReview', done: 'taskMarkDone', resume: 'tasksResumeBtn',
  remove: 'tasksRemoveBtn', approve: 'tasksApprove', reject: 'tasksRequestChanges',
  approveMerge: 'tasksApproveAndMerge', merge: 'tasksMergeToMain',
} as const satisfies Record<string, I18nKey>

type Action = keyof typeof labels
type Panel = { kind: 'create'; teamId: string } | { kind: 'inspect' | 'remove'; teamId: string; taskId: string }

function taskActions(task: Task, snap: TeamSnapshot, api: TeamCraftClientApi): Action[] {
  const human = task.ownerMemberId === HUMAN
  const mergeable = isTaskMergeableToMain(task, snap.workspaceIsGitRepo)
  switch (task.status) {
    case 'open':
      return human ? ['start'] : []
    case 'paused':
      return api.deleteTask ? ['resume', 'remove'] : ['resume']
    case 'review':
      return mergeable ? ['reject', 'approve', 'approveMerge'] : ['reject', 'approve']
    case 'done':
      return mergeable && api.mergeTaskToMain ? ['merge'] : []
    case 'in_progress':
    case 'blocked': {
      if (human) return ['pause', 'submit', 'done']
      const owner = snap.members.find(m => m.id === task.ownerMemberId)
      const canWake = owner && !['running', 'provisioning', 'waiting_approval', 'paused', 'archived'].includes(owner.state)
        && !owner.activeRunId && !owner.pendingQueueCount
      return canWake ? ['pause', 'wake', 'done'] : ['pause', 'done']
    }
  }
}

type ActionProps = {
  actions: Action[]
  busy: boolean
  merging?: boolean
  run: (action: Action) => void
}

function ActionButtons({ actions, busy, merging, run, menu }: ActionProps & { menu?: boolean }) {
  const { t } = useI18n()
  const primary = actions.includes('submit') ? 'submit' : actions.at(-1)
  return (
    <>
      {actions.map(action => (
        <button key={action} type="button" disabled={busy} onClick={() => run(action)}
          className={action === 'reject' || action === 'remove' ? board.danger
            : !menu && action === primary ? ui.primary : undefined}>
          {t(merging && (action === 'approveMerge' || action === 'merge') ? 'tasksMerging' : labels[action])}
        </button>
      ))}
    </>
  )
}

function computeMenuCoords(anchor: HTMLElement, itemCount: number): { top: number; left: number } {
  const rect = anchor.getBoundingClientRect()
  const vw = typeof window !== 'undefined' ? window.innerWidth : 1200
  const vh = typeof window !== 'undefined' ? window.innerHeight : 800
  const width = 185
  const estHeight = Math.max(48, itemCount * 36 + 14)
  const margin = 8
  let left = rect.right - width
  if (left + width > vw - margin) left = vw - width - margin
  if (left < margin) left = margin
  let top = rect.bottom + 4
  if (top + estHeight > vh - margin && rect.top - estHeight - 4 >= margin) {
    top = rect.top - estHeight - 4
  } else if (top + estHeight > vh - margin) {
    top = Math.max(margin, vh - estHeight - margin)
  }
  return { top, left }
}

function MoreActions({ actions, busy, merging, run }: ActionProps) {
  const { t } = useI18n()
  const [open, setOpen] = useState(false)
  const [coords, setCoords] = useState<{ top: number; left: number } | null>(null)
  const container = useRef<HTMLDivElement>(null)
  const popup = useRef<HTMLDivElement>(null)
  const toggle = useRef<HTMLButtonElement>(null)

  const updateCoords = () => {
    if (!toggle.current) return
    setCoords(computeMenuCoords(toggle.current, actions.length))
  }

  useLayoutEffect(() => {
    if (!open) return
    updateCoords()
  }, [open, actions.length])

  useEffect(() => {
    if (!open) return
    function closeOutside(e: MouseEvent) {
      const target = e.target as Node | null
      if (!target) return
      if (container.current?.contains(target) || popup.current?.contains(target)) return
      setOpen(false)
    }
    function onKey(e: KeyboardEvent) {
      if (e.isComposing || e.defaultPrevented) return
      if (e.key === 'Escape') {
        e.stopPropagation()
        setOpen(false)
        toggle.current?.focus()
      }
    }
    const onReposition = () => updateCoords()
    document.addEventListener('mousedown', closeOutside)
    document.addEventListener('keydown', onKey)
    window.addEventListener('resize', onReposition)
    window.addEventListener('scroll', onReposition, true)
    return () => {
      document.removeEventListener('mousedown', closeOutside)
      document.removeEventListener('keydown', onKey)
      window.removeEventListener('resize', onReposition)
      window.removeEventListener('scroll', onReposition, true)
    }
  }, [open, actions.length])

  const menuNode = open && coords ? (
    <div
      ref={popup}
      className={`${theme.projectTheme} ${board.menu}`}
      style={{ top: coords.top, left: coords.left }}
      onBlur={e => {
        if (
          e.relatedTarget instanceof Node &&
          !container.current?.contains(e.relatedTarget) &&
          !popup.current?.contains(e.relatedTarget)
        ) {
          setOpen(false)
        }
      }}
    >
      <ActionButtons menu actions={actions} busy={busy} merging={merging} run={action => { setOpen(false); run(action) }} />
    </div>
  ) : null

  return (
    <div className={board.more} ref={container}
      onBlur={e => {
        if (
          e.relatedTarget instanceof Node &&
          !container.current?.contains(e.relatedTarget) &&
          !popup.current?.contains(e.relatedTarget)
        ) {
          setOpen(false)
        }
      }}>
      <button type="button" ref={toggle} onClick={() => setOpen(prev => !prev)}
        aria-expanded={open} aria-label={t('tasksMoreActions')} title={t('tasksMoreActions')} disabled={busy}>
        <PageIcon name="more" />
      </button>
      {menuNode && typeof document !== 'undefined' && document.body
        ? createPortal(menuNode, document.body)
        : menuNode}
    </div>
  )
}

interface CardProps extends ActionProps {
  snap: TeamSnapshot
  task: Task
  cardBusy: boolean
  inspect: () => void
}

function TaskCard({ snap, task, actions, busy, cardBusy, merging, run, inspect }: CardProps) {
  const { t } = useI18n()
  const quick = actions.find(a => ['start', 'submit', 'resume', 'wake', 'merge'].includes(a))
  const more = actions.filter(a => a !== quick)
  const needsHuman = task.status === 'review' && (!task.reviewerMemberId || task.reviewerMemberId === HUMAN)
  const evidence = task.verificationEvidence ||
    ((task.status === 'review' || task.status === 'done') && isTaskMergeableToMain(task, snap.workspaceIsGitRepo))
  return (
    <article className={board.ticket} data-task-card={task.id} data-attention={needsHuman}>
      <button type="button" className={board.open} disabled={cardBusy} onClick={inspect} aria-label={task.title}>
        <TaskFlags task={task} />
        <strong>{task.title}</strong>
        {task.description && <span className={board.desc}>{task.description}</span>}
        <TaskMeta task={task} snap={snap} />
        <EvidenceBadges task={task} />
      </button>
      <div className={board.foot}>
        <button type="button" disabled={cardBusy} onClick={inspect}>
          {evidence && <PageIcon name="review" />}
          {t(evidence ? 'tasksInspectEvidenceBtn' : 'tasksViewDetailBtn')}
        </button>
        {quick && (
          <button type="button" disabled={busy} onClick={() => run(quick)}>
            {t(quick === 'merge' && merging ? 'tasksMerging' : labels[quick])}
          </button>
        )}
        {!!more.length && <MoreActions actions={more} busy={busy} merging={merging} run={run} />}
      </div>
    </article>
  )
}

export function TasksPage({ snapshots, activeTeamId, api, onRefresh }: TasksPageProps): React.ReactElement {
  const { t } = useI18n()
  const { selector, visible, collapsed, toggle } = useBoardProjects(snapshots, activeTeamId, s => s.tasks.length)
  const [filters, setFilters] = useState<Record<string, ProjectTaskFilter>>({})
  const [panel, setPanel] = useState<Panel>()
  const [busy, setBusy] = useState<{ teamId: string; taskId: string; action: Action }>()
  const [error, setError] = useState<string>()
  const current = snapshots.find(s => s.team.id === panel?.teamId)
  const task = panel && panel.kind !== 'create' ? current?.tasks.find(t => t.id === panel.taskId) : undefined
  const creating = panel?.kind === 'create'
  const close = () => { setPanel(undefined); setError(undefined) }
  const initial = visible.find(s => s.team.id === activeTeamId) ?? visible[0]

  function merging(item: Task) {
    return busy?.teamId === item.teamId && busy.taskId === item.id &&
      (busy.action === 'merge' || busy.action === 'approveMerge')
  }

  useEffect(() => {
    if (panel && (!current || (panel.kind !== 'create' && !task) ||
      (panel.kind === 'remove' && task?.status !== 'paused'))) {
      setPanel(undefined)
    }
  }, [panel, current, task])

  async function run(item: Task, action: Action, confirmed = false) {
    if (busy) return
    const target = { teamId: item.teamId, taskId: item.id }
    setError(undefined)
    if (action === 'remove' && !confirmed) {
      setPanel({ kind: 'remove', ...target })
      return
    }
    setBusy({ ...target, action })
    try {
      switch (action) {
        case 'remove':
          if (item.status !== 'paused' || !api.deleteTask) return
          await api.deleteTask(target)
          break
        case 'merge':
          if (!api.mergeTaskToMain) return
          await api.mergeTaskToMain(target)
          break
        case 'approve':
        case 'approveMerge':
        case 'reject':
          await api.reviewTask({
            ...target, approved: action !== 'reject',
            note: t(action === 'reject' ? 'tasksChangesRequestedNote' : 'tasksApprovedNote'),
            ...(action === 'approveMerge' ? { mergeToMain: true } : {}),
          })
          break
        case 'wake':
          await api.updateTask({ ...target, wakeOwner: true,
            ...(item.status === 'blocked' ? { status: 'in_progress' as const } : {}) })
          break
        default: {
          const statuses = { start: 'in_progress', resume: 'in_progress', pause: 'paused', submit: 'review', done: 'done' } as const
          await api.updateTask({ ...target, status: statuses[action] })
        }
      }
      close()
      await onRefresh(target.teamId)
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
    } finally {
      setBusy(undefined)
    }
  }

  function created(teamId: string) {
    close()
    if (!visible.some(s => s.team.id === teamId)) selector.onSelectTeam(teamId)
    if (collapsed[teamId]) toggle(teamId)
    void onRefresh(teamId).catch(err => setError(String(err)))
  }

  return (
    <ProjectPage title={t('tabTasks')} selectId="tc-tasks-project-filter" {...selector}
      disableProjectSelect={!!panel}
      headerAction={initial && (
        <button type="button" className={ui.primary} disabled={!!panel || !!busy}
          onClick={() => { setError(undefined); setPanel({ kind: 'create', teamId: initial.team.id }) }}>
          + {t('tasksCreateBtn')}
        </button>
      )}>
      <div className={board.stage}>
        <div className={ui.scroll}>
          {error && !panel && <div className={board.error} role="alert">{error}</div>}
          {visible.map(snap => {
            const id = snap.team.id
            const filter = filters[id] ?? EMPTY_PROJECT_TASK_FILTER
            const tasks = snap.tasks.filter(item => matchesProjectTaskFilter(item, filter))
            const lanes = columns.map(col => ({
              ...col,
              items: tasks.filter(item => item.status === col.status ||
                (col.status === 'in_progress' && (item.status === 'blocked' || item.status === 'paused'))),
            }))
            return (
              <section className={board.group} key={id} data-tc-tasks-project={id}>
                <ProjectBar team={snap.team} label={t('tasksProjectToggleAria', { name: snap.team.name })}
                  collapsed={!!collapsed[id]} onToggle={() => toggle(id)}>
                  {collapsed[id] ? lanes.map(col => (
                    <span key={col.status} className={ui.tag} data-tone={col.tone}>
                      {t(col.label)} {col.items.length}
                    </span>
                  )) : (
                    <ProjectTaskFilters teamId={id} teamName={snap.team.name} members={snap.members}
                      filter={filter} onChange={next => setFilters(prev => ({ ...prev, [id]: next }))} />
                  )}
                </ProjectBar>
                {!collapsed[id] && (
                  <div className={board.board}>
                    {lanes.map(col => (
                      <section key={col.status} className={board.lane} data-tc-kanban-col={col.status}>
                        <h3 data-tone={col.tone}>
                          <PageIcon name={col.status} />{t(col.label)}
                          <span className={ui.tag}>{col.items.length}</span>
                        </h3>
                        {!col.items.length && <div className={board.empty}>{t('tasksNoItems')}</div>}
                        {col.items.map(item => (
                          <TaskCard key={item.id} task={item} snap={snap} actions={taskActions(item, snap, api)}
                            busy={!!busy} cardBusy={busy?.teamId === id && busy.taskId === item.id}
                            merging={merging(item)} run={a => void run(item, a)}
                            inspect={() => {
                              setError(undefined)
                              setPanel({ kind: 'inspect', teamId: id, taskId: item.id })
                            }} />
                        ))}
                      </section>
                    ))}
                  </div>
                )}
              </section>
            )
          })}
        </div>
        {creating && (
          <CreateTaskPanel snapshots={snapshots} initialTeamId={panel.teamId}
            api={api} onClose={close} onCreated={created} />
        )}
        {task && current && panel?.kind === 'inspect' && (
          <TaskPanel key={task.id} busy={!!busy} caption={current.team.name} onClose={close}
            heading={`${t(task.verificationEvidence ? 'tasksEvidenceModalTitle' : 'tasksDetailModalTitle')}: ${task.title}`}>
            <TaskDetails task={task} snap={current} api={api} />
            {error && <div className={board.error} role="alert">{error}</div>}
            <div className={board.drawerFoot}>
              <button type="button" className={board.outline} disabled={!!busy} onClick={close}>{t('tasksCloseBtn')}</button>
              <ActionButtons actions={taskActions(task, current, api)} busy={!!busy} merging={merging(task)}
                run={a => void run(task, a)} />
            </div>
          </TaskPanel>
        )}
        {task && panel?.kind === 'remove' && (
          <TaskPanel confirm heading={t('tasksRemoveModalTitle')} busy={!!busy} onClose={close}>
            <p>{t('tasksRemoveModalWarning', { title: task.title })}</p>
            {error && <div className={board.error} role="alert">{error}</div>}
            <div className={board.drawerFoot}>
              <button type="button" disabled={!!busy} onClick={close}>{t('cancel')}</button>
              <button type="button" className={board.remove} disabled={!!busy || task.status !== 'paused'}
                onClick={() => void run(task, 'remove', true)}>{t('tasksRemoveConfirmBtn')}</button>
            </div>
          </TaskPanel>
        )}
      </div>
    </ProjectPage>
  )
}
