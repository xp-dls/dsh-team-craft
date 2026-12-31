import React, { useEffect, useId, useRef, useState } from 'react'
import type { Task, TaskDiffResult, TeamSnapshot } from '@magic-agents/dsh-team-craft/shared'
import { CLIENT_HUMAN_ACTOR_ID as HUMAN, type TeamCraftClientApi } from '../types.js'
import { formatTaskStatus, useI18n } from '../i18n.js'
import { PageIcon } from './ProjectPage.js'
import { BoardActor } from './ProjectBoard.js'
import ui from './project-page.module.css'
import board from './project-board.module.css'

function getTaskDisplayBranch(task: Task, workspaceIsGitRepo?: boolean): string | undefined {
  if (workspaceIsGitRepo === false) return undefined
  const raw = (task.sourceBranch ?? task.branch)?.trim()
  if (!raw) return undefined
  const sha = (task.sourceCommitSha ?? task.commitSha)?.trim()
  if (!sha && raw.toUpperCase() === 'HEAD') return undefined
  return raw
}

export function isTaskMergeableToMain(task: Task, workspaceIsGitRepo?: boolean): boolean {
  if (workspaceIsGitRepo === false) return false
  if (task.mergeCommitSha) return false
  if (task.workspaceMode === 'shared') return false
  const sha = (task.sourceCommitSha ?? task.commitSha)?.trim()
  if (sha) return true
  const branch = (task.sourceBranch ?? task.branch)?.trim()
  return Boolean(branch && branch.toUpperCase() !== 'HEAD')
}

interface TaskProps {
  snap: TeamSnapshot
  task: Task
}

export function TaskFlags({ task, detailed }: { task: Task; detailed?: boolean }) {
  const { t } = useI18n()
  return (
    <span className={board.flags}>
      {task.kind === 'review_merge' && <span className={ui.tag} data-tone="violet">{t('tasksReviewMergeBadge')}</span>}
      {task.stage && task.stage !== 'review_merge' && (
        <span className={ui.tag} data-tone="gray">{t('tasksStageBadge', { stage: task.stage })}</span>
      )}
      {!!task.rejectionCount && (
        <span className={ui.tag} data-tone="red">{t('tasksRejectionsBadge', { count: task.rejectionCount })}</span>
      )}
      {!detailed && task.status === 'blocked' && <span className={ui.tag} data-tone="red">{t('tasksBlockedBadge')}</span>}
      {!detailed && task.status === 'paused' && <span className={ui.tag} data-tone="amber">{t('tasksPausedBadge')}</span>}
      {task.status === 'review' && (!task.reviewerMemberId || task.reviewerMemberId === HUMAN) && (
        <span className={ui.tag} data-tone="amber">{t('taskNeedsHumanConfirm')}</span>
      )}
      {task.mergeCommitSha && <span className={ui.tag} data-tone="teal">{t('tasksMergedBadge')}</span>}
    </span>
  )
}

export function TaskMeta({ task, snap, detailed }: TaskProps & { detailed?: boolean }) {
  const { t, lang } = useI18n()
  const branch = getTaskDisplayBranch(task, snap.workspaceIsGitRepo)
  const sha = task.sourceCommitSha ?? task.commitSha
  return (
    <>
      <span className={board.people}>
        <BoardActor id={task.ownerMemberId} members={snap.members} label={t('tasksFilterOwner')} />
        <BoardActor id={task.reviewerMemberId} members={snap.members} label={t('tasksFilterReviewer')} />
      </span>
      {detailed ? (
        <span className={board.bits}>
          {task.workspaceMode && <span>{t('tasksDetailMetaMode', { mode: task.workspaceMode })}</span>}
          <span>{t('tasksDetailMetaUpdated', {
            time: new Date(task.updatedAt).toLocaleString(lang === 'zh' ? 'zh-CN' : 'en-US'),
          })}</span>
        </span>
      ) : (
        <span className={board.bits}>
          {!!task.dependsOn?.length && <span><PageIcon name="flow" />{t('tasksCardDepsCount', { count: task.dependsOn.length })}</span>}
          {!!task.artifacts?.length && <span><PageIcon name="file" />{t('tasksCardArtifactsCount', { count: task.artifacts.length })}</span>}
        </span>
      )}
      {branch && (
        <span className={board.branch}>
          <PageIcon name="branch" />
          {t('tasksBranchLine', { branch: branch + (sha ? ' @ ' + sha.slice(0, detailed ? 10 : 7) : '') })}
        </span>
      )}
      {task.mergeCommitSha && (
        <span className={board.branch}>{t('tasksMergeCommitLine', { sha: task.mergeCommitSha.slice(0, detailed ? 10 : 8) })}</span>
      )}
    </>
  )
}

export function EvidenceBadges({ task }: { task: Task }) {
  const { t } = useI18n()
  const ev = task.verificationEvidence
  if (!ev) return null
  const { commands = [], checklist = [], diffStat: diff, validatorTestFiles } = ev
  const checksPassed = checklist.filter(item => item.status === 'pass').length
  return (
    <span className={board.proof}>
      {commands.length > 0 && (
        <span className={ui.tag} data-tone={ev.allPassed ? 'teal' : 'red'}>
          {t(ev.allPassed ? 'tasksEvidenceBadgePass' : 'tasksEvidenceBadgeFail', {
            passed: commands.filter(c => c.passed).length, total: commands.length,
          })}
        </span>
      )}
      {checklist.length > 0 && (
        <span className={ui.tag} data-tone={checklist.some(c => c.status === 'fail') ? 'red'
          : checksPassed === checklist.length ? 'teal' : 'amber'}>
          {t('tasksEvidenceBadgeChecklist', { passed: checksPassed, total: checklist.length })}
        </span>
      )}
      {diff && (
        <span className={ui.tag} data-tone={diff.insertions + diff.deletions > 500 ? 'amber' : 'gray'}>
          {t('tasksEvidenceBadgeDiff', { files: diff.filesChanged, ins: diff.insertions, del: diff.deletions })}
        </span>
      )}
      {!!validatorTestFiles?.length && (
        <span className={ui.tag} data-tone="gray">{t('tasksEvidenceBadgeTests', { count: validatorTestFiles.length })}</span>
      )}
    </span>
  )
}

interface PanelProps {
  heading: string
  caption?: string
  confirm?: boolean
  busy: boolean
  onClose: () => void
  children: React.ReactNode
}

export function TaskPanel({ heading, caption, confirm, busy, onClose, children }: PanelProps) {
  const { t } = useI18n()
  const panel = useRef<HTMLDivElement>(null)
  const headingId = useId()
  useEffect(() => {
    const previous = document.activeElement
    const node = panel.current!
    const focusTarget = (node.querySelector('input') ?? node.querySelector('button'))
    focusTarget?.focus()
    return () => { if (previous instanceof HTMLElement) previous.focus({ preventScroll: true }) }
  }, [])

  useEffect(() => {
    function onKeyDown(e: KeyboardEvent) {
      if (e.isComposing || e.defaultPrevented) return
      if (e.key === 'Escape' && !busy) {
        e.preventDefault()
        onClose()
        return
      }
      if (e.key !== 'Tab' || !panel.current) return
      const controls = Array.from(
        panel.current.querySelectorAll<HTMLElement>(
          'button:enabled, input:enabled, select:enabled, textarea:enabled, a[href], [tabindex]:not([tabindex="-1"])',
        ),
      ).filter(el => !el.hasAttribute('disabled') && !el.closest('[hidden], [aria-hidden="true"]'))
      if (!controls.length) {
        e.preventDefault()
        return
      }
      const first = controls[0]!
      const last = controls[controls.length - 1]!
      const active = document.activeElement
      const inside = active instanceof Node && panel.current.contains(active)
      if (!inside) {
        e.preventDefault()
        ;(e.shiftKey ? last : first).focus()
      } else if (e.shiftKey && active === first) {
        e.preventDefault()
        last.focus()
      } else if (!e.shiftKey && active === last) {
        e.preventDefault()
        first.focus()
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [busy, onClose])

  return (
    <div className={board.shade} onClick={e => { if (!busy && e.target === e.currentTarget) onClose() }}>
      <div role="dialog" ref={panel} aria-modal="true" aria-labelledby={headingId}
        className={confirm ? board.confirm : board.drawer}>
        <div className={board.drawerHead}>
          <div>
            {caption && <small>{caption}</small>}
            <h2 id={headingId}>{heading}</h2>
          </div>
          <button type="button" aria-label={t('tasksCloseBtn')} disabled={busy} onClick={onClose}>
            <PageIcon name="cross" />
          </button>
        </div>
        {children}
      </div>
    </div>
  )
}

interface CreateProps {
  snapshots: readonly TeamSnapshot[]
  initialTeamId: string
  api: TeamCraftClientApi
  onCreated: (id: string) => void
  onClose: () => void
}

export function CreateTaskPanel({ snapshots, initialTeamId, api, onCreated, onClose }: CreateProps) {
  const { t } = useI18n()
  const [teamId, setTeamId] = useState(initialTeamId)
  const [title, setTitle] = useState('')
  const [description, setDescription] = useState('')
  const [acceptance, setAcceptance] = useState('')
  const [owner, setOwner] = useState('')
  const [reviewer, setReviewer] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string>()
  const snap = snapshots.find(s => s.team.id === teamId)
  const clash = !!owner && owner === reviewer
  const options = snap?.members.filter(m => m.state !== 'archived').map(m => (
    <option key={m.id} value={m.id}>
      @{m.handle}{m.displayName && m.displayName !== m.handle ? ' (' + m.displayName + ')' : ''}
    </option>
  ))

  async function submit(e: React.FormEvent) {
    e.preventDefault()
    if (!snap || busy || !title.trim() || clash) return
    setBusy(true)
    setError(undefined)
    try {
      await api.createTask({
        teamId, title: title.trim(), description: description.trim(), acceptance: acceptance.trim(),
        ...(owner ? { ownerMemberId: owner } : {}),
        ...(reviewer ? { reviewerMemberId: reviewer } : {}),
      })
      onCreated(teamId)
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
      setBusy(false)
    }
  }

  return (
    <TaskPanel heading={t('tasksCreateHeading')} caption={t('tabTasks')} busy={busy} onClose={onClose}>
      <form onSubmit={submit} className={board.create}>
        <div className={board.drawerBody}>
          <div className={ui.field}>
            {snapshots.length === 1 && snap ? (
              <>
                <span>{t('tasksProjectLabel')}</span>
                <strong>{snap.team.name} ({snap.team.workspacePath})</strong>
              </>
            ) : (
              <>
                <label htmlFor="tc-task-modal-project">{t('tasksProjectLabel')}</label>
                <select id="tc-task-modal-project" value={snap ? teamId : ''} disabled={busy}
                  onChange={e => {
                    setTeamId(e.target.value)
                    setOwner('')
                    setReviewer('')
                    setError(undefined)
                  }}>
                  {!snap && <option value="" disabled>{t('tasksProjectLabel')}</option>}
                  {snapshots.map(s => (
                    <option key={s.team.id} value={s.team.id}>{s.team.name} ({s.team.workspacePath})</option>
                  ))}
                </select>
              </>
            )}
          </div>
          <div className={ui.field}>
            <label htmlFor="tc-task-modal-title">{t('tasksTitleAria')} <span className={ui.error}>*</span></label>
            <input id="tc-task-modal-title" aria-label={t('tasksTitleAria')} placeholder={t('tasksTitlePlaceholder')}
              value={title} disabled={busy} onChange={e => setTitle(e.target.value)} required />
          </div>
          <div className={board.pair}>
            <div className={ui.field}>
              <label htmlFor="tc-task-modal-owner">{t('tasksOwnerAria')}</label>
              <select id="tc-task-modal-owner" value={owner} disabled={busy} onChange={e => setOwner(e.target.value)}>
                <option value="">{t('tasksOwnerOptional')}</option>
                <option value={HUMAN}>{t('humanMemberLabel')}</option>
                {options}
              </select>
            </div>
            <div className={ui.field}>
              <label htmlFor="tc-task-modal-reviewer">{t('tasksReviewerAria')}</label>
              <select id="tc-task-modal-reviewer" value={reviewer} disabled={busy} onChange={e => setReviewer(e.target.value)}>
                <option value="">{t('tasksReviewerOptional')}</option>
                <option value={HUMAN}>{t('humanMemberLabel')}</option>
                {options}
              </select>
            </div>
          </div>
          {clash && <p role="alert" className={ui.error}>{t('tasksSameOwnerReviewerError')}</p>}
          <div className={ui.field}>
            <label htmlFor="tc-task-modal-desc">{t('tasksDescAria')}</label>
            <textarea id="tc-task-modal-desc" rows={4} value={description} disabled={busy} placeholder={t('tasksDescPlaceholder')}
              onChange={e => setDescription(e.target.value)} />
          </div>
          <div className={ui.field}>
            <label htmlFor="tc-task-modal-acceptance">{t('tasksAcceptanceAria')}</label>
            <textarea id="tc-task-modal-acceptance" rows={3} value={acceptance} disabled={busy}
              placeholder={t('tasksAcceptancePlaceholder')} onChange={e => setAcceptance(e.target.value)} />
          </div>
        </div>
        {error && <div className={board.error} role="alert">{error}</div>}
        <div className={board.drawerFoot}>
          <button type="button" disabled={busy} onClick={onClose}>{t('cancel')}</button>
          <button type="submit" className={ui.primary} disabled={!snap || busy || !title.trim() || clash}>
            {t(busy ? 'tasksCreatingBtn' : 'tasksCreateBtn')}
          </button>
        </div>
      </form>
    </TaskPanel>
  )
}

function TaskDiff({ task, snap, api }: TaskProps & { api: TeamCraftClientApi }) {
  const { t } = useI18n()
  const [diff, setDiff] = useState<TaskDiffResult>()
  const [error, setError] = useState<string>()
  const [loadedTaskId, setLoadedTaskId] = useState<string>()
  const teamId = snap.team.id
  const displayBranch = getTaskDisplayBranch(task, snap.workspaceIsGitRepo) ?? ''
  const mergeable = isTaskMergeableToMain(task, snap.workspaceIsGitRepo)
  const canLoad = !!(task.verificationEvidence || mergeable || displayBranch)
  const diffRev = [
    displayBranch,
    task.sourceCommitSha ?? task.commitSha ?? '',
    task.mergeCommitSha ?? '',
    task.verificationEvidence?.diffStat
      ? `${task.verificationEvidence.diffStat.filesChanged}:${task.verificationEvidence.diffStat.insertions}:${task.verificationEvidence.diffStat.deletions}`
      : '',
  ].join('|')

  useEffect(() => {
    if (!canLoad || !api.getTaskDiff) {
      setDiff(undefined)
      setError(undefined)
      setLoadedTaskId(undefined)
      return
    }
    let stale = false
    setError(undefined)
    if (loadedTaskId !== task.id) {
      setDiff(undefined)
    }
    void api.getTaskDiff({ teamId, taskId: task.id })
      .then(result => {
        if (!stale) {
          setDiff(result)
          setLoadedTaskId(task.id)
        }
      })
      .catch(err => {
        if (!stale) {
          setError(err instanceof Error ? err.message : String(err))
          setLoadedTaskId(task.id)
        }
      })
    return () => { stale = true }
  }, [api, canLoad, diffRev, task.id, teamId])

  const activeDiff = loadedTaskId === task.id ? diff : undefined
  const stat = activeDiff?.diffStat ?? task.verificationEvidence?.diffStat
  const lines = stat ? stat.insertions + stat.deletions : 0
  const loading = canLoad && api.getTaskDiff && loadedTaskId !== task.id && !error
  if (!canLoad && !stat) return null
  return (
    <section>
      <h3 data-tone="violet">
        <PageIcon name="branch" />
        {stat ? t('tasksEvidenceDiffHeading', {
          files: stat.filesChanged, ins: stat.insertions, del: stat.deletions,
        }) : t('tasksEvidenceDiffGenericHeading')}
      </h3>
      {lines > 500 && <p className={ui.warning}>{t('tasksEvidenceDiffLargeWarn', { lines })}</p>}
      {stat?.files.slice(0, 15).map(file => (
        <div key={file.path} className={ui.mono}>{file.path} (+{file.insertions} / -{file.deletions})</div>
      ))}
      {loading ? <p className={ui.note}>{t('tasksEvidenceDiffLoading')}</p>
        : error ? <p role="alert" className={ui.error}>{error}</p>
        : activeDiff?.diffText ? (
          <pre>{activeDiff.diffText.split(/(?<=\n)/).map((line, index) => (
            <span key={index} data-tone={line.startsWith('+') ? 'teal' : line.startsWith('-') ? 'red' : undefined}>
              {line}
            </span>
          ))}</pre>
        ) : <p className={ui.note}>{t('tasksEvidenceDiffEmpty')}</p>}
    </section>
  )
}

export function TaskDetails({ task, snap, api }: TaskProps & { api: TeamCraftClientApi }) {
  const { t } = useI18n()
  const ev = task.verificationEvidence
  const commands = ev?.commands ?? []
  const checklist = ev?.checklist ?? []
  return (
    <div className={`${board.drawerBody} ${board.evidence}`}>
      <div className={ui.actions}>
        <span className={ui.tag} data-tone={task.status === 'done' ? 'teal' : task.status === 'review' ? 'violet'
          : task.status === 'blocked' ? 'red' : task.status === 'paused' ? 'amber' : 'blue'}>
          {formatTaskStatus(t, task.status)}
        </span>
        <TaskFlags task={task} detailed />
      </div>
      <TaskMeta task={task} snap={snap} detailed />
      <section>
        <h3><PageIcon name="file" />{t('tasksDetailDescHeading')}</h3>
        <p>{task.description || t('tasksDetailNoDesc')}</p>
      </section>
      {task.acceptance && (
        <section>
          <h3 data-tone="teal"><PageIcon name="done" />{t('tasksDetailAcceptanceHeading')}</h3>
          <p>{task.acceptance}</p>
        </section>
      )}
      {!!task.dependsOn?.length && (
        <section>
          <h3><PageIcon name="flow" />{t('tasksCardDepsCount', { count: task.dependsOn.length })}</h3>
          {task.dependsOn.map(id => {
            const dependency = snap.tasks.find(item => item.id === id)
            return <p key={id}>{dependency ? `${dependency.title} (${id})` : id}</p>
          })}
        </section>
      )}
      {!!task.artifacts?.length && (
        <section>
          <h3><PageIcon name="layers" />{t('tasksCardArtifactsCount', { count: task.artifacts.length })}</h3>
          {task.artifacts.map(path => <p key={path} className={ui.mono}>{path}</p>)}
        </section>
      )}
      {ev?.auditSummary && (
        <section>
          <h3 data-tone="violet"><PageIcon name="review" />{t('tasksEvidenceSummaryHeading')}</h3>
          <p>{ev.auditSummary}</p>
        </section>
      )}
      {!!ev?.risks?.length && (
        <section>
          <h3 data-tone="amber"><PageIcon name="alert" />{t('tasksEvidenceRisksHeading')}</h3>
          <ul>{ev.risks.map((risk, i) => <li key={i}>{risk}</li>)}</ul>
        </section>
      )}
      {checklist.length > 0 && (
        <section>
          <h3 data-tone="teal">
            <PageIcon name="log" />
            {t('tasksEvidenceChecklistHeading', {
              passed: checklist.filter(c => c.status === 'pass').length, total: checklist.length,
            })}
          </h3>
          {checklist.map((entry, i) => (
            <div key={i} className={board.item}>
              <span className={ui.tag} data-tone={entry.status === 'pass' ? 'teal' : entry.status === 'warn' ? 'amber' : 'red'}>
                {t(entry.status === 'pass' ? 'tasksCheckPass' : entry.status === 'warn' ? 'tasksCheckWarn' : 'tasksCheckFail')}
              </span>{' '}
              <strong>{entry.item}</strong>
              {entry.evidence && <small>{entry.evidence}</small>}
            </div>
          ))}
        </section>
      )}
      {(commands.length > 0 || !!ev?.validatorTestFiles?.length) && (
        <section>
          <h3 data-tone="teal">
            <PageIcon name="terminal" />
            {t('tasksEvidenceCommandsHeading', {
              passed: commands.filter(c => c.passed).length, total: commands.length,
            })}
          </h3>
          {!!ev?.validatorTestFiles?.length && (
            <small>{t('tasksEvidenceValidatorTests', { files: ev.validatorTestFiles.join(', ') })}</small>
          )}
          {commands.map((cmd, i) => (
            <div key={i} className={board.item}>
              <div className={ui.actions}>
                <code>{cmd.command}</code>
                <span className={ui.tag} data-tone={cmd.passed ? 'teal' : 'red'}>exit {cmd.exitCode}</span>
                <small>{cmd.durationMs}ms</small>
              </div>
              {cmd.outputTail && <pre>{cmd.outputTail}</pre>}
            </div>
          ))}
        </section>
      )}
      <TaskDiff task={task} snap={snap} api={api} />
    </div>
  )
}
