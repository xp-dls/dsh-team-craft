import React, { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import type { Member, Task } from '@magic-agents/dsh-team-craft/shared'
import { CLIENT_HUMAN_ACTOR_ID as HUMAN_ACTOR_ID } from '../types.js'
import { useI18n } from '../i18n.js'
import styles from '../styles.module.css'
import { PageIcon } from './ProjectPage.js'
import board from './project-board.module.css'

export const UNASSIGNED_FILTER_VALUE = '__unassigned__' as const

export interface ProjectTaskFilter {
  readonly ownerId: string
  readonly reviewerId: string
  readonly startDate: string
  readonly endDate: string
}

export const EMPTY_PROJECT_TASK_FILTER: ProjectTaskFilter = {
  ownerId: '',
  reviewerId: '',
  startDate: '',
  endDate: '',
}

export function formatLocalDateKey(date: Date): string {
  const year = date.getFullYear()
  const month = String(date.getMonth() + 1).padStart(2, '0')
  const day = String(date.getDate()).padStart(2, '0')
  return `${year}-${month}-${day}`
}

export function toTaskDateKey(iso: string): string | null {
  if (!iso) return null
  const parsed = new Date(iso)
  if (Number.isNaN(parsed.getTime())) return null
  return formatLocalDateKey(parsed)
}

export function matchesProjectTaskFilter(task: Task, filter: ProjectTaskFilter): boolean {
  if (filter.ownerId) {
    if (filter.ownerId === UNASSIGNED_FILTER_VALUE) {
      if (task.ownerMemberId) return false
    } else if (task.ownerMemberId !== filter.ownerId) {
      return false
    }
  }
  if (filter.reviewerId) {
    if (filter.reviewerId === UNASSIGNED_FILTER_VALUE) {
      if (task.reviewerMemberId) return false
    } else if (task.reviewerMemberId !== filter.reviewerId) {
      return false
    }
  }
  if (filter.startDate || filter.endDate) {
    const taskDay = toTaskDateKey(task.createdAt)
    if (!taskDay) return false
    if (filter.startDate && taskDay < filter.startDate) return false
    if (filter.endDate && taskDay > filter.endDate) return false
  }
  return true
}

interface PopoverCoords {
  readonly top: number
  readonly left: number
}

function computeAnchoredCoords(anchor: HTMLElement, width: number, estHeight: number): PopoverCoords {
  const rect = anchor.getBoundingClientRect()
  const vw = window.innerWidth || 1280
  const vh = window.innerHeight || 720
  const margin = 10
  const left = Math.max(margin, Math.min(rect.right - width, vw - width - margin))
  const openUp = vh - rect.bottom - margin < estHeight && rect.top - margin > vh - rect.bottom - margin
  const top = openUp
    ? Math.max(margin, rect.top - estHeight - 6)
    : Math.min(vh - margin - 60, rect.bottom + 6)
  return { top, left }
}

interface FilterOptionItem {
  readonly value: string
  readonly primary: string
  readonly secondary?: string
}

export interface ProjectTaskFiltersProps {
  readonly teamId: string
  readonly teamName: string
  readonly members: readonly Member[]
  readonly filter: ProjectTaskFilter
  readonly onChange: (next: ProjectTaskFilter) => void
}

export function ProjectTaskFilters({
  teamId,
  teamName,
  members,
  filter,
  onChange,
}: ProjectTaskFiltersProps): React.ReactElement {
  const { t } = useI18n()
  const [openPopover, setOpenPopover] = useState<'criteria' | 'date' | null>(null)
  const [criteriaView, setCriteriaView] = useState<'root' | 'owner' | 'reviewer'>('root')
  const [memberQuery, setMemberQuery] = useState('')
  const [draftStartDate, setDraftStartDate] = useState(filter.startDate)
  const [draftEndDate, setDraftEndDate] = useState(filter.endDate)
  const [coords, setCoords] = useState<PopoverCoords | null>(null)

  useEffect(() => {
    setDraftStartDate(filter.startDate)
    setDraftEndDate(filter.endDate)
  }, [filter.startDate, filter.endDate])

  const closePopover = () => {
    setDraftStartDate(filter.startDate)
    setDraftEndDate(filter.endDate)
    setOpenPopover(null)
  }

  const criteriaBtnRef = useRef<HTMLButtonElement | null>(null)
  const dateBtnRef = useRef<HTMLButtonElement | null>(null)
  const popoverRef = useRef<HTMLDivElement | null>(null)

  const activeCriteriaCount = (filter.ownerId ? 1 : 0) + (filter.reviewerId ? 1 : 0)
  const hasDateFilter = Boolean(filter.startDate || filter.endDate)

  const actorOptions = useMemo<readonly FilterOptionItem[]>(() => {
    const items: FilterOptionItem[] = [
      { value: '', primary: t('tasksFilterAll') },
      { value: HUMAN_ACTOR_ID, primary: '@human', secondary: t('humanMemberLabel') },
      { value: UNASSIGNED_FILTER_VALUE, primary: t('tasksUnassigned') },
    ]
    for (const m of members) {
      items.push({
        value: m.id,
        primary: `@${m.handle}`,
        secondary: m.displayName && m.displayName !== m.handle ? m.displayName : m.roleId,
      })
    }
    return items
  }, [members, t])

  const filteredActorOptions = useMemo(() => {
    const q = memberQuery.trim().toLowerCase()
    if (!q) return actorOptions
    return actorOptions.filter(
      opt =>
        opt.primary.toLowerCase().includes(q) ||
        (opt.secondary && opt.secondary.toLowerCase().includes(q)),
    )
  }, [actorOptions, memberQuery])

  const formatActorValue = (val: string): string => {
    if (!val) return t('tasksFilterAll')
    if (val === UNASSIGNED_FILTER_VALUE) return t('tasksUnassigned')
    if (val === HUMAN_ACTOR_ID) return t('humanMemberLabel')
    const found = members.find(m => m.id === val)
    return found ? `@${found.handle}` : val
  }

  const updateCoords = () => {
    if (!openPopover) return
    const anchor = openPopover === 'criteria' ? criteriaBtnRef.current : dateBtnRef.current
    if (!anchor) return
    const width = openPopover === 'date' ? 286 : 268
    const estHeight = openPopover === 'date' ? 250 : criteriaView === 'root' ? 140 : 280
    setCoords(computeAnchoredCoords(anchor, width, estHeight))
  }

  useLayoutEffect(() => {
    if (!openPopover) return
    updateCoords()
  }, [openPopover, criteriaView])

  useEffect(() => {
    if (!openPopover) return
    const onMouseDown = (e: MouseEvent) => {
      const target = e.target as Node | null
      if (!target) return
      if (
        popoverRef.current?.contains(target) ||
        criteriaBtnRef.current?.contains(target) ||
        dateBtnRef.current?.contains(target)
      ) {
        return
      }
      closePopover()
    }
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.isComposing || e.defaultPrevented) return
      if (e.key === 'Escape') {
        e.stopPropagation()
        closePopover()
      }
    }
    const onReposition = () => updateCoords()
    window.addEventListener('mousedown', onMouseDown, true)
    window.addEventListener('keydown', onKeyDown, true)
    window.addEventListener('resize', onReposition)
    window.addEventListener('scroll', onReposition, true)
    return () => {
      window.removeEventListener('mousedown', onMouseDown, true)
      window.removeEventListener('keydown', onKeyDown, true)
      window.removeEventListener('resize', onReposition)
      window.removeEventListener('scroll', onReposition, true)
    }
  }, [openPopover, criteriaView])

  const toggleCriteria = (e: React.MouseEvent) => {
    e.stopPropagation()
    if (openPopover === 'criteria') {
      closePopover()
    } else {
      setDraftStartDate(filter.startDate)
      setDraftEndDate(filter.endDate)
      setCriteriaView('root')
      setMemberQuery('')
      setOpenPopover('criteria')
    }
  }

  const toggleDate = (e: React.MouseEvent) => {
    e.stopPropagation()
    if (openPopover === 'date') {
      closePopover()
    } else {
      setDraftStartDate(filter.startDate)
      setDraftEndDate(filter.endDate)
      setOpenPopover('date')
    }
  }

  const updateDateDraft = (nextStart: string, nextEnd: string) => {
    setDraftStartDate(nextStart)
    setDraftEndDate(nextEnd)
    const nextInvalid = Boolean(nextStart && nextEnd && nextStart > nextEnd)
    if (!nextInvalid) {
      onChange({ ...filter, startDate: nextStart, endDate: nextEnd })
    }
  }

  const applyDatePreset = (preset: 'all' | 'today' | '7d' | '30d') => {
    if (preset === 'all') {
      updateDateDraft('', '')
      return
    }
    const now = new Date()
    const end = formatLocalDateKey(now)
    const startObj = new Date(now)
    if (preset === '7d') {
      startObj.setDate(startObj.getDate() - 6)
    } else if (preset === '30d') {
      startObj.setDate(startObj.getDate() - 29)
    }
    updateDateDraft(formatLocalDateKey(startObj), end)
  }

  const todayKey = formatLocalDateKey(new Date())
  const sevenDaysAgoKey = (() => {
    const d = new Date()
    d.setDate(d.getDate() - 6)
    return formatLocalDateKey(d)
  })()
  const thirtyDaysAgoKey = (() => {
    const d = new Date()
    d.setDate(d.getDate() - 29)
    return formatLocalDateKey(d)
  })()

  const invalidRange = Boolean(draftStartDate && draftEndDate && draftStartDate > draftEndDate)

  const activeFieldValue = criteriaView === 'owner' ? filter.ownerId : filter.reviewerId

  const popoverNode =
    openPopover && coords ? (
      <div
        ref={popoverRef}
        className={`${styles.tcFilterPopover} ${openPopover === 'date' ? styles.tcDatePopover : ''}`}
        role="dialog"
        aria-label={
          openPopover === 'date'
            ? `${teamName} ${t('tasksDateFilterBtn')}`
            : `${teamName} ${t('tasksFilterBtn')}`
        }
        style={{ top: coords.top, left: coords.left }}
        onClick={e => e.stopPropagation()}
      >
        {openPopover === 'criteria' && criteriaView === 'root' && (
          <>
            <div className={styles.tcFilterMenuBody}>
              <button
                type="button"
                className={styles.tcFilterRow}
                onClick={() => {
                  setMemberQuery('')
                  setCriteriaView('owner')
                }}
              >
                <span>{t('tasksFilterOwner')}</span>
                <span className={styles.tcFilterRowVal}>
                  <span>{formatActorValue(filter.ownerId)}</span>
                  <span aria-hidden="true">›</span>
                </span>
              </button>
              <button
                type="button"
                className={styles.tcFilterRow}
                onClick={() => {
                  setMemberQuery('')
                  setCriteriaView('reviewer')
                }}
              >
                <span>{t('tasksFilterReviewer')}</span>
                <span className={styles.tcFilterRowVal}>
                  <span>{formatActorValue(filter.reviewerId)}</span>
                  <span aria-hidden="true">›</span>
                </span>
              </button>
            </div>
            {activeCriteriaCount > 0 && (
              <div className={styles.tcFilterFooter}>
                <button
                  type="button"
                  className={styles.btn}
                  style={{ padding: '2px 8px', fontSize: 11.5 }}
                  onClick={() => onChange({ ...filter, ownerId: '', reviewerId: '' })}
                >
                  {t('tasksFilterReset')}
                </button>
              </div>
            )}
          </>
        )}

        {openPopover === 'criteria' && (criteriaView === 'owner' || criteriaView === 'reviewer') && (
          <>
            <div className={styles.tcFilterBackBar}>
              <button
                type="button"
                className={styles.tcFilterBackBtn}
                onClick={() => {
                  setMemberQuery('')
                  setCriteriaView('root')
                }}
              >
                <span aria-hidden="true">‹</span>
                <span>{t('tasksFilterBack')}</span>
              </button>
              <span className={styles.muted} style={{ fontSize: 12 }}>
                {criteriaView === 'owner' ? t('tasksFilterOwner') : t('tasksFilterReviewer')}
              </span>
            </div>
            <div className={styles.tcFilterSearchRow}>
              <svg width="13" height="13" viewBox="0 0 16 16" fill="none" aria-hidden="true" style={{ flexShrink: 0, opacity: 0.65 }}>
                <circle cx="7" cy="7" r="5" stroke="currentColor" strokeWidth="1.5" />
                <path d="M11 11L14.2 14.2" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
              </svg>
              <input
                type="text"
                className={styles.tcFilterSearchInput}
                aria-label={t('tasksFilterMemberPlaceholder')}
                placeholder={t('tasksFilterMemberPlaceholder')}
                value={memberQuery}
                onChange={e => setMemberQuery(e.target.value)}
                autoFocus
              />
            </div>
            <div className={styles.tcFilterOptionList} role="listbox">
              {filteredActorOptions.length === 0 ? (
                <div className={styles.muted} style={{ padding: '8px 10px', textAlign: 'center' }}>
                  {t('tasksFilterNoMemberMatch')}
                </div>
              ) : (
                filteredActorOptions.map(opt => {
                  const selected = activeFieldValue === opt.value
                  return (
                    <button
                      key={opt.value || '__all__'}
                      type="button"
                      role="option"
                      aria-selected={selected}
                      className={`${styles.tcFilterOption} ${selected ? styles.tcFilterOptionActive : ''}`}
                      onClick={() => {
                        if (criteriaView === 'owner') {
                          onChange({ ...filter, ownerId: opt.value })
                        } else {
                          onChange({ ...filter, reviewerId: opt.value })
                        }
                        setMemberQuery('')
                        setCriteriaView('root')
                      }}
                    >
                      <span className={styles.tcFilterOptionMain}>
                        <span className={styles.tcFilterOptionPrimary}>{opt.primary}</span>
                        {opt.secondary && <span className={styles.tcFilterOptionSub}>{opt.secondary}</span>}
                      </span>
                      {selected && <span aria-hidden="true" style={{ fontSize: 12 }}>✓</span>}
                    </button>
                  )
                })
              )}
            </div>
          </>
        )}

        {openPopover === 'date' && (
          <>
            <div className={styles.tcFilterBackBar}>
              <strong style={{ fontSize: 12.5 }}>{t('tasksDateRangeHeading')}</strong>
              {(hasDateFilter || draftStartDate || draftEndDate) && (
                <button
                  type="button"
                  className={styles.tcFilterBackBtn}
                  onClick={() => updateDateDraft('', '')}
                >
                  {t('tasksDateClear')}
                </button>
              )}
            </div>
            <div className={styles.tcDatePresetRow}>
              <button
                type="button"
                className={`${styles.tcDatePresetBtn} ${!hasDateFilter ? styles.tcDatePresetBtnActive : ''}`}
                onClick={() => applyDatePreset('all')}
              >
                {t('tasksDatePresetAll')}
              </button>
              <button
                type="button"
                className={`${styles.tcDatePresetBtn} ${
                  filter.startDate === todayKey && filter.endDate === todayKey ? styles.tcDatePresetBtnActive : ''
                }`}
                onClick={() => applyDatePreset('today')}
              >
                {t('tasksDatePresetToday')}
              </button>
              <button
                type="button"
                className={`${styles.tcDatePresetBtn} ${
                  filter.startDate === sevenDaysAgoKey && filter.endDate === todayKey ? styles.tcDatePresetBtnActive : ''
                }`}
                onClick={() => applyDatePreset('7d')}
              >
                {t('tasksDatePreset7d')}
              </button>
              <button
                type="button"
                className={`${styles.tcDatePresetBtn} ${
                  filter.startDate === thirtyDaysAgoKey && filter.endDate === todayKey ? styles.tcDatePresetBtnActive : ''
                }`}
                onClick={() => applyDatePreset('30d')}
              >
                {t('tasksDatePreset30d')}
              </button>
            </div>
            <div className={styles.tcDateRangeFields}>
              <label className={styles.tcDateRangeField}>
                <span className={styles.muted} style={{ fontSize: 11.5 }}>{t('tasksDateStartLabel')}</span>
                <input
                  type="date"
                  aria-label={`${teamName} ${t('tasksDateStartLabel')}`}
                  className={styles.tcTaskInput}
                  style={{ padding: '5px 8px', fontSize: 12 }}
                  value={draftStartDate}
                  max={draftEndDate || undefined}
                  onChange={e => updateDateDraft(e.target.value, draftEndDate)}
                />
              </label>
              <label className={styles.tcDateRangeField}>
                <span className={styles.muted} style={{ fontSize: 11.5 }}>{t('tasksDateEndLabel')}</span>
                <input
                  type="date"
                  aria-label={`${teamName} ${t('tasksDateEndLabel')}`}
                  className={styles.tcTaskInput}
                  style={{ padding: '5px 8px', fontSize: 12 }}
                  value={draftEndDate}
                  min={draftStartDate || undefined}
                  onChange={e => updateDateDraft(draftStartDate, e.target.value)}
                />
              </label>
            </div>
            {invalidRange && <p className={board.invalidDate} role="alert">{t('tasksInvalidDate')}</p>}
            <div className={styles.tcFilterFooter}>
              <button
                type="button"
                disabled={invalidRange}
                className={`${styles.btn} ${styles.btnPrimary}`}
                style={{ padding: '3px 10px', fontSize: 11.5 }}
                onClick={closePopover}
              >
                {t('tasksDateDone')}
              </button>
            </div>
          </>
        )}
      </div>
    ) : null

  return (
    <>
      <div
        className={board.controls}
        data-tc-project-filters={teamId}
        onClick={e => e.stopPropagation()}
      >
        <button
          ref={criteriaBtnRef}
          type="button"
          data-active={activeCriteriaCount > 0}
          aria-expanded={openPopover === 'criteria'}
          aria-haspopup="dialog"
          onClick={toggleCriteria}
        >
          <svg width="13" height="13" viewBox="0 0 16 16" fill="none" aria-hidden="true">
            <path d="M2 4h12M4.5 8h7M6.5 12h3" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
          </svg>
          <span>
            {t('tasksFilterBtn')}
            {activeCriteriaCount > 0 ? ` (${activeCriteriaCount})` : ''}
          </span>
        </button>

        <button
          ref={dateBtnRef}
          aria-label={t('tasksDateFilterBtn')}
          type="button"
          data-active={hasDateFilter}
          aria-expanded={openPopover === 'date'}
          aria-haspopup="dialog"
          onClick={toggleDate}
        >
          <svg width="13" height="13" viewBox="0 0 16 16" fill="none" aria-hidden="true">
            <rect x="2" y="3" width="12" height="11" rx="2" stroke="currentColor" strokeWidth="1.4" />
            <path d="M5 1.8v2.4M11 1.8v2.4M2 6.5h12" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" />
          </svg>
          <span>{t('tasksCreatedDate')}</span>
        </button>

        {popoverNode && typeof document !== 'undefined' && document.body
          ? createPortal(popoverNode, document.body)
          : popoverNode}
      </div>
      {(activeCriteriaCount > 0 || hasDateFilter) && (
        <div className={board.filters}>
          {(['ownerId', 'reviewerId'] as const).map(key => filter[key] && (
            <button key={key} type="button" onClick={() => onChange({ ...filter, [key]: '' })}>
              {t(key === 'ownerId' ? 'tasksFilterOwner' : 'tasksFilterReviewer')} · {formatActorValue(filter[key])}
              <PageIcon name="cross" />
            </button>
          ))}
          {hasDateFilter && (
            <button type="button" onClick={() => onChange({ ...filter, startDate: '', endDate: '' })}>
              {filter.startDate || '…'} – {filter.endDate || '…'} <PageIcon name="cross" />
            </button>
          )}
          <button type="button" onClick={() => onChange(EMPTY_PROJECT_TASK_FILTER)}>{t('tasksFilterReset')}</button>
        </div>
      )}
    </>
  )
}
