import React, { useEffect, useMemo, useRef, useState } from 'react'
import type {
  LibraryMcpAsset,
  LibraryMcpSecretSlot,
  LibrarySkillAsset,
  LibrarySnapshot,
  LoadedRolePack,
  McpServerConfig,
  McpStatusSnapshot,
  MemberLibraryBindings,
} from '@magic-agents/dsh-team-craft/shared'
import type { TeamCraftClientApi } from '../types.js'
import { useI18n } from '../i18n.js'
import { Drawer, Icon } from '../Management.js'
import { McpLogo, presets } from './McpPresets.js'
import {
  formatBytes,
  importSkillDirectoryFiles,
  SkillAssetsEditor,
  toRolePackSkillSaveItem,
  type EditableSkill,
} from './RoleSkillFiles.js'
import ui from '../management.module.css'
import libCss from './library.module.css'

const ASSET_ID_RE = /^[a-z0-9][a-z0-9_-]{0,63}$/

function uniqueAssetId(base: string, existingIds: readonly string[]): string {
  const used = new Set(existingIds.map(id => id.toLowerCase()))
  if (!used.has(base)) return base
  let i = 2
  while (used.has(`${base}-${i}`)) i += 1
  return `${base}-${i}`
}

interface LibraryMcpDrawerProps {
  readonly asset?: LibraryMcpAsset
  readonly existingIds: readonly string[]
  readonly api: TeamCraftClientApi
  readonly onClose: () => void
  readonly onSaved: (asset: LibraryMcpAsset) => void
}

export function LibraryMcpDrawer({ asset, existingIds, api, onClose, onSaved }: LibraryMcpDrawerProps) {
  const { t } = useI18n()
  const isEdit = Boolean(asset)
  const initialSlot = asset?.secretSlots?.[0]

  const [id, setId] = useState(asset?.id ?? '')
  const [name, setName] = useState(asset?.name ?? '')
  const [description, setDescription] = useState(asset?.description ?? '')
  const [presetKey, setPresetKey] = useState<'github' | 'chrome-devtools' | 'playwright' | undefined>(asset?.presetKey)
  const [serverKey, setServerKey] = useState(asset?.serverKey ?? '')
  const [transport, setTransport] = useState<McpServerConfig['transport']>(asset?.config.transport ?? 'http')
  const [command, setCommand] = useState(asset?.config.command ?? '')
  const [argsText, setArgsText] = useState(JSON.stringify(asset?.config.args ?? []))
  const [url, setUrl] = useState(asset?.config.url ?? '')
  const [extraJson, setExtraJson] = useState(() => {
    if (!asset) return '{}'
    const raw = asset.config.transport === 'stdio' ? (asset.config.env ?? {}) : (asset.config.headers ?? {})
    return JSON.stringify(raw, null, 2)
  })

  // Host-local secret slot (stored in ~/.dsh/team-craft/library/secrets.json, never in project dir)
  const [useSecretSlot, setUseSecretSlot] = useState(Boolean(initialSlot))
  const [secretFieldName, setSecretFieldName] = useState(initialSlot?.fieldName ?? 'Authorization')
  const [secretPrefix, setSecretPrefix] = useState(initialSlot?.prefix ?? 'Bearer ')
  const [secretFallbackEnv, setSecretFallbackEnv] = useState(initialSlot?.fallbackEnvVar ?? '')
  const [secretInput, setSecretInput] = useState('')
  const [clearSecret, setClearSecret] = useState(false)

  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  function applyPreset(key: 'github' | 'chrome-devtools' | 'playwright') {
    const preset = presets.find(p => p.key === key)
    if (!preset) return
    const nextId = uniqueAssetId(key, existingIds)
    const suffix = nextId === key ? '' : ` (${nextId.slice(key.length + 1)})`
    setId(nextId)
    setName(`${preset.name}${suffix}`)
    setDescription(t(preset.description))
    setPresetKey(key)
    setServerKey(key)
    setError('')
    if (preset.key === 'github') {
      setTransport('http')
      setUrl(preset.config.url)
      setCommand('')
      setArgsText('[]')
      setExtraJson('{}')
      setUseSecretSlot(true)
      setSecretFieldName('Authorization')
      setSecretPrefix('Bearer ')
      setSecretFallbackEnv('GITHUB_MCP_TOKEN')
      setSecretInput('')
      setClearSecret(false)
    } else {
      setTransport('stdio')
      setCommand(preset.config.command)
      setArgsText(JSON.stringify(preset.config.args))
      setUrl('')
      setExtraJson('{}')
      setUseSecretSlot(false)
      setSecretInput('')
      setClearSecret(false)
    }
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault()
    if (busy || !api.saveLibraryMcpAsset) return
    const cleanId = id.trim().toLowerCase()
    const cleanName = name.trim()
    const cleanServerKey = (serverKey.trim() || cleanId)
    if (!ASSET_ID_RE.test(cleanId)) return setError(t('libAssetIdHint'))
    if (!cleanName) return setError(t('roleRequired'))
    if (cleanServerKey === 'team') return setError(t('mgServerProblem'))

    let config: McpServerConfig
    try {
      if (transport === 'stdio') {
        const cleanCmd = command.trim()
        if (!cleanCmd) return setError('command · ' + t('mcpNeedCommand'))
        const parsedArgs = JSON.parse(argsText.trim() || '[]')
        if (!Array.isArray(parsedArgs) || !parsedArgs.every(x => typeof x === 'string')) {
          return setError('args · ' + t('mgServerInvalid'))
        }
        const parsedEnv = JSON.parse(extraJson.trim() || '{}')
        if (!parsedEnv || Array.isArray(parsedEnv) || typeof parsedEnv !== 'object') {
          return setError('env · ' + t('mgServerInvalid'))
        }
        config = {
          transport: 'stdio',
          command: cleanCmd,
          args: parsedArgs,
          ...(Object.keys(parsedEnv).length > 0 ? { env: parsedEnv as Record<string, string> } : {}),
        }
      } else {
        const cleanUrl = url.trim()
        if (!cleanUrl) return setError('url · ' + t('mcpNeedUrl'))
        const parsedHeaders = JSON.parse(extraJson.trim() || '{}')
        if (!parsedHeaders || Array.isArray(parsedHeaders) || typeof parsedHeaders !== 'object') {
          return setError('headers · ' + t('mgServerInvalid'))
        }
        config = {
          transport,
          url: cleanUrl,
          ...(Object.keys(parsedHeaders).length > 0 ? { headers: parsedHeaders as Record<string, string> } : {}),
        }
      }
    } catch {
      return setError(t('mcpSyntax'))
    }

    const secretId = initialSlot?.secretId ?? `mcp:${cleanId}:${secretFieldName.trim() || 'Authorization'}`
    const secretSlots: Omit<LibraryMcpSecretSlot, 'configured' | 'maskedHint'>[] = useSecretSlot
      ? [
          {
            secretId,
            target: transport === 'stdio' ? 'env' : 'header',
            fieldName: secretFieldName.trim() || (transport === 'stdio' ? 'API_KEY' : 'Authorization'),
            ...(transport !== 'stdio' && secretPrefix ? { prefix: secretPrefix } : {}),
            ...(secretFallbackEnv.trim() ? { fallbackEnvVar: secretFallbackEnv.trim() } : {}),
          },
        ]
      : []

    const secretValues: Record<string, string | null> = {}
    if (useSecretSlot) {
      if (clearSecret) secretValues[secretId] = null
      else if (secretInput.trim()) secretValues[secretId] = secretInput.trim()
    }

    setBusy(true)
    setError('')
    try {
      const saved = await api.saveLibraryMcpAsset({
        id: cleanId,
        sourceId: asset?.id,
        name: cleanName,
        description: description.trim() || undefined,
        presetKey,
        serverKey: cleanServerKey,
        config,
        secretSlots,
        secretValues: Object.keys(secretValues).length > 0 ? secretValues : undefined,
        mode: isEdit ? 'edit' : 'create',
      })
      onSaved(saved)
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
    } finally {
      setBusy(false)
    }
  }

  const title = isEdit ? t('libEditMcpHeading', { name: asset!.name }) : t('libCreateMcpHeading')
  return (
    <Drawer title={title} busy={busy} onClose={onClose}>
      <form noValidate aria-label={title} onSubmit={e => void handleSubmit(e)} className={ui.editor}>
        <fieldset className={ui.fieldset} disabled={busy}>
          <div className={ui.fields}>
            {!isEdit && (
              <div>
                <p className={ui.sub} style={{ marginBottom: 8 }}>{t('libPresetQuickTitle')}</p>
                <div className={libCss.presetStrip}>
                  {presets.map(p => (
                    <button
                      key={p.key}
                      type="button"
                      className={libCss.presetBtn}
                      onClick={() => applyPreset(p.key)}
                    >
                      <McpLogo preset={p} />
                      <span>
                        <strong>{p.name}</strong>
                        <small>{t(p.description)}</small>
                      </span>
                    </button>
                  ))}
                </div>
              </div>
            )}

            <div className={ui.pair}>
              <label>
                {t('libAssetIdLabel')}
                <input
                  value={id}
                  maxLength={64}
                  placeholder="github-work"
                  onChange={e => {
                    const next = e.target.value
                    setId(next)
                    if (!isEdit && (!serverKey || serverKey === id)) setServerKey(next.trim().toLowerCase())
                  }}
                />
              </label>
              <label>
                {t('libAssetNameLabel')}
                <input
                  value={name}
                  maxLength={120}
                  placeholder="GitHub MCP (Work)"
                  onChange={e => setName(e.target.value)}
                />
              </label>
            </div>
            <p className={ui.sub}>{t('libAssetIdHint')}</p>

            <div className={ui.pair}>
              <label>
                {t('libServerKeyLabel')}
                <input
                  value={serverKey}
                  maxLength={64}
                  placeholder="github"
                  onChange={e => setServerKey(e.target.value)}
                />
              </label>
              <label>
                {t('mgTransport')}
                <select
                  value={transport}
                  onChange={e => {
                    const next = e.target.value as McpServerConfig['transport']
                    setTransport(next)
                    setExtraJson('{}')
                  }}
                >
                  <option value="http">http</option>
                  <option value="streamable-http">streamable-http</option>
                  <option value="stdio">stdio</option>
                </select>
              </label>
            </div>
            <p className={ui.sub}>{t('libServerKeyHint')}</p>

            {transport === 'stdio' ? (
              <>
                <label>
                  {t('mgCommand')}
                  <input value={command} placeholder="npx" onChange={e => setCommand(e.target.value)} />
                </label>
                <label>
                  args · JSON
                  <input
                    value={argsText}
                    placeholder='["-y", "chrome-devtools-mcp@latest", "--isolated"]'
                    onChange={e => setArgsText(e.target.value)}
                  />
                </label>
              </>
            ) : (
              <label>
                URL
                <input
                  value={url}
                  placeholder="https://api.githubcopilot.com/mcp/"
                  onChange={e => setUrl(e.target.value)}
                />
              </label>
            )}

            <label>
              {t('roleDescription')}
              <input value={description} maxLength={240} onChange={e => setDescription(e.target.value)} />
            </label>

            <div className={libCss.vaultBox}>
              <label className={ui.check}>
                <input
                  type="checkbox"
                  checked={useSecretSlot}
                  onChange={e => setUseSecretSlot(e.target.checked)}
                />
                <h4>{t('libSecretSectionTitle')}</h4>
              </label>
              {useSecretSlot && (
                <>
                  <label>
                    {t('libSecretTokenLabel')}
                    <input
                      type="password"
                      autoComplete="new-password"
                      value={secretInput}
                      disabled={clearSecret}
                      placeholder={
                        initialSlot?.configured
                          ? t('libSecretPlaceholderSaved', { hint: initialSlot.maskedHint ?? '••••' })
                          : t('libSecretPlaceholderNew')
                      }
                      onChange={e => setSecretInput(e.target.value)}
                    />
                  </label>
                  {initialSlot?.configured && (
                    <label className={ui.check}>
                      <input
                        type="checkbox"
                        checked={clearSecret}
                        onChange={e => {
                          setClearSecret(e.target.checked)
                          if (e.target.checked) setSecretInput('')
                        }}
                      />
                      {t('libSecretClearLabel')}
                    </label>
                  )}
                  <div className={ui.pair}>
                    <label>
                      {transport === 'stdio' ? 'Env Var Name' : 'Header Name'}
                      <input
                        value={secretFieldName}
                        placeholder={transport === 'stdio' ? 'GITHUB_TOKEN' : 'Authorization'}
                        onChange={e => setSecretFieldName(e.target.value)}
                      />
                    </label>
                    <label>
                      {t('libSecretFallbackEnvLabel')}
                      <input
                        value={secretFallbackEnv}
                        placeholder="GITHUB_MCP_TOKEN"
                        onChange={e => setSecretFallbackEnv(e.target.value)}
                      />
                    </label>
                  </div>
                  <p className={ui.sub}>{t('libSecretVaultNote')}</p>
                </>
              )}
            </div>

            <details className={ui.advanced}>
              <summary>{t('mgServerMore')}</summary>
              <div className={ui.advancedBody}>
                <label>
                  {transport === 'stdio' ? 'env · JSON' : 'headers · JSON'}
                  <textarea
                    rows={3}
                    spellCheck={false}
                    value={extraJson}
                    onChange={e => setExtraJson(e.target.value)}
                  />
                </label>
              </div>
            </details>
          </div>
        </fieldset>
        {error && <div role="alert" className={ui.error}>{error}</div>}
        <div className={ui.footer}>
          <button type="button" disabled={busy} onClick={onClose}>{t('cancel')}</button>
          <button type="submit" className={ui.primary} disabled={busy || !id.trim() || !name.trim()}>
            {t(isEdit ? 'rolesUpdateBtn' : 'libCreateSubmitBtn')}
          </button>
        </div>
      </form>
    </Drawer>
  )
}

interface LibrarySkillDrawerProps {
  readonly asset?: LibrarySkillAsset
  readonly existingIds: readonly string[]
  readonly api: TeamCraftClientApi
  readonly onClose: () => void
  readonly onSaved: (asset: LibrarySkillAsset) => void
}

export function LibrarySkillDrawer({ asset, existingIds, api, onClose, onSaved }: LibrarySkillDrawerProps) {
  const { t } = useI18n()
  const isEdit = Boolean(asset)
  const importInputRef = useRef<HTMLInputElement | null>(null)
  const [skill, setSkill] = useState<EditableSkill>(() =>
    asset
      ? {
          name: asset.id,
          sourceName: asset.id,
          content: asset.content,
          assets: asset.files.map(f => ({
            relativePath: f.relativePath,
            sizeBytes: f.sizeBytes,
            isText: f.isText,
            source: 'existing' as const,
          })),
          deletedPaths: [],
        }
      : {
          name: uniqueAssetId('shared-skill', existingIds),
          content: '---\nname: shared-skill\ndescription: Reusable team skill\n---\n\n# Steps\n1. Describe reusable instructions here.\n',
          assets: [],
          deletedPaths: [],
        },
  )
  const [pendingOp, setPendingOp] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  // Adapt library readSkillFile API to SkillAssetsEditor's `api.readRoleSkillFile` contract
  const libraryAdaptedApi = useMemo<TeamCraftClientApi>(
    () => ({
      ...api,
      readRoleSkillFile: api.readLibrarySkillFile
        ? async req => api.readLibrarySkillFile!({ assetId: req.skillDirName, relativePath: req.relativePath })
        : undefined,
    }),
    [api],
  )

  async function handleSave(e: React.FormEvent) {
    e.preventDefault()
    if (busy || !api.saveLibrarySkillAsset) return
    if (pendingOp) return setError(t('skillNewFilePending'))
    const payload = toRolePackSkillSaveItem(skill)
    if (!payload.name || !payload.content.trim()) return setError(t('mgSkillProblem'))
    setBusy(true)
    setError('')
    try {
      const saved = await api.saveLibrarySkillAsset({
        id: payload.name,
        sourceId: asset?.id,
        content: payload.content,
        upsertFiles: payload.upsertFiles,
        deleteFiles: payload.deleteFiles,
        mode: isEdit ? 'edit' : 'create',
      })
      onSaved(saved)
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
    } finally {
      setBusy(false)
    }
  }

  const title = isEdit ? t('libEditSkillHeading', { id: asset!.id }) : t('libCreateSkillHeading')
  return (
    <Drawer title={title} busy={busy} onClose={onClose}>
      <form noValidate aria-label={title} onSubmit={e => void handleSave(e)} className={ui.editor}>
        <fieldset className={ui.fieldset} disabled={busy}>
          <div className={`${ui.fields} ${ui.skillsTab}`}>
            {!isEdit && (
              <div className={ui.between}>
                <label style={{ flex: 1 }}>
                  {t('mgSkillDir')}
                  <input
                    value={skill.name}
                    placeholder="workbuddy-pptx"
                    onChange={e => setSkill(prev => ({ ...prev, name: e.target.value }))}
                  />
                </label>
                <button
                  type="button"
                  className={ui.accent}
                  style={{ alignSelf: 'flex-end' }}
                  onClick={() => importInputRef.current?.click()}
                >
                  <Icon name="import" />
                  {t('skillImportFolderBtn')}
                </button>
                <input
                  ref={importInputRef}
                  type="file"
                  hidden
                  multiple
                  aria-label={t('skillImportFolderBtn')}
                  {...({ webkitdirectory: '' } as React.InputHTMLAttributes<HTMLInputElement>)}
                  onChange={e => {
                    const input = e.currentTarget
                    const files = input.files ? Array.from(input.files) : []
                    if (!files.length) return
                    setError('')
                    void importSkillDirectoryFiles(files, existingIds)
                      .then(imported => setSkill(imported))
                      .catch(err => setError(err instanceof Error ? err.message : String(err)))
                      .finally(() => {
                        input.value = ''
                      })
                  }}
                />
              </div>
            )}
            <SkillAssetsEditor
              skills={[skill]}
              index={0}
              startAdding={false}
              singleSkillMode={true}
              inherit={true}
              onInherit={() => undefined}
              onSelect={() => undefined}
              roleRef={asset ? { teamId: 'library', roleId: asset.id, scope: 'global' } : undefined}
              api={libraryAdaptedApi}
              disabled={busy}
              onError={setError}
              onPendingChange={setPendingOp}
              onChange={next => {
                if (next[0]) setSkill(next[0])
              }}
            />
          </div>
        </fieldset>
        {error && <div role="alert" className={ui.error}>{error}</div>}
        <div className={ui.footer}>
          <button type="button" disabled={busy} onClick={onClose}>{t('cancel')}</button>
          <button type="submit" className={ui.primary} disabled={busy || !skill.name.trim()}>
            {t(isEdit ? 'rolesUpdateBtn' : 'libCreateSubmitBtn')}
          </button>
        </div>
      </form>
    </Drawer>
  )
}

interface MemberLibraryBindingsSectionProps {
  readonly role?: LoadedRolePack
  readonly api: TeamCraftClientApi
  readonly value: MemberLibraryBindings
  readonly onChange: (next: MemberLibraryBindings) => void
  readonly disabled?: boolean
}

export function MemberLibraryBindingsSection({
  role,
  api,
  value,
  onChange,
  disabled = false,
}: MemberLibraryBindingsSectionProps): React.ReactElement | null {
  const { t } = useI18n()
  const [library, setLibrary] = useState<LibrarySnapshot | null>(null)
  const [mcpStatus, setMcpStatus] = useState<McpStatusSnapshot | undefined>(undefined)

  useEffect(() => {
    const loader = api.listLibraryAssets
    if (!loader) return
    let stale = false
    void loader({ includeStatus: true })
      .then(res => {
        if (!stale) {
          setLibrary(res.library)
          setMcpStatus(res.mcpStatus)
        }
      })
      .catch(() => undefined)
    return () => {
      stale = true
    }
  }, [api])

  const roleExternalMcps = useMemo(
    () =>
      (role?.config.capabilities.mcp ?? []).filter(
        name => name !== 'team' && Boolean(role?.mcp.mcpServers[name]),
      ),
    [role],
  )
  const roleSkills = useMemo(
    () => (role?.skills ?? []).filter(s => s.source === 'role'),
    [role],
  )

  if (!api.listLibraryAssets && roleExternalMcps.length === 0) return null

  const mcpAssets = library?.mcpAssets ?? []
  const skillAssets = library?.skillAssets ?? []
  const selectedMcpSet = new Set(value.mcpAssetIds)
  const selectedSkillSet = new Set(value.skillAssetIds)
  const disabledRoleSet = new Set(value.disabledRoleMcps ?? [])

  const toggleMcpAsset = (asset: LibraryMcpAsset) => {
    if (selectedMcpSet.has(asset.id)) {
      onChange({
        ...value,
        mcpAssetIds: value.mcpAssetIds.filter(id => id !== asset.id),
      })
      return
    }
    // Option 1: assets sharing the same `serverKey` are mutually exclusive per member.
    const nextIds = value.mcpAssetIds.filter(id => {
      const existing = mcpAssets.find(a => a.id === id)
      return !existing || existing.serverKey !== asset.serverKey
    })
    onChange({
      ...value,
      mcpAssetIds: [...nextIds, asset.id],
    })
  }

  const toggleSkillAsset = (skillId: string) => {
    if (selectedSkillSet.has(skillId)) {
      onChange({ ...value, skillAssetIds: value.skillAssetIds.filter(id => id !== skillId) })
    } else {
      onChange({ ...value, skillAssetIds: [...value.skillAssetIds, skillId] })
    }
  }

  const toggleRoleMcp = (mcpName: string) => {
    const next = new Set(disabledRoleSet)
    if (next.has(mcpName)) next.delete(mcpName)
    else next.add(mcpName)
    onChange({
      ...value,
      disabledRoleMcps: next.size > 0 ? [...next] : undefined,
    })
  }

  const attachedCount = value.mcpAssetIds.length + value.skillAssetIds.length + (value.disabledRoleMcps?.length ?? 0)

  return (
    <details className={libCss.bindingBox} open={attachedCount > 0 || mcpAssets.length > 0 || skillAssets.length > 0}>
      <summary>
        <span>{t('memberLibraryHeading')}</span>
        <span className={libCss.badge} data-tone={attachedCount > 0 ? 'info' : undefined}>
          {value.mcpAssetIds.length} MCP · {value.skillAssetIds.length} Skill
        </span>
      </summary>
      <small className={ui.sub}>{t('memberLibrarySummary')}</small>

      {roleExternalMcps.length > 0 && (
        <div className={libCss.bindingGroup}>
          <h5>{t('memberLibraryRoleMcps')}</h5>
          <div className={libCss.bindingList}>
            {roleExternalMcps.map(mcpName => {
              const isOff = disabledRoleSet.has(mcpName)
              return (
                <label key={mcpName} className={libCss.bindingRow}>
                  <input
                    type="checkbox"
                    checked={!isOff}
                    disabled={disabled}
                    aria-label={t('memberLibraryDisableRoleMcp', { name: mcpName })}
                    onChange={() => toggleRoleMcp(mcpName)}
                  />
                  <span className={`${libCss.bindingRowMeta} ${isOff ? libCss.bindingDisabled : ''}`}>
                    <strong>{mcpName}</strong>
                    <small>{role?.mcp.mcpServers[mcpName]?.transport}</small>
                  </span>
                  <span className={libCss.badge} data-tone={isOff ? 'warn' : undefined}>
                    {t(isOff ? 'memberLibrarySourceDisabled' : 'memberLibrarySourceRole')}
                  </span>
                </label>
              )
            })}
          </div>
        </div>
      )}

      {roleSkills.length > 0 && (
        <div className={libCss.bindingGroup}>
          <h5>{t('memberLibraryRoleSkills')}</h5>
          <div className={ui.wrap}>
            {roleSkills.map(s => (
              <span key={s.skillDir} className={ui.tag}>{s.name}</span>
            ))}
          </div>
        </div>
      )}

      <div className={libCss.bindingGroup}>
        <h5>{t('memberLibraryMcpSelect')}</h5>
        {mcpAssets.length === 0 ? (
          <small className={ui.sub}>{t('memberLibraryEmpty')}</small>
        ) : (
          <div className={libCss.bindingList}>
            {mcpAssets.map(asset => {
              const checked = selectedMcpSet.has(asset.id)
              const conflict = !checked
                ? mcpAssets.find(other => selectedMcpSet.has(other.id) && other.serverKey === asset.serverKey)
                : undefined
              const st = mcpStatus?.servers[asset.id]
              const badgeTone = st?.state === 'ready' ? 'ok' : st?.state === 'needs-auth' || st?.state === 'needs-cache' || st?.state === 'missing-dependency' ? 'warn' : undefined
              return (
                <label key={asset.id} className={libCss.bindingRow}>
                  <input
                    type="checkbox"
                    checked={checked}
                    disabled={disabled}
                    onChange={() => toggleMcpAsset(asset)}
                  />
                  <span className={libCss.bindingRowMeta}>
                    <strong>{asset.name}</strong>
                    <small>
                      {asset.serverKey} · {asset.config.transport}
                      {conflict ? ` · ${t('memberLibraryConflictHint', { key: asset.serverKey, other: conflict.name })}` : ''}
                    </small>
                  </span>
                  {st && (
                    <span className={libCss.badge} data-tone={badgeTone}>
                      {st.state === 'ready'
                        ? t('mcpStatusReady')
                        : st.state === 'needs-auth'
                          ? t('mcpStatusNeedsAuth', { secret: st.missingSecret ?? 'Token' })
                          : st.state === 'needs-cache'
                            ? t('mcpPreinstall')
                            : t('mcpStatusMissingBrowser')}
                    </span>
                  )}
                </label>
              )
            })}
          </div>
        )}
      </div>

      {skillAssets.length > 0 && (
        <div className={libCss.bindingGroup}>
          <h5>{t('memberLibrarySkillSelect')}</h5>
          <div className={libCss.bindingList}>
            {skillAssets.map(skill => {
              const checked = selectedSkillSet.has(skill.id)
              return (
                <label key={skill.id} className={libCss.bindingRow}>
                  <input
                    type="checkbox"
                    checked={checked}
                    disabled={disabled}
                    onChange={() => toggleSkillAsset(skill.id)}
                  />
                  <span className={libCss.bindingRowMeta}>
                    <strong>{skill.name}</strong>
                    <small>{skill.description || `${skill.id} · ${t('skillCount', { count: skill.files.length + 1 })}`}</small>
                  </span>
                  <span className={libCss.badge}>{t('skillCount', { count: skill.files.length + 1 })}</span>
                </label>
              )
            })}
          </div>
        </div>
      )}
    </details>
  )
}

export function formatSkillSummaryBytes(files: readonly { readonly sizeBytes: number }[]): string {
  const total = files.reduce((sum, f) => sum + f.sizeBytes, 0)
  return formatBytes(total)
}
