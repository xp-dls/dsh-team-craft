import React, { useEffect, useMemo, useRef, useState } from 'react'
import type { Member, Thread } from '@magic-agents/dsh-team-craft/shared'
import { MemberAvatar, resolveMemberAvatarId } from './MemberAvatar.js'
import { MemberStatus } from './MemberStatus.js'
import { formatRuntime, useI18n } from './i18n.js'
import styles from './styles.module.css'
import ui from './project-sidebar.module.css'

const MEMBER_ROW_ESTIMATED_HEIGHT = 52
const DEFAULT_VISIBLE_MEMBERS = 5
const SEARCH_REVEAL_MEMBER_THRESHOLD = 10

function isSubsequence(needle: string, haystack: string): boolean {
  let i = 0
  for (let j = 0; j < haystack.length && i < needle.length; j += 1) {
    if (haystack[j] === needle[i]) i += 1
  }
  return i === needle.length
}

export function matchesMemberQuery(member: Member, rawQuery: string): boolean {
  const q = rawQuery.trim().toLowerCase()
  if (!q) return true
  const compact = q.replace(/\s+/g, '')
  const fields = [member.displayName ?? '', member.handle, member.id]
  return fields.some(field => {
    const lower = field.toLowerCase()
    return lower.includes(q) || (compact.length > 0 && isSubsequence(compact, lower))
  })
}

export function ProjectGlyph({ kind }: { kind: 'folder' | 'chat' }) {
  return (
    <svg className={ui.glyph} width="16" height="16" viewBox="0 0 24 24" fill="none"
      stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"
      aria-hidden="true" focusable="false">
      {kind === 'folder'
        ? <path d="M3 7V5.5A1.5 1.5 0 0 1 4.5 4H10l2.5 3h7A1.5 1.5 0 0 1 21 8.5v10a1.5 1.5 0 0 1-1.5 1.5h-15A1.5 1.5 0 0 1 3 18.5Z" />
        : <path d="M6 4h12a3 3 0 0 1 3 3v8a3 3 0 0 1-3 3h-8l-5 3v-3.2A3 3 0 0 1 3 15V7a3 3 0 0 1 3-3Z" />}
    </svg>
  )
}

function SearchGlyph() {
  return (
    <svg className={ui.searchIcon} width="13" height="13" viewBox="0 0 16 16" fill="none"
      stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" aria-hidden="true" focusable="false">
      <circle cx="7" cy="7" r="4.8" />
      <path d="M10.7 10.7L14 14" />
    </svg>
  )
}

function MoreDotsGlyph() {
  return (
    <svg width="14" height="14" viewBox="0 0 16 16" fill="currentColor" aria-hidden="true" focusable="false">
      <circle cx="3.5" cy="8" r="1.25" />
      <circle cx="8" cy="8" r="1.25" />
      <circle cx="12.5" cy="8" r="1.25" />
    </svg>
  )
}

interface MemberConversationProps {
  member: Member
  toneIdx: number | undefined
  active: boolean
  attention: number
  onOpen: () => void
  onInspectQueue: () => void
}

export function MemberConversation({ member, toneIdx, active, attention, onOpen, onInspectQueue }: MemberConversationProps) {
  const { t } = useI18n()
  const { handle, displayName, runtime, pendingQueueCount = 0 } = member
  const name = displayName?.trim() || handle
  const showHandle = name !== handle
  const title = showHandle ? `${name} (${handle})` : handle
  const queueTitle = t('sidebarPendingQueueTitle', { count: pendingQueueCount })

  return (
    <div className={ui.identity} data-member-conversation={handle}>
      <button type="button" className={ui.memberLink} title={title}
        onClick={e => {
          e.stopPropagation()
          onOpen()
        }}
        aria-current={active ? 'page' : undefined}
        aria-label={`${showHandle ? name + ' ' + handle : handle}${attention ? ' @' + attention : ''}`}>
        <span className={ui.avatar}>
          <MemberAvatar kind="member" avatarId={resolveMemberAvatarId(member, toneIdx)} runtime={runtime}
            size={34} toneIdx={toneIdx} title={formatRuntime(t, runtime)} />
        </span>
        <span className={ui.ellipsis}>{name}</span>
        {attention > 0 && <span className={`${styles.badge} ${styles.badgeWarn}`}>@{attention}</span>}
      </button>
      {(showHandle || pendingQueueCount > 0) && (
        <div className={ui.metadata}>
          {showHandle && <span className={ui.ellipsis}>{handle}</span>}
          {pendingQueueCount > 0 && (
            <button type="button" className={ui.queue} data-queue-count={pendingQueueCount}
              title={queueTitle} aria-label={queueTitle}
              onClick={e => {
                e.stopPropagation()
                onInspectQueue()
              }}>
              {t('sidebarQueueLabel', { count: pendingQueueCount })}
            </button>
          )}
        </div>
      )}
    </div>
  )
}

export interface ProjectMembersListProps {
  readonly teamId: string
  readonly teamName: string
  readonly conversations: readonly { readonly th: Thread; readonly member: Member }[]
  readonly memberColorByHandle: ReadonlyMap<string, number>
  readonly isCurrent: (th: Thread) => boolean
  readonly attentionCount: (th: Thread) => number
  readonly openMenuKey?: string
  readonly actionBusy: boolean
  readonly onOpenConversation: (teamId: string, threadId: string) => void
  readonly onInspectQueue: (teamId: string, memberId: string) => void
  readonly onToggleMemberMenu: (
    trigger: HTMLElement,
    teamId: string,
    threadId: string,
    member: Member,
    menuKey: string,
  ) => void
  readonly onScrollList: () => void
}

export function ProjectMembersList({
  teamId,
  teamName,
  conversations,
  memberColorByHandle,
  isCurrent,
  attentionCount,
  openMenuKey,
  actionBusy,
  onOpenConversation,
  onInspectQueue,
  onToggleMemberMenu,
  onScrollList,
}: ProjectMembersListProps) {
  const { t } = useI18n()
  const [searchVisible, setSearchVisible] = useState(false)
  const [query, setQuery] = useState('')
  const listRef = useRef<HTMLDivElement | null>(null)
  const inputRef = useRef<HTMLInputElement | null>(null)

  const trimmedQuery = query.trim()
  const hasFilter = trimmedQuery.length > 0

  useEffect(() => {
    if (conversations.length <= SEARCH_REVEAL_MEMBER_THRESHOLD && !hasFilter && searchVisible) {
      setSearchVisible(false)
    }
  }, [conversations.length, hasFilter, searchVisible])

  const visibleConversations = useMemo(
    () => (hasFilter ? conversations.filter(({ member }) => matchesMemberQuery(member, trimmedQuery)) : conversations),
    [conversations, hasFilter, trimmedQuery],
  )

  const handleScroll = (e: React.UIEvent<HTMLDivElement>) => {
    onScrollList()
    const el = e.currentTarget
    const scrollTop = el.scrollTop
    const clientHeight = el.clientHeight || DEFAULT_VISIBLE_MEMBERS * MEMBER_ROW_ESTIMATED_HEIGHT
    if (scrollTop <= 4) {
      if (!hasFilter) setSearchVisible(false)
      return
    }
    if (conversations.length > SEARCH_REVEAL_MEMBER_THRESHOLD) {
      const rows = el.querySelectorAll<HTMLElement>('[data-member-row]')
      const eleventh = rows[SEARCH_REVEAL_MEMBER_THRESHOLD]
      const thresholdPx =
        eleventh && eleventh.offsetTop > 0
          ? eleventh.offsetTop
          : SEARCH_REVEAL_MEMBER_THRESHOLD * MEMBER_ROW_ESTIMATED_HEIGHT
      if (scrollTop + clientHeight > thresholdPx) {
        setSearchVisible(true)
      }
    }
  }

  const handleClearFilter = () => {
    setQuery('')
    const scrollTop = listRef.current?.scrollTop ?? 0
    if (scrollTop <= 4) {
      setSearchVisible(false)
    } else {
      inputRef.current?.focus()
    }
  }

  return (
    <div
      ref={listRef}
      className={ui.members}
      data-project-members-scroll={teamId}
      onScroll={handleScroll}
    >
      {(searchVisible || hasFilter) && (
        <div className={ui.memberSearch} data-project-member-search={teamId} onClick={e => e.stopPropagation()}>
          <SearchGlyph />
          <input
            ref={inputRef}
            type="text"
            className={ui.memberSearchInput}
            value={query}
            placeholder={t('sidebarMemberSearchPlaceholder')}
            aria-label={t('sidebarMemberSearchAria', { name: teamName })}
            onChange={e => setQuery(e.target.value)}
            onKeyDown={e => {
              if (e.nativeEvent.isComposing) return
              if (e.key === 'Escape') {
                e.stopPropagation()
                handleClearFilter()
              }
            }}
          />
          {hasFilter && (
            <button
              type="button"
              className={ui.memberSearchClear}
              title={t('sidebarMemberSearchClear')}
              aria-label={t('sidebarMemberSearchClear')}
              onClick={handleClearFilter}
            >
              {t('sidebarMemberSearchClear')}
            </button>
          )}
        </div>
      )}

      {visibleConversations.length === 0 ? (
        <div className={ui.memberSearchEmpty}>{t('sidebarMemberSearchEmpty')}</div>
      ) : (
        visibleConversations.map(({ th, member }) => {
          const threadMenuId = `thread:${teamId}:${th.id}`
          const threadMenuOpen = openMenuKey === threadMenuId
          const active = isCurrent(th)
          return (
            <div
              key={th.id}
              className={ui.member}
              data-member-row={member.handle}
              data-active={active}
              onClick={() => onOpenConversation(teamId, th.id)}
            >
              <MemberConversation
                member={member}
                toneIdx={memberColorByHandle.get(member.handle.toLowerCase())}
                active={active}
                attention={attentionCount(th)}
                onOpen={() => onOpenConversation(teamId, th.id)}
                onInspectQueue={() => onInspectQueue(teamId, member.id)}
              />
              <MemberStatus member={member} sidebar />
              <div className={styles.tcActionAnchor} data-tc-dropdown="" onClick={e => e.stopPropagation()}>
                <button
                  type="button"
                  className={`${styles.tcThreadMoreBtn} ${threadMenuOpen ? styles.tcThreadMoreBtnOpen : ''}`}
                  title={t('memberThreadMenuAria', { handle: member.handle })}
                  aria-label={t('memberThreadMenuAria', { handle: member.handle })}
                  aria-expanded={threadMenuOpen}
                  aria-haspopup="menu"
                  disabled={actionBusy}
                  onClick={e => {
                    e.stopPropagation()
                    onToggleMemberMenu(e.currentTarget, teamId, th.id, member, threadMenuId)
                  }}
                >
                  <MoreDotsGlyph />
                </button>
              </div>
            </div>
          )
        })
      )}
    </div>
  )
}
