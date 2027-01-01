import React, { useEffect, useRef, useState } from 'react'
import { Icon } from '../Management.js'
import { useI18n } from '../i18n.js'
import css from './role-skills.module.css'

export const ENTRY = 'SKILL.md'
export const parentPath = (path: string) => path.slice(0, Math.max(0, path.lastIndexOf('/')))

export function folderPaths(paths: string[]) {
  const result = new Set<string>()
  for (const path of paths) {
    for (let dir = parentPath(path); dir; dir = parentPath(dir)) result.add(dir)
  }
  return [...result].sort()
}

export function SkillMenu({ label, trigger, children, alignEnd }: {
  label: string
  trigger: React.ReactNode
  children: React.ReactNode
  alignEnd?: boolean
}) {
  const [open, setOpen] = useState(false)
  const container = useRef<HTMLDivElement>(null)
  const button = useRef<HTMLButtonElement>(null)
  useEffect(() => {
    if (!open) return
    function outside(e: Event) {
      if (!container.current?.contains(e.target as Node)) setOpen(false)
    }
    function escape(e: KeyboardEvent) {
      if (e.key === 'Escape') {
        e.preventDefault()
        e.stopPropagation()
        setOpen(false)
        button.current?.focus()
      }
    }
    document.addEventListener('pointerdown', outside)
    document.addEventListener('focusin', outside)
    window.addEventListener('keydown', escape, true)
    return () => {
      document.removeEventListener('pointerdown', outside)
      document.removeEventListener('focusin', outside)
      window.removeEventListener('keydown', escape, true)
    }
  }, [open])
  return (
    <div className={css.menu} ref={container}>
      <button type="button" title={label} aria-label={label} aria-expanded={open}
        ref={button} onClick={() => setOpen(!open)}>{trigger}</button>
      {open && <div role="group" aria-label={label} className={css.choices} data-end={alignEnd}
        onClick={e => {
          if ((e.target as Element).closest('button')) {
            button.current?.focus()
            setOpen(false)
          }
        }}>{children}</div>}
    </div>
  )
}

export function SkillDialog({ title, submit, danger, busy, onCancel, onSubmit, children, className, inline }: {
  inline?: boolean
  className?: string
  title: string
  submit: string
  danger?: boolean
  busy?: boolean
  onCancel: () => void
  onSubmit: () => void
  children: React.ReactNode
}) {
  const { t } = useI18n()
  const ref = useRef<HTMLDialogElement>(null)
  const form = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (inline) {
      form.current?.querySelector<HTMLElement>('input, select, button')?.focus()
      return
    }
    const node = ref.current!
    if (node.showModal) node.showModal()
    else node.setAttribute('open', '')
    const field = node.querySelector<HTMLElement>('input:not([type=checkbox]), select, textarea') ?? node.querySelector('button')
    field?.focus()
    return () => node.close?.()
  }, [inline])
  const keyDown: React.KeyboardEventHandler = e => {
    e.stopPropagation()
    if (e.nativeEvent.isComposing || busy) return
    if (e.key === 'Escape') { e.preventDefault(); onCancel() }
    if (e.key === 'Enter' && (e.target instanceof HTMLInputElement || e.target instanceof HTMLSelectElement)) {
      e.preventDefault()
      if (e.target instanceof HTMLInputElement && e.target.type === 'text') onSubmit()
    }
  }
  const content = <>
    <h3>{title}</h3>
    {children}
    <div className={css.actions}>
      <button type="button" disabled={busy} onClick={onCancel}>{t('cancel')}</button>
      <button type="button" disabled={busy} className={css.submit} data-danger={danger}
        onClick={onSubmit}>{busy ? t('mgLoading') : submit}</button>
    </div>
  </>
  if (inline) return <div ref={form} role="group" aria-label={title} className={className} onKeyDown={keyDown}>
    {content}
  </div>
  return (
    <dialog ref={ref} className={[css.dialog, className].filter(Boolean).join(' ')} aria-label={title}
      onCancel={e => { e.preventDefault(); if (!busy) onCancel() }} onKeyDown={keyDown}>
      {content}
    </dialog>
  )
}

type WorkspaceProps = {
  paths: string[]
  folders: string[]
  active: string
  skillName: string
  modified: Set<string>
  onSelect: (path: string) => void
  onDelete?: () => void
  children: React.ReactNode
}

export function SkillWorkspace({ paths, folders, active, skillName, modified, onSelect, onDelete, children }: WorkspaceProps) {
  const { t } = useI18n()
  const [open, setOpen] = useState(() => new Set(['references', ...folderPaths([active])]))
  const [treeMode, setTreeMode] = useState<'auto' | 'open' | 'closed'>('auto')
  const tree = useRef<HTMLDivElement>(null)
  useEffect(() => {
    setOpen(prev => new Set([...prev, ...folderPaths([active])]))
    setTreeMode(mode => mode === 'open' ? 'auto' : mode)
  }, [active])

  useEffect(() => {
    if (treeMode === 'closed' || !window.requestAnimationFrame) return
    const frame = window.requestAnimationFrame(() => {
      tree.current?.querySelector('[aria-current="true"]')?.scrollIntoView?.({ block: 'nearest' })
    })
    return () => window.cancelAnimationFrame(frame)
  }, [active, treeMode])

  function file(path: string, depth: number) {
    return (
      <button key={path} type="button" aria-current={path === active} title={path}
        className={css.item} style={{ paddingLeft: 6 + Math.min(depth, 5) * 12 }}
        onClick={() => { onSelect(path); setTreeMode('auto') }}>
        <Icon name={/\.(py|ts|js|sh|ps1)$/.test(path) ? 'code' : 'file'} />
        <span className={css.clip}>{path.split('/').pop()}</span>
        {modified.has(path) && <span className={css.dot} aria-label={t('skillModified')} />}
        {path === ENTRY && <span className={css.tag}>{t('skillEntry')}</span>}
      </button>
    )
  }

  function branch(parent: string, depth: number): React.ReactNode {
    return <>
      {folders.filter(dir => parentPath(dir) === parent).map(dir => (
        <React.Fragment key={dir}>
          <button type="button" className={`${css.item} ${css.folder}`} title={dir}
            style={{ paddingLeft: 5 + Math.min(depth, 5) * 12 }} aria-expanded={open.has(dir)}
            onClick={() => {
              const next = new Set(open)
              if (next.has(dir)) next.delete(dir)
              else next.add(dir)
              setOpen(next)
            }}>
            <Icon name={open.has(dir) ? 'down' : 'right'} /><Icon name="project" />
            <span className={css.clip}>{dir.split('/').pop()}</span>
          </button>
          {open.has(dir) && branch(dir, depth + 1)}
        </React.Fragment>
      ))}
      {paths.filter(path => parentPath(path) === parent).map(path => file(path, depth))}
    </>
  }

  return (
    <div className={css.workspace} data-tree={treeMode}>
      <div className={css.tree} ref={tree} hidden={treeMode === 'closed'}>
        <div className={css.bar}>
          <span className={css.clip}>{t('skillFilesHeading')} · {paths.length + 1}</span>
          <button type="button" aria-label={t('skillCollapse')} title={t('skillCollapse')}
            onClick={() => setTreeMode('closed')}><Icon name="panel" /></button>
        </div>
        <div className={css.list} role="group" aria-label={t('skillFilesHeading')}>
          {file(ENTRY, 0)}
          {branch('', 0)}
        </div>
      </div>
      <div className={css.document}>
        <div className={css.bar}>
          {treeMode !== 'open' && <button type="button" className={css.expand} aria-label={t('skillExpand')} title={t('skillExpand')}
            onClick={() => setTreeMode('open')}><Icon name="panel" />{t('skillFilesHeading')}</button>}
          <Icon name="file" />
          <span className={css.path} title={`skills/${skillName}/${active}`}>{active}</span>
          {active === ENTRY ? <span className={css.required}>{t('skillRequired')}</span> : onDelete &&
            <button type="button" aria-label={t('skillDeleteFileAria', { path: active })}
              className={css.danger} title={t('skillDeleteFileBtn')} onClick={onDelete}><Icon name="trash" /></button>}
        </div>
        {children}
      </div>
    </div>
  )
}

export function SkillText({ path, text, modified, onChange }: {
  path: string
  text: string
  modified: boolean
  onChange?: (text: string) => void
}) {
  const { t } = useI18n()
  const lines = useRef<HTMLDivElement>(null)
  const languages: Record<string, string> = {
    md: 'Markdown', markdown: 'Markdown', ts: 'TypeScript', js: 'JavaScript', py: 'Python', sh: 'Shell',
    json: 'JSON', ps1: 'PowerShell', yaml: 'YAML', yml: 'YAML', css: 'CSS', html: 'HTML', sql: 'SQL',
  }
  const base = path.split('/').pop() ?? ''
  const dot = base.lastIndexOf('.')
  const ext = dot > 0 ? base.slice(dot + 1).toLowerCase() : ''
  const bytes = new TextEncoder().encode(text).length
  return <>
    <div className={css.code}>
      <div className={css.lines} ref={lines} aria-hidden="true">
        {text.split('\n').map((_, i) => i + 1).join('\n')}
      </div>
      <textarea aria-label={path} autoFocus={modified && !text} value={text} spellCheck={false} wrap="off"
        onScroll={e => { if (lines.current) lines.current.scrollTop = e.currentTarget.scrollTop }}
        readOnly={!onChange} onChange={e => onChange?.(e.target.value)} />
    </div>
    <div className={css.info}>
      <span>{languages[ext] ?? t('skillText')}</span>
      <span>{bytes < 1024 ? bytes + ' B' : (bytes / 1024).toFixed(1) + ' KB'}</span>
      {modified && <span>{t('skillModified')}</span>}
      <span>UTF-8</span>
    </div>
  </>
}
