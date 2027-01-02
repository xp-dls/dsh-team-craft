import React, { useEffect, useMemo, useRef, useState } from 'react'
import { useI18n } from './i18n.js'
import ui from './management.module.css'

const icons = {
  layers: 'M12 3l10 5-10 5L2 8zM2 12l10 5 10-5M2 16l10 5 10-5',
  file: 'M6 3h8l5 5v12a1 1 0 01-1 1H6a1 1 0 01-1-1V4a1 1 0 011-1ZM14 3v6h5M8 13h8M8 17h6',
  addFile: 'M13 21H6a2 2 0 01-2-2V5a2 2 0 012-2h7l5 5v4M13 3v6h5M18 14v7M14.5 17.5h7',
  refresh: 'M20 10a8 8 0 1 0-2 8M20 4v6h-6',
  back: 'M20 12H4m7-7-7 7 7 7',
  check: 'm4 12 5 5L20 6',
  close: 'm6 6 12 12M6 18 18 6',
  lock: 'M5 10h14v11H5zM8 10V7a4 4 0 0 1 8 0v3M12 14v3',
  plus: 'M12 4v16M4 12h16',
  down: 'M6 9l6 6 6-6',
  right: 'M9 6l6 6-6 6',
  upload: 'M12 16V3M7 8l5-5 5 5M4 15v4a1 1 0 001 1h14a1 1 0 001-1v-4',
  import: 'M3 19V6a1 1 0 011-1h6l2 3h8a1 1 0 011 1v10a1 1 0 01-1 1H4a1 1 0 01-1-1ZM12 10v7m-3-3 3 3 3-3',
  more: 'M4 12a1 1 0 1 0 2 0 1 1 0 1 0-2 0M11 12a1 1 0 1 0 2 0 1 1 0 1 0-2 0M18 12a1 1 0 1 0 2 0 1 1 0 1 0-2 0',
  trash: 'M4 6h16M9 6V3h6v3M6 6l1 15h10l1-15M10 10v7M14 10v7',
  panel: 'M3 4h18v16H3ZM10 4v16',
  code: 'M7 7l-5 5 5 5M17 7l5 5-5 5M14 4l-4 16',
  search: 'M18 10a7.5 7.5 0 1 1-15 0 7.5 7.5 0 1 1 15 0M16 16l5 5',
  all: 'M3 3h7v7H3zM14 3h7v7h-7zM3 14h7v7H3zM14 14h7v7h-7z',
  project: 'M2 6q0-2 2-2h5l3 3h8q2 0 2 2v9q0 2-2 2H4q-2 0-2-2z',
  global: 'M22 12a10 10 0 1 1-20 0 10 10 0 1 1 20 0M2 12h20M12 2q-8 10 0 20 8-10 0-20',
  active: 'M2 12h5l3-9 4 18 3-9h5',
  paused: 'M22 12a10 10 0 1 1-20 0 10 10 0 1 1 20 0M9 9v6m6-6v6',
  archived: 'M3 4h18v4H3zM5 8v12h14V8m-9 5h4',
  pencil: 'M4 15.5 16.5 3a2 2 0 0 1 3 0L21 4.5a2 2 0 0 1 0 3L8.5 20l-6 1.5zM14 5.5l4.5 4.5',
  blocks: 'M3 9h7v7H3zM14 3h7v7h-7zM14 14h7v7h-7z',
  plug: 'M8 3v5m8-5v5M5 8h14v4a7 6 0 0 1-14 0zM12 18v4',
  info: 'M22 12a10 10 0 1 1-20 0 10 10 0 1 1 20 0M12 16v-4m0-4h.01',
}

export function Icon({ name }: { name: keyof typeof icons }) {
  return <svg width="16" height="16" viewBox="0 0 24 24" stroke="currentColor" fill="none"
    strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d={icons[name]} /></svg>
}

export type DirectoryGroup = 'project' | 'global' | 'active' | 'paused' | 'archived'

export interface DirectoryFilterState<T> {
  readonly query: string
  readonly filter: DirectoryGroup | 'all'
  readonly visibleItems: readonly T[]
  readonly setQuery: (query: string) => void
  readonly setFilter: (filter: DirectoryGroup | 'all') => void
  readonly reset: () => void
}

export function useDirectoryFilter<T>(
  items: readonly T[],
  group: (item: T) => DirectoryGroup,
  search: (item: T) => string,
): DirectoryFilterState<T> {
  const [query, setQuery] = useState('')
  const [filter, setFilter] = useState<DirectoryGroup | 'all'>('all')
  const visibleItems = useMemo(() => {
    const term = query.trim().toLowerCase()
    return items.filter(item => {
      if (filter !== 'all' && group(item) !== filter) return false
      if (term && !search(item).toLowerCase().includes(term)) return false
      return true
    })
  }, [items, filter, query, group, search])
  const reset = () => {
    setQuery('')
    setFilter('all')
  }
  return { query, filter, visibleItems, setQuery, setFilter, reset }
}

interface DirectoryProps<T> {
  items: readonly T[]
  group: (item: T) => DirectoryGroup
  search: (item: T) => string
  renderRow: (item: T) => React.ReactNode
  heading?: (item: T) => string
  members?: boolean
  state?: DirectoryFilterState<T>
}

export function Directory<T>({ items, group, search, renderRow, heading, members, state }: DirectoryProps<T>) {
  const { t } = useI18n()
  const internal = useDirectoryFilter(items, group, search)
  const { query, filter, visibleItems, setQuery, setFilter } = state ?? internal
  const groups = members ? (['all', 'active', 'paused', 'archived'] as const)
    : (['all', 'project', 'global', 'archived'] as const)
  const labels = {
    all: t('mgAll'), active: t('mgActive'), paused: t('memberStatePaused'),
    archived: t('rolesArchivedBadge'), project: t('mgProject'), global: t('mgGlobal'),
  }
  const placeholder = t(members ? 'mgFindMember' : 'mgFindRole')
  const sections = new Map<string, T[]>()
  for (const item of visibleItems) {
    const name = heading?.(item) ?? ''
    if (!sections.has(name)) sections.set(name, [])
    sections.get(name)!.push(item)
  }
  return (
    <section className={ui.directory} aria-label={t(members ? 'membersListHeading' : 'rolesAvailableHeading')}>
      <label className={ui.search}>
        <Icon name="search" />
        <input type="search" aria-label={placeholder} placeholder={placeholder} value={query}
          onChange={e => setQuery(e.target.value)} />
      </label>
      <div role="group" aria-label={t('mgFilter')} className={ui.filters}>
        {groups.map(key => (
          <button key={key} type="button" aria-pressed={filter === key} onClick={() => setFilter(key)}>
            <Icon name={key} />{labels[key]}
            <span>{key === 'all' ? items.length : items.filter(item => group(item) === key).length}</span>
          </button>
        ))}
      </div>
      <div className={ui.list} key={filter + ':' + query}>
        {!sections.size && <p className={ui.empty}>{t(members ? (items.length ? 'mgNoMatch' : 'membersEmpty') : 'rolesNoMatches')}</p>}
        {Array.from(sections, ([title, rows]) => (
          <React.Fragment key={title}>
            {title && <h4 className={ui.group}>{title}</h4>}
            {rows.map(renderRow)}
          </React.Fragment>
        ))}
      </div>
    </section>
  )
}

interface DrawerProps {
  title: string
  busy: boolean
  onClose: () => void
  children: React.ReactNode
}

export function Drawer({ title, busy, onClose, children }: DrawerProps) {
  const { t } = useI18n()
  const panel = useRef<HTMLDivElement>(null)
  const onCloseRef = useRef(onClose)
  onCloseRef.current = onClose
  const [origin] = useState(() => document.activeElement)
  useEffect(() => {
    const node = panel.current
    if (!node?.contains(document.activeElement)) node?.querySelector('button')?.focus()
    return () => { if (origin instanceof HTMLElement) origin.focus({ preventScroll: true }) }
  }, [origin])

  // Bind Escape at window level so pressing Escape closes the drawer even if focus landed on
  // empty background or a disabled field, while letting portaled dropdowns handle Escape first.
  useEffect(() => {
    const onWindowKeyDown = (e: KeyboardEvent) => {
      if (e.isComposing || e.defaultPrevented) return
      if (e.key !== 'Escape') return
      if (panel.current?.querySelector('[aria-haspopup][aria-expanded="true"], dialog[open]')) return
      if (document.querySelector('[role="listbox"]')) return
      e.stopPropagation()
      if (!busy) onCloseRef.current()
    }
    window.addEventListener('keydown', onWindowKeyDown)
    return () => window.removeEventListener('keydown', onWindowKeyDown)
  }, [busy])

  return (
    <div className={ui.backdrop} onMouseDown={e => { if (!busy && e.target === e.currentTarget) onClose() }}>
      <div role="dialog" aria-modal="true" aria-label={title} className={ui.drawer} ref={panel}
        onKeyDown={e => {
          if (e.nativeEvent.isComposing || e.defaultPrevented) return
          if (e.key !== 'Tab') return
          const target = e.target as HTMLElement | null
          // Let portaled dropdown menus (RolePackDropdown / ModelOverrideDropdown) manage their own Tab navigation.
          if (target?.closest('[role="listbox"]')) return
          if (!e.currentTarget.contains(target)) return
          const controls = Array.from(e.currentTarget.querySelectorAll<HTMLElement>(
            'button:enabled, input:enabled, select:enabled, textarea:enabled, summary, [tabindex="0"]',
          )).filter(el => el.getClientRects().length > 0)
          const first = controls[0], last = controls.at(-1)
          if (e.shiftKey ? e.target === first : e.target === last) {
            e.preventDefault()
            const next = e.shiftKey ? last : first
            next?.focus()
          }
        }}>
        <header className={ui.between}>
          <h3>{title}</h3>
          <button type="button" aria-label={t('cancel')} disabled={busy} onClick={onClose}>×</button>
        </header>
        {children}
      </div>
    </div>
  )
}
