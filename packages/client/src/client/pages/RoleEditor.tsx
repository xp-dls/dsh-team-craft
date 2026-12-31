import React, { useMemo, useState } from 'react'
import { type Document, isMap, parseDocument, stringify } from 'yaml'
import type { LoadedRolePack, RoleScope, RoleYamlConfig, RuntimeKind } from '@magic-agents/dsh-team-craft/shared'
import type { TeamCraftClientApi } from '../types.js'
import { formatRuntime, useI18n } from '../i18n.js'
import { Drawer } from '../Management.js'
import { McpEditor, readMcpServers, syncMcpRefs } from './McpEditor.js'
import {
  importSkillDirectoryFiles,
  SkillAssetsEditor,
  toRolePackSkillSaveItem,
  type EditableSkill,
} from './RoleSkillFiles.js'
import ui from '../management.module.css'

const ROLE_ID_PATTERN = /^[a-z0-9][a-z0-9_-]*$/

function buildDefaultRoleYaml(id: string): string {
  return `apiVersion: team-craft/v1
kind: Role
id: ${id}
name: Project Specialist
description: Project-specific role with custom skills and AGENTS.md
charter: ./AGENTS.md
runtime:
  default: dsh
  allowed: [dsh, codex, antigravity, claude, qoder]
  options:
    codex:
      approvalPolicy: never
      sandbox: danger-full-access
    antigravity:
      commandExecutionPolicy: auto
    claude:
      permissionMode: acceptEdits
    qoder:
      permissionMode: default
capabilities:
  fs: read
  shell: readonly
  network: false
  mcp: [team]
skills:
  roots: [./skills]
  inheritWorkspaceSkills: true
workspace:
  mode: worktree
  branchPrefix: tc/
  cleanup: keep
budget:
  maxTurnsPerRun: 12
  maxTokensPerDay: 10000000
`
}

const DEFAULT_CHARTER = '# Role Charter\n\nDescribe responsibilities and boundaries here.\n'
const DEFAULT_MCP_JSON = '{\n  "mcpServers": {}\n}\n'
const DEFAULT_SKILL: EditableSkill = {
  name: 'project-guide',
  content: '---\nname: project-guide\ndescription: Project-specific workflow guidance\n---\n\n# Steps\n1. Inspect repository conventions.\n',
  assets: [],
  deletedPaths: [],
}


const runtimes: RuntimeKind[] = ['dsh', 'codex', 'antigravity', 'claude', 'qoder']
type FieldValue = string | boolean | number | string[] | undefined
type Tab = 'general' | 'policies' | 'charter' | 'mcp' | 'skills'
export interface EditRequest {
  role?: LoadedRolePack
  tab?: Tab
  skill?: number | 'add'
  server?: string
}

export function localSkills(pack: LoadedRolePack) {
  return pack.skills.filter(skill => skill.source === 'role')
}

function newSkill(files: EditableSkill[]): EditableSkill {
  let i = files.length + 1
  while (files.some(file => file.name === 'skill-' + i)) i++
  const name = 'skill-' + i
  return {
    name,
    content: '---\nname: ' + name + '\ndescription: Custom role skill\n---\n\n# Steps\n',
    assets: [],
    deletedPaths: [],
  }
}

interface EditorProps {
  request: EditRequest
  api: TeamCraftClientApi
  teamId: string
  onClose: () => void
  onSaved: (pack: LoadedRolePack) => void
}

function initRoleDocument(role: LoadedRolePack | undefined, fallbackId: string): Document {
  const primary = role ? role.roleYamlText ?? stringify(role.config) : buildDefaultRoleYaml(fallbackId)
  const parsed = parseDocument(primary)
  if (!parsed.errors.length && isMap(parsed.contents)) return parsed
  const fallback = role ? stringify(role.config) : buildDefaultRoleYaml(fallbackId)
  return parseDocument(fallback)
}

function readConfigObject(doc: Document): Partial<RoleYamlConfig> {
  const raw = doc.toJS()
  return raw && typeof raw === 'object' && !Array.isArray(raw) ? (raw as Partial<RoleYamlConfig>) : {}
}

function parseBudgetInt(raw: string): number | null {
  const trimmed = raw.trim()
  if (!trimmed || !/^-?\d+$/.test(trimmed)) return null
  const num = Number(trimmed)
  return Number.isSafeInteger(num) ? num : null
}

function deletePath(target: Document, path: string[], pruneAncestors: readonly string[][] = []) {
  if (!isMap(target.contents)) return
  if (target.hasIn(path)) {
    target.deleteIn(path)
  }
  for (const ancestor of pruneAncestors) {
    const node = target.getIn(ancestor, true)
    if (isMap(node) && node.items.length === 0) {
      target.deleteIn(ancestor)
    }
  }
}

function pruneListFor(path: string[]): string[][] {
  if (path[0] === 'runtime' && path[1] === 'options' && path.length === 4) {
    return [path.slice(0, 3), path.slice(0, 2)]
  }
  if (path[0] === 'runtime' && path[1] === 'model' && path.length === 3) {
    return [path.slice(0, 2)]
  }
  return []
}

export function RoleEditor({ request, api, teamId, onClose, onSaved }: EditorProps) {
  const { t } = useI18n()
  const { role } = request
  const [tab, setTab] = useState<Tab>(request.tab ?? 'general')
  const [id, setId] = useState(role?.id ?? 'custom-role')
  const [scope, setScope] = useState<RoleScope>(role?.scope ?? 'project')
  const [doc, setDoc] = useState<Document>(() => initRoleDocument(role, id))
  const [tokensInput, setTokensInput] = useState<string>(() => {
    const initial = readConfigObject(initRoleDocument(role, role?.id ?? 'custom-role')).budget?.maxTokensPerDay
    return String(typeof initial === 'number' && Number.isFinite(initial) ? initial : 10_000_000)
  })
  const [generalAdvancedOpen, setGeneralAdvancedOpen] = useState(false)
  const [policiesAdvancedOpen, setPoliciesAdvancedOpen] = useState(false)
  const [charter, setCharter] = useState(role?.charterContent ?? DEFAULT_CHARTER)
  const [json, setJson] = useState(() => role ? role.mcpJsonText || JSON.stringify(role.mcp, null, 2) : DEFAULT_MCP_JSON)
  const [pending, setPending] = useState(request.server !== undefined)
  const [skills, setSkills] = useState<EditableSkill[]>(() => {
    if (!role) return [DEFAULT_SKILL]
    const files: EditableSkill[] = localSkills(role).map(s => {
      const dirName = s.skillDir.split(/[\\/]/).filter(Boolean).pop() || s.name
      return {
        name: dirName,
        sourceName: dirName,
        content: s.content ?? '---\nname: ' + s.name + '\ndescription: ' + s.description + '\n---\n',
        assets: (s.files ?? []).map(f => ({
          relativePath: f.relativePath,
          sizeBytes: f.sizeBytes,
          isText: f.isText,
          source: 'existing' as const,
        })),
        deletedPaths: [],
      }
    })
    if (request.skill === 'add') files.push(newSkill(files))
    return files
  })
  const [index, setIndex] = useState(request.skill === 'add' ? skills.length - 1 : request.skill ?? 0)
  const importSkillFolderRef = React.useRef<HTMLInputElement | null>(null)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const file = skills[index]
  const title = role ? t('rolesEditHeading', { id }) : t('rolesCreateHeading')
  const config = useMemo(() => readConfigObject(doc), [doc])
  const { runtime, capabilities, workspace } = config
  const defaultRuntime: RuntimeKind =
    runtime?.default && runtimes.includes(runtime.default) ? runtime.default : 'dsh'
  const allowed: RuntimeKind[] = Array.isArray(runtime?.allowed)
    ? [...new Set(runtime.allowed.filter((kind): kind is RuntimeKind => runtimes.includes(kind)))]
    : [...runtimes]
  const defaultOptions: RuntimeKind[] = allowed.includes(defaultRuntime) ? allowed : [defaultRuntime, ...allowed]
  const mcpEnabled = Array.isArray(capabilities?.mcp)
    ? capabilities.mcp.filter((ref): ref is string => typeof ref === 'string')
    : ['team']
  const skillRoots = Array.isArray(config.skills?.roots)
    ? config.skills.roots.filter((root): root is string => typeof root === 'string')
    : ['./skills']
  const charterPath = typeof config.charter === 'string' && config.charter.trim() ? config.charter.trim() : './AGENTS.md'
  const normalizedCharter = charterPath.replace(/^\.\//, '')
  const isDefaultCharter = !normalizedCharter || normalizedCharter === 'AGENTS.md'
  const charterFileName = isDefaultCharter
    ? 'AGENTS.md'
    : normalizedCharter.split(/[\\/]/).filter(Boolean).pop() || 'AGENTS.md'

  // Keep the original document so comments and extension fields survive form edits.
  // Ensure intermediate parents are YAML maps when setting; never create empty maps when deleting.
  function patch(path: string[], value: FieldValue) {
    if (doc.errors.length) throw new Error(t('mgInvalidYaml'))
    const next: Document = doc.clone()
    if (value === undefined) {
      deletePath(next, path, pruneListFor(path))
    } else {
      if (!isMap(next.contents)) {
        next.contents = next.createNode({})
      }
      for (let i = 1; i < path.length; i++) {
        const prefix = path.slice(0, i)
        const node = next.getIn(prefix, true)
        if (!isMap(node)) {
          next.setIn(prefix, next.createNode({}))
        }
      }
      next.setIn(path, value)
    }
    setDoc(next)
    setError('')
  }

  function change(path: string[], value: FieldValue) {
    try { patch(path, value) } catch (err) { setError(String(err)) }
  }

  function problem(section: Tab, message: string) {
    setTab(section)
    setError(message)
  }

  const save = async (event: React.FormEvent) => {
    event.preventDefault()
    if (busy) return
    if (pending) {
      setTab('mcp')
      return setError(t('mgPending'))
    }
    const cleanId = id.trim()
    if (!ROLE_ID_PATTERN.test(cleanId)) return problem('general', t('rolesIdInvalidError'))
    if (doc.errors.length) return setError(doc.errors[0]!.message)
    if (doc.get('id') !== cleanId) return setError(t('rolesIdMismatchError', { id: cleanId }))
    const cleanName = typeof config.name === 'string' ? config.name.trim() : ''
    const cleanDesc = typeof config.description === 'string' ? config.description.trim() : ''
    if (!cleanName || !cleanDesc) return problem('general', t('roleRequired'))
    if (!allowed.length || !allowed.includes(defaultRuntime)) return problem('general', t('roleRuntimeDefaultError'))
    if (workspace?.mode === 'readonly' && capabilities?.fs === 'write') return problem('policies', t('roleReadOnlyError'))
    const parsedTokens = parseBudgetInt(tokensInput)
    if (parsedTokens === null || parsedTokens < 1000 || parsedTokens > 50_000_000) {
      setPoliciesAdvancedOpen(true)
      return problem('policies', t('roleBudgetError'))
    }
    if (!charter.trim()) return problem('charter', t('mgEmptyCharter'))
    const parsedMcp = readMcpServers(json)
    if (!parsedMcp) return problem('mcp', t('mgServerInvalid'))
    if (Object.hasOwn(parsedMcp.servers, 'team')) return problem('mcp', t('mgServerProblem'))
    const files = skills.map(toRolePackSkillSaveItem)
    if (new Set(files.map(s => s.name.toLowerCase())).size !== files.length ||
        files.some(s => !s.name || !s.content.trim() || /[\\/:*?"<>|]/.test(s.name) || ['.', '..'].includes(s.name))) {
      return problem('skills', t('mgSkillProblem'))
    }
    setBusy(true)
    setError('')
    try {
      const output = doc.clone()
      const syncedMcp = syncMcpRefs(mcpEnabled, Object.keys(parsedMcp.servers))
      const mcpChanged =
        syncedMcp.length !== mcpEnabled.length ||
        syncedMcp.some((ref, idx) => ref !== mcpEnabled[idx])
      if (mcpChanged) output.setIn(['capabilities', 'mcp'], syncedMcp)
      if (config.name !== cleanName) output.setIn(['name'], cleanName)
      if (config.description !== cleanDesc) output.setIn(['description'], cleanDesc)
      if (config.charter !== charterPath) output.setIn(['charter'], charterPath)
      const rawBranch = typeof workspace?.branchPrefix === 'string' ? workspace.branchPrefix.trim() : ''
      if (workspace?.branchPrefix !== (rawBranch || 'tc/')) {
        output.setIn(['workspace', 'branchPrefix'], rawBranch || 'tc/')
      }
      if (config.budget?.maxTokensPerDay !== parsedTokens) output.setIn(['budget', 'maxTokensPerDay'], parsedTokens)
      for (const kind of runtimes) {
        const rawModel = runtime?.model?.[kind]
        if (typeof rawModel === 'string') {
          const trimmedModel = rawModel.trim()
          if (!trimmedModel) {
            deletePath(output, ['runtime', 'model', kind], [['runtime', 'model']])
          } else if (trimmedModel !== rawModel) {
            output.setIn(['runtime', 'model', kind], trimmedModel)
          }
        }
      }
      if (Array.isArray(config.skills?.roots)) {
        const cleanedRoots = skillRoots.map(root => root.trim()).filter(Boolean)
        const rootsChanged =
          cleanedRoots.length !== config.skills.roots.length ||
          cleanedRoots.some((root, idx) => root !== config.skills!.roots[idx])
        if (rootsChanged) {
          output.setIn(['skills', 'roots'], cleanedRoots)
        }
      }
      const saved = await api.saveRolePack({
        teamId, roleId: cleanId, scope, roleYamlText: output.toString({ lineWidth: 0 }), charterText: charter,
        mcpJsonText: json, skills: files, replaceSkills: true, mode: role ? 'edit' : 'create',
      })
      onSaved(saved)
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
    } finally {
      setBusy(false)
    }
  }
  const tabs: Record<Tab, string> = {
    general: t('roleBasics'), policies: t('mgPolicies'), charter: charterFileName, mcp: 'MCP',
    skills: t('mgSkillTab') + ' ' + skills.length,
  }
  const sandboxLabels: Record<string, string> = {
    'read-only': t('rolesCodexSandboxReadOnly'),
    'workspace-write': t('rolesCodexSandboxWorkspaceWrite'),
    'danger-full-access': t('rolesCodexSandboxDangerFull'),
  }
  const policies = [
    ['codex', 'sandbox', t('rolesCodexSandboxLabel'), ['read-only', 'workspace-write', 'danger-full-access']],
    ['codex', 'approvalPolicy', t('rolesCodexApprovalLabel'), ['never', 'on-request', 'untrusted']],
    ['antigravity', 'commandExecutionPolicy', t('rolesAgyExecPolicyLabel'), ['off', 'sandbox', 'auto', 'eager']],
    ['claude', 'permissionMode', t('rolesClaudePermModeLabel'), ['acceptEdits', 'auto', 'bypassPermissions', 'manual', 'dontAsk', 'plan']],
    ['qoder', 'permissionMode', t('rolesQoderPermModeLabel'), ['default', 'accept_edits', 'bypass_permissions', 'dont_ask', 'auto']],
  ] as const

  return (
    <Drawer title={title} busy={busy} onClose={onClose}>
      <form noValidate aria-label={title} onSubmit={save} className={ui.editor}>
        <div className={ui.tabs}>
          {(Object.keys(tabs) as Tab[]).map(key =>
            <button key={key} type="button" disabled={busy} aria-pressed={tab === key} onClick={() => setTab(key)}>{tabs[key]}</button>)}
        </div>
        <fieldset className={ui.fieldset} disabled={busy}>
          <div className={ui.fields} hidden={tab !== 'general'}>
            <div className={ui.pair}>
              <label>{t('rolesIdAria')}
                <input autoFocus={!role} maxLength={64} value={id} placeholder={t('rolesIdPlaceholder')}
                  disabled={!!role} onChange={e => {
                    const value = e.target.value
                    setId(value)
                    if (value.trim()) change(['id'], value.trim())
                  }} />
              </label>
              <label>{t('rolesScopeAria')}
                <select disabled={!!role} value={scope} onChange={e => setScope(e.target.value as RoleScope)}>
                  <option value="project">{t('rolesScopeProjectOption')}</option>
                  <option value="global">{t('rolesScopeGlobalOption')}</option>
                </select>
              </label>
            </div>
            <p className={ui.sub}>{t(role ? 'rolesIdLockedHint' : 'rolesIdLabel')}</p>
            <label>{t('roleName')}
              <input required maxLength={120} value={config.name ?? ''} onChange={e => change(['name'], e.target.value)} />
            </label>
            <label>{t('roleDescription')}
              <textarea className={ui.roleDescription} required rows={3} maxLength={1000} value={config.description ?? ''}
                onChange={e => change(['description'], e.target.value)} />
            </label>
            <label>{t('mgRuntime')}
              <select value={defaultRuntime} onChange={e => change(['runtime', 'default'], e.target.value)}>
                {defaultOptions.map(kind => <option key={kind} value={kind}>{formatRuntime(t, kind)}</option>)}
              </select>
            </label>
            <h3>{t('mgAllowed')}</h3>
            <div className={ui.runtimeChecks}>
              {runtimes.map(kind => {
                const label = formatRuntime(t, kind)
                const enabled = allowed.includes(kind)
                return (
                  <label className={ui.check} key={kind}>
                    <input type="checkbox" checked={enabled} disabled={kind === defaultRuntime}
                      onChange={e => change(['runtime', 'allowed'], e.target.checked
                        ? [...allowed, kind] : allowed.filter(item => item !== kind))} />
                    {label}
                  </label>
                )
              })}
            </div>
            <details className={ui.advanced} open={generalAdvancedOpen}
              onToggle={e => setGeneralAdvancedOpen(e.currentTarget.open)}>
              <summary>{t('roleAdvancedGeneral')}</summary>
              <div className={ui.advancedBody}>
                <label>{t('roleTrack')}
                  <select value={config.triadTrack ?? ''} onChange={e => change(['triadTrack'], e.target.value || undefined)}>
                    <option value="">{t('none')}</option>
                    <option value="auditor">{t('roleAuditor')}</option>
                    <option value="builder">{t('roleBuilder')}</option>
                    <option value="validator">{t('roleValidator')}</option>
                  </select>
                </label>
              </div>
            </details>
          </div>
          <div className={ui.fields} hidden={tab !== 'policies'}>
            <h3>{t('mgAccess')}</h3>
            <div className={ui.pair}>
              <label>{t('roleFiles')}
                <select value={capabilities?.fs ?? 'read'} onChange={e => change(['capabilities', 'fs'], e.target.value)}>
                  <option value="none">{t('none')}</option>
                  <option value="read">{t('roleRead')}</option>
                  <option value="write">{t('roleWrite')}</option>
                </select>
              </label>
              <label>{t('roleShell')}
                <select value={capabilities?.shell ?? 'none'} onChange={e => change(['capabilities', 'shell'], e.target.value)}>
                  <option value="none">{t('none')}</option>
                  <option value="readonly">{t('roleRead')}</option>
                  <option value="full">{t('roleFull')}</option>
                </select>
              </label>
            </div>
            <label className={ui.check}>
              <input type="checkbox" checked={capabilities?.network ?? false}
                onChange={e => change(['capabilities', 'network'], e.target.checked)} />
              {t('roleNetwork')}
            </label>
            <h3>{t('mgWorkspace')}</h3>
            <label>{t('roleWorkspaceMode')}
              <select value={workspace?.mode ?? 'worktree'} onChange={e => change(['workspace', 'mode'], e.target.value)}>
                <option value="worktree">{t('roleWorktree')}</option>
                <option value="shared">{t('roleShared')}</option>
                <option value="readonly">{t('roleRead')}</option>
              </select>
            </label>
            <details className={ui.advanced} open={policiesAdvancedOpen}
              onToggle={e => setPoliciesAdvancedOpen(e.currentTarget.open)}>
              <summary>{t('roleAdvancedPolicies')}</summary>
              <div className={ui.advancedBody}>
                <label>{t('roleTokens')}
                  <input type="number" min={1000} max={50_000_000} step={1000} required value={tokensInput}
                    onChange={e => {
                      const next = e.target.value
                      setTokensInput(next)
                      const parsed = parseBudgetInt(next)
                      if (parsed !== null) change(['budget', 'maxTokensPerDay'], parsed)
                    }} />
                </label>
                <label className={ui.check}>
                  <input type="checkbox" checked={workspace?.cleanup === 'remove-on-archive'}
                    onChange={e => change(['workspace', 'cleanup'], e.target.checked ? 'remove-on-archive' : 'keep')} />
                  {t('roleCleanup')}
                </label>
                <h3>{t('rolesRuntimeOptionsHeading')}</h3>
                {policies.map(([runtime, key, label, options]) => {
                  const path = ['runtime', 'options', runtime, key]
                  return (
                    <label key={runtime + key}>{label}
                      <select value={String(doc.getIn(path) ?? '')} onChange={e => change(path, e.target.value || undefined)}>
                        <option value="">{t('memberReasoningEffortDefault')}</option>
                        {options.map(value => (
                          <option key={value} value={value}>{key === 'sandbox' ? sandboxLabels[value] : value}</option>
                        ))}
                      </select>
                    </label>
                  )
                })}
              </div>
            </details>
          </div>
          <div className={ui.fields} hidden={tab !== 'charter'}>
            <label>{isDefaultCharter ? t('rolesCharterLabel') : `${charterFileName} (${t('mgCharter')})`}
              <textarea rows={16} spellCheck={false} value={charter} onChange={e => setCharter(e.target.value)} />
            </label>
          </div>
          <div className={ui.fields} hidden={tab !== 'mcp'}>
            <McpEditor json={json} enabled={mcpEnabled} initial={request.server}
              onError={setError} onPending={setPending} onJson={setJson}
              onApply={(text, refs) => { patch(['capabilities', 'mcp'], refs); setJson(text) }} />
          </div>
          <div className={ui.fields} hidden={tab !== 'skills'}>
            <div className={ui.between}>
              <h3>{t('rolesSkillsSectionLabel')}</h3>
              <div className={ui.wrap}>
                <button type="button" className={ui.accent} onClick={() => importSkillFolderRef.current?.click()}>
                  {t('skillImportFolderBtn')}
                </button>
                <button type="button" className={ui.accent} onClick={() => {
                  setIndex(skills.length)
                  setSkills([...skills, newSkill(skills)])
                }}>+ {t('mgNewSkill')}</button>
                <input
                  ref={importSkillFolderRef}
                  type="file"
                  multiple
                  hidden
                  aria-label={t('skillImportFolderBtn')}
                  {...({ webkitdirectory: '' } as React.InputHTMLAttributes<HTMLInputElement>)}
                  onChange={e => {
                    const selectedFiles = e.target.files
                    if (!selectedFiles?.length) return
                    setError('')
                    void importSkillDirectoryFiles(selectedFiles, skills.map(s => s.name))
                      .then(imported => {
                        setIndex(skills.length)
                        setSkills(prev => [...prev, imported])
                      })
                      .catch(err => setError(err instanceof Error ? err.message : String(err)))
                    e.target.value = ''
                  }}
                />
              </div>
            </div>
            <label className={ui.check}>
              <input type="checkbox" checked={doc.getIn(['skills', 'inheritWorkspaceSkills']) !== false}
                onChange={e => change(['skills', 'inheritWorkspaceSkills'], e.target.checked)} />
              {t('mgInherit')}
            </label>
            <small className={ui.sub}>{t('mgSkillHint')}</small>
            <div className={ui.wrap}>
              {skills.map((s, i) => <button key={i} type="button" aria-pressed={index === i}
                onClick={() => setIndex(i)}>
                {s.name || '—'}{s.assets.length > 0 ? ` (+${s.assets.length})` : ''}
              </button>)}
            </div>
            {file ? <>
              <label>{t('mgSkillDir')}<input value={file.name} placeholder={t('rolesSkillNamePlaceholder')}
                onChange={e => setSkills(skills.map(s => s === file ? { ...s, name: e.target.value } : s))} /></label>
              <div className={ui.between}>
                <code>skills/{file.name}/SKILL.md</code>
                <button type="button" className={ui.danger} onClick={() => {
                  setSkills(skills.filter(s => s !== file))
                  setIndex(Math.max(0, index - 1))
                }}>{t('rolesRemoveSkillBtn')}</button>
              </div>
              <SkillAssetsEditor
                key={file.sourceName ?? `new-${index}`}
                skill={file}
                roleRef={role ? { teamId, roleId: role.id, scope: role.scope } : undefined}
                api={api}
                disabled={busy}
                onChange={next => setSkills(prev => prev.map((item, idx) => (idx === index ? next : item)))}
                onError={setError}
              />
            </> : <p className={ui.sub}>{t('mgNoSkills')}</p>}
          </div>
        </fieldset>
        {error && <div role="alert" className={ui.error}>{error}</div>}
        <div className={ui.footer}>
          <button type="button" disabled={busy} onClick={onClose}>{t('cancel')}</button>
          <button type="submit" className={ui.primary} disabled={busy || !id.trim()}>
            {t(role ? 'rolesUpdateBtn' : 'rolesCreateBtn')}
          </button>
        </div>
      </form>
    </Drawer>
  )
}
