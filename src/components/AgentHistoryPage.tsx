import { useAgentTaskClock } from '../lib/agentTaskClock'
import { memo, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent as ReactKeyboardEvent } from 'react'
import { useT } from '../i18n'
import { compactAge } from '../lib/format'
import { hasPendingApproval, taskStages as stages } from '../lib/agentTasks'
import { formatAgentDuration } from '../lib/agentDuration'
import type { AgentChatSummary, AgentHistoryFilter, AgentHistoryGroup } from '../lib/ipc'
import { useAgent, type AgentMessage } from '../store/agent'
import { useUi } from '../store/ui'
import { useWorkspace } from '../store/workspace'
import { AgentProviderIcon } from './AgentProviderIcon'
import { ContextMenu, type MenuItem } from './ContextMenu'
import { Icon } from './Icon'
import { Picker } from './Picker'
import { sliceForViewport, variableRowOffsets } from './virtualRows'
import { useRafViewport } from './useRafViewport'
import { startWindowDragFromBlank } from '../lib/windowDrag'
import { WindowCaptionRow } from './WindowChrome'

// This page owns the search debounce; composing input is never submitted midway through an IME candidate.
const SEARCH_DELAY_MS = 250
// Task reviews can update an earlier reply while the last message stays the same.
const reviewKeys = new WeakMap<AgentMessage[], string>()
function reviewKey(messages: AgentMessage[]) {
  const cached = reviewKeys.get(messages)
  if (cached !== undefined) return cached
  const key = messages.flatMap(message => {
    const changes = message.changes
    if (!changes && !message.changeWarning) return []
    return [[message.id, changes?.revertedPaths?.length, changes?.revertedAt, changes?.reviewedPaths?.length,
      changes?.notes?.filter(note => !note.resolved).length, message.changeWarning, message.changeAcknowledged].join('/')]
  }).join('|')
  reviewKeys.set(messages, key)
  return key
}
/** A swept pointer should not start transcript reads for every row it crosses. */
const PREFETCH_DELAY_MS = 180
/** Must match HistoryRow's h-[30px] and the fixed rows below. */
const ROW_HEIGHT = 30
const DETAIL_HEIGHT = 50
const SECTION_HEIGHT = 30
const STATUS_HEIGHT = 48
const MORE_HEIGHT = 36
const ROW_GAP = 1
/** Below this count the full list stays mounted for simple semantics. */
const HISTORY_WINDOW_MIN = 80
const HISTORY_OVERSCAN = 16
const ABSOLUTE_DATE = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short' })

function formatDate(value: number) {
  const date = new Date(value)
  return Number.isFinite(date.getTime()) ? ABSOLUTE_DATE.format(date) : ''
}

type MenuState = { item: AgentChatSummary; x: number; y: number; anchor: HTMLElement | null }

type HistoryRowProps = {
  item: AgentChatSummary
  detailed: boolean
  now: number
  deleting: boolean
  restoreLocked: boolean
  resuming: boolean
  menuOpen: boolean
  onOpen: (item: AgentChatSummary) => void
  onMenu: (item: AgentChatSummary, x: number, y: number, anchor: HTMLElement | null) => void
  onPrefetch: (item: AgentChatSummary) => void
  onPrefetchCancel: () => void
}

const HistoryRow = memo(function HistoryRow({
  item, detailed, now, deleting, restoreLocked, resuming, menuOpen, onOpen, onMenu, onPrefetch, onPrefetchCancel,
}: HistoryRowProps) {
  const t = useT()
  const title = item.title || t('agent.newChat')
  const locked = restoreLocked || deleting
  const openMenuAt = (target: HTMLElement) => {
    const rect = target.getBoundingClientRect()
    onMenu(item, rect.left, rect.bottom + 2, target)
  }
  return (
    <div
      data-history-chat-id={item.id}
      className={`group relative flex ${detailed ? 'h-[50px]' : 'h-[30px]'} items-center rounded-[var(--r-control)] transition-colors ${
        menuOpen ? 'bg-row-selected' : 'hover:bg-hover'
      }`}
    >
      <button
        type="button"
        disabled={locked}
        aria-label={t('agent.history.open', { title })}
        title={item.hit ? title + '\n' + item.hit.excerpt : title}
        aria-describedby={detailed ? 'agent-detail-' + item.id : undefined}
        className="flex h-full w-full min-w-0 items-center gap-2 px-2 text-left focus-visible:-outline-offset-2 disabled:opacity-40"
        onPointerEnter={() => onPrefetch(item)}
        onPointerLeave={onPrefetchCancel}
        onFocus={() => onPrefetch(item)}
        onBlur={onPrefetchCancel}
        onClick={event => {
          // A double click must not restore the same transcript twice; its second click is detail 2.
          if (event.detail <= 1) onOpen(item)
        }}
        onContextMenu={event => {
          event.preventDefault()
          onMenu(item, event.clientX, event.clientY, event.currentTarget)
        }}
        onKeyDown={event => {
          if (event.key !== 'ContextMenu' && !(event.shiftKey && event.key === 'F10')) return
          event.preventDefault()
          event.stopPropagation()
          openMenuAt(event.currentTarget)
        }}
      >
        <AgentProviderIcon provider={item.provider} size={16} className="shrink-0 text-accent" />
        <span className="min-w-0 flex-1">
          <span className="block truncate text-[13px] font-medium text-fg">{title}</span>
          {detailed && <span id={'agent-detail-' + item.id} className="mt-0.5 flex min-w-0 items-center gap-1.5 text-2xs text-muted">
            {item.task && <span className={'shrink-0 font-medium ' + stages[item.task.stage].color}>
              {t(stages[item.task.stage].label)}
            </span>}
            {item.task && (item.task.totalFiles ?? item.task.files) > 0 &&
              <span className="shrink-0">{t(item.task.truncated ? 'agent.changes.truncated' : 'agent.tasks.files',
                { count: item.task.totalFiles ?? item.task.files })}</span>}
            {item.task?.durationMs != null && <span className="shrink-0 tabular-nums">
              {formatAgentDuration(item.task.durationMs / 1000)}
            </span>}
            <span className="truncate">{item.hit?.excerpt || item.model || item.provider}</span>
          </span>}
        </span>
        <span className="relative flex h-full w-[54px] shrink-0 items-center justify-end gap-1">
          {item.pinned ? (
            <span title={t('agent.history.pinned')} className="flex shrink-0 items-center text-muted">
              <Icon name="pin" size={12} />
            </span>
          ) : null}
          {resuming ? (
            <Icon name="spinner" className="shrink-0 animate-spin text-muted" />
          ) : (
            <span
              title={formatDate(item.updatedAt)}
              className={`text-2xs tabular-nums text-muted transition-opacity ${
                menuOpen ? 'opacity-0' : 'group-hover:opacity-0 group-focus-within:opacity-0'
              }`}
            >
              {compactAge(item.updatedAt, now)}
            </span>
          )}
        </span>
      </button>
      {!resuming && !restoreLocked ? (
        <button
          type="button"
          disabled={deleting}
          aria-label={t('agent.history.actions', { title })}
          aria-haspopup="menu"
          aria-expanded={menuOpen}
          title={t('agent.history.actions', { title })}
          className={`absolute right-1 top-1/2 z-10 flex h-6 w-6 -translate-y-1/2 items-center justify-center rounded-[var(--r-control)] text-muted transition-opacity hover:bg-hover hover:text-fg focus-visible:opacity-100 disabled:cursor-not-allowed disabled:opacity-40 ${
            menuOpen ? 'opacity-100' : 'opacity-0 group-hover:opacity-100 group-focus-within:opacity-100'
          }`}
          onClick={event => {
            event.stopPropagation()
            openMenuAt(event.currentTarget)
          }}
        >
          <Icon name="more" />
        </button>
      ) : null}
    </div>
  )
})

type HistoryDisplayRow =
  | { kind: 'heading'; group: AgentHistoryGroup; count: number }
  | { kind: 'chat'; group: AgentHistoryGroup; item: AgentChatSummary }
  | { kind: 'loading'; group: AgentHistoryGroup }
  | { kind: 'empty'; group: AgentHistoryGroup }
  | { kind: 'retry'; group: AgentHistoryGroup }
  | { kind: 'more'; group: AgentHistoryGroup }

function historyDisplayHeight(row: HistoryDisplayRow, detailed: boolean) {
  if (row.kind === 'heading') return SECTION_HEIGHT
  if (row.kind === 'chat') return detailed ? DETAIL_HEIGHT : ROW_HEIGHT
  if (row.kind === 'more') return MORE_HEIGHT
  return STATUS_HEIGHT
}

function HistoryList({ root }: { root: string }) {
  const t = useT()
  const history = useAgent(state => state.historyByRoot[root])
  const runningIds = useAgent(state => {
    const ids = Object.keys(state.running)
    for (const [id, chat] of Object.entries(state.chats)) {
      if (chat.status === 'running' && !(id in state.running)) ids.push(id)
    }
    return ids.join('\n')
  })
  const deletingIds = useAgent(state => Object.keys(state.deletingChats).join('\n'))
  const archivingIds = useAgent(state => Object.keys(state.archivingChats).join('\n'))
  const resuming = useAgent(state => state.resumingChatId)
  const forking = useAgent(state => state.forkingChatId)
  const providers = useAgent(state => state.providers)
  const searchFocus = useUi(state => state.historySearchFocus)
  const [search, setSearch] = useState('')
  const [body, setBody] = useState(false)
  const showTasks = useUi(state => state.historyTasks)
  const [task, setTask] = useState<AgentHistoryFilter['task']>(showTasks ? 'all' : undefined)
  // React only to state transitions, not streaming text deltas.
  const taskRevision = useAgent(state => !task ? '' : Object.values(state.chats).flatMap(chat => {
    if (chat.root !== root) return []
    const last = chat.messages.at(-1)
    const pending = hasPendingApproval(chat)
    const review = chat.status === 'running' ? '' : reviewKey(chat.messages)
    return [[chat.id, chat.status, pending, last?.id, last?.completion, review].join('/')]
  }).join('\n'))
  const [composing, setComposing] = useState(false)
  const now = useAgentTaskClock(true, 30_000)
  const [menu, setMenu] = useState<MenuState | null>(null)
  const searchRef = useRef<HTMLInputElement>(null)
  const listRef = useRef<HTMLDivElement>(null)
  const confirmPending = useRef(false)
  const prefetchTimer = useRef<ReturnType<typeof setTimeout> | null>(null)
  const prefetchTarget = useRef<string | null>(null)
  const query = search.trim()
  const options = useMemo(() => body || task
    ? { query, filter: { ...(body ? { body } : {}), ...(task ? { task } : {}) } }
    : { query }, [body, query, task])
  const lastRequest = useRef<typeof options | null>(null)
  const detailed = !!task || (body && !!query)
  const busyChatId = resuming ?? forking
  const runningSet = useMemo(() => new Set(runningIds ? runningIds.split('\n') : []), [runningIds])
  const deletingSet = useMemo(() => new Set(deletingIds ? deletingIds.split('\n') : []), [deletingIds])
  const archivingSet = useMemo(() => new Set(archivingIds ? archivingIds.split('\n') : []), [archivingIds])
  const displayRows = useMemo(() => {
    const rows: HistoryDisplayRow[] = []
    for (const group of ['pending', 'archived'] as const) {
      const section = history?.[group]
      rows.push({ kind: 'heading', group, count: section?.total ?? 0 })
      if (!section || (section.loading && section.chats.length === 0)) {
        rows.push({ kind: 'loading', group })
      } else if (section.error && section.chats.length === 0) {
        rows.push({ kind: 'retry', group })
      } else if (section.loaded && section.chats.length === 0) {
        rows.push({ kind: 'empty', group })
      } else {
        for (const item of section.chats) rows.push({ kind: 'chat', group, item })
      }
      if (section && section.nextOffset !== null) rows.push({ kind: 'more', group })
    }
    return rows
  }, [history])
  const rowOffsets = useMemo(() => variableRowOffsets(displayRows,
    row => historyDisplayHeight(row, detailed) + ROW_GAP), [displayRows, detailed])
  const { viewport, setTop } = useRafViewport(listRef, [displayRows.length, detailed])
  const windowed = displayRows.length > HISTORY_WINDOW_MIN
  const { start, end } = windowed
    ? sliceForViewport(rowOffsets, viewport.top, viewport.height, HISTORY_OVERSCAN)
    : { start: 0, end: displayRows.length }
  const totalHeight = Math.max(0, (rowOffsets[displayRows.length] ?? 0) - ROW_GAP)

  useEffect(() => {
    searchRef.current?.focus()
    searchRef.current?.select()
  }, [searchFocus])

  useEffect(() => {
    setMenu(null)
    setTop(0)
    listRef.current?.scrollTo?.({ top: 0 })
  }, [options, setTop])

  useEffect(() => {
    if (composing) return
    // loadHistory flushes dirty transcripts before scanning. Batch rapid review toggles into one read.
    const defer = !!query || (!!task && lastRequest.current === options)
    lastRequest.current = options
    const load = () => { void useAgent.getState().loadHistory(root, options) }
    const timer = defer ? setTimeout(load, SEARCH_DELAY_MS) : null
    if (!defer) load()
    return () => {
      if (timer !== null) clearTimeout(timer)
    }
  }, [root, query, composing, options, task, taskRevision])

  useEffect(() => () => {
    if (prefetchTimer.current !== null) clearTimeout(prefetchTimer.current)
    prefetchTimer.current = null
    prefetchTarget.current = null
  }, [])

  const cancelPrefetch = useCallback(() => {
    if (prefetchTimer.current !== null) clearTimeout(prefetchTimer.current)
    prefetchTimer.current = null
    prefetchTarget.current = null
  }, [])

  const schedulePrefetch = useCallback((item: AgentChatSummary) => {
    if (prefetchTimer.current !== null) clearTimeout(prefetchTimer.current)
    prefetchTarget.current = item.id
    prefetchTimer.current = setTimeout(() => {
      prefetchTimer.current = null
      if (prefetchTarget.current !== item.id) return
      prefetchTarget.current = null
      void useAgent.getState().preloadChat(item.id, root)
    }, PREFETCH_DELAY_MS)
  }, [root])

  const openChat = useCallback(async (item: AgentChatSummary) => {
    const chat = useAgent.getState().chats[item.id]
    const approval = item.task?.stage === 'waiting' && chat && hasPendingApproval(chat)
    const target = item.hit?.messageId ?? (approval ? chat.messages.at(-1)?.id : item.task?.messageId)
    const { resumeChat } = useAgent.getState()
    const restored = !target ? await resumeChat(item.id, root)
      : !item.hit && item.task?.stage === 'review' ? await resumeChat(item.id, root, target, 'review')
      : await resumeChat(item.id, root, target)
    if (!restored && searchRef.current?.isConnected && useUi.getState().historyOpen) {
      useUi.getState().toast(t('agent.missingChat'), 'error')
    }
  }, [root, t])

  const openMenu = useCallback((item: AgentChatSummary, x: number, y: number, anchor: HTMLElement | null) => {
    setMenu({ item, x, y, anchor })
  }, [])

  const rename = useCallback(async (item: AgentChatSummary) => {
    const next = await useUi.getState().askText({
      title: t('common.rename'),
      value: item.title,
      confirmText: t('common.rename'),
    })
    if (next !== null) await useAgent.getState().renameChat(item.id, root, next)
  }, [root, t])

  const togglePinned = useCallback(async (item: AgentChatSummary) => {
    const pinned = item.pinned !== true
    if (await useAgent.getState().setChatPinned(item.id, root, pinned) && pinned) {
      setTop(0)
      listRef.current?.scrollTo?.({ top: 0 })
    }
  }, [root, setTop])

  const toggleArchived = useCallback(async (item: AgentChatSummary) => {
    await useAgent.getState().setChatArchived(item.id, root, item.archived !== true)
  }, [root])

  const fork = useCallback(async (item: AgentChatSummary) => {
    if (await useAgent.getState().forkChat(item.id, root) && useUi.getState().historyOpen) {
      useUi.getState().closeHistory()
    }
  }, [root])

  const remove = useCallback(async (item: AgentChatSummary) => {
    if (confirmPending.current) return
    confirmPending.current = true
    const title = item.title || t('agent.newChat')
    try {
      const confirmed = await useUi.getState().confirm({
        title: t('agent.history.deleteTitle'),
        message: t('agent.history.deleteMessage', { title }),
        confirmText: t('agent.history.deleteTitle'), danger: true, confirmOnEnter: true,
      })
      if (confirmed) await useAgent.getState().deleteChat(item.id, root)
    } finally {
      confirmPending.current = false
      searchRef.current?.focus()
    }
  }, [root, t])

  const loading = !history || history.pending.loading || history.archived.loading
  const loadingMore = !!history && (history.pending.loadingMore || history.archived.loadingMore)
  const menuItem = menu
    ? history?.pending.chats.find(item => item.id === menu.item.id) ??
      history?.archived.chats.find(item => item.id === menu.item.id) ?? menu.item
    : null
  const menuRunning = menuItem ? runningSet.has(menuItem.id) : false
  const menuLocked = !menuItem || menuRunning || deletingSet.has(menuItem.id) || archivingSet.has(menuItem.id) || !!busyChatId
  const provider = menuItem ? providers?.find(item => item.id === menuItem.provider) : null
  const forkSupported = !!menuItem && ['claude', 'codex'].includes(menuItem.provider) &&
    (providers === null || provider?.supportsFork === true)
  const menuItems: MenuItem[] = menuItem ? [
    { label: t('common.rename'), icon: 'edit', disabled: menuLocked, onClick: () => void rename(menuItem) },
    {
      label: menuItem.pinned ? t('agent.history.unpin') : t('agent.history.pin'),
      icon: 'pin', disabled: menuLocked, onClick: () => void togglePinned(menuItem),
    },
    {
      label: menuItem.archived ? t('agent.history.unarchive') : t('agent.history.archive'),
      icon: menuItem.archived ? 'unarchive' : 'archive',
      disabled: menuLocked,
      onClick: () => void toggleArchived(menuItem),
    },
    {
      label: t('agent.history.fork'),
      icon: 'git-branch',
      disabled: menuLocked || !forkSupported,
      description: forkSupported ? undefined : t('agent.local.forkUnsupported'),
      onClick: () => void fork(menuItem),
    },
    { type: 'separator' },
    {
      label: t('agent.history.deleteTitle'), icon: 'trash', danger: true, disabled: menuLocked,
      description: menuRunning ? t('agent.history.deleteRunning') : undefined,
      onClick: () => void remove(menuItem),
    },
  ] : []

  return (
    <>
      <div className="mt-3 flex shrink-0 items-center justify-between gap-1">
        <Picker label={t('agent.tasks.filter')} tip={t('agent.tasks.filter')} hideLabel value={task ?? 'history'}
          icon={<Icon name="filter" size={13} />}
          options={[
            { id: 'history', label: t('agent.tasks.history') },
            { id: 'all', label: t('agent.tasks.all') },
            ...Object.entries(stages).map(([id, stage]) => ({ id, label: t(stage.label) })),
          ]}
          onPick={id => {
            useAgent.getState().clearHistory()
            setTask(id === 'history' ? undefined : id as AgentHistoryFilter['task'])
          }} />
        <button type="button" aria-pressed={body} onClick={() => {
          useAgent.getState().clearHistory()
          setBody(value => !value)
          searchRef.current?.focus()
        }} className="shrink-0 cursor-pointer rounded px-2 py-1 text-xs text-muted hover:bg-hover aria-pressed:bg-accent/15 aria-pressed:text-accent">
          {t('agent.history.body')}
        </button>
      </div>
      <div className="relative mt-2 shrink-0">
        <Icon name="search" size={16} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-muted" />
        <input
          ref={searchRef}
          type="search"
          value={search}
          aria-label={t(body ? 'agent.history.bodyPlaceholder' : 'agent.history.search')}
          placeholder={t(body ? 'agent.history.bodyPlaceholder' : 'agent.history.search')}
          onChange={event => {
            const value = event.target.value
            if (value.trim() !== query) useAgent.getState().clearHistory()
            setSearch(value)
          }}
          onCompositionStart={() => {
            useAgent.getState().clearHistory()
            setComposing(true)
          }}
          onCompositionEnd={event => {
            setSearch(event.currentTarget.value)
            setComposing(false)
          }}
          className="ui-field h-10 bg-panel pl-9 pr-3"
        />
      </div>

      <div
        ref={listRef}
        data-history-list
        className="mt-3 -mr-2 min-h-0 flex-1 overflow-y-auto pr-2"
        aria-busy={loading || loadingMore}
        onScroll={() => { if (menu) setMenu(null) }}
      >
        <div data-history-virtual-total={windowed ? '' : undefined} className="relative" style={{ height: totalHeight }}>
          <ul className="relative m-0 list-none p-0" style={{ height: totalHeight }}>
            {displayRows.slice(start, end).map((row, localIndex) => {
              const index = start + localIndex
              const key = row.kind === 'chat' ? `chat:${row.item.id}` : `${row.kind}:${row.group}`
              return (
                <li key={key} className="absolute inset-x-0" style={{ top: rowOffsets[index], height: historyDisplayHeight(row, detailed) }}>
                  {row.kind === 'heading' ? (
                    <div className="flex h-full items-center justify-between px-2 text-2xs font-semibold uppercase tracking-wide text-muted">
                      <h2>{t(row.group === 'pending' ? 'agent.history.pendingReview' : 'agent.history.archived')}</h2>
                      <span className="tabular-nums">{row.count}</span>
                    </div>
                  ) : row.kind === 'loading' ? (
                    <div role="status" className="flex h-full items-center justify-center gap-2 text-sm text-muted">
                      <Icon name="spinner" size={16} className="animate-spin" />{t('agent.history.loading')}
                    </div>
                  ) : row.kind === 'retry' ? (
                    <div role="alert" className="flex h-full items-center justify-center">
                      <button type="button" onClick={() => void useAgent.getState().loadHistory(root, { ...options, refresh: [row.group] })}
                        className="text-sm text-accent hover:underline">
                        {t('agent.history.retry')}
                      </button>
                    </div>
                  ) : row.kind === 'empty' ? (
                    <p role="status" className="flex h-full items-center justify-center text-sm text-muted">
                      {t(query || task ? 'agent.history.noResults' : row.group === 'pending' ? 'agent.history.pendingEmpty' : 'agent.history.archivedEmpty')}
                    </p>
                  ) : row.kind === 'more' ? (
                    <div className="flex h-full items-center justify-center" aria-live="polite">
                      <button
                        type="button"
                        disabled={history?.[row.group].loadingMore || !!busyChatId}
                        onClick={() => void useAgent.getState().loadHistory(root, {
                          ...options, append: true, group: row.group,
                        })}
                        className="flex items-center gap-2 rounded-[var(--r-control)] px-3 py-1.5 text-xs text-muted hover:bg-hover hover:text-fg disabled:cursor-wait disabled:opacity-40"
                      >
                        {history?.[row.group].loadingMore ? <Icon name="spinner" size={12} className="animate-spin" /> : null}
                        {t(history?.[row.group].loadingMore ? 'agent.history.loading' : 'common.loadMore')}
                      </button>
                    </div>
                  ) : (
                    <HistoryRow
                      item={row.item}
                      detailed={detailed}
                      now={now}
                      deleting={deletingSet.has(row.item.id)}
                      restoreLocked={!!busyChatId}
                      resuming={busyChatId === row.item.id}
                      menuOpen={menu?.item.id === row.item.id}
                      onOpen={openChat}
                      onMenu={openMenu}
                      onPrefetch={schedulePrefetch}
                      onPrefetchCancel={cancelPrefetch}
                    />
                  )}
                </li>
              )
            })}
          </ul>
        </div>
      </div>

      {menu && menuItem ? (
        <ContextMenu
          x={menu.x}
          y={menu.y}
          items={menuItems}
          anchor={menu.anchor}
          onClose={() => setMenu(null)}
        />
      ) : null}
    </>
  )
}

export function AgentHistoryPage() {
  const t = useT()
  const root = useWorkspace(state => state.roots.find(root => root.id === state.activeRootId) ?? state.roots[0])
  const history = useAgent(state => root ? state.historyByRoot[root.id] : undefined)
  const deletingAll = useAgent(state => state.deletingAllChats)
  const deletingAny = useAgent(state => Object.keys(state.deletingChats).length > 0)
  const archivingAny = useAgent(state => Object.keys(state.archivingChats).length > 0)
  const busyChatId = useAgent(state => state.resumingChatId ?? state.forkingChatId)
  const [headerMenu, setHeaderMenu] = useState<{ x: number; y: number; anchor: HTMLElement } | null>(null)
  const opener = useRef<HTMLElement | null>(null)
  const clearPending = useRef(false)
  useLayoutEffect(() => {
    const active = document.activeElement
    if (active instanceof HTMLElement && !active.closest('[data-history-drawer]')) opener.current = active
    return () => {
      const target = opener.current
      opener.current = null
      if (target?.isConnected) target.focus()
    }
  }, [])
  const historyEpoch = useUi(state => state.historyEpoch)
  const historyKey = useRef({ id: root?.id, lifetime: root?.lifetime, revision: 0 })
  if (historyKey.current.id !== root?.id || historyKey.current.lifetime !== root?.lifetime) {
    // Symbols with the same description still represent distinct workspace lifetimes.
    historyKey.current = { id: root?.id, lifetime: root?.lifetime, revision: historyKey.current.revision + 1 }
  }
  const onKeyDown = (event: ReactKeyboardEvent<HTMLElement>) => {
    if (event.key !== 'Escape' || event.repeat || event.nativeEvent.isComposing || event.defaultPrevented) return
    event.preventDefault()
    event.stopPropagation()
    useUi.getState().closeHistory()
  }
  const removeAll = useCallback(async () => {
    if (clearPending.current || !root) return
    clearPending.current = true
    try {
      const confirmed = await useUi.getState().confirm({
        title: t('agent.history.deleteAllTitle'),
        message: t('agent.history.deleteAllMessage'),
        confirmText: t('agent.history.deleteAllTitle'), danger: true, confirmOnEnter: true,
      })
      if (confirmed) await useAgent.getState().deleteAllChats(root.id)
    } finally {
      clearPending.current = false
      useUi.getState().focusHistorySearch()
    }
  }, [root, t])
  const headerMenuItems: MenuItem[] = [{
    label: t('agent.history.deleteAll'), icon: 'trash', danger: true,
    disabled: !root || history?.pending.loaded !== true || history?.pending.loading === true ||
      deletingAll || deletingAny || archivingAny || !!busyChatId || (history?.pendingTotal ?? 0) === 0,
    onClick: () => void removeAll(),
  }]
  return (
    <aside
      data-history-drawer
      aria-label={t('agent.history.title')}
      onKeyDown={onKeyDown}
      className="tide-history-panel flex min-h-0 min-w-0 flex-1 flex-col bg-bg"
    >
      <WindowCaptionRow
        owner="history"
        className="tide-history-header tide-chrome shrink-0 bg-bg"
        contentClassName="justify-between gap-2 px-3"
        onMouseDown={startWindowDragFromBlank}
      >
        <div className="min-w-0">
          <h1 className="truncate text-base font-semibold text-fg">{t('agent.history.title')}</h1>
        </div>
        <div className="flex shrink-0 items-center gap-1">
          <button
            type="button"
            aria-label={t('agent.history.moreActions')}
            aria-haspopup="menu"
            aria-expanded={!!headerMenu}
            data-tip={t('agent.history.moreActions')}
            disabled={!root}
            onClick={event => {
              const rect = event.currentTarget.getBoundingClientRect()
              setHeaderMenu(menu => menu ? null : { x: rect.left, y: rect.bottom + 4, anchor: event.currentTarget })
            }}
            className="flex h-7 w-7 shrink-0 items-center justify-center rounded-[var(--r-control)] text-muted transition-colors duration-fast hover:bg-hover hover:text-fg disabled:cursor-not-allowed disabled:opacity-40"
          >
            <Icon name="more" />
          </button>
          <button
            type="button"
            aria-label={t('agent.history.close')}
            data-tip={t('agent.history.close')}
            onClick={() => useUi.getState().closeHistory()}
            className="flex h-7 w-7 shrink-0 items-center justify-center rounded-[var(--r-control)] text-muted transition-colors duration-fast hover:bg-hover hover:text-fg"
          >
            <Icon name="close" />
          </button>
        </div>
      </WindowCaptionRow>
      <div className="flex min-h-0 flex-1 flex-col px-3 pt-2">
        {root ? <HistoryList key={historyEpoch + '-' + historyKey.current.revision} root={root.id} /> : (
          <p role="status" className="py-16 text-center text-sm text-muted">{t('agent.history.noProject')}</p>
        )}
      </div>
      {headerMenu ? (
        <ContextMenu
          x={headerMenu.x}
          y={headerMenu.y}
          items={headerMenuItems}
          anchor={headerMenu.anchor}
          minWidth={180}
          onClose={() => setHeaderMenu(null)}
        />
      ) : null}
    </aside>
  )
}
