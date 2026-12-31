import React, { useEffect, useRef, useState } from 'react'
import type { RolePackSkillSaveItem, RoleScope } from '@magic-agents/dsh-team-craft/shared'
import type { TeamCraftClientApi } from '../types.js'
import { useI18n } from '../i18n.js'
import ui from '../management.module.css'

export const CLIENT_SKILL_MAX_FILE_BYTES = 5 * 1024 * 1024
export const CLIENT_SKILL_MAX_TOTAL_BYTES = 20 * 1024 * 1024
export const CLIENT_SKILL_MAX_FILES_PER_SKILL = 100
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
  readonly encoding?: 'utf8' | 'base64'
  readonly content?: string
}

export interface EditableSkill {
  readonly name: string
  readonly sourceName?: string
  readonly content: string
  readonly assets: readonly EditableSkillAsset[]
  readonly deletedPaths: readonly string[]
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
  if (joined.toLowerCase() === 'skill.md') return null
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

export async function readBrowserFileAsAsset(file: File, relativePath: string): Promise<EditableSkillAsset> {
  const bytes = await readFileBytes(file)
  if (bytes.byteLength > CLIENT_SKILL_MAX_FILE_BYTES) {
    throw new Error(`${relativePath} (${formatBytes(bytes.byteLength)})`)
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
  const base = raw
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9_-]+/g, '-')
    .replace(/^-+|-+$/g, '') || 'imported-skill'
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
      skillMdContent ??
      `---\nname: ${skillName}\ndescription: Imported role skill\n---\n\n# Steps\n`,
    assets,
    deletedPaths: [],
  }
}

interface SkillAssetsEditorProps {
  readonly skill: EditableSkill
  readonly roleRef?: { readonly teamId: string; readonly roleId: string; readonly scope: RoleScope }
  readonly api: TeamCraftClientApi
  readonly disabled: boolean
  readonly onChange: (next: EditableSkill) => void
  readonly onError: (message: string) => void
}

export function SkillAssetsEditor({
  skill,
  roleRef,
  api,
  disabled,
  onChange,
  onError,
}: SkillAssetsEditorProps) {
  const { t } = useI18n()
  const [activePath, setActivePath] = useState<string>('SKILL.md')
  const [prefix, setPrefix] = useState('')
  const [addingFile, setAddingFile] = useState(false)
  const [newFilePath, setNewFilePath] = useState('')
  const [loadingPath, setLoadingPath] = useState<string | null>(null)
  const [loadedTexts, setLoadedTexts] = useState<Readonly<Record<string, string>>>({})
  const loadedTextsRef = useRef<Readonly<Record<string, string>>>(loadedTexts)
  loadedTextsRef.current = loadedTexts
  const fileInputRef = useRef<HTMLInputElement | null>(null)
  const folderInputRef = useRef<HTMLInputElement | null>(null)
  const onErrorRef = useRef(onError)
  useEffect(() => {
    onErrorRef.current = onError
  }, [onError])

  const activeAsset = activePath === 'SKILL.md'
    ? undefined
    : skill.assets.find(a => a.relativePath === activePath)

  const roleTeamId = roleRef?.teamId
  const roleId = roleRef?.roleId
  const roleScope = roleRef?.scope
  const activeRelPath = activeAsset?.relativePath
  const activeIsText = activeAsset?.isText
  const activeSource = activeAsset?.source
  const activeHasContent = activeAsset?.content !== undefined

  useEffect(() => {
    if (activePath !== 'SKILL.md' && !skill.assets.some(a => a.relativePath === activePath)) {
      setActivePath('SKILL.md')
    }
  }, [activePath, skill.assets])

  useEffect(() => {
    if (!activeRelPath || !activeIsText || activeSource !== 'existing') return
    if (activeHasContent || loadedTextsRef.current[activeRelPath] !== undefined) return
    if (!roleTeamId || !roleId || !roleScope || !api.readRoleSkillFile) return
    const targetPath = activeRelPath
    let stale = false
    setLoadingPath(targetPath)
    onErrorRef.current('')
    void api
      .readRoleSkillFile({
        teamId: roleTeamId,
        roleId,
        scope: roleScope,
        skillDirName: skill.sourceName || skill.name,
        relativePath: targetPath,
      })
      .then(res => {
        if (!stale) {
          setLoadedTexts(prev => ({ ...prev, [targetPath]: res.content }))
          setLoadingPath(prev => (prev === targetPath ? null : prev))
        }
      })
      .catch(err => {
        if (!stale) {
          onErrorRef.current(err instanceof Error ? err.message : String(err))
          setLoadingPath(prev => (prev === targetPath ? null : prev))
        }
      })
    return () => {
      stale = true
    }
  }, [activeHasContent, activeIsText, activeRelPath, activeSource, api, roleId, roleScope, roleTeamId, skill.name, skill.sourceName])

  const mergeUploadedFiles = async (fileList: FileList | readonly File[], preserveFolderRoot: boolean) => {
    const rawFiles = Array.from(fileList)
    if (!rawFiles.length) return
    onError('')
    const cleanPrefix = prefix.trim().replace(/\\/g, '/').replace(/^\/+|\/+$/g, '')
    const map = new Map<string, EditableSkillAsset>(skill.assets.map(a => [a.relativePath, a]))
    const nextDeleted = new Set(skill.deletedPaths)
    let firstAddedPath: string | undefined

    try {
      for (const file of rawFiles) {
        const rawRel = (file as File & { webkitRelativePath?: string }).webkitRelativePath || file.name
        const normalizedRaw = rawRel.replace(/\\/g, '/')
        const relInside = preserveFolderRoot ? normalizedRaw : file.name
        if (!relInside || isIgnoredRelativePath(relInside)) continue
        const combined = cleanPrefix ? `${cleanPrefix}/${relInside}` : relInside
        const cleanPath = normalizeClientAssetPath(combined)
        if (!cleanPath) {
          onError(t('skillAssetInvalidPath', { path: combined }))
          continue
        }
        const asset = await readBrowserFileAsAsset(file, cleanPath)
        map.set(cleanPath, asset)
        nextDeleted.delete(cleanPath)
        if (!firstAddedPath) firstAddedPath = cleanPath
      }

      const nextAssets = [...map.values()].sort((a, b) => a.relativePath.localeCompare(b.relativePath))
      if (nextAssets.length > CLIENT_SKILL_MAX_FILES_PER_SKILL) {
        onError(t('skillAssetTooMany', { max: CLIENT_SKILL_MAX_FILES_PER_SKILL }))
        return
      }
      const totalUpserts = nextAssets
        .filter(a => a.source === 'upserted')
        .reduce((sum, a) => sum + a.sizeBytes, 0)
      if (totalUpserts > CLIENT_SKILL_MAX_TOTAL_BYTES) {
        onError(t('skillAssetTooLarge', { max: formatBytes(CLIENT_SKILL_MAX_TOTAL_BYTES) }))
        return
      }
      onChange({ ...skill, assets: nextAssets, deletedPaths: [...nextDeleted] })
      if (firstAddedPath) setActivePath(firstAddedPath)
    } catch (err) {
      onError(t('skillAssetTooLarge', { max: formatBytes(CLIENT_SKILL_MAX_FILE_BYTES) }) + (err instanceof Error ? ` (${err.message})` : ''))
    }
  }

  const createTextFile = () => {
    const combined = prefix.trim()
      ? `${prefix.trim().replace(/\\/g, '/').replace(/^\/+|\/+$/g, '')}/${newFilePath.trim()}`
      : newFilePath.trim()
    const cleanPath = normalizeClientAssetPath(combined)
    if (!cleanPath) {
      onError(t('skillAssetInvalidPath', { path: combined || '—' }))
      return
    }
    const existing = skill.assets.find(a => a.relativePath.toLowerCase() === cleanPath.toLowerCase())
    if (existing) {
      setActivePath(existing.relativePath)
      setAddingFile(false)
      setNewFilePath('')
      return
    }
    if (skill.assets.length >= CLIENT_SKILL_MAX_FILES_PER_SKILL) {
      onError(t('skillAssetTooMany', { max: CLIENT_SKILL_MAX_FILES_PER_SKILL }))
      return
    }
    const created: EditableSkillAsset = {
      relativePath: cleanPath,
      sizeBytes: 0,
      isText: true,
      source: 'upserted',
      encoding: 'utf8',
      content: '',
    }
    const nextAssets = [...skill.assets, created].sort((a, b) => a.relativePath.localeCompare(b.relativePath))
    const nextDeleted = skill.deletedPaths.filter(p => p !== cleanPath)
    onError('')
    onChange({ ...skill, assets: nextAssets, deletedPaths: nextDeleted })
    setActivePath(cleanPath)
    setAddingFile(false)
    setNewFilePath('')
  }

  const removeAsset = (relPath: string) => {
    const target = skill.assets.find(a => a.relativePath === relPath)
    if (!target) return
    const nextAssets = skill.assets.filter(a => a.relativePath !== relPath)
    const nextDeleted =
      target.source === 'existing' && !skill.deletedPaths.includes(relPath)
        ? [...skill.deletedPaths, relPath]
        : skill.deletedPaths
    onChange({ ...skill, assets: nextAssets, deletedPaths: nextDeleted })
    if (activePath === relPath) setActivePath('SKILL.md')
  }

  const updateActiveTextContent = (nextText: string) => {
    if (!activeAsset) return
    const bytes = new TextEncoder().encode(nextText).byteLength
    const nextAssets = skill.assets.map(a =>
      a.relativePath === activeAsset.relativePath
        ? {
            ...a,
            source: 'upserted' as const,
            encoding: 'utf8' as const,
            isText: true,
            sizeBytes: bytes,
            content: nextText,
          }
        : a,
    )
    onChange({ ...skill, assets: nextAssets })
  }

  const activeTextValue = activeAsset
    ? activeAsset.content ?? loadedTexts[activeAsset.relativePath] ?? ''
    : ''

  return (
    <div
      className={ui.skillAssets}
      onDragOver={e => {
        if (!disabled) e.preventDefault()
      }}
      onDrop={e => {
        if (disabled) return
        e.preventDefault()
        if (e.dataTransfer.files?.length) {
          void mergeUploadedFiles(e.dataTransfer.files, false)
        }
      }}
    >
      <div className={ui.skillAssetBar}>
        <input
          type="text"
          className={ui.skillSubdirInput}
          value={prefix}
          disabled={disabled}
          placeholder={t('skillAssetSubdirPlaceholder')}
          aria-label={t('skillAssetSubdirPlaceholder')}
          onChange={e => setPrefix(e.target.value)}
        />
        <button
          type="button"
          className={ui.accent}
          disabled={disabled}
          onClick={() => fileInputRef.current?.click()}
        >
          {t('skillUploadFilesBtn')}
        </button>
        <button
          type="button"
          className={ui.accent}
          disabled={disabled}
          onClick={() => folderInputRef.current?.click()}
        >
          {t('skillUploadFolderBtn')}
        </button>
        <button
          type="button"
          disabled={disabled}
          onClick={() => {
            setAddingFile(prev => !prev)
            setNewFilePath('')
            onError('')
          }}
        >
          + {t('skillNewFileBtn')}
        </button>
        <input
          ref={fileInputRef}
          type="file"
          multiple
          hidden
          aria-label={t('skillUploadFilesBtn')}
          onChange={e => {
            if (e.target.files?.length) {
              void mergeUploadedFiles(e.target.files, false)
              e.target.value = ''
            }
          }}
        />
        <input
          ref={folderInputRef}
          type="file"
          multiple
          hidden
          aria-label={t('skillUploadFolderBtn')}
          {...({ webkitdirectory: '' } as React.InputHTMLAttributes<HTMLInputElement>)}
          onChange={e => {
            if (e.target.files?.length) {
              void mergeUploadedFiles(e.target.files, true)
              e.target.value = ''
            }
          }}
        />
      </div>

      {addingFile && (
        <div className={ui.skillNewFileRow}>
          <input
            type="text"
            autoFocus
            value={newFilePath}
            disabled={disabled}
            placeholder={t('skillNewFilePlaceholder')}
            aria-label={t('skillNewFilePlaceholder')}
            onChange={e => setNewFilePath(e.target.value)}
            onKeyDown={e => {
              if (e.nativeEvent.isComposing) return
              if (e.key === 'Enter') {
                e.preventDefault()
                createTextFile()
              } else if (e.key === 'Escape') {
                e.stopPropagation()
                setAddingFile(false)
              }
            }}
          />
          <button type="button" className={ui.accent} disabled={disabled || !newFilePath.trim()} onClick={createTextFile}>
            {t('mgApply')}
          </button>
          <button type="button" disabled={disabled} onClick={() => setAddingFile(false)}>
            {t('cancel')}
          </button>
        </div>
      )}

      <div className={ui.skillFilePills} role="tablist" aria-label={t('skillFilesHeading')}>
        <button
          type="button"
          role="tab"
          aria-selected={activePath === 'SKILL.md'}
          className={ui.skillFilePill}
          onClick={() => setActivePath('SKILL.md')}
        >
          SKILL.md
        </button>
        {skill.assets.map(asset => (
          <span key={asset.relativePath} className={ui.skillFilePillGroup}>
            <button
              type="button"
              role="tab"
              aria-selected={activePath === asset.relativePath}
              className={ui.skillFilePill}
              title={`${asset.relativePath} (${formatBytes(asset.sizeBytes)})`}
              onClick={() => setActivePath(asset.relativePath)}
            >
              <span>{asset.relativePath}</span>
              <small>{formatBytes(asset.sizeBytes)}</small>
            </button>
            <button
              type="button"
              className={ui.skillFileDel}
              disabled={disabled}
              aria-label={t('skillDeleteFileAria', { path: asset.relativePath })}
              title={t('skillDeleteFileAria', { path: asset.relativePath })}
              onClick={() => removeAsset(asset.relativePath)}
            >
              ×
            </button>
          </span>
        ))}
      </div>

      {activePath === 'SKILL.md' ? (
        <textarea
          aria-label="SKILL.md"
          rows={14}
          spellCheck={false}
          value={skill.content}
          onChange={e => onChange({ ...skill, content: e.target.value })}
        />
      ) : activeAsset ? (
        <>
          <div className={ui.between}>
            <code>skills/{skill.name}/{activeAsset.relativePath}</code>
            <button
              type="button"
              className={ui.danger}
              disabled={disabled}
              onClick={() => removeAsset(activeAsset.relativePath)}
            >
              {t('skillDeleteFileBtn')}
            </button>
          </div>
          {!activeAsset.isText ? (
            <div className={ui.skillBinaryNotice}>
              <strong>{activeAsset.relativePath}</strong>
              <p className={ui.sub}>
                {t('skillBinaryFileHint', { size: formatBytes(activeAsset.sizeBytes) })}
              </p>
            </div>
          ) : loadingPath === activeAsset.relativePath ? (
            <p className={ui.sub}>{t('mgLoading')}</p>
          ) : (
            <textarea
              aria-label={activeAsset.relativePath}
              rows={14}
              spellCheck={false}
              value={activeTextValue}
              onChange={e => updateActiveTextContent(e.target.value)}
            />
          )}
        </>
      ) : null}
    </div>
  )
}
