import React, { useEffect, useRef, useState } from 'react'
import type { RolePackSkillSaveItem, RoleScope } from '@magic-agents/dsh-team-craft/shared'
import type { TeamCraftClientApi } from '../types.js'
import { useI18n } from '../i18n.js'
import { Icon } from '../Management.js'
import ui from '../management.module.css'
import { ENTRY, folderPaths, parentPath, SkillDialog, SkillMenu, SkillText, SkillWorkspace } from './SkillWorkspace.js'
import css from './role-skills.module.css'

export const CLIENT_SKILL_MAX_FILE_BYTES = 5 * 1024 * 1024
export const CLIENT_SKILL_MAX_TOTAL_BYTES = 20 * 1024 * 1024
export const CLIENT_SKILL_MAX_FILES_PER_SKILL = 1000
export const CLIENT_SKILL_MAX_INLINE_EDIT_BYTES = 256 * 1024

const IGNORED_SEGMENTS = new Set([
  '.git',
  'node_modules',
  '__pycache__',
  '.ds_store',
  'thumbs.db',
  '.svn',
  '.hg',
])

const TEXT_EXTENSIONS = new Set([
  'md', 'markdown', 'txt', 'py', 'ts', 'tsx', 'js', 'jsx', 'mjs', 'cjs',
  'sh', 'bash', 'zsh', 'ps1', 'bat', 'cmd', 'json', 'jsonc', 'yaml', 'yml',
  'toml', 'ini', 'cfg', 'conf', 'env', 'xml', 'html', 'htm', 'css', 'scss',
  'less', 'svg', 'sql', 'csv', 'tsv', 'r', 'rb', 'go', 'rs', 'java', 'kt',
  'c', 'h', 'cpp', 'hpp', 'cs', 'php', 'lua', 'pl', 'graphql', 'gql', 'proto',
  'vue', 'svelte', 'dockerfile', 'makefile',
])

const TEXT_BASENAMES = new Set([
  'dockerfile', 'makefile', 'readme', 'license', 'changelog', '.gitignore', '.editorconfig',
])

export interface EditableSkillAsset {
  readonly relativePath: string
  readonly sizeBytes: number
  readonly isText: boolean
  readonly source: 'existing' | 'upserted'
  readonly wasOnDisk?: boolean
  readonly encoding?: 'utf8' | 'base64'
  readonly content?: string
}

export interface EditableSkill {
  readonly name: string
  readonly sourceName?: string
  readonly entryModified?: boolean
  readonly content: string
  readonly assets: readonly EditableSkillAsset[]
  readonly deletedPaths: readonly string[]
}

function isReservedName(name: string) {
  return /^(con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i.test(name)
}

export function normalizeClientAssetPath(raw: string): string | null {
  const normalized = raw.trim().replace(/\\/g, '/').replace(/^(\.\/)+/, '').replace(/\/+/g, '/')
  if (!normalized || normalized.startsWith('/') || /^[a-zA-Z]:/.test(normalized)) return null
  const segments = normalized.split('/')
  for (const seg of segments) {
    if (!seg || seg === '.' || seg === '..' || /[<>:"|?*\x00-\x1f]/.test(seg) || seg.endsWith('.') || seg.endsWith(' ')) {
      return null
    }
  }
  const joined = segments.join('/')
  if (segments[0]!.toLowerCase() === 'skill.md' || segments.some(isReservedName)) return null
  return joined
}

export function isIgnoredRelativePath(relativePath: string): boolean {
  return relativePath
    .replace(/\\/g, '/')
    .split('/')
    .some(seg => IGNORED_SEGMENTS.has(seg.toLowerCase()))
}

export function isEditableTextPath(relativePath: string): boolean {
  const base = relativePath.split('/').pop()?.toLowerCase() ?? ''
  if (!base) return false
  if (TEXT_BASENAMES.has(base)) return true
  const dot = base.lastIndexOf('.')
  if (dot <= 0 || dot === base.length - 1) return false
  return TEXT_EXTENSIONS.has(base.slice(dot + 1))
}

export function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`
}

function bytesToBase64(bytes: Uint8Array): string {
  let binary = ''
  const chunkSize = 0x8000
  for (let i = 0; i < bytes.length; i += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunkSize))
  }
  return btoa(binary)
}

function readFileBytes(file: File): Promise<Uint8Array> {
  if (typeof file.arrayBuffer === 'function') {
    return file.arrayBuffer().then(buf => new Uint8Array(buf))
  }
  return new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => resolve(new Uint8Array(reader.result as ArrayBuffer))
    reader.onerror = () => reject(reader.error ?? new Error('Failed to read file'))
    reader.readAsArrayBuffer(file)
  })
}

class SkillAssetSizeError extends Error {}

export async function readBrowserFileAsAsset(file: File, relativePath: string): Promise<EditableSkillAsset> {
  const bytes = await readFileBytes(file)
  if (bytes.byteLength > CLIENT_SKILL_MAX_FILE_BYTES) {
    throw new SkillAssetSizeError(`${relativePath} (${formatBytes(bytes.byteLength)})`)
  }
  const hasNullByte = bytes.includes(0)
  const canEditAsText =
    !hasNullByte &&
    bytes.byteLength <= CLIENT_SKILL_MAX_INLINE_EDIT_BYTES &&
    (isEditableTextPath(relativePath) || file.type.startsWith('text/'))
  if (canEditAsText) {
    const text = new TextDecoder('utf-8').decode(bytes)
    return {
      relativePath,
      sizeBytes: bytes.byteLength,
      isText: true,
      source: 'upserted',
      encoding: 'utf8',
      content: text,
    }
  }
  return {
    relativePath,
    sizeBytes: bytes.byteLength,
    isText: false,
    source: 'upserted',
    encoding: 'base64',
    content: bytesToBase64(bytes),
  }
}

export function toRolePackSkillSaveItem(skill: EditableSkill): RolePackSkillSaveItem {
  const cleanName = skill.name.trim()
  const upsertedPaths = new Set(
    skill.assets.filter(a => a.source === 'upserted').map(a => a.relativePath),
  )
  const upsertFiles = skill.assets
    .filter(a => a.source === 'upserted')
    .map(a => ({
      relativePath: a.relativePath,
      encoding: a.encoding ?? ('utf8' as const),
      content: a.content ?? '',
    }))
  const deleteFiles = skill.deletedPaths.filter(p => !upsertedPaths.has(p))
  return {
    name: cleanName,
    ...(skill.sourceName && skill.sourceName !== cleanName ? { sourceName: skill.sourceName } : {}),
    content: skill.content,
    ...(upsertFiles.length > 0 ? { upsertFiles } : {}),
    ...(deleteFiles.length > 0 ? { deleteFiles } : {}),
  }
}

export function sanitizeImportedSkillDirName(raw: string, existingNames: readonly string[]): string {
  const sanitized = raw
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9_-]+/g, '-')
    .replace(/-+/g, '-')
    .slice(0, 90)
    .replace(/^-+|-+$/g, '') || 'imported-skill'
  const base = isReservedName(sanitized) ? 'tc-' + sanitized : sanitized
  const used = new Set(existingNames.map(n => n.trim().toLowerCase()))
  if (!used.has(base)) return base
  let i = 2
  while (used.has(`${base}-${i}`)) i += 1
  return `${base}-${i}`
}

export async function importSkillDirectoryFiles(
  fileList: FileList | readonly File[],
  existingNames: readonly string[],
): Promise<EditableSkill> {
  const rawFiles = Array.from(fileList)
  if (!rawFiles.length) throw new Error('No files selected')
  const firstRel = (rawFiles[0] as File & { webkitRelativePath?: string }).webkitRelativePath || ''
  const rootFolder = firstRel.includes('/') ? firstRel.split('/')[0]! : 'imported-skill'
  const skillName = sanitizeImportedSkillDirName(rootFolder, existingNames)

  let skillMdContent: string | undefined
  const assets: EditableSkillAsset[] = []
  let totalBytes = 0

  for (const file of rawFiles) {
    const rawRel = (file as File & { webkitRelativePath?: string }).webkitRelativePath || file.name
    const normalizedRaw = rawRel.replace(/\\/g, '/')
    const stripped = normalizedRaw.includes('/') ? normalizedRaw.slice(normalizedRaw.indexOf('/') + 1) : normalizedRaw
    if (!stripped || isIgnoredRelativePath(stripped)) continue
    if (stripped.toLowerCase() === 'skill.md') {
      const bytes = await readFileBytes(file)
      skillMdContent = new TextDecoder('utf-8').decode(bytes)
      continue
    }
    const cleanRel = normalizeClientAssetPath(stripped)
    if (!cleanRel) continue
    const asset = await readBrowserFileAsAsset(file, cleanRel)
    totalBytes += asset.sizeBytes
    if (totalBytes > CLIENT_SKILL_MAX_TOTAL_BYTES) {
      throw new Error(`Total size exceeds ${formatBytes(CLIENT_SKILL_MAX_TOTAL_BYTES)}`)
    }
    assets.push(asset)
    if (assets.length > CLIENT_SKILL_MAX_FILES_PER_SKILL) {
      throw new Error(`Too many files (max ${CLIENT_SKILL_MAX_FILES_PER_SKILL})`)
    }
  }

  assets.sort((a, b) => a.relativePath.localeCompare(b.relativePath))
  return {
    name: skillName,
    content:
      skillMdContent?.trim()
        ? skillMdContent
        : `---\nname: ${skillName}\ndescription: Imported role skill\n---\n\n# Steps\n`,
    assets,
    deletedPaths: [],
  }
}

interface SkillAssetsEditorProps {
  skills: EditableSkill[]
  index: number
  startAdding: boolean
  inherit: boolean
  onInherit: (value: boolean) => void
  onSelect: (index: number) => void
  roleRef?: { teamId: string; roleId: string; scope: RoleScope }
  api: TeamCraftClientApi
  disabled: boolean
  onChange: (next: EditableSkill[]) => void
  onError: (message: string) => void
  onPendingChange: (pending: boolean) => void
  singleSkillMode?: boolean
  inlineActionClass?: string
}

type Action = { kind: 'add' | 'rename' | 'remove' | 'delete' | 'create' }
  | { kind: 'import' | 'files' | 'folder'; files: File[] }

function AssetContent({ skill, asset, cache, api, roleRef, onEdit }: {
  skill: EditableSkill
  asset?: EditableSkillAsset
  cache: WeakMap<EditableSkillAsset, string>
  api: TeamCraftClientApi
  roleRef: SkillAssetsEditorProps['roleRef']
  onEdit: (text: string) => void
}) {
  const { t } = useI18n()
  const [loaded, setLoaded] = useState(() => asset && cache.get(asset))
  const [error, setError] = useState('')
  const [attempt, setAttempt] = useState(0)
  const dir = skill.sourceName ?? skill.name
  const { teamId, roleId, scope } = roleRef ?? {}
  const path = asset?.relativePath ?? ENTRY
  const read = asset?.isText && asset.content === undefined
  useEffect(() => {
    if (!read || !asset || loaded !== undefined || !teamId || !roleId || !scope || !api.readRoleSkillFile) return
    let stale = false
    setError('')
    void api.readRoleSkillFile({ teamId, roleId, scope, skillDirName: dir, relativePath: path })
      .then(result => {
        if (stale) return
        cache.set(asset, result.content)
        setLoaded(result.content)
      })
      .catch(err => { if (!stale) setError(String(err)) })
    return () => { stale = true }
  }, [read, asset, loaded, api, cache, teamId, roleId, scope, dir, path, attempt])

  if (asset && !asset.isText) {
    return <div className={css.empty}><Icon name="file" /><strong>{path}</strong>
      {t('skillBinaryFileHint', { size: formatBytes(asset.sizeBytes) })}</div>
  }
  if (read && (error || !roleRef || !api.readRoleSkillFile)) {
    return <div className={css.empty} role="alert">{error || t('skillReadError')}
      {error && <button type="button" onClick={() => setAttempt(attempt + 1)}>{t('retry')}</button>}</div>
  }
  const value = asset ? asset.content ?? loaded : skill.content
  if (value === undefined) return <div className={css.empty}>{t('mgLoading')}</div>
  return <SkillText path={path} text={value} onChange={onEdit}
    modified={asset ? asset.source === 'upserted' : !!skill.entryModified} />
}

export function SkillAssetsEditor({
  skills, index, startAdding, onSelect, roleRef, api, disabled, onChange, onError, onPendingChange, inherit, onInherit, singleSkillMode = false, inlineActionClass,
}: SkillAssetsEditorProps) {
  const { t } = useI18n()
  // Replacing an asset changes its identity and invalidates its cached text.
  const [cache] = useState(() => new WeakMap<EditableSkillAsset, string>())
  const [activePaths, setActivePaths] = useState<string[]>([])
  const [action, setAction] = useState<Action | null>(startAdding ? { kind: 'add' } : null)
  const [value, setValue] = useState('')
  const [target, setTarget] = useState('')
  const [replace, setReplace] = useState(false)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const [busy, setBusy] = useState(false)
  const importInput = useRef<HTMLInputElement>(null)
  const fileInput = useRef<HTMLInputElement>(null)
  const folderInput = useRef<HTMLInputElement>(null)
  const skill = skills[index]
  const asset = skill?.assets.find(item => item.relativePath === activePaths[index])
  const active = asset?.relativePath ?? ENTRY
  const paths = skill?.assets.map(a => a.relativePath) ?? []
  const folders = folderPaths(paths)
  const modified = new Set(skill?.assets.filter(a => a.source === 'upserted').map(a => a.relativePath))
  if (skill?.entryModified) modified.add(ENTRY)
  const prefix = target === '/' ? value.trim() : target
  const upload = action?.kind === 'files' || action?.kind === 'folder'
  const selected = action && 'files' in action ? action.files : []
  const root = selected[0]?.webkitRelativePath?.split('/')[0] || selected[0]?.name
  const titles = {
    add: t('mgNewSkill'), rename: t('skillRename'), remove: t('skillRemove'), delete: t('skillDeleteFileBtn'),
    create: t('skillNewFileBtn'), import: t('skillImportFolderBtn'), files: t('skillUploadFilesBtn'), folder: t('skillUploadFolderBtn'),
  }
  const submits = { ...titles, add: t('skillCreate'), create: t('skillCreateFile'), files: t('skillAddFiles'), folder: t('skillAddFiles') }
  useEffect(() => { onPendingChange(!!action) }, [action, onPendingChange])

  function selectPath(path: string) {
    setActivePaths(previous => {
      const next = previous.slice()
      next[index] = path
      return next
    })
  }
  function show(next: Action) {
    const dir = parentPath(active)
    setValue(next.kind === 'rename' ? skill!.name : next.kind === 'create' && dir ? dir + '/' : '')
    setTarget(dir)
    setReplace(false)
    setError('')
    onError('')
    setAction(next)
  }
  function clearFileInputs() {
    if (importInput.current) importInput.current.value = ''
    if (fileInput.current) fileInput.current.value = ''
    if (folderInput.current) folderInput.current.value = ''
  }
  function closeAction() {
    setAction(null)
    clearFileInputs()
  }
  function pickFiles(kind: 'import' | 'folder' | 'files', input: HTMLInputElement) {
    const files = Array.from(input.files ?? [])
    if (files.length) show({ kind, files })
    else input.value = ''
  }
  function update(next: EditableSkill) {
    onChange(skills.map((item, i) => i === index ? next : item))
  }
  function append(next: EditableSkill) {
    onChange([...skills, { ...next, entryModified: true }])
    onSelect(skills.length)
  }
  function edit(text: string) {
    if (!skill) return
    if (!asset) return update({ ...skill, content: text, entryModified: true })
    const sizeBytes = new TextEncoder().encode(text).length
    update({ ...skill, assets: skill.assets.map(item => item === asset ? {
      ...item, sizeBytes, content: text, encoding: 'utf8', source: 'upserted',
      wasOnDisk: item.source === 'existing' || item.wasOnDisk,
    } : item) })
  }

  async function addFiles(files: File[], create: boolean) {
    if (!skill) return
    const map = new Map(skill.assets.map(item => [item.relativePath.toLowerCase(), item]))
    const added = new Set<string>()
    let first = ''
    if (target === '/' && !create && !prefix) throw new Error(t('skillAssetInvalidPath', { path: '—' }))
    const items = create ? [{ path: value.trim(), file: undefined }] : files.map(file => {
      const name = action?.kind === 'folder' ? file.webkitRelativePath || file.name : file.name
      return { path: prefix ? prefix + '/' + name : name, file }
    })
    for (const item of items) {
      if (isIgnoredRelativePath(item.path) && !create) continue
      const path = normalizeClientAssetPath(item.path)
      if (!path || isIgnoredRelativePath(path)) throw new Error(t('skillAssetInvalidPath', { path: item.path || '—' }))
      const key = path.toLowerCase()
      const old = map.get(key)
      if (added.has(key) || (old && (create || !replace)) ||
        [...map.keys()].some(k => k.startsWith(key + '/') || key.startsWith(k + '/'))) {
        throw new Error(t('skillConflict', { path }))
      }
      const relativePath = old?.relativePath ?? skill.deletedPaths.find(p => p.toLowerCase() === key) ?? path
      const next: EditableSkillAsset = item.file ? await readBrowserFileAsAsset(item.file, relativePath) : {
        relativePath, sizeBytes: 0, isText: true, source: 'upserted', encoding: 'utf8', content: '',
      }
      const wasOnDisk = old?.source === 'existing' || old?.wasOnDisk || skill.deletedPaths.includes(relativePath)
      map.set(key, { ...next, wasOnDisk })
      if (map.size > CLIENT_SKILL_MAX_FILES_PER_SKILL) throw new Error(t('skillAssetTooMany', { max: CLIENT_SKILL_MAX_FILES_PER_SKILL }))
      const total = [...map.values()].reduce((sum, a) => sum + (a.source === 'upserted' ? a.sizeBytes : 0), 0)
      if (total > CLIENT_SKILL_MAX_TOTAL_BYTES) throw new Error(t('skillAssetTooLarge', { max: formatBytes(CLIENT_SKILL_MAX_TOTAL_BYTES) }))
      added.add(key)
      first ||= relativePath
    }
    if (!first) throw new Error(t('skillNoFiles'))
    update({ ...skill, assets: [...map.values()].sort((a, b) => a.relativePath.localeCompare(b.relativePath)),
      deletedPaths: skill.deletedPaths.filter(p => !added.has(p.toLowerCase())) })
    selectPath(first)
  }

  async function apply() {
    if (!action || busy || disabled) return
    setError('')
    setBusy(true)
    try {
      const name = value.trim()
      switch (action.kind) {
        case 'add':
        case 'rename':
          if (!/^[a-zA-Z0-9_](?:[a-zA-Z0-9._-]{0,94}[a-zA-Z0-9_])?$/.test(name) || name.includes('--') || isReservedName(name) ||
              skills.some((s, i) => (action.kind === 'add' || i !== index) && s.name.toLowerCase() === name.toLowerCase())) {
            return setError(t('skillNameError'))
          }
          if (action.kind === 'rename') update({ ...skill!, name })
          else append({ name, content: '---\nname: ' + name + '\ndescription: Custom role skill\n---\n\n# Steps\n', assets: [], deletedPaths: [] })
          break
        case 'import':
          append(await importSkillDirectoryFiles(action.files, skills.map(s => s.name)))
          break
        case 'remove':
          onChange(skills.filter((_, i) => i !== index))
          setActivePaths(previous => { const next = previous.slice(); next.splice(index, 1); return next })
          onSelect(Math.max(0, index - 1))
          break
        case 'delete':
          if (!skill || !asset) return
          update({ ...skill, assets: skill.assets.filter(item => item !== asset),
            deletedPaths: asset.source === 'existing' || asset.wasOnDisk ? [...skill.deletedPaths, active] : skill.deletedPaths })
          selectPath(ENTRY)
          break
        case 'create':
          await addFiles([], true)
          break
        case 'files':
        case 'folder':
          await addFiles(action.files, false)
          break
      }
      closeAction()
    } catch (err) {
      setError(err instanceof SkillAssetSizeError
        ? t('skillAssetTooLarge', { max: formatBytes(CLIENT_SKILL_MAX_FILE_BYTES) }) + ' (' + err.message + ')'
        : err instanceof Error ? err.message : String(err))
    } finally {
      setBusy(false)
    }
  }

  async function copySkillToLibrary() {
    if (!skill || !api.saveLibrarySkillAsset || busy || disabled) return
    setError('')
    setNotice('')
    onError('')
    setBusy(true)
    try {
      const payload = toRolePackSkillSaveItem(skill)
      const upsertFiles = [...(payload.upsertFiles ?? [])]
      // Also pull existing on-disk text files if not already upserted
      if (roleRef && api.readRoleSkillFile) {
        const upsertedSet = new Set(upsertFiles.map(u => u.relativePath))
        for (const a of skill.assets) {
          if (a.source === 'existing' && a.isText && !upsertedSet.has(a.relativePath)) {
            const loaded = await api.readRoleSkillFile({
              teamId: roleRef.teamId,
              roleId: roleRef.roleId,
              scope: roleRef.scope,
              skillDirName: skill.sourceName ?? skill.name,
              relativePath: a.relativePath,
            })
            upsertFiles.push({ relativePath: a.relativePath, encoding: 'utf8', content: loaded.content })
          }
        }
      }
      await api.saveLibrarySkillAsset({
        id: payload.name,
        content: payload.content,
        upsertFiles: upsertFiles.length > 0 ? upsertFiles : undefined,
      })
      setNotice(t('libCopySkillSuccess', { name: payload.name }))
    } catch (err) {
      onError(err instanceof Error ? err.message : String(err))
    } finally {
      setBusy(false)
    }
  }

  const directoryInput = { webkitdirectory: '' } as React.InputHTMLAttributes<HTMLInputElement>
  const actionPanel = action && <SkillDialog inline={singleSkillMode} className={inlineActionClass} title={titles[action.kind]} submit={submits[action.kind]} busy={busy}
      danger={action.kind === 'remove' || action.kind === 'delete'} onCancel={closeAction} onSubmit={() => void apply()}>
      {(action.kind === 'add' || action.kind === 'rename') && <>
        <label>{t('mgSkillDir')}<input type="text" value={value} maxLength={96} placeholder={t('rolesSkillNamePlaceholder')}
          onChange={e => setValue(e.target.value)} /></label>
        <p>{t(action.kind === 'add' ? 'skillCreateHint' : 'skillRenameHint')}</p>
      </>}
      {skill && action.kind === 'create' && <>
        <label>{t('skillFileName')}<input type="text" value={value} placeholder={t('skillNewFilePlaceholder')}
          onChange={e => setValue(e.target.value)} /></label>
        <p>{t('skillFileHint')}</p><code>skills/{skill.name}/{value.trim()}</code>
      </>}
      {skill && action.kind === 'remove' && <>
        <code>skills/{skill.name}/</code><p>{t('skillRemoveHint', { count: paths.length + 1 })}</p>
      </>}
      {skill && action.kind === 'delete' && <>
        <code>skills/{skill.name}/{active}</code><p>{t('skillFileRemoveHint')}</p>
      </>}
      {selected.length > 0 && <code>{root}{selected.length > 1 && ' · ' + t('skillCount', { count: selected.length })}</code>}
      {upload && <>
        <label>{t('skillTarget')}
          <select value={target} onChange={e => setTarget(e.target.value)}>
            <option value="">{t('skillRoot')}</option>
            {folders.map(dir => <option key={dir} value={dir}>{dir}/</option>)}
            <option value="/">{t('skillNewDir')}</option>
          </select>
        </label>
        {target === '/' && <input type="text" value={value} aria-label={t('skillNewDir')} placeholder={t('skillAssetSubdirPlaceholder')}
          onChange={e => setValue(e.target.value)} />}
        <label className={ui.check}><input type="checkbox" checked={replace} onChange={e => setReplace(e.target.checked)} />{t('skillReplace')}</label>
      </>}
      {error && <p role="alert" className={ui.error}>{error}</p>}
    </SkillDialog>

  return <>
    {!singleSkillMode && <>
      <div className={css.inherit}>
        <label className={ui.check}>
          <input type="checkbox" checked={inherit} onChange={e => onInherit(e.target.checked)} />
          {t('mgInherit')}
        </label>
        <small className={ui.sub}>{t('mgSkillHint')}</small>
      </div>
      <div className={css.heading}>
        <h3>{t('rolesSkillsSectionLabel')}</h3>
        <div className={css.tools}>
          <button type="button" onClick={() => importInput.current?.click()}><Icon name="import" />{t('skillImportFolderBtn')}</button>
          <button type="button" className={ui.accent} onClick={() => show({ kind: 'add' })}><Icon name="plus" />{t('mgNewSkill')}</button>
        </div>
        <input ref={importInput} type="file" hidden multiple {...directoryInput} aria-label={t('skillImportFolderBtn')}
          onChange={e => pickFiles('import', e.currentTarget)} />
      </div>
    </>}
    {notice && <p className={ui.success}>{notice}</p>}
    {skill ? <div className={css.frame}
      onDragOver={e => e.preventDefault()}
      onDrop={e => {
        e.preventDefault()
        if (!disabled && !action && e.dataTransfer.files.length) show({ kind: 'files', files: Array.from(e.dataTransfer.files) })
      }}>
      <fieldset className={ui.fieldset} disabled={!!action && singleSkillMode}>
        <div className={css.toolbar}>
          <div className={css.picker}>
            {singleSkillMode ? (
              <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6, paddingInline: 4, minWidth: 0 }}>
                <Icon name="layers" />
                <strong className={css.clip}>{skill.name}</strong>
              </span>
            ) : (
              <SkillMenu label={t('skillSelect')} trigger={<><Icon name="layers" /><strong className={css.clip}>{skill.name}</strong><Icon name="down" /></>}>
                {skills.map((s, i) => <button type="button" key={i} aria-pressed={i === index} title={s.name} onClick={() => onSelect(i)}>
                  <Icon name="layers" /><span className={css.clip}>{s.name}</span><small>{t('skillCount', { count: s.assets.length + 1 })}</small>
                </button>)}
              </SkillMenu>
            )}
            <SkillMenu label={t('skillActions')} trigger={<Icon name="more" />}>
              <button type="button" onClick={() => show({ kind: 'rename' })}><Icon name="pencil" />{t('skillRename')}</button>
              {!singleSkillMode && api.saveLibrarySkillAsset && roleRef?.teamId !== 'library' && (
                <button type="button" onClick={() => void copySkillToLibrary()}>
                  <Icon name="blocks" />{t('libCopySkillToLibrary')}
                </button>
              )}
              {!singleSkillMode && (
                <button type="button" className={css.danger} onClick={() => show({ kind: 'remove' })}><Icon name="trash" />{t('skillRemove')}</button>
              )}
            </SkillMenu>
          </div>
          <div className={css.tools}>
            <button type="button" onClick={() => show({ kind: 'create' })}><Icon name="addFile" />{t('skillNewFileBtn')}</button>
            <SkillMenu label={t('skillUpload')} alignEnd trigger={<><Icon name="upload" />{t('skillUpload')}<Icon name="down" /></>}>
              <button type="button" onClick={() => fileInput.current?.click()}><Icon name="file" />{t('skillUploadFilesBtn')}</button>
              <button type="button" onClick={() => folderInput.current?.click()}><Icon name="project" />{t('skillUploadFolderBtn')}</button>
            </SkillMenu>
          </div>
          <input type="file" hidden multiple ref={fileInput} aria-label={t('skillUploadFilesBtn')} onChange={e => pickFiles('files', e.currentTarget)} />
          <input type="file" hidden multiple ref={folderInput} {...directoryInput} aria-label={t('skillUploadFolderBtn')} onChange={e => pickFiles('folder', e.currentTarget)} />
        </div>
      </fieldset>
      {singleSkillMode && actionPanel}
      <fieldset className={ui.fieldset} disabled={!!action && singleSkillMode}>
        <SkillWorkspace key={skill.sourceName ?? `new:${index}`} skillName={skill.name} paths={paths} folders={folders} active={active} modified={modified}
          onSelect={selectPath} onDelete={() => show({ kind: 'delete' })}>
          <AssetContent key={active} cache={cache} skill={skill} asset={asset} roleRef={roleRef} api={api} onEdit={edit} />
        </SkillWorkspace>
      </fieldset>
    </div> : <div className={css.empty}><Icon name="layers" /><strong>{t('mgNoSkills')}</strong>{t('skillEmpty')}</div>}
    {!singleSkillMode && actionPanel}
  </>
}
