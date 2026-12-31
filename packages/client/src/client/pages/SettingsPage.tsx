import React, { useEffect, useMemo, useRef, useState } from 'react'
import type {
  RuntimeKind,
  RuntimeModelsSnapshot,
  SharedDirLockMode,
  Team,
  TeamSnapshot,
} from '@magic-agents/dsh-team-craft/shared'
import type { TeamCraftClientApi } from '../types.js'
import { formatRuntime, useI18n } from '../i18n.js'
import { HarnessIcon } from '../HarnessIcon.js'
import { ProjectPage, PageIcon } from './ProjectPage.js'
import ui from './project-page.module.css'

const runtimeTones = { dsh: 'blue', codex: 'violet', antigravity: 'teal', claude: 'amber', qoder: 'gray' } as const satisfies Record<RuntimeKind, string>
const runtimeKinds = Object.keys(runtimeTones) as RuntimeKind[]

export interface SettingsPageProps {
  readonly teams?: readonly Team[]
  readonly snapshot: TeamSnapshot
  readonly api: TeamCraftClientApi
  readonly onSelectTeam?: (teamId: string) => void
  readonly onRefresh: (teamId: string) => Promise<void>
}

export function SettingsPage({
  teams,
  snapshot,
  api,
  onSelectTeam,
  onRefresh,
}: SettingsPageProps): React.ReactElement {
  const { t } = useI18n()
  const [maxConcurrentRunsText, setMaxConcurrentRunsText] = useState(String(snapshot.settings.maxConcurrentRuns))
  const [defaultRuntime, setDefaultRuntime] = useState<RuntimeKind>(snapshot.settings.defaultRuntime)
  const [idleMinutesText, setIdleMinutesText] = useState(String(Math.round(snapshot.settings.idleDisposeMs / 60000)))
  const [worktreeRoot, setWorktreeRoot] = useState(snapshot.settings.worktreeRoot)
  const [sharedDirLockMode, setSharedDirLockMode] = useState<SharedDirLockMode>(
    snapshot.settings.sharedDirLockMode ?? 'parallel',
  )
  const [saving, setSaving] = useState(false)
  const [savedMsg, setSavedMsg] = useState<string | null>(null)
  const [saveError, setSaveError] = useState<string | null>(null)
  const [probing, setProbing] = useState(false)
  const [probeError, setProbeError] = useState<string | null>(null)
  const [runtimeModels, setRuntimeModels] = useState<RuntimeModelsSnapshot | null>(null)
  const [loadingModels, setLoadingModels] = useState(false)
  const mountedRef = useRef(true)

  useEffect(() => {
    mountedRef.current = true
    return () => {
      mountedRef.current = false
    }
  }, [])

  useEffect(() => {
    if (typeof api.listRuntimeModels !== 'function') return
    let cancelled = false
    setLoadingModels(true)
    void api
      .listRuntimeModels()
      .then(modelsSnap => {
        if (!cancelled) setRuntimeModels(modelsSnap)
      })
      .catch(() => {
        // Non-fatal: keep health view usable even if model listing fails
      })
      .finally(() => {
        if (!cancelled) setLoadingModels(false)
      })
    return () => {
      cancelled = true
    }
  }, [api])

  const serverSettingsKey = useMemo(
    () =>
      JSON.stringify({
        maxConcurrentRuns: snapshot.settings.maxConcurrentRuns,
        defaultRuntime: snapshot.settings.defaultRuntime,
        idleDisposeMs: snapshot.settings.idleDisposeMs,
        worktreeRoot: snapshot.settings.worktreeRoot,
        sharedDirLockMode: snapshot.settings.sharedDirLockMode ?? 'parallel',
      }),
    [
      snapshot.settings.maxConcurrentRuns,
      snapshot.settings.defaultRuntime,
      snapshot.settings.idleDisposeMs,
      snapshot.settings.worktreeRoot,
      snapshot.settings.sharedDirLockMode,
    ],
  )
  const lastSyncedRef = useRef<{ readonly teamId: string; readonly key: string }>({
    teamId: snapshot.team.id,
    key: serverSettingsKey,
  })

  useEffect(() => {
    const prev = lastSyncedRef.current
    const teamChanged = prev.teamId !== snapshot.team.id
    if (!teamChanged && prev.key === serverSettingsKey) {
      return
    }
    lastSyncedRef.current = { teamId: snapshot.team.id, key: serverSettingsKey }
    setMaxConcurrentRunsText(String(snapshot.settings.maxConcurrentRuns))
    setDefaultRuntime(snapshot.settings.defaultRuntime)
    setIdleMinutesText(String(Math.round(snapshot.settings.idleDisposeMs / 60000)))
    setWorktreeRoot(snapshot.settings.worktreeRoot)
    setSharedDirLockMode(snapshot.settings.sharedDirLockMode ?? 'parallel')
    if (teamChanged) {
      setSavedMsg(null)
      setSaveError(null)
      setProbeError(null)
    }
  }, [snapshot.team.id, serverSettingsKey, snapshot.settings])

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault()
    if (saving) return
    const parsedConcurrent = Number(maxConcurrentRunsText)
    const clampedConcurrent = Math.max(
      1,
      Math.min(16, Number.isFinite(parsedConcurrent) && parsedConcurrent >= 1 ? Math.round(parsedConcurrent) : snapshot.settings.maxConcurrentRuns),
    )
    const parsedIdle = Number(idleMinutesText)
    const fallbackIdle = Math.max(1, Math.round(snapshot.settings.idleDisposeMs / 60000))
    const clampedIdle = Math.max(
      1,
      Math.min(120, Number.isFinite(parsedIdle) && parsedIdle >= 1 ? Math.round(parsedIdle) : fallbackIdle),
    )

    setSaving(true)
    setSavedMsg(null)
    setSaveError(null)
    try {
      await api.updateSettings(snapshot.team.id, {
        maxConcurrentRuns: clampedConcurrent,
        defaultRuntime,
        idleDisposeMs: clampedIdle * 60_000,
        worktreeRoot: worktreeRoot.trim(),
        sharedDirLockMode,
      })
      if (!mountedRef.current) return
      setMaxConcurrentRunsText(String(clampedConcurrent))
      setIdleMinutesText(String(clampedIdle))
      setSavedMsg(t('settingsSavedMsg'))
      await onRefresh(snapshot.team.id)
    } catch (err) {
      if (mountedRef.current) {
        setSaveError(err instanceof Error ? err.message : String(err))
      }
    } finally {
      if (mountedRef.current) setSaving(false)
    }
  }

  const handleReprobe = async () => {
    if (probing) return
    setProbing(true)
    setProbeError(null)
    if (typeof api.listRuntimeModels === 'function') {
      setLoadingModels(true)
    }
    try {
      const modelsPromise =
        typeof api.listRuntimeModels === 'function'
          ? api
              .listRuntimeModels({ refresh: true })
              .then(modelsSnap => {
                if (mountedRef.current) setRuntimeModels(modelsSnap)
              })
              .catch(() => undefined)
          : Promise.resolve()
      await Promise.all([api.probeHealth(), modelsPromise])
      await onRefresh(snapshot.team.id)
    } catch (err) {
      if (mountedRef.current) {
        setProbeError(err instanceof Error ? err.message : String(err))
      }
    } finally {
      if (mountedRef.current) {
        setProbing(false)
        setLoadingModels(false)
      }
    }
  }

  const health = snapshot.health

  return (
    <ProjectPage
      title={t('tabSettings')}
      selectId="tc-settings-project-select"
      teams={teams}
      teamId={snapshot.team.id}
      onSelectTeam={onSelectTeam}
    >
      <div className={ui.scroll} key={snapshot.team.id}>
        <div className={ui.settingsGrid} data-tc-settings-grid="">
          <form
            className={ui.settings}
            onSubmit={handleSave}
            onChange={() => {
              setSavedMsg(null)
              setSaveError(null)
            }}
          >
            <div className={ui.identity}>
              <span className={ui.mark}>
                <PageIcon name="gear" />
              </span>
              <h2>{t('settingsHeading')}</h2>
            </div>
            <label className={ui.field}>
              <span>
                {t('settingsMaxConcurrent')} <small>1–16</small>
              </span>
              <input
                type="number"
                min={1}
                max={16}
                aria-label={t('settingsMaxConcurrent')}
                value={maxConcurrentRunsText}
                onChange={e => setMaxConcurrentRunsText(e.target.value)}
              />
            </label>
            <label className={ui.field}>
              {t('settingsDefaultRuntime')}
              <select value={defaultRuntime} onChange={e => setDefaultRuntime(e.target.value as RuntimeKind)}>
                {runtimeKinds.map(kind => (
                  <option key={kind} value={kind}>
                    {formatRuntime(t, kind)}
                  </option>
                ))}
              </select>
            </label>
            <label className={ui.field}>
              <span>
                {t('settingsIdleRecycle')} <small>1–120</small>
              </span>
              <input
                type="number"
                min={1}
                max={120}
                value={idleMinutesText}
                aria-label={t('settingsIdleRecycle')}
                onChange={e => setIdleMinutesText(e.target.value)}
              />
            </label>
            <label className={ui.field}>
              {t('settingsWorktreeRoot')}
              <input
                value={worktreeRoot}
                placeholder={t('settingsWorktreeRootPlaceholder')}
                onChange={e => setWorktreeRoot(e.target.value)}
              />
            </label>
            <label className={ui.field} htmlFor="tc-settings-shared-dir-mode">
              {t('settingsSharedDirLockMode')}
              <select
                id="tc-settings-shared-dir-mode"
                value={sharedDirLockMode}
                title={t(
                  sharedDirLockMode === 'parallel' ? 'settingsSharedDirLockParallel' : 'settingsSharedDirLockSerialized',
                )}
                onChange={e => setSharedDirLockMode(e.target.value as SharedDirLockMode)}
              >
                <option value="parallel">{t('settingsSharedDirLockParallel')}</option>
                <option value="serialized">{t('settingsSharedDirLockSerialized')}</option>
              </select>
            </label>
            <p className={ui.note}>{t('settingsSharedDirLockHint')}</p>
            <div className={ui.actions}>
              <button className={ui.primary} type="submit" disabled={saving}>
                <PageIcon name="save" />
                {t('settingsSaveBtn')}
              </button>
              {savedMsg && (
                <span className={ui.notice} role="status">
                  {savedMsg}
                </span>
              )}
              {saveError && (
                <span className={ui.error} role="alert">
                  {saveError}
                </span>
              )}
            </div>
          </form>

          <section className={ui.health}>
            <div className={ui.between}>
              <div className={ui.identity}>
                <span className={ui.mark} data-tone="teal">
                  <PageIcon name="pulse" />
                </span>
                <h2>{t('settingsHealthHeading')}</h2>
              </div>
              <button className={ui.soft} type="button" disabled={probing} onClick={() => void handleReprobe()}>
                <PageIcon name="refresh" />
                {t(probing ? 'settingsProbing' : 'settingsReprobe')}
              </button>
            </div>
            {probeError && (
              <p className={ui.error} role="alert">
                {probeError}
              </p>
            )}
            <dl className={ui.serviceList}>
              <dt>
                <PageIcon name="layers" />
                {t('settingsDshHost')}
              </dt>
              <dd>
                <strong>{health.dshVersion}</strong>
                <span className={ui.tag} data-tone={health.dshCompatible ? 'teal' : 'red'}>
                  {t(health.dshCompatible ? 'settingsCompatible' : 'settingsIncompatible')}
                </span>
              </dd>
              <dt data-tone="violet">
                <PageIcon name="db" />
                {t('settingsSqliteWal')}
              </dt>
              <dd>
                <span className={ui.state} data-tone={health.sqliteOk ? 'teal' : 'red'}>
                  {t(health.sqliteOk ? 'settingsSqliteOk' : 'settingsSqliteError')}
                </span>
                <span className={ui.mono}>{health.sqlitePath}</span>
              </dd>
              <dt data-tone="teal">
                <PageIcon name="plug" />
                {t('settingsMcpBridge')}
              </dt>
              <dd className={ui.mono}>{health.bridgeEndpoint ?? t('settingsNotListening')}</dd>
            </dl>

            {runtimeKinds.map(kind => {
              const probe = health.runtimes[kind]
              if (!probe) return null
              const modelEntry = runtimeModels?.[kind]
              const models = modelEntry?.models ?? []
              return (
                <div key={kind} className={ui.runtime} data-tc-runtime-health={kind}>
                  <div className={ui.between}>
                    <div className={ui.identity}>
                      <span className={ui.mark} data-tone={runtimeTones[kind]} aria-hidden="true">
                        <HarnessIcon runtime={kind} size={18} title={formatRuntime(t, kind)} />
                      </span>
                      <div>
                        <h3>{formatRuntime(t, kind)}</h3>
                        {probe.mode && <small>{t('settingsMode', { mode: probe.mode })}</small>}
                      </div>
                    </div>
                    <span className={ui.state} data-tone={probe.available ? 'teal' : 'red'}>
                      {probe.available ? probe.version ?? t('settingsAvailable') : t('settingsUnavailable')}
                    </span>
                  </div>
                  <div className={ui.modelSet}>
                    {probe.guidance && <p className={ui.warning}>{probe.guidance}</p>}
                    <small>{t('settingsSupportedModelsLabel', { count: models.length })}</small>
                    <div className={ui.models}>
                      {loadingModels && !modelEntry ? (
                        <small>{t('settingsModelsLoading')}</small>
                      ) : models.length ? (
                        models.map(model => {
                          const parts = [model.id]
                          if (model.supportedReasoningEfforts?.length) {
                            parts.push(
                              t('settingsModelEffortsTooltip', {
                                efforts: model.supportedReasoningEfforts.map(e => e.id).join(' / '),
                              }),
                            )
                          }
                          if (model.description) parts.push(model.description)
                          return (
                            <span
                              className={ui.model}
                              key={model.id}
                              title={parts.join(' · ')}
                              data-default={model.isDefault}
                            >
                              <span>{model.label || model.id}</span>
                              {model.isDefault && <em>{t('settingsModelDefaultTag')}</em>}
                            </span>
                          )
                        })
                      ) : modelEntry?.error ? (
                        <span className={ui.warning}>{modelEntry.error}</span>
                      ) : (
                        <small>{t('settingsModelsEmpty')}</small>
                      )}
                    </div>
                  </div>
                </div>
              )
            })}
          </section>
        </div>
      </div>
    </ProjectPage>
  )
}
