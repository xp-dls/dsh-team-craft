import React, { useCallback, useEffect, useMemo, useState } from 'react'
import type {
  LibraryMcpAsset,
  LibrarySkillAsset,
  LibrarySnapshot,
  McpServerStatusEntry,
  McpStatusSnapshot,
  Member,
  TeamSnapshot,
} from '@magic-agents/dsh-team-craft/shared'
import type { LibrarySubTab, TeamCraftClientApi } from '../types.js'
import { useI18n } from '../i18n.js'
import { Icon } from '../Management.js'
import { McpLogo, presets } from './McpPresets.js'
import { LibraryMcpDrawer, LibrarySkillDrawer } from './LibraryEditors.js'
import { SkillDialog } from './SkillWorkspace.js'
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
  const [selectedMcpId, setSelectedMcpId] = useState('')
  const [selectedSkillId, setSelectedSkillId] = useState('')
  const [mcpDrawer, setMcpDrawer] = useState<{ readonly asset?: LibraryMcpAsset } | null>(null)
  const [skillDrawer, setSkillDrawer] = useState<{ readonly asset?: LibrarySkillAsset } | null>(null)
  const [confirmDelete, setConfirmDelete] = useState<
    | { readonly kind: 'mcp'; readonly asset: LibraryMcpAsset }
    | { readonly kind: 'skill'; readonly asset: LibrarySkillAsset }
    | null
  >(null)
  const [preparingId, setPreparingId] = useState<string | null>(null)
  const [error, setError] = useState('')

  const drawerOpen = mcpDrawer !== null || skillDrawer !== null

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

  const selectedMcp = visibleMcps.find(a => a.id === selectedMcpId) ?? visibleMcps[0]
  const selectedSkill = visibleSkills.find(a => a.id === selectedSkillId) ?? visibleSkills[0]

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

  async function handlePrepareCache(assetId: string, forceUpdate: boolean) {
    if (!api.prepareMcpCache || preparingId) return
    setPreparingId(assetId)
    setError('')
    try {
      const nextStatus = await api.prepareMcpCache({ libraryAssetId: assetId, forceUpdate })
      setMcpStatus(nextStatus)
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
    } finally {
      setPreparingId(null)
    }
  }

  async function handleDeleteConfirmed() {
    if (!confirmDelete) return
    setError('')
    try {
      if (confirmDelete.kind === 'mcp') {
        await api.deleteLibraryMcpAsset?.({ assetId: confirmDelete.asset.id })
      } else {
        await api.deleteLibrarySkillAsset?.({ assetId: confirmDelete.asset.id })
      }
      setConfirmDelete(null)
      await loadLibrary()
      await onRefreshAll()
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
      setConfirmDelete(null)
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

  return (
    <div className={styles.shell + ' ' + ui.management}>
      <div className={ui.toolbar}>
        <nav className={ui.tabs} aria-label={t('libHeading')}>
          <button
            type="button"
            aria-pressed={subTab === 'mcp'}
            disabled={drawerOpen}
            aria-label={`${t('libMcpTab')} (${library.mcpAssets.length})`}
            onClick={() => onSelectSubTab('mcp')}
          >
            {t('libMcpTab')} <span>{library.mcpAssets.length}</span>
          </button>
          <button
            type="button"
            aria-pressed={subTab === 'skills'}
            disabled={drawerOpen}
            aria-label={`${t('libSkillTab')} (${library.skillAssets.length})`}
            onClick={() => onSelectSubTab('skills')}
          >
            {t('libSkillTab')} <span>{library.skillAssets.length}</span>
          </button>
        </nav>

        <div className={ui.actions}>
          {subTab === 'mcp' ? (
            <button
              type="button"
              className={ui.primary}
              disabled={drawerOpen}
              onClick={() => {
                setError('')
                setMcpDrawer({})
              }}
            >
              + {t('libNewMcpBtn')}
            </button>
          ) : (
            <button
              type="button"
              className={ui.primary}
              disabled={drawerOpen}
              onClick={() => {
                setError('')
                setSkillDrawer({})
              }}
            >
              + {t('libNewSkillBtn')}
            </button>
          )}
        </div>
      </div>

      <div className={ui.split}>
        <section
          className={ui.directory}
          aria-label={subTab === 'mcp' ? t('libMcpTab') : t('libSkillTab')}
        >
          <label className={ui.search}>
            <Icon name="search" />
            <input
              type="search"
              aria-label={t('libSearchPlaceholder')}
              placeholder={t('libSearchPlaceholder')}
              value={query}
              onChange={e => setQuery(e.target.value)}
            />
          </label>

          <div className={ui.list}>
            {loading ? (
              <p className={ui.empty}>{t('mgLoading')}</p>
            ) : subTab === 'mcp' ? (
              visibleMcps.length === 0 ? (
                <p className={ui.empty}>{library.mcpAssets.length === 0 ? t('libEmpty') : t('libNoMatches')}</p>
              ) : (
                visibleMcps.map(asset => {
                  const linked = linkedMembersFor('mcp', asset.id).length
                  const preset = asset.presetKey ? presets.find(p => p.key === asset.presetKey) : undefined
                  return (
                    <button
                      key={asset.id}
                      type="button"
                      className={ui.pick}
                      aria-pressed={selectedMcp?.id === asset.id}
                      onClick={() => setSelectedMcpId(asset.id)}
                    >
                      <McpLogo preset={preset} />
                      <div className={ui.info}>
                        <div className={ui.between}>
                          <strong className={ui.ellipsis}>{asset.name}</strong>
                          <span className={ui.tag}>{asset.config.transport}</span>
                        </div>
                        <div className={ui.facts}>
                          <span className={ui.ellipsis}>{asset.id} → {asset.serverKey}</span>
                          <span>{t('libBoundMembers', { count: linked })}</span>
                        </div>
                      </div>
                    </button>
                  )
                })
              )
            ) : visibleSkills.length === 0 ? (
              <p className={ui.empty}>{library.skillAssets.length === 0 ? t('libEmpty') : t('libNoMatches')}</p>
            ) : (
              visibleSkills.map(asset => {
                const linked = linkedMembersFor('skill', asset.id).length
                return (
                  <button
                    key={asset.id}
                    type="button"
                    className={ui.pick}
                    aria-pressed={selectedSkill?.id === asset.id}
                    onClick={() => setSelectedSkillId(asset.id)}
                  >
                    <span className={ui.letter} data-tone="violet">
                      <Icon name="blocks" />
                    </span>
                    <div className={ui.info}>
                      <div className={ui.between}>
                        <strong className={ui.ellipsis}>{asset.name}</strong>
                        <span className={ui.tag}>{t('skillCount', { count: asset.files.length + 1 })}</span>
                      </div>
                      <div className={ui.facts}>
                        <span className={ui.ellipsis}>{asset.id}</span>
                        <span>{t('libBoundMembers', { count: linked })}</span>
                      </div>
                    </div>
                  </button>
                )
              })
            )}
          </div>
        </section>

        <aside className={ui.detail}>
          {error && <p className={ui.error} role="alert">{error}</p>}
          {subTab === 'mcp' ? (
            !selectedMcp ? (
              <p className={ui.empty}>{t('libEmpty')}</p>
            ) : (() => {
              const asset = selectedMcp
              const linked = linkedMembersFor('mcp', asset.id)
              const preset = asset.presetKey ? presets.find(p => p.key === asset.presetKey) : undefined
              const st = mcpStatus?.servers[asset.id]
              const isCachedNpx = st?.source === 'global' || st?.source === 'npx-cache' || st?.source === 'managed-cache'
              const slot = asset.secretSlots?.[0]
              return (
                <>
                  <div className={`${ui.between} ${ui.hero}`}>
                    <div className={ui.identity}>
                      <McpLogo preset={preset} />
                      <div>
                        <h2>{asset.name}</h2>
                        <span className={ui.sub}>
                          <code>{asset.id}</code> · serverKey: <code>{asset.serverKey}</code> · hash <code>{asset.contentHash}</code>
                        </span>
                      </div>
                    </div>
                    <div className={ui.actions}>
                      {st?.canPrepare && api.prepareMcpCache && (
                        <button
                          type="button"
                          className={ui.accent}
                          disabled={preparingId !== null}
                          onClick={() => void handlePrepareCache(asset.id, isCachedNpx)}
                        >
                          {preparingId === asset.id
                            ? t('mcpStatusPreparing')
                            : t(isCachedNpx ? 'mcpUpdateCache' : 'mcpPreinstall')}
                        </button>
                      )}
                      <button type="button" className={ui.accent} onClick={() => setMcpDrawer({ asset })}>
                        <Icon name="pencil" />
                        {t('rolesEditBtn')}
                      </button>
                      <button
                        type="button"
                        className={ui.danger}
                        disabled={linked.length > 0}
                        title={linked.length > 0 ? t('libDeleteInUseHint') : undefined}
                        onClick={() => setConfirmDelete({ kind: 'mcp', asset })}
                      >
                        {t('rolesDeleteBtn')}
                      </button>
                    </div>
                  </div>

                  {asset.description && <p>{asset.description}</p>}

                  <div className={ui.wrap} style={{ marginBottom: 14 }}>
                    {renderMcpStatusBadge(st, asset.id)}
                    {slot && (
                      <span className={libCss.badge} data-tone={slot.configured ? 'ok' : 'warn'}>
                        {slot.configured
                          ? t('libSecretConfigured', { hint: slot.maskedHint ?? '••••' })
                          : slot.fallbackEnvVar
                            ? t('libSecretNotConfigured', { env: slot.fallbackEnvVar })
                            : t('libSecretNotConfiguredNoEnv')}
                      </span>
                    )}
                  </div>

                  <dl className={ui.props}>
                    <dt>{t('mgTransport')}</dt>
                    <dd><code>{asset.config.transport}</code></dd>
                    <dt>{t('libServerKeyLabel')}</dt>
                    <dd><code>{asset.serverKey}</code></dd>
                    {asset.config.transport === 'stdio' ? (
                      <>
                        <dt>{t('mgCommand')}</dt>
                        <dd><code>{[asset.config.command, ...(asset.config.args ?? [])].join(' ')}</code></dd>
                      </>
                    ) : (
                      <>
                        <dt>URL</dt>
                        <dd><code>{asset.config.url}</code></dd>
                      </>
                    )}
                    <dt>{t('mgLinked')}</dt>
                    <dd>
                      {linked.length === 0 ? (
                        '0'
                      ) : (
                        <div className={ui.wrap}>
                          {linked.map(({ teamName, member }) => (
                            <span key={`${teamName}:${member.id}`} className={ui.tag}>
                              @{member.handle} ({member.displayName} · {teamName})
                            </span>
                          ))}
                        </div>
                      )}
                    </dd>
                  </dl>
                </>
              )
            })()
          ) : !selectedSkill ? (
            <p className={ui.empty}>{t('libEmpty')}</p>
          ) : (() => {
            const asset = selectedSkill
            const linked = linkedMembersFor('skill', asset.id)
            return (
              <>
                <div className={`${ui.between} ${ui.hero}`}>
                  <div className={ui.identity}>
                    <span className={ui.letter} data-tone="violet">
                      <Icon name="blocks" />
                    </span>
                    <div>
                      <h2>{asset.name}</h2>
                      <span className={ui.sub}>
                        <code>{asset.id}</code> · {t('skillCount', { count: asset.files.length + 1 })} · hash <code>{asset.contentHash}</code>
                      </span>
                    </div>
                  </div>
                  <div className={ui.actions}>
                    <button type="button" className={ui.accent} onClick={() => setSkillDrawer({ asset })}>
                      <Icon name="pencil" />
                      {t('rolesEditBtn')}
                    </button>
                    <button
                      type="button"
                      className={ui.danger}
                      disabled={linked.length > 0}
                      title={linked.length > 0 ? t('libDeleteInUseHint') : undefined}
                      onClick={() => setConfirmDelete({ kind: 'skill', asset })}
                    >
                      {t('rolesDeleteBtn')}
                    </button>
                  </div>
                </div>

                {asset.description && <p>{asset.description}</p>}

                <section className={ui.section}>
                  <h3>{t('skillFilesHeading')} · {asset.files.length + 1}</h3>
                  <div className={libCss.skillPreviewList} style={{ marginTop: 10 }}>
                    <span className={libCss.skillFileChip}>SKILL.md</span>
                    {asset.files.map(f => (
                      <span key={f.relativePath} className={libCss.skillFileChip}>
                        {f.relativePath}
                      </span>
                    ))}
                  </div>
                </section>

                <dl className={ui.props}>
                  <dt>{t('mgLinked')}</dt>
                  <dd>
                    {linked.length === 0 ? (
                      '0'
                    ) : (
                      <div className={ui.wrap}>
                        {linked.map(({ teamName, member }) => (
                          <span key={`${teamName}:${member.id}`} className={ui.tag}>
                            @{member.handle} ({member.displayName} · {teamName})
                          </span>
                        ))}
                      </div>
                    )}
                  </dd>
                </dl>

                <h3>SKILL.md</h3>
                <pre>{asset.content}</pre>
              </>
            )
          })()}
        </aside>

        {mcpDrawer && (
          <LibraryMcpDrawer
            asset={mcpDrawer.asset}
            existingIds={library.mcpAssets.map(a => a.id)}
            api={api}
            onClose={() => setMcpDrawer(null)}
            onSaved={saved => {
              setMcpDrawer(null)
              setSelectedMcpId(saved.id)
              void loadLibrary()
              void onRefreshAll()
            }}
          />
        )}

        {skillDrawer && (
          <LibrarySkillDrawer
            asset={skillDrawer.asset}
            existingIds={library.skillAssets.map(a => a.id)}
            api={api}
            onClose={() => setSkillDrawer(null)}
            onSaved={saved => {
              setSkillDrawer(null)
              setSelectedSkillId(saved.id)
              void loadLibrary()
              void onRefreshAll()
            }}
          />
        )}

        {confirmDelete && (
          <SkillDialog
            title={t('rolesDeleteBtn')}
            submit={t('rolesDeleteBtn')}
            danger
            onCancel={() => setConfirmDelete(null)}
            onSubmit={() => void handleDeleteConfirmed()}
          >
            <p>
              {confirmDelete.kind === 'mcp'
                ? t('libDeleteMcpConfirm', { name: confirmDelete.asset.name })
                : t('libDeleteSkillConfirm', { name: confirmDelete.asset.name })}
            </p>
          </SkillDialog>
        )}
      </div>
    </div>
  )
}
