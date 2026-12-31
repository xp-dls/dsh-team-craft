import React, { useEffect, useState } from 'react'
import type { RunEvent, Team, TeamSnapshot } from '@magic-agents/dsh-team-craft/shared'
import type { TeamCraftClientApi } from '../types.js'
import { formatRunStatus, useI18n } from '../i18n.js'
import { ProjectPage, PageIcon } from './ProjectPage.js'
import ui from './project-page.module.css'

export interface RunsPageProps {
  readonly teams?: readonly Team[]
  readonly activeTeamId?: string
  readonly snapshot: TeamSnapshot | undefined
  readonly api: TeamCraftClientApi
  readonly onSelectTeam?: (teamId: string) => void
  readonly onRefresh: (teamId: string) => Promise<void>
}

export function RunsPage({
  teams,
  activeTeamId,
  snapshot,
  api,
  onSelectTeam,
  onRefresh,
}: RunsPageProps): React.ReactElement {
  const { t, lang } = useI18n()
  const [selectedRunId, setSelectedRunId] = useState<string>(snapshot?.runs[0]?.id ?? '')
  const selected = snapshot?.runs.find(run => run.id === selectedRunId) ?? snapshot?.runs[0]
  const memberById = new Map((snapshot?.members ?? []).map(member => [member.id, member]))
  const [eventLog, setEventLog] = useState<{ runId: string; events: RunEvent[] }>()
  const [eventsError, setEventsError] = useState<string | null>(null)
  const [cancellingRunId, setCancellingRunId] = useState<string | null>(null)
  const [cancelError, setCancelError] = useState<string | null>(null)
  const runId = selected?.id
  const runStatus = selected?.status
  const runEndedAt = selected?.endedAt
  const runPostedCount = selected?.postedMessageIds.length ?? 0
  const runTokenTotal = selected ? selected.usage.inputTokens + selected.usage.outputTokens : 0
  const events = eventLog?.runId === runId ? eventLog?.events ?? [] : []

  useEffect(() => {
    if (!runId) {
      setEventsError(null)
      return
    }
    let cancelled = false
    setEventsError(null)
    void api
      .listRunEvents(runId)
      .then(list => {
        if (!cancelled) setEventLog({ runId, events: list })
      })
      .catch(err => {
        if (!cancelled) {
          setEventsError(err instanceof Error ? err.message : String(err))
        }
      })
    return () => {
      cancelled = true
    }
  }, [api, runId, runStatus, runEndedAt, runPostedCount, runTokenTotal])

  const handleCancelRun = async (teamId: string, targetRunId: string) => {
    if (cancellingRunId) return
    setCancellingRunId(targetRunId)
    setCancelError(null)
    try {
      await api.cancelRun(teamId, targetRunId)
      await onRefresh(teamId)
    } catch (err) {
      setCancelError(err instanceof Error ? err.message : String(err))
    } finally {
      setCancellingRunId(null)
    }
  }

  if (!snapshot) {
    return (
      <ProjectPage title={t('tabRuns')} selectId="tc-runs-project-select">
        <p className={ui.empty}>{t('sidebarNoProjects')}</p>
      </ProjectPage>
    )
  }

  const count = t('runsHeading', { count: snapshot.runs.length })
  const locale = lang === 'zh' ? 'zh-CN' : 'en-US'

  return (
    <ProjectPage
      title={t('tabRuns')}
      selectId="tc-runs-project-select"
      teams={teams}
      teamId={activeTeamId || snapshot.team.id}
      onSelectTeam={onSelectTeam}
      countLabel={count}
    >
      <div className={ui.panes} key={snapshot.team.id}>
        <section className={ui.history} aria-label={count}>
          <h4>{count}</h4>
          {cancelError && (
            <p className={ui.error} role="alert" style={{ margin: '0 10px 8px' }}>
              {cancelError}
            </p>
          )}
          {!snapshot.runs.length && <p className={ui.empty}>{t('runsEmpty')}</p>}
          {snapshot.runs.map(run => {
            const handle = memberById.get(run.memberId)?.handle ?? run.memberId
            const live = run.status === 'starting' || run.status === 'running'
            const cancelling = cancellingRunId === run.id
            return (
              <div className={ui.entry} key={run.id}>
                <button
                  type="button"
                  className={ui.record}
                  aria-pressed={selected?.id === run.id}
                  onClick={() => {
                    setSelectedRunId(run.id)
                    setCancelError(null)
                  }}
                >
                  <span className={ui.recordHead}>
                    <strong>@{handle}</strong>
                    <span className={ui.state} data-status={run.status}>
                      {formatRunStatus(t, run.status)}
                    </span>
                    {run.status === 'completed' && !run.postedMessageIds.length && (
                      <span className={ui.tag} data-tone="amber">
                        {t('runsNoPostBadge')}
                      </span>
                    )}
                  </span>
                  <span className={ui.mono}>{run.id}</span>
                  <span className={ui.bits}>
                    <span>{t('runsStartedAt', { time: new Date(run.startedAt).toLocaleString(locale) })}</span>
                    <span>
                      <b>{(run.usage.inputTokens + run.usage.outputTokens).toLocaleString(locale)}</b> {t('runsTokens')}
                    </span>
                  </span>
                  {run.error && (
                    <span className={ui.error}>
                      {run.error.code}: {run.error.message}
                    </span>
                  )}
                </button>
                {live && (
                  <button
                    type="button"
                    className={ui.danger}
                    disabled={cancelling || cancellingRunId !== null}
                    onClick={() => void handleCancelRun(snapshot.team.id, run.id)}
                  >
                    {t('cancel')}
                  </button>
                )}
              </div>
            )
          })}
        </section>
        <aside className={ui.detail} key={runId}>
          {!selected ? (
            <p className={ui.empty}>{t('runsSelectHint')}</p>
          ) : (
            <>
              <div className={ui.identity}>
                <span className={ui.mark}>
                  <PageIcon name="terminal" />
                </span>
                <div>
                  <h2>{t('runsDetailHeading')}</h2>
                  <div className={ui.mono}>{selected.id}</div>
                </div>
              </div>
              <div className={ui.summary}>
                <span>
                  {t('runsTrigger')} <b className={ui.mono}>{selected.trigger}</b>
                </span>
                <span>
                  {t('runsPostedMessages')} <b>{selected.postedMessageIds.length}</b>
                </span>
              </div>
              <section className={ui.section}>
                <h3 data-tone="teal">
                  <PageIcon name="file" />
                  {t('runsFinalOutputHeading')}
                  <span className={ui.tag} data-tone="gray">
                    {t('runsPrivateTranscript')}
                  </span>
                </h3>
                <pre className={ui.output}>{selected.finalOutput || t('empty')}</pre>
              </section>
              <section className={ui.section}>
                <h3 data-tone="violet">
                  <PageIcon name="log" />
                  {t('runsEventsHeading')} <span className={ui.tag}>{events.length}</span>
                </h3>
                {eventsError && (
                  <p className={ui.error} role="alert">
                    {eventsError}
                  </p>
                )}
                {events.map(event => (
                  <div key={event.seq} className={ui.event}>
                    <span className={ui.tag} data-kind={event.kind}>
                      {event.kind}
                    </span>
                    <code>{JSON.stringify(event.payload)}</code>
                  </div>
                ))}
              </section>
            </>
          )}
        </aside>
      </div>
    </ProjectPage>
  )
}
