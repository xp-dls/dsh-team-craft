import React from 'react'
import type { Team } from '@magic-agents/dsh-team-craft/shared'
import { useI18n } from '../i18n.js'
import { ProjectGlyph } from '../ProjectSidebarParts.js'
import styles from '../styles.module.css'
import theme from '../management.module.css'
import ui from './project-page.module.css'

const paths = {
  folder: 'M3 6a2 2 0 0 1 2-2h5l2 3h7a2 2 0 0 1 2 2v2H7L4 20H3zM4 20h15l3-9',
  chevron: 'M6 9l6 6 6-6',
  cross: 'M6 6l12 12M6 18 18 6',
  check: 'M4 12l5 5 11-11',
  more: 'M5 12h.2M12 12h.2M19 12h.2',
  time: 'M21 12a9 9 0 1 1-18 0 9 9 0 0 1 18 0M12 6v6l4 2',
  history: 'M3 11a9 9 0 1 1 2 7m-2-13v6h6m3-5v6l4 2',
  open: 'M7 4.5a9 9 0 0 1 10 0M19.5 7a9 9 0 0 1 0 10M17 19.5a9 9 0 0 1-10 0M4.5 17a9 9 0 0 1 0-10',
  in_progress: 'M21 12a9 9 0 1 1-18 0 9 9 0 0 1 18 0M12 8a4 4 0 1 0 0 8 4 4 0 1 0 0-8',
  review: 'M2 12q10-15 20 0-10 15-20 0ZM15 12a3 3 0 1 1-6 0 3 3 0 1 1 6 0',
  done: 'M21 12a9 9 0 1 1-18 0 9 9 0 0 1 18 0M8 12l3 3 5-6',
  branch: 'M6 3v14m0 0a2 2 0 1 0 0 4 2 2 0 1 0 0-4zm0 0q12 0 12-10m0 0a2 2 0 1 0 0-4 2 2 0 1 0 0 4z',
  alert: 'M12 3 2 21h20zM12 10v4m0 3v.2',
  file: 'M5 2h9l5 5v15H5zM14 2v6h5M9 12h6m-6 4h4',
  edit: 'M3 21l5-1 13-13-4-4L4 16zM14 6l4 4',
  scan: 'M3 9V4h5m8 0h5v5m0 6v5h-5m-8 0H3v-5M2 12h20',
  flow: 'M3 3h6v6H3zM15 15h6v6h-6zM6 9v6q0 3 3 3h6M15 3h6v6h-6zM9 6h6',
  shield: 'M12 2 3 6v6q1 6 9 10 8-4 9-10V6zM8 12l3 3 5-6',
  save: 'M4 3h13l4 4v14H3V3zM8 3v6h8V3M8 21v-7h8v7',
  terminal: 'M3 4h18v16H3zM7 9l3 3-3 3m6 0h4',
  log: 'M4 5h2m4 0h10M4 12h2m4 0h10M4 19h2m4 0h10',
  pulse: 'M2 12h5l3-9 4 18 3-9h5',
  refresh: 'M20 10a8 8 0 1 0-1 7M20 4v6h-6',
  gear: 'M3 6h5m4 0h9M3 12h11m4 0h3M3 18h3m4 0h11M8 4v4m6 2v4m-8 2v4',
  db: 'M3 6a9 3 0 1 0 18 0 9 3 0 1 0-18 0v12a9 3 0 0 0 18 0V6M3 12a9 3 0 0 0 18 0',
  globe: 'M21 12a9 9 0 1 1-18 0 9 9 0 0 1 18 0M3 12h18M12 3q-8 9 0 18 8-9 0-18',
  plug: 'M8 3v5m8-5v5M5 8h14v4a7 6 0 0 1-14 0zM12 18v4',
  layers: 'M12 3 2 8l10 5 10-5zM2 12l10 5 10-5M2 16l10 5 10-5',
}

export function PageIcon({ name }: { name: keyof typeof paths }) {
  return (
    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor"
      strokeWidth={name === 'more' ? 3.5 : 1.7} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d={paths[name]} />
    </svg>
  )
}

interface ProjectPageProps {
  readonly title: string
  readonly selectId: string
  readonly teams?: readonly Team[]
  readonly teamId?: string
  readonly onSelectTeam?: (id: string) => void
  readonly disableProjectSelect?: boolean
  readonly countLabel?: string
  readonly projectOptions?: readonly { id: string; label: string }[]
  readonly headerAction?: React.ReactNode
  readonly children: React.ReactNode
}

function projectLabel(team: Team) {
  return `${team.name} (${team.workspacePath})`
}

export function ProjectPage({
  title,
  selectId,
  teams,
  teamId,
  onSelectTeam,
  disableProjectSelect = false,
  countLabel,
  projectOptions,
  headerAction,
  children,
}: ProjectPageProps) {
  const { t } = useI18n()
  const options = projectOptions ?? teams?.map(team => ({ id: team.id, label: projectLabel(team) }))
  const selected = options?.find(option => option.id === teamId)
  return (
    <div className={`${styles.shell} ${theme.projectTheme} ${ui.page}`}>
      <header className={ui.header} aria-label={title}>
        {options && options.length > 0 && onSelectTeam && teamId && (
          <div className={ui.project}>
            <label htmlFor={selectId} title={t('projectFilterLabel')}>
              <ProjectGlyph kind="folder" />
            </label>
            <select
              id={selectId}
              className={styles.teamSelect}
              value={teamId}
              disabled={disableProjectSelect}
              aria-label={t('projectFilterLabel')}
              title={selected?.label}
              onChange={event => onSelectTeam(event.target.value)}
            >
              {options.map(({ id, label }) => <option key={id} value={id}>{label}</option>)}
            </select>
          </div>
        )}
        {headerAction && <div className={ui.headerAction}>{headerAction}</div>}
        {countLabel && <span className={ui.tag}>{countLabel}</span>}
      </header>
      {children}
    </div>
  )
}
