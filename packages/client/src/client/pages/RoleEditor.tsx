import React, { useMemo, useState } from 'react'
import { type Document, isMap, parseDocument, stringify } from 'yaml'
import type { LoadedRolePack, RoleScope } from '@magic-agents/dsh-team-craft/shared'
import type { TeamCraftClientApi } from '../types.js'
import { useI18n } from '../i18n.js'
import { Drawer } from '../Management.js'
import { McpEditor } from './McpEditor.js'
import ui from '../management.module.css'

interface EditableSkill {
  readonly name: string
  readonly content: string
}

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
}


type Tab = 'general' | 'yaml' | 'charter' | 'mcp' | 'skills'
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
  return { name, content: '---\nname: ' + name + '\ndescription: Custom role skill\n---\n\n# Steps\n' }
}

interface EditorProps {
  request: EditRequest
  api: TeamCraftClientApi
  teamId: string
  onClose: () => void
  onSaved: (pack: LoadedRolePack) => void
}

export function RoleEditor({ request, api, teamId, onClose, onSaved }: EditorProps) {
  const { t } = useI18n()
  const { role } = request
  const [tab, setTab] = useState<Tab>(request.tab ?? 'general')
  const [id, setId] = useState(role?.id ?? 'custom-role')
  const [scope, setScope] = useState<RoleScope>(role?.scope ?? 'project')
  const [yaml, setYaml] = useState(() => role ? role.roleYamlText ?? stringify(role.config) : buildDefaultRoleYaml(id))
  const [charter, setCharter] = useState(role?.charterContent ?? DEFAULT_CHARTER)
  const [json, setJson] = useState(() => role ? role.mcpJsonText || JSON.stringify(role.mcp, null, 2) : DEFAULT_MCP_JSON)
  const [pending, setPending] = useState(request.server !== undefined)
  const [skills, setSkills] = useState<EditableSkill[]>(() => {
    if (!role) return [DEFAULT_SKILL]
    const files = localSkills(role).map(s => ({
      name: s.skillDir.split(/[\\/]/).filter(Boolean).pop() || s.name,
      content: s.content ?? '---\nname: ' + s.name + '\ndescription: ' + s.description + '\n---\n',
    }))
    if (request.skill === 'add') files.push(newSkill(files))
    return files
  })
  const [index, setIndex] = useState(request.skill === 'add' ? skills.length - 1 : request.skill ?? 0)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const file = skills[index]
  const title = role ? t('rolesEditHeading', { id }) : t('rolesCreateHeading')
  const doc = useMemo(() => parseDocument(yaml), [yaml])
  const enabled = useMemo(() => {
    try {
      const refs = doc.toJS()?.capabilities?.mcp
      return Array.isArray(refs) ? refs.filter((key): key is string => typeof key === 'string') : ['team']
    } catch { return [] }
  }, [doc])

  // Patch the YAML document itself so manual edits, comments and unrelated options survive.
  // Ensure intermediate parents are YAML maps (handling empty keys like `options:` parsed as null).
  function patch(path: string[], value: string | boolean | string[]) {
    if (doc.errors.length) throw new Error(t('mgInvalidYaml'))
    const next: Document = doc.clone()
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
    setYaml(next.toString({ lineWidth: 0 }))
    setError('')
  }

  function change(path: string[], value: string | boolean) {
    try { patch(path, value) } catch (err) { setError(String(err)) }
  }

  const save = async (event: React.FormEvent) => {
    event.preventDefault()
    if (busy) return
    if (pending) {
      setTab('mcp')
      return setError(t('mgPending'))
    }
    if (!ROLE_ID_PATTERN.test(id.trim())) return setError(t('rolesIdInvalidError'))
    if (doc.errors.length) return setError(doc.errors[0]!.message)
    if (doc.get('id') !== id.trim()) return setError(t('rolesIdMismatchError', { id: id.trim() }))
    if (!charter.trim()) return setError(t('mgEmptyCharter'))
    const files = skills.map(s => ({ name: s.name.trim(), content: s.content }))
    if (new Set(files.map(s => s.name.toLowerCase())).size !== files.length ||
        files.some(s => !s.name || !s.content.trim() || /[\\/:*?"<>|]/.test(s.name) || ['.', '..'].includes(s.name))) {
      return setError(t('mgSkillProblem'))
    }
    setBusy(true)
    setError('')
    try {
      const saved = await api.saveRolePack({
        teamId, roleId: id.trim(), scope, roleYamlText: yaml, charterText: charter,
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
    general: t('mgPolicies'), yaml: 'role.yaml', charter: 'AGENTS.md', mcp: 'MCP',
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
      <form aria-label={title} onSubmit={save} className={ui.editor}>
        <div className={ui.tabs}>
          {(Object.keys(tabs) as Tab[]).map(key =>
            <button key={key} type="button" aria-pressed={tab === key} onClick={() => setTab(key)}>{tabs[key]}</button>)}
        </div>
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
          <p className={ui.sub}>{role && t('rolesIdLockedHint')} {t('mgGuide')}</p>
          <h3>{t('rolesRuntimeOptionsHeading')}</h3>
          {policies.map(([runtime, key, label, options]) => {
            const path = ['runtime', 'options', runtime, key]
            return (
              <label key={runtime + key}>{label}
                <select value={String(doc.getIn(path) ?? '')} onChange={e => change(path, e.target.value)}>
                  <option value="" disabled>—</option>
                  {options.map(value => (
                    <option key={value} value={value}>{key === 'sandbox' ? sandboxLabels[value] : value}</option>
                  ))}
                </select>
              </label>
            )
          })}
          <div className={ui.wrap}>
            <button type="button" className={ui.accent} onClick={() => setTab('mcp')}>{t('mgMcp')}</button>
            <button type="button" className={ui.accent} onClick={() => setTab('skills')}>{t('mgSkills')}</button>
          </div>
        </div>
        <div className={ui.fields} hidden={tab !== 'yaml'}>
          <label>role.yaml<textarea rows={16} spellCheck={false} value={yaml}
            onChange={e => {
              const nextYaml = e.target.value
              setYaml(nextYaml)
              setError('')
              // In create mode, keep the Role ID field synchronized when editing `id:` directly in role.yaml.
              if (!role) {
                const parsed = parseDocument(nextYaml)
                if (!parsed.errors.length) {
                  const yamlId = parsed.get('id')
                  if (typeof yamlId === 'string' && yamlId.trim()) {
                    setId(yamlId.trim())
                  }
                }
              }
            }} /></label>
          <small className={ui.sub}>{t('rolesIdLabel')}</small>
        </div>
        <div className={ui.fields} hidden={tab !== 'charter'}>
          <label>{t('rolesCharterLabel')}<textarea rows={16} spellCheck={false} value={charter}
            onChange={e => setCharter(e.target.value)} /></label>
        </div>
        <div className={ui.fields} hidden={tab !== 'mcp'}>
          <McpEditor json={json} enabled={enabled} initial={request.server}
            onError={setError} onPending={setPending} onJson={setJson}
            onApply={(text, refs) => { patch(['capabilities', 'mcp'], refs); setJson(text) }} />
        </div>
        <div className={ui.fields} hidden={tab !== 'skills'}>
          <div className={ui.between}>
            <h3>{t('rolesSkillsSectionLabel')}</h3>
            <button type="button" className={ui.accent} onClick={() => {
              setIndex(skills.length)
              setSkills([...skills, newSkill(skills)])
            }}>+ {t('mgNewSkill')}</button>
          </div>
          <label className={ui.check}>
            <input type="checkbox" checked={doc.getIn(['skills', 'inheritWorkspaceSkills']) !== false}
              onChange={e => change(['skills', 'inheritWorkspaceSkills'], e.target.checked)} />
            {t('mgInherit')}
          </label>
          <small className={ui.sub}>{t('mgSkillHint')}</small>
          <div className={ui.wrap}>
            {skills.map((s, i) => <button key={i} type="button" aria-pressed={index === i}
              onClick={() => setIndex(i)}>{s.name || '—'}</button>)}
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
            <textarea aria-label="SKILL.md" rows={14} spellCheck={false} value={file.content}
              onChange={e => setSkills(skills.map(s => s === file ? { ...s, content: e.target.value } : s))} />
          </> : <p className={ui.sub}>{t('mgNoSkills')}</p>}
        </div>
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
