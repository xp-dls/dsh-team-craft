import React, { useState } from 'react'
import type { Member, Team, TeamSnapshot } from '@magic-agents/dsh-team-craft/shared'
import { useI18n } from '../i18n.js'
import { CLIENT_HUMAN_ACTOR_ID } from '../types.js'
import { PageIcon } from './ProjectPage.js'
import ui from './project-page.module.css'
import board from './project-board.module.css'

const ALL = '__all__'

export function useBoardProjects(
  snapshots: readonly TeamSnapshot[],
  activeTeamId: string | undefined,
  count: (snap: TeamSnapshot) => number,
) {
  const { t } = useI18n()
  const [filter, setFilter] = useState(activeTeamId || ALL)
  const [collapsed, setCollapsed] = useState<Record<string, boolean>>({})
  const teamId = snapshots.some(s => s.team.id === filter) ? filter : ALL
  const projectOptions = [
    { id: ALL, label: `${t('allProjectsOption')} (${snapshots.length})` },
    ...snapshots.map(s => ({ id: s.team.id, label: `${s.team.name} (${count(s)})` })),
  ]
  return {
    selector: { teamId, projectOptions, onSelectTeam: setFilter },
    visible: teamId === ALL ? snapshots : snapshots.filter(s => s.team.id === teamId),
    collapsed,
    toggle: (id: string) => setCollapsed(prev => ({ ...prev, [id]: !prev[id] })),
  }
}

interface ProjectBarProps {
  team: Team
  label: string
  collapsed: boolean
  onToggle: () => void
  children?: React.ReactNode
}

export function ProjectBar({ team, label, collapsed, onToggle, children }: ProjectBarProps) {
  const { t } = useI18n()
  return (
    <div className={board.bar}>
      <button type="button" className={board.folder} aria-expanded={!collapsed} aria-label={label} onClick={onToggle}>
        <span className={ui.mark}><PageIcon name="folder" /></span>
        <span>
          <strong>{team.name}</strong>
          <small>{team.workspacePath}</small>
        </span>
      </button>
      {children}
      <button type="button" className={board.toggle} aria-expanded={!collapsed} onClick={onToggle}>
        <PageIcon name="chevron" />
        {t(collapsed ? 'tasksProjectExpand' : 'tasksProjectCollapse')}
      </button>
    </div>
  )
}

const tones = ['blue', 'teal', 'violet', 'amber'] as const

export function BoardActor({ id, members, label }: {
  id?: string
  members: readonly Member[]
  label?: string
}) {
  const { t } = useI18n()
  const human = id === CLIENT_HUMAN_ACTOR_ID
  const member = members.find(m => m.id === id)
  const name = !id ? t('tasksUnassigned') : human ? t('humanMemberLabel') : member ? '@' + member.handle : id
  const initial = !id ? '–' : Array.from(member?.displayName || member?.handle || name)[0]?.toUpperCase()
  const tone = member?.handle ? tones[member.handle.charCodeAt(0) % tones.length] : 'gray'
  return (
    <span className={board.actor} title={member?.displayName}>
      <span className={board.avatar} data-tone={tone} aria-hidden="true">{initial}</span>
      <span>{label && <small>{label}</small>}{name}</span>
    </span>
  )
}
