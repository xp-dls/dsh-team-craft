import React from 'react'
import type { Member } from '@magic-agents/dsh-team-craft/shared'
import { formatMemberState, useI18n } from './i18n.js'
import styles from './styles.module.css'

export function MemberStatus({ member, sidebar = false }: { member: Member; sidebar?: boolean }) {
  const { t } = useI18n()
  const { state, handle, lastError } = member
  const label = formatMemberState(t, state)
  const active = state === 'running' || state === 'waiting_approval'
  let title = label
  if (sidebar) {
    if (active) {
      title = t(state === 'running' ? 'sidebarMemberRunningAria' : 'sidebarMemberWaitingApprovalAria', { handle })
    } else if (state === 'paused') {
      title = lastError ? t('sidebarMemberPausedReasonTooltip', { reason: lastError }) : t('sidebarMemberPausedTooltip')
    } else if (state === 'error' && lastError) {
      title = t('sidebarMemberErrorReasonTooltip', { reason: lastError })
    }
  } else if ((state === 'paused' || state === 'error') && lastError) {
    title = lastError
  }

  return (
    <span className={styles.tcMemberStatus} data-state={state} data-member-status={handle} title={title}>
      {active && (
        <span
          className={`${styles.tcRunningSpinner} ${state === 'waiting_approval' ? styles.tcRunningSpinnerWaiting : ''}`}
          role={sidebar ? 'status' : undefined}
          aria-label={sidebar ? title : undefined}
        />
      )}
      {label}
    </span>
  )
}
