import React, { useEffect, useState } from 'react'
import type { Team, TeamSnapshot } from '@magic-agents/dsh-team-craft/shared'
import { useI18n } from '../i18n.js'
import type { TeamCraftClientApi, TeamManagementSubTab } from '../types.js'
import { MembersPage } from './MembersPage.js'
import { RolesPage } from './RolesPage.js'
import { ProjectGlyph } from '../ProjectSidebarParts.js'
import ui from '../management.module.css'
import styles from '../styles.module.css'

export interface TeamManagementPageProps {
  readonly teams: readonly Team[]
  readonly activeTeamId: string
  readonly snapshot: TeamSnapshot | undefined
  readonly subTab: TeamManagementSubTab
  readonly api: TeamCraftClientApi
  readonly onSelectTeam: (teamId: string) => void
  readonly onSelectSubTab: (subTab: TeamManagementSubTab) => void
  readonly onOpenNewProject: () => void
  readonly onRefresh: (teamId: string) => Promise<void>
}

export function TeamManagementPage({
  teams,
  activeTeamId,
  snapshot,
  subTab,
  api,
  onSelectTeam,
  onSelectSubTab,
  onOpenNewProject,
  onRefresh,
}: TeamManagementPageProps): React.ReactElement {
  const { t } = useI18n()
  const [drawerOpen, setDrawerOpen] = useState(false)

  useEffect(() => {
    setDrawerOpen(false)
  }, [subTab, snapshot?.team.id])

  if (!snapshot) {
    return (
      <div className={styles.content}>
        <div className={styles.card}>
          <p className={styles.muted}>{t('sidebarNoProjects')}</p>
          <button type="button" className={`${styles.btn} ${styles.btnPrimary}`} onClick={onOpenNewProject}>
            {t('sidebarNewProject')}
          </button>
        </div>
      </div>
    )
  }

  const selectedTeam = teams.find(team => team.id === activeTeamId) ?? snapshot.team
  const runningCount = snapshot.members.filter(m => m.state === 'running' || m.state === 'waiting_approval').length
  const onlineCount = snapshot.members.filter(m => m.state !== 'archived').length
  const todayTokens =
    snapshot.tokenUsage?.todayTokens ?? snapshot.members.reduce((acc, m) => acc + m.todayTokens, 0)
  const totalTokens =
    snapshot.tokenUsage?.totalTokens ?? snapshot.members.reduce((acc, m) => acc + (m.totalTokens ?? m.todayTokens), 0)

  const tabs = (
    <nav className={ui.tabs} aria-label={t('tabManagement')}>
      {(['roles', 'members'] as const).map(key => {
        const title = t(key === 'roles' ? 'tabRoles' : 'tabMembers')
        const count = snapshot[key].length
        return (
          <button key={key} type="button" aria-pressed={subTab === key} disabled={drawerOpen}
            aria-label={title + ' (' + count + ')'} onClick={() => onSelectSubTab(key)}>
            {title} <span>{count}</span>
          </button>
        )
      })}
    </nav>
  )
  const Page = subTab === 'roles' ? RolesPage : MembersPage

  return (
    <div className={styles.shell + ' ' + ui.management}>
      <header className={styles.header}>
        <div className={`${styles.headerGroup} ${ui.project}`}>
          <label htmlFor="tc-mgmt-project-select" title={t('projectFilterLabel')}>
            <ProjectGlyph kind="folder" />
          </label>
          <select
            id="tc-mgmt-project-select"
            className={styles.teamSelect}
            value={selectedTeam.id}
            disabled={drawerOpen}
            aria-label={t('projectFilterLabel')}
            title={`${selectedTeam.name} (${selectedTeam.workspacePath})`}
            onChange={e => onSelectTeam(e.target.value)}
          >
            {teams.map(team => (
              <option key={team.id} value={team.id}>
                {team.name} ({team.workspacePath})
              </option>
            ))}
          </select>
        </div>
        <div className={ui.stats}>
          <span className={ui.stat}>{t('badgeMembers', { count: onlineCount })}</span>
          <span className={ui.stat} data-running={runningCount > 0 ? 'true' : 'false'}>
            {t('badgeRunning', { running: runningCount, max: snapshot.settings.maxConcurrentRuns })}
          </span>
          <span className={ui.stat}>{t('badgeTodayTokens', { tokens: todayTokens })}</span>
          <span className={ui.stat}>{t('badgeTotalTokens', { tokens: totalTokens })}</span>
        </div>
      </header>

      <Page
        key={snapshot.team.id}
        tabs={tabs}
        snapshot={snapshot}
        api={api}
        onRefresh={() => onRefresh(snapshot.team.id)}
        onDrawerOpenChange={setDrawerOpen}
      />
    </div>
  )
}
