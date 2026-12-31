import React, { useEffect, useRef, useState } from 'react'
import type { Approval, PermissionDecision, TeamSnapshot } from '@magic-agents/dsh-team-craft/shared'
import type { TeamCraftClientApi } from '../types.js'
import { formatApprovalState, useI18n } from '../i18n.js'
import { PageIcon, ProjectPage } from './ProjectPage.js'
import { BoardActor, ProjectBar, useBoardProjects } from './ProjectBoard.js'
import ui from './project-page.module.css'
import board from './project-board.module.css'

export interface ApprovalsPageProps {
  readonly snapshots: readonly TeamSnapshot[]
  readonly activeTeamId?: string
  readonly api: TeamCraftClientApi
  readonly onRefresh: (teamId: string) => Promise<void>
}

const pendingCount = (snap: TeamSnapshot) => snap.approvals.filter(a => a.state === 'pending').length

const requestIcons = {
  shell_exec: ['terminal', 'blue'],
  fs_write: ['file', 'violet'],
  network: ['globe', 'teal'],
  mcp_tool: ['plug', 'teal'],
  other: ['shield', 'gray'],
} as const

const decisionTones = {
  approved_once: 'teal', approved_always: 'blue', denied: 'red', timed_out: 'gray', pending: 'amber',
}

function RequestDetail({ detail }: { detail: NonNullable<Approval['detail']> }) {
  const json = JSON.stringify(detail, null, 2)
  return (
    <pre className={board.json}>
      {json.split(/("(?:[^"\\]|\\.)*"\s*:?)/g).map((part, i) =>
        i % 2 ? <span key={i} data-tone={part.endsWith(':') ? 'violet' : 'teal'}>{part}</span> : part,
      )}
    </pre>
  )
}

interface QueueProps extends Pick<ApprovalsPageProps, 'api' | 'onRefresh'> {
  snap: TeamSnapshot
  collapsed: boolean
  onToggle: () => void
}

function ApprovalQueue({ snap, collapsed, onToggle, api, onRefresh }: QueueProps) {
  const { t, lang } = useI18n()
  const [selectedId, setSelectedId] = useState<string>()
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string>()
  const [expiredNoticeId, setExpiredNoticeId] = useState<string>()
  const [expiryRetry, setExpiryRetry] = useState(0)
  const { team, members } = snap
  const pending = snap.approvals.filter(a => a.state === 'pending')
  const history = snap.approvals.filter(a => a.state !== 'pending')
  const selected = pending.find(a => a.id === selectedId) ?? pending[0]
  // A new request can arrive at the top while a reviewer is reading the details.
  useEffect(() => { setSelectedId(selected?.id) }, [selected?.id])
  const member = members.find(m => m.id === selected?.memberId)
  const [icon, tone] = requestIcons[selected?.kind ?? 'other'] ?? requestIcons.other
  const expiryTime = (a: Approval) => new Date(a.expiresAt).toLocaleTimeString(lang === 'zh' ? 'zh-CN' : 'en-US')
  const pendingHeading = t('approvalsPendingHeading', { count: pending.length })
  const historyHeading = t('approvalsHistoryHeading', { count: history.length })
  // The host expires requests when it takes a snapshot. Never grant or deny locally.
  const refresh = useRef(onRefresh)
  useEffect(() => { refresh.current = onRefresh }, [onRefresh])
  const nextExpiry = Math.min(...pending.map(a => Date.parse(a.expiresAt)).filter(Number.isFinite))
  useEffect(() => { setExpiryRetry(0) }, [nextExpiry, team.id])
  useEffect(() => {
    if (!Number.isFinite(nextExpiry) || expiryRetry >= 5) return
    const delay = expiryRetry > 0 ? 2000 : Math.max(nextExpiry - Date.now() + 100, 1000)
    let cancelled = false
    const timer = window.setTimeout(() => {
      void refresh.current(team.id)
        .then(() => {
          if (!cancelled && Date.now() >= nextExpiry) {
            setExpiryRetry(prev => prev + 1)
          }
        })
        .catch(err => {
          if (!cancelled) setError(String(err))
        })
    }, delay)
    return () => {
      cancelled = true
      window.clearTimeout(timer)
    }
  }, [expiryRetry, nextExpiry, team.id])

  const showExpiredNotice = Boolean(expiredNoticeId && pending.some(a => a.id === expiredNoticeId))

  const decide = async (request: Approval, decision: PermissionDecision) => {
    if (busy) return
    setBusy(true)
    setError(undefined)
    setExpiredNoticeId(undefined)
    try {
      const expiresAtMs = Date.parse(request.expiresAt)
      const locallyExpired = Number.isFinite(expiresAtMs) && expiresAtMs <= Date.now()
      if (!locallyExpired) {
        await api.decideApproval({ teamId: team.id, approvalId: request.id, decision })
      }
      await onRefresh(team.id)
      if (locallyExpired) {
        setExpiredNoticeId(request.id)
      }
      const index = pending.indexOf(request)
      setSelectedId((pending[index + 1] ?? pending[index - 1])?.id)
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
    } finally {
      setBusy(false)
    }
  }

  return (
    <section className={board.group} data-tc-approvals-project={team.id}>
      <ProjectBar team={team} label={t('approvalsProjectToggleAria', { name: team.name })}
        collapsed={collapsed} onToggle={onToggle}>
        {collapsed && (
          <>
            <span className={ui.tag} data-tone={pending.length ? 'amber' : 'gray'}>{pendingHeading}</span>
            <span className={ui.tag} data-tone="gray">{historyHeading}</span>
          </>
        )}
      </ProjectBar>
      {!collapsed && (
        <>
          {error && <div className={board.error} role="alert">{error}</div>}
          {!error && showExpiredNotice && <div className={board.error} role="alert">{t('approvalsExpiredHint')}</div>}
          <div data-tc-approval-module="pending">
            {!selected ? (
              <div className={board.clear}>
                <span className={ui.mark} data-tone="teal"><PageIcon name="done" /></span>
                <h3>{t('approvalsEmpty')}</h3>
              </div>
            ) : (
              <div className={board.queue}>
                <div className={board.requests}>
                  <h3>{pendingHeading}</h3>
                  {pending.map(a => (
                    <button type="button" key={a.id} className={board.request}
                      aria-pressed={a.id === selected.id} disabled={busy}
                      onClick={() => { setSelectedId(a.id); setError(undefined); setExpiredNoticeId(undefined) }}>
                      <span className={ui.between}>
                        <BoardActor members={members} id={a.memberId} />
                        <time dateTime={a.expiresAt}><PageIcon name="time" />{t('approvalsExpiresAt', { time: expiryTime(a) })}</time>
                      </span>
                      <span className={board.summary}>{a.summary}</span>
                      <span className={ui.mono}>{a.action}</span>
                    </button>
                  ))}
                </div>
                <section key={selected.id} className={board.detail} aria-label={t('approvalsDetail')}>
                  <div className={ui.between}>
                    <div className={ui.identity}>
                      <span className={ui.mark} data-tone={tone}><PageIcon name={icon} /></span>
                      <div>
                        <h2>{selected.action}</h2>
                        <small>@{member?.handle ?? selected.memberId}
                          {member?.displayName && member.displayName !== member.handle && ' · ' + member.displayName}
                        </small>
                      </div>
                    </div>
                    <div className={board.expiry}>
                      <small>{t('approvalsExpiryLabel')}</small>
                      <time dateTime={selected.expiresAt}><PageIcon name="time" />{expiryTime(selected)}</time>
                    </div>
                  </div>
                  <div className={board.statement}>
                    <h4>{t('approvalsSummary')}</h4>
                    <p>{selected.summary}</p>
                  </div>
                  {selected.detail && (
                    <div>
                      <h4>{t('approvalsDetail')}</h4>
                      <RequestDetail detail={selected.detail} />
                    </div>
                  )}
                  <div className={board.decisions}>
                    <button type="button" className={ui.primary} disabled={busy}
                      onClick={() => void decide(selected, 'approved_once')}>
                      <PageIcon name="check" />{t('approvalsAllowOnce')}
                    </button>
                    <button type="button" className={board.outline} disabled={busy}
                      onClick={() => void decide(selected, 'approved_always')}>
                      <PageIcon name="shield" />{t('approvalsAllowAlways')}
                    </button>
                    <button type="button" className={board.danger} disabled={busy}
                      onClick={() => void decide(selected, 'denied')}>
                      <PageIcon name="cross" />{t('approvalsDeny')}
                    </button>
                  </div>
                </section>
              </div>
            )}
          </div>
          <section className={board.recent} data-tc-approval-module="history">
            <h3 data-tone="violet"><PageIcon name="history" />{historyHeading}</h3>
            {!history.length ? <p className={ui.empty}>{t('approvalsHistoryEmpty')}</p> : (
              <table className={board.records}>
                <thead>
                  <tr>
                    <th>{t('approvalsMember')}</th>
                    <th>{t('approvalsAction')}</th>
                    <th>{t('approvalsResult')}</th>
                    <th>{t('approvalsDecider')}</th>
                  </tr>
                </thead>
                <tbody>
                  {history.map(a => (
                    <tr key={a.id}>
                      <td><BoardActor members={members} id={a.memberId} /></td>
                      <td className={ui.mono}>{a.action}</td>
                      <td>
                        <span className={ui.tag} data-tone={decisionTones[a.state] ?? 'gray'}>
                          <span className={ui.state}>{formatApprovalState(t, a.state)}</span>
                        </span>
                      </td>
                      <td data-label={t('approvalsDecider')}>{a.decidedBy ?? t('system')}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </section>
        </>
      )}
    </section>
  )
}

export function ApprovalsPage({ snapshots, activeTeamId, api, onRefresh }: ApprovalsPageProps): React.ReactElement {
  const { t } = useI18n()
  const { selector, visible, collapsed, toggle } = useBoardProjects(snapshots, activeTeamId, pendingCount)
  const count = visible.reduce((sum, snap) => sum + pendingCount(snap), 0)
  return (
    <ProjectPage title={t('tabApprovals')} selectId="tc-approvals-project-filter" {...selector}
      headerAction={
        <span className={ui.tag} data-tone={count ? 'amber' : 'gray'}>
          <span className={ui.state}>{t('approvalsPendingHeading', { count })}</span>
        </span>
      }>
      <div className={ui.scroll}>
        <div className={board.policy}><PageIcon name="shield" />{t('approvalsDescription')}</div>
        {visible.map(snap => (
          <ApprovalQueue key={snap.team.id} snap={snap} collapsed={!!collapsed[snap.team.id]}
            onToggle={() => toggle(snap.team.id)} api={api} onRefresh={onRefresh} />
        ))}
      </div>
    </ProjectPage>
  )
}
