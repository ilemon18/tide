import { registerCommandHandlers } from '../lib/commandRuntime'
import { matchesShortcut, useShortcutTip } from '../lib/useShortcut'
import { type ComponentProps, lazy, memo, Suspense, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { listen } from '@tauri-apps/api/event'
import { api } from '../lib/ipc'
import { ContextMenu } from './ContextMenu'
import { useProjectDefaultsItem } from './AgentProjectDefaults'
import { latestChangeMessage } from '../lib/agentTurnChanges'
import { type AgentMessage, chatTabId, findPendingPlanAction, findPendingQuestion, useAgent } from '../store/agent'
import { useTabs } from '../store/tabs'
import { useUi } from '../store/ui'
import { useWorkspace } from '../store/workspace'
import type { AgentDraft } from '../lib/agentCommand'
import { useSettings } from '../store/settings'
import { useT } from '../i18n'
import { attachBrowserPage, attachDroppedFile, openSettings } from '../lib/actions'
import { hasAgentDraftContent } from '../lib/agentPaste'
import { interruptedTurn } from '../lib/agentRecovery'
import { AgentQueue } from './AgentQueue'
import { AgentComposer } from './AgentComposer'
import { AgentProviderIcon } from './AgentProviderIcon'
import { AssistantMessage, UserMessage } from './AgentMessage'
import { AgentSpinner } from './AgentSpinner'
import { Button } from './Button'
import { Icon } from './Icon'
import { ModelPicker } from './AgentPickers'
import { AgentContextUsage } from './AgentContextUsage'
import { agentContextPercent } from '../lib/agentUsage'
import { isContextFull } from '../lib/agentContextLimit'

const AgentChatSearch = lazy(() => import('./AgentChatSearch'))
const AgentTaskSummaryDialog = lazy(() => import('./AgentTaskSummaryDialog'))
const isTerminalFocused = () => Boolean(document.activeElement?.closest('.xterm, .xterm-helper-textarea'))

/** Subpixel scroll offsets must not leave the jump control visible at the end. */
const END_EPSILON = 2
/** Keep re-measuring the end through late Markdown, image and font layout without looping forever. */
const SETTLE_BUDGET_MS = 1000
/** Ignore upward layout scrolls that arrive just after a render has moved the end. */
const LAYOUT_SETTLE_MS = 200
/** A gap this wide means the reader has clearly left the end. */
const NEAR_BOTTOM = 40
/** Scroll deltas below this are layout noise, not a reading gesture. */
const SCROLL_INTENT_DELTA = 2
/** Right-edge gutter that can host a native scrollbar drag. */
const SCROLLBAR_GUTTER = 12

function endGap(el: HTMLElement, top: number) {
  return el.scrollHeight - top - el.clientHeight
}

/** A chat tab: transcript, per-chat options and the composer. */
export function AgentChat({ chatId, visible = true }: { chatId: string; visible?: boolean }) {
  const t = useT()
  const chat = useAgent((s) => s.chats[chatId])
  // A measured full window is enough to offer the way out; waiting for the failure means the user has
  // to interpret an error first.
  const contextFull = chat?.contextExhausted === true || isContextFull(chat?.currentContext)
  const page = useAgent(s => s.pages[chatId])
  const pageLoading = useAgent(s => s.pageLoading[chatId])
  const loading = useAgent((s) => s.loadingChats[chatId])
  const historyTarget = useAgent(s => s.historyTarget?.chatId === chatId ? s.historyTarget : null)
  const focusRequest = useAgent(s => s.focusRequests[chatId] ?? 0)
  const localPicker = useAgent(s => s.localPicker?.chatId === chatId ? s.localPicker : null)
  const replyQuote = useAgent(s => s.chatDrafts[chatId]?.quote)
  const queued = useAgent((s) => s.queues[chatId])
  const queuePaused = useAgent(s => !!s.pausedQueues[chatId])
  const writeDecision = useAgent(s => s.writeDecisions[chatId])
  const interjecting = useAgent(s => s.interjecting[chatId])
  const providers = useAgent((s) => s.providers)
  const historyEnabled = useSettings((s) => s.agentHistoryEnabled)
  const enabled = useSettings((s) => s.agentEnabled)
  const browserEnabled = useSettings((s) => s.browserEnabled)
  const [browserOpen, setBrowserOpen] = useState(false)
  const [dismissedTurn, setDismissedTurn] = useState<string>()
  const [highlightId, setHighlightId] = useState<string | null>(null)
  const highlightTimer = useRef<number | null>(null)
  useEffect(() => {
    if (!browserEnabled) {
      setBrowserOpen(false)
      return
    }
    let disposed = false
    const sync = () => {
      void api.browserState().then((state) => { if (!disposed) setBrowserOpen(state.open) }).catch(() => {})
    }
    sync()
    // The window can be closed or opened from the command palette, so follow its lifecycle events.
    const unlisten = Promise.all([
      listen('browser:opened', sync),
      listen('browser:changed', sync),
      listen('browser:closed', sync),
    ]).then((fns) => () => fns.forEach((fn) => fn()))
    return () => {
      disposed = true
      void unlisten.then((off) => off())
    }
  }, [browserEnabled])
  const active = useTabs((s) => s.activeId === chatTabId(chatId))
  const focused = active && visible
  useEffect(() => {
    if (focused) useAgent.getState().markChatFocused(chatId)
  }, [focused, chatId])

  const [nodes] = useState(() => new Map<string, HTMLDivElement>())
  const [notice, setNotice] = useState<'agent.newContent' | 'agent.replyComplete'>()
  const scrollRef = useRef<HTMLDivElement>(null)
  const popupBoundaryRef = useRef<HTMLDivElement>(null)
  const [atBottom, setAtBottom] = useState(true)
  // Follow intent survives content growth; layout-generated scroll events must not disable it. The ref
  // drives observers and frames; the state mirror controls native scroll anchoring while pinned.
  const following = useRef(true)
  const [followingUi, setFollowingUi] = useState(true)
  const lastScrollTop = useRef(0)
  const touchY = useRef<number | null>(null)
  const scrollFrame = useRef<number | null>(null)
  const anchorFrame = useRef<number | null>(null)
  const settleDeadline = useRef(0)
  // Our own end writes can emit scroll events; remember the written offset so they never read as
  // reading intent or as a return to the end.
  const autoScrollTop = useRef<number | null>(null)
  const lastScrollHeight = useRef(0)
  // Completion folds and WebKit scroll anchoring can move the viewport upward without input.
  // Ignore upward scrolls for a short layout window so they cannot pause following.
  const layoutSettling = useRef(false)
  const layoutSettleTimer = useRef<number | null>(null)
  const displayedChat = useRef(chatId)
  const completionState = useRef({ chatId, status: chat?.status, items: chat?.messages.at(-1)?.items })
  const anchor = useRef<{ id: string; offset: number; scrollTop: number } | null>(null)
  const setFollowingIntent = useCallback((value: boolean) => {
    if (value) setNotice(undefined)
    following.current = value
  }, [])
  const markLayoutSettling = useCallback(() => {
    layoutSettling.current = true
    if (layoutSettleTimer.current !== null) window.clearTimeout(layoutSettleTimer.current)
    layoutSettleTimer.current = window.setTimeout(() => {
      layoutSettleTimer.current = null
      layoutSettling.current = false
    }, LAYOUT_SETTLE_MS)
  }, [])
  const scrollToEnd = useCallback((settling = false) => {
    const el = scrollRef.current
    if (!el || !following.current) return true
    const height = el.scrollHeight
    lastScrollHeight.current = height
    // A deferred layout notification often arrives after the synchronous follow already landed.
    if (settling && height - el.scrollTop - el.clientHeight <= END_EPSILON) {
      lastScrollTop.current = el.scrollTop
      setAtBottom(true)
      return true
    }
    el.scrollTop = height
    const top = el.scrollTop
    autoScrollTop.current = top
    lastScrollTop.current = top
    const landed = endGap(el, top) <= END_EPSILON
    setAtBottom(landed)
    return landed
  }, [])
  const settleToEnd = useCallback(() => {
    settleDeadline.current = performance.now() + SETTLE_BUDGET_MS
    if (scrollFrame.current !== null) return
    const step = () => {
      scrollFrame.current = null
      if (!scrollToEnd(true) && performance.now() < settleDeadline.current) {
        scrollFrame.current = requestAnimationFrame(step)
      }
    }
    scrollFrame.current = requestAnimationFrame(step)
  }, [scrollToEnd])
  const captureAnchor = useCallback(() => {
    const el = scrollRef.current
    if (!el) return
    const top = el.getBoundingClientRect().top
    const messages = useAgent.getState().chats[displayedChat.current]?.messages ?? []
    // Rows are laid out in transcript order, including collapsed activities.
    let low = 0
    let high = messages.length
    while (low < high) {
      const mid = (low + high) >>> 1
      const node = nodes.get(messages[mid].id)
      if (!node) return
      if (node.getBoundingClientRect().bottom > top) high = mid
      else low = mid + 1
    }
    const row = low < messages.length ? nodes.get(messages[low].id) : undefined
    anchor.current = row ? { id: row.dataset.agentMessage!, scrollTop: el.scrollTop, offset: row.getBoundingClientRect().top - top } : null
  }, [nodes])
  /** Coalesce scroll-driven anchor reads; a drag can emit several scroll events in one frame. */
  const scheduleAnchorCapture = useCallback(() => {
    if (anchorFrame.current !== null) return
    anchorFrame.current = requestAnimationFrame(() => {
      anchorFrame.current = null
      captureAnchor()
    })
  }, [captureAnchor])
  const cancelAnchorCapture = useCallback(() => {
    if (anchorFrame.current !== null) cancelAnimationFrame(anchorFrame.current)
    anchorFrame.current = null
  }, [])
  const resumeFollowing = useCallback(() => {
    cancelAnchorCapture()
    setFollowingIntent(true)
    setFollowingUi(true)
    anchor.current = null
    setAtBottom(true)
    markLayoutSettling()
    scrollToEnd()
    settleToEnd()
  }, [cancelAnchorCapture, markLayoutSettling, scrollToEnd, setFollowingIntent, settleToEnd])
  const followQueue = useCallback(() => {
    if (displayedChat.current === chatId) resumeFollowing()
  }, [chatId, resumeFollowing])
  const jumpToLatest = useCallback(async () => {
    resumeFollowing()
    if (useAgent.getState().pages[chatId]?.hasLater) await useAgent.getState().loadPage(chatId, 'latest')
    if (displayedChat.current === chatId) {
      markLayoutSettling()
      scrollToEnd()
      settleToEnd()
    }
  }, [chatId, markLayoutSettling, resumeFollowing, settleToEnd, scrollToEnd])
  // A gesture pauses follow immediately; the anchor is captured before the next content update can
  // move the viewport. Anchoring switches back on once the scroll itself leaves the end.
  const pauseFollowing = useCallback(() => {
    setFollowingIntent(false)
    layoutSettling.current = false
    captureAnchor()
  }, [captureAnchor, setFollowingIntent])
  const pauseFollowingFromScroll = useCallback(() => {
    setFollowingIntent(false)
    scheduleAnchorCapture()
  }, [scheduleAnchorCapture, setFollowingIntent])
  useLayoutEffect(() => {
    if (!visible) return
    const el = scrollRef.current
    const saved = anchor.current
    if (!el || !saved || following.current) return
    if (anchorFrame.current !== null && saved.scrollTop !== el.scrollTop) return
    const row = nodes.get(saved.id)
    if (!row) return captureAnchor()
    const rect = row.getBoundingClientRect()
    const delta = rect.top - el.getBoundingClientRect().top - saved.offset
    if (Math.abs(delta) > END_EPSILON) {
      el.scrollTop += delta
      lastScrollTop.current = el.scrollTop
      scheduleAnchorCapture()
    } else if (rect.height + saved.offset <= 0) captureAnchor()
  }, [chat?.messages, chat?.status, atBottom, visible, captureAnchor, nodes, scheduleAnchorCapture])
  const navigate = (direction: 'earlier' | 'later' | 'pending') => {
    pauseFollowing()
    void useAgent.getState().loadPage(chatId, direction)
  }
  const jumpToMessage = useCallback((messageId: string, behavior: ScrollBehavior = 'smooth') => {
    const el = scrollRef.current
    if (!el) return
    const row = nodes.get(messageId)
    if (!row) return
    row.scrollIntoView?.({ block: 'center', behavior })
    setHighlightId(messageId)
    if (highlightTimer.current !== null) window.clearTimeout(highlightTimer.current)
    highlightTimer.current = window.setTimeout(() => setHighlightId(null), 1200)
  }, [nodes])

  const running = chat?.status === 'running'
  const [more, setMore] = useState<{ chatId: string; anchor: HTMLButtonElement; x: number; y: number } | null>(null)
  const moreOpen = visible && more?.chatId === chatId
  useEffect(() => {
    if (!moreOpen) setMore(null)
  }, [moreOpen])
  const projectItem = useProjectDefaultsItem({
    root: moreOpen && chat ? chat.root : '', chatId, disabled: running || !enabled, hasProvider: !!chat?.provider,
  })
  const [findFor, setFindFor] = useState<string>()
  const findOpen = visible && findFor === chatId
  useEffect(() => {
    if (!visible || findFor !== chatId) setFindFor(undefined)
  }, [visible, chatId, findFor])
  const [summaryFor, setSummaryFor] = useState<string>()
  const canSummarize = visible && !running && !loading && !pageLoading && !!chat?.messages.length
  const summaryOpen = canSummarize && summaryFor === chatId
  useEffect(() => {
    if (!summaryOpen) setSummaryFor(undefined)
  }, [summaryOpen, chatId])
  const jumpTip = useShortcutTip('context.openOrLatest', 'agent.jumpToLatest')

  // Escape clears a pending quote first, then stops the turn. Pickers and the context-usage popup
  // handle Escape first and stop propagation, so dismissing them must not cancel either action.
  useEffect(() => {
    if (!focused || moreOpen || summaryOpen || findOpen || (!running && !replyQuote)) return
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || e.repeat || e.isComposing || e.defaultPrevented) return
      const ui = useUi.getState()
      if (ui.overlay || ui.confirmReq || ui.promptReq || document.activeElement?.closest('[data-history-drawer]') || isTerminalFocused()) return
      e.preventDefault()
      e.stopPropagation()
      if (replyQuote) {
        useAgent.getState().setReplyTarget(chatId, null)
        return
      }
      void useAgent.getState().stop(chatId)
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [chatId, focused, running, replyQuote, moreOpen, summaryOpen, findOpen])

  useEffect(() => () => {
    if (highlightTimer.current !== null) window.clearTimeout(highlightTimer.current)
  }, [])

  useEffect(() => {
    if (providers === null) void useAgent.getState().loadProviders()
  }, [providers])

  // A tab opened before the CLI scan finished starts with no provider; adopt the first usable
  // one as soon as the list arrives, so the composer is ready without another click.
  useEffect(() => {
    if (!chat || chat.provider || !providers) return
    const agent = useAgent.getState()
    agent.resolveDefaults()
    const provider = useAgent.getState().chatDefaults.provider
    if (provider) agent.setChatProvider(chatId, provider, { remember: false })
  }, [chat?.provider, chatId, providers])

  useEffect(() => {
    if (chat?.provider) void useAgent.getState().loadCatalog(chat.provider)
  }, [chat?.provider])

  // The history drawer is usually opened seconds after a chat, so warm its first page while the
  // transcript is idle. The history button hover/focus below narrows that window further.
  useEffect(() => {
    if (!visible || !historyEnabled || !chat?.root || running) return
    const timer = window.setTimeout(() => {
      void useAgent.getState().prefetchHistory(chat.root)
    }, 300)
    return () => window.clearTimeout(timer)
  }, [visible, historyEnabled, chat?.root, running])

  useEffect(() => {
    if (!focused || moreOpen || summaryOpen || findOpen) return
    const unregister = registerCommandHandlers({
      'editor.find': {
        available: () => !document.activeElement?.closest('[data-history-drawer]') &&
          !!useAgent.getState().chats[chatId]?.messages.length && !useAgent.getState().pageLoading[chatId],
        run: () => setFindFor(chatId),
      },
      'context.openOrLatest': { available: () => focused && !document.activeElement?.closest('[data-shortcut-tree]') && !document.activeElement?.closest('[data-history-drawer]') && !isTerminalFocused(), run: jumpToLatest },
    })
    // A standalone chat also uses the shared configuration. App capture consumes this first when mounted.
    const handler = (event: KeyboardEvent) => {
      if (document.activeElement?.closest('[data-shortcut-tree]') || document.activeElement?.closest('[data-history-drawer]') || isTerminalFocused() ||
        event.defaultPrevented || event.repeat || event.isComposing || event.keyCode === 229 ||
        !matchesShortcut('context.openOrLatest', event)) return
      const ui = useUi.getState()
      if (ui.overlay || ui.confirmReq || ui.promptReq) return
      event.preventDefault()
      void jumpToLatest()
    }
    window.addEventListener('keydown', handler)
    return () => { unregister(); window.removeEventListener('keydown', handler) }
  }, [chatId, focused, jumpToLatest, moreOpen, summaryOpen, findOpen])

  const chatLoaded = Boolean(chat)
  const last = chat && chat.messages.length > 0 ? chat.messages[chat.messages.length - 1] : undefined
  const canShowChanges = !running && !pageLoading && !page?.hasLater && !queued?.length && !interjecting
  const messages = chat?.messages
  const changeOwner = useMemo(() => canShowChanges && messages ? latestChangeMessage(messages)?.id : undefined,
    [canShowChanges, messages])
  // Switching chat tabs reuses this component instance: start the new transcript at its end
  useLayoutEffect(() => {
    if (!visible || !chatLoaded) return
    displayedChat.current = chatId
    // Restored and newly loaded transcripts both start pinned to the end. Staying pinned through
    // late layout is what keeps the native scrollbar at the true bottom; the first reading gesture
    // releases it.
    resumeFollowing()
    return () => {
      displayedChat.current = ''
      if (scrollFrame.current !== null) cancelAnimationFrame(scrollFrame.current)
      if (anchorFrame.current !== null) cancelAnimationFrame(anchorFrame.current)
      if (layoutSettleTimer.current !== null) window.clearTimeout(layoutSettleTimer.current)
      scrollFrame.current = null
      anchorFrame.current = null
      layoutSettleTimer.current = null
      layoutSettling.current = false
    }
  }, [chatId, visible, chatLoaded, resumeFollowing])

  useLayoutEffect(() => {
    if (!visible || !historyTarget || !chat?.messages.some(item => item.id === historyTarget.messageId)) return
    // Explicit navigation back to an interrupted reply should reveal its continuation action again.
    if (historyTarget.messageId === dismissedTurn) setDismissedTurn(undefined)
    pauseFollowing()
    setFollowingUi(false)
    jumpToMessage(historyTarget.messageId, 'auto')
    captureAnchor()
    useAgent.setState({ historyTarget: null })
  }, [visible, historyTarget, dismissedTurn, chat?.messages, pauseFollowing, jumpToMessage, captureAnchor])

  // Completion can change the final reply layout. Settle only a transcript that is still
  // following; a paused reader keeps its anchor and the jump control tracks the gap.
  useLayoutEffect(() => {
    const previous = completionState.current
    const status = chat?.status
    const completed = previous.chatId === chatId && previous.status === 'running' && status !== 'running'
    completionState.current = { chatId, status, items: last?.items }
    if (!visible || previous.chatId !== chatId) return
    if (following.current) {
      if (completed) markLayoutSettling()
    } else if (completed && last?.completion === 'completed') {
      setNotice('agent.replyComplete')
    } else if (running && last?.items?.length && previous.items !== last.items) {
      setNotice('agent.newContent')
    }
  }, [chatId, chat?.status, last?.items, last?.completion, running, visible, markLayoutSettling])

  const jumpLabel = page?.hasLater ? t('agent.jumpToLatest') : notice ? t(notice) : ''

  // Run after the new transcript commits, then again after deferred content/layout settles.
  useLayoutEffect(() => {
    if (!visible || !following.current) return
    scrollToEnd()
    settleToEnd()
  }, [chat?.messages, chat?.status, pageLoading, atBottom, focused, visible, settleToEnd, scrollToEnd])

  useEffect(() => {
    if (!visible) return
    const el = scrollRef.current
    const content = el?.firstElementChild
    if (!el || !content) return
    const followRenderedContent = () => {
      if (following.current && scrollFrame.current === null) settleToEnd()
    }
    // Folded rows can shrink the content without a gesture. Mark that layout move so its upward
    // scroll event is not mistaken for a scrollbar drag; growth alone must not extend the window.
    const resize = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(() => {
      const height = el.scrollHeight
      if (following.current && height < lastScrollHeight.current) markLayoutSettling()
      lastScrollHeight.current = height
      followRenderedContent()
    })
    resize?.observe(content)
    resize?.observe(el)
    // Stream smoothing and Markdown formatting commit inside the reply after the message store updates.
    // Follow those DOM commits too, even when the transcript's observed box has not resized yet. Style
    // changes matter for collapsed/expanded activity groups and late Markdown layout.
    const mutations = typeof MutationObserver === 'undefined' ? null : new MutationObserver(followRenderedContent)
    mutations?.observe(content, {
      subtree: true,
      childList: true,
      characterData: true,
      attributes: true,
      attributeFilter: ['style', 'class'],
    })
    return () => {
      resize?.disconnect()
      mutations?.disconnect()
    }
  }, [chatId, chatLoaded, visible, markLayoutSettling, settleToEnd])

  const root = chat?.root
  const defaultProvider = chat?.provider ?? ''
  const fallbackName = t('agent.noAgents')
  const providerName = useCallback((provider: string) => providers?.find(item => item.id === provider)?.name ||
    (provider === 'codex' ? 'Codex' : provider === 'claude' ? 'Claude Code' : provider) || fallbackName, [providers, fallbackName])
  // Streaming replaces the tail. Reuse the prefix only while every message identity matches.
  const selectHistory = useMemo(() => {
    let prefix: AgentMessage[] = []
    return (list: AgentMessage[] | undefined) => {
      if (!list?.length) prefix = []
      else if (prefix.length !== list.length - 1 || prefix.some((message, i) => message !== list[i])) {
        prefix = list.slice(0, -1)
      }
      return prefix
    }
  }, [])
  const history = useMemo(() => selectHistory(messages), [selectHistory, messages])
  const historyQuestion = useMemo(() => findPendingQuestion(history), [history])
  const historyPlan = useMemo(() => findPendingPlanAction(history), [history])
  const pendingQuestion = useMemo(() => (last && findPendingQuestion([last])) ?? historyQuestion,
    [last, historyQuestion])
  const pendingPlan = useMemo(() => (last && findPendingPlanAction([last])) ?? historyPlan,
    [last, historyPlan])
  const pendingQuestionId = pendingQuestion?.item.id ?? null
  const reviewId = visible && historyTarget?.review ? historyTarget.messageId : undefined
  const renderMessage = useCallback((message: AgentMessage, live: boolean) => {
    if (root === undefined) return null
    return (
      <MessageRow
        key={message.id}
        nodes={nodes} id={message.id}
        className={`rounded-[var(--r-popup)] transition-colors duration-300 ${highlightId === message.id ? 'bg-accent/5' : ''}`}
      >
        {message.role === 'user' ? (
          <UserMessage key={message.id} chatId={chatId} root={root} message={message} />
        ) : (
          <AssistantMessage
            key={message.id}
            chatId={chatId}
            root={root}
            message={message}
            provider={message.provider || defaultProvider}
            providerLabel={providerName(message.provider || defaultProvider)}
            running={live}
            pendingQuestionId={pendingQuestionId}
            latest={message.id === changeOwner}
            openReview={reviewId === message.id}
          />
        )}
      </MessageRow>
    )
  }, [nodes, root, chatId, defaultProvider, providerName, pendingQuestionId, changeOwner, reviewId, highlightId])
  // Keep a flat keyed list so the previous tail retains its DOM and scroll anchor on append.
  const historyRows = useMemo(() => history.map(message => renderMessage(message, false)), [history, renderMessage])
  const messageRows = useMemo(() => {
    const tail = messages?.at(-1)
    return tail ? [...historyRows, renderMessage(tail, running)] : null
  }, [historyRows, messages, renderMessage, running])

  const restoreRoot = useTabs(s => chat ? undefined : s.tabs.find(tab => tab.id === chatTabId(chatId))?.root)
  if (!chat) {
    return (
      <div className="absolute inset-0 flex flex-col items-center justify-center gap-2 bg-bg text-xs text-muted">
        {loading ? (
          <>
            <AgentSpinner size={18} />
            <span role="status">{t('agent.loading')}</span>
          </>
        ) : (
          <>
            <span role="alert">{t('agent.missingChat')}</span>
            {restoreRoot && <button type="button" className="text-accent hover:underline"
              onClick={() => void useAgent.getState().loadChat(chatId, restoreRoot)}>{t('common.retry')}</button>}
          </>
        )}
      </div>
    )
  }

  const errorNotice = chat.error ? (
    <div role="alert" className="max-h-36 select-text overflow-y-auto whitespace-pre-wrap break-words rounded-[var(--r-row)] bg-danger/10 px-3 py-2 text-xs text-danger">
      {chat.error}
    </div>
  ) : null
  const interrupted = interruptedTurn(chat, page)
  const providerInfo = providers?.find((provider) => provider.id === chat.provider)
  const providerMissing =
    providers !== null && (!providerInfo || !providerInfo.installed || !providerInfo.supported)
  const providerLabel = providerName(chat.provider)
  const providerWarning = providerMissing
    ? chat.provider ? t('agent.providerMissing', { name: providerLabel }) : t('agent.noAgentsHint')
    : undefined
  const initialConversation =
    chat.messages.length === 0 &&
    (page?.total ?? 0) === 0 &&
    !page?.hasEarlier && !page?.hasLater &&
    !page?.hasPendingQuestion && !page?.hasUnhandledPlanAction &&
    !loading && !pageLoading && !running && !chat.sessionId &&
    !(queued?.length)

  return (
    // The whole panel is the drop zone, not just the composer: the native drag position cannot be
    // trusted to the pixel (three platforms report it in different units), and a user dropping a file
    // onto a chat means "attach it to this chat" anywhere in the panel.
    <div className="absolute inset-0 flex flex-col bg-bg" data-agent-drop={chatId}
      onFocusCapture={() => { if (visible) useAgent.getState().markChatFocused(chatId) }}
      onPointerDownCapture={() => { if (visible) useAgent.getState().markChatFocused(chatId) }}>
      <div className="flex h-9 shrink-0 items-center gap-1.5 border-b border-line bg-bg px-2.5">
        <div className="flex h-5 w-5 shrink-0 items-center justify-center text-accent">
          <AgentProviderIcon provider={chat.provider} size={13} className="text-accent" />
        </div>
        <span className="min-w-0 max-w-[280px] truncate text-sm font-medium text-fg/90">
          {chat.title || t('agent.newChat')}
        </span>
        <span className="sr-only">
          {providerLabel}
        </span>
        <div className="ml-auto flex shrink-0 items-center gap-1.5">
          {pageLoading && (
            <span role="status" className="flex items-center" data-tip={t('agent.loading')}>
              <AgentSpinner /><span className="sr-only">{t('agent.loading')}</span>
            </span>
          )}
          <button type="button" aria-haspopup="dialog" className="toolbar-icon"
            aria-label={t('agent.findChat')} data-tip={t('agent.findChat')} disabled={pageLoading || !chat.messages.length}
            onClick={() => setFindFor(chatId)}>
            <Icon name="search" size={18} strokeWidth={1.8} />
          </button>
          {historyEnabled ? (
            <button
              type="button"
              data-tip={t('agent.history.title')}
              aria-label={t('agent.history.title')}
              onPointerEnter={() => void useAgent.getState().prefetchHistory(chat.root)}
              onFocus={() => void useAgent.getState().prefetchHistory(chat.root)}
              onClick={() => {
                useWorkspace.getState().setActiveRoot(chat.root)
                useUi.getState().openHistory()
              }}
              className="toolbar-icon"
            >
              <Icon name="clock" size={17} strokeWidth={1.8} />
            </button>
          ) : null}
          <button
            type="button"
            data-tip={t('agent.newChat')}
            aria-label={t('agent.newChat')}
            onClick={() => useAgent.getState().newChatFrom(chatId)}
            className="toolbar-icon"
          >
            <Icon name="plus" size={20} strokeWidth={1.8} />
          </button>
          <button type="button" className="toolbar-icon aria-expanded:bg-hover aria-expanded:text-fg" aria-haspopup="menu" aria-expanded={moreOpen}
            aria-label={t('agent.moreActions')} data-tip={t('agent.moreActions')}
            onClick={event => {
              const anchor = event.currentTarget
              const rect = anchor.getBoundingClientRect()
              setMore(moreOpen ? null : { chatId, anchor, x: rect.right - 200, y: rect.bottom + 4 })
            }}>
            <Icon name="more" size={20} />
          </button>
          {moreOpen && (
            <ContextMenu x={more.x} y={more.y} anchor={more.anchor} minWidth={200} onClose={() => setMore(null)}
              items={[
                ...(chat.messages.length ? [{
                  label: t('agent.summary.title'), icon: 'list-check' as const,
                  disabled: !canSummarize, onClick: () => setSummaryFor(chatId),
                }] : []),
                ...(browserEnabled ? [{
                  label: t('browser.read'), tip: t('browser.readHint'), icon: 'external' as const,
                  disabled: !browserOpen || running || !enabled, onClick: () => void attachBrowserPage(chatId),
                }] : []),
                ...(browserEnabled && browserOpen ? [{label:t('flow.inspect'), icon:'external' as const,
                  disabled:running || !enabled, onClick:() => useUi.getState().openProjectTool({root:chat.root,chatId,mode:'inspect'})}] : []),
                {label:t('flow.variants'),icon:'git' as const,onClick:() => useUi.getState().openProjectTool({root:chat.root,chatId,mode:'variants'})},
                projectItem,
              ]}
            />
          )}
        </div>
      </div>

      {findOpen && <Suspense fallback={null}>
        <AgentChatSearch key={chatId} source={{ id: chatId, root: chat.root, messages: chat.messages,
          hasEarlier: !!page?.hasEarlier, hasLater: !!page?.hasLater }} running={running}
          onClose={() => setFindFor(undefined)} />
      </Suspense>}
      {summaryOpen && (
        <Suspense fallback={null}>
          <AgentTaskSummaryDialog key={chat.root + ':' + chatId} id={chatId} root={chat.root} messages={chat.messages}
            hasEarlier={!!page?.hasEarlier} hasLater={!!page?.hasLater} interruptedId={interrupted?.id}
            enabled={enabled} onClose={() => setSummaryFor(undefined)} />
        </Suspense>
      )}
      <div ref={popupBoundaryRef} data-agent-content className={`flex min-h-0 flex-1 flex-col ${initialConversation ? 'overflow-y-auto' : ''}`}>
        <div className={initialConversation ? 'hidden' : 'relative min-h-0 flex-1'}>
          <div
            ref={scrollRef}
            style={{ overflowAnchor: followingUi ? 'none' : 'auto' }}
            onPointerDownCapture={event => {
              if (event.button !== 0 || event.pointerType === 'touch') return
              const el = event.currentTarget
              if (event.target === el) {
                pauseFollowing()
                return
              }
              // WKWebView can target a descendant (or deliver no pointer event at all) for a native
              // scrollbar drag, so a right-gutter press also counts even when the target is a child.
              const rect = el.getBoundingClientRect()
              const gutter = Math.max(SCROLLBAR_GUTTER, el.offsetWidth - el.clientWidth)
              if (rect.width > 0 && event.clientX >= rect.right - gutter && event.clientX <= rect.right) pauseFollowing()
            }}
            onClickCapture={event => {
              if ((event.target as HTMLElement).closest('button[aria-expanded]')) {
                pauseFollowing()
              }
            }}
            onWheel={event => { if (event.deltaY < 0) pauseFollowing() }}
            onTouchStart={event => { touchY.current = event.touches[0]?.clientY ?? null }}
            onTouchMove={event => {
              const y = event.touches[0]?.clientY ?? null
              if (y !== null && touchY.current !== null && y > touchY.current) pauseFollowing()
              touchY.current = y
            }}
            onKeyDownCapture={event => {
              if (!event.defaultPrevented && !event.nativeEvent.isComposing &&
                ['ArrowUp', 'PageUp', 'Home'].includes(event.key)) pauseFollowing()
            }}
            onScroll={(e) => {
              const el = e.currentTarget
              const top = el.scrollTop
              const previousTop = lastScrollTop.current
              const gap = endGap(el, top)
              const nearBottom = gap < NEAR_BOTTOM
              // Our own end writes emit scroll events too; consume them before judging intent.
              if (autoScrollTop.current !== null && Math.abs(top - autoScrollTop.current) <= 1) {
                autoScrollTop.current = null
                lastScrollTop.current = top
                if (gap <= END_EPSILON) setFollowingUi(true)
                setAtBottom(gap <= END_EPSILON && !page?.hasLater)
                if (!following.current) scheduleAnchorCapture()
                return
              }
              autoScrollTop.current = null

              const movingUp = top < previousTop - SCROLL_INTENT_DELTA
              // A scrollbar drag can arrive without pointerdown (or with a child target). A clear
              // upward move away from the end is reading intent unless layout just moved the viewport.
              if (following.current && movingUp && gap > NEAR_BOTTOM && !layoutSettling.current) {
                pauseFollowingFromScroll()
              }
              if (!following.current && top > previousTop && nearBottom) {
                setFollowingIntent(true)
                setFollowingUi(true)
                anchor.current = null
              }
              if (!following.current && gap > NEAR_BOTTOM) setFollowingUi(false)
              else if (gap <= END_EPSILON) setFollowingUi(true)
              if (following.current && gap > END_EPSILON) settleToEnd()
              lastScrollTop.current = top
              setAtBottom(gap <= END_EPSILON && !page?.hasLater)
              if (!following.current) scheduleAnchorCapture()
            }}
            className="h-full select-text overflow-y-auto"
          >
            <div className="mx-auto flex w-full max-w-[820px] flex-col gap-4 px-4 py-4">
              {!initialConversation && errorNotice}
              {contextFull ? (
                // Sending again would resend the same oversized prompt and fail the same way, so the
                // banner offers the only way forward instead of leaving a chat that silently cannot
                // talk. It appears at a measured 100% too: waiting for the failure means the user has
                // to interpret an error before learning there was a way out all along.
                <div role="status" className="flex flex-wrap items-center gap-2 rounded-[var(--r-popup)] border border-warning/40 bg-warning/10 px-2.5 py-2 text-xs text-fg/90">
                  <Icon name="alert-circle" size={13} className="shrink-0 text-warning" />
                  <span className="min-w-0 flex-1">
                    {chat.contextExhausted
                      ? t('agent.context.exhausted')
                      : t('agent.context.nearlyFull', { percent: agentContextPercent(chat.currentContext) ?? 100 })}
                  </span>
                  <button type="button" disabled={running || pageLoading}
                    onClick={() => {
                      resumeFollowing()
                      void useAgent.getState().sendMessage(chatId, { text: '/compact', mentions: [] })
                    }}
                    className="shrink-0 rounded-[var(--r-control)] border border-line-soft px-2 py-0.5 text-fg/80 transition-colors duration-fast hover:bg-hover disabled:cursor-not-allowed disabled:opacity-40">
                    {t('agent.context.compactNow')}
                  </button>
                  <button type="button" disabled={pageLoading}
                    onClick={() => void useAgent.getState().resetChat(chatId)}
                    className="shrink-0 text-muted transition-colors duration-fast hover:text-fg disabled:cursor-not-allowed disabled:opacity-40">
                    {t('agent.context.startOver')}
                  </button>
                </div>
              ) : null}
              {page?.pendingMessageId && !chat.messages.some(m => m.id === page.pendingMessageId) ? (
                <button disabled={running || pageLoading} onClick={() => navigate('pending')} className="text-xs text-accent">
                  {t('agent.history.pending')}
                </button>
              ) : null}
              {page?.hasEarlier ? (
                <button disabled={running || pageLoading} onClick={() => navigate('earlier')} className="text-xs text-accent">
                  {t('agent.history.earlier')}
                </button>
              ) : null}
              {messageRows}

              {page?.hasLater ? (
                <button disabled={running || pageLoading} onClick={() => navigate('later')} className="text-xs text-accent">
                  {t('agent.history.later')}
                </button>
              ) : null}
            </div>
          </div>

          {!atBottom || page?.hasLater ? (
            <button
              type="button"
              aria-label={t('agent.jumpToLatest')}
              data-tip-keys data-tip={jumpTip}
              onClick={() => void jumpToLatest()}
              className="absolute bottom-2 left-1/2 z-10 flex h-8 min-w-8 -translate-x-1/2 items-center justify-center rounded-full border border-line bg-agent-field p-1.5 text-muted shadow-popup transition-colors duration-fast hover:bg-[color-mix(in_srgb,var(--c-agent-field)_95%,var(--c-fg))]"
            >
              <Icon name="arrow-down" className="shrink-0" />
              {jumpLabel && <span className="px-1 text-xs">{jumpLabel}</span>}
            </button>
          ) : null}
        </div>

        <div className={initialConversation ? 'my-auto shrink-0 bg-bg py-6' : 'shrink-0 border-t border-line-soft bg-bg py-2'}>
          <div className="mx-auto flex w-full max-w-[820px] flex-col gap-1.5 px-4">
            {initialConversation ? (
              <div className="mb-4 flex flex-col items-center gap-3 text-center">
                <AgentProviderIcon provider={chat.provider} size={24} className="text-accent" />
                <h1 className="text-xl font-medium text-fg">{t('agent.empty')}</h1>
              </div>
            ) : null}
            {initialConversation && errorNotice}
            {writeDecision && (
              <div className="flex flex-col gap-2 rounded-[var(--r-row)] bg-warning/10 px-2.5 py-2 text-xs">
                <p role="status" className="flex items-start gap-1.5">
                  <Icon name="alert-circle" className="shrink-0 text-warning" />
                  {t(writeDecision.waiting ? 'agent.write.waiting'
                    : writeDecision.canOverride ? 'agent.write.risk' : 'agent.write.exclusive')}
                </p>
                <div className="flex flex-wrap gap-1.5">
                  {!writeDecision.waiting && <>
                    <Button size="sm" variant="primary" disabled={!enabled}
                      onClick={() => writeDecision.decide('wait')}>{t('agent.write.wait')}</Button>
                    <Button size="sm" disabled={!enabled}
                      onClick={() => writeDecision.decide('read-only')}>{t('agent.write.readOnly')}</Button>
                    {writeDecision.canOverride && <>
                      <Button size="sm" disabled={!enabled}
                        onClick={() => writeDecision.decide('variants')}>{t('flow.variants')}</Button>
                      <Button size="sm" variant="dangerQuiet" disabled={!enabled}
                        onClick={() => writeDecision.decide('parallel')}>{t('agent.write.parallel')}</Button>
                    </>}
                  </>}
                  <Button size="sm" variant="quiet" onClick={() => writeDecision.decide('cancel')}>{t('common.cancel')}</Button>
                </div>
              </div>
            )}
            {interrupted && interrupted.id !== dismissedTurn && !contextFull && !pendingQuestion && !pendingPlan &&
              !page?.hasPendingQuestion && !page?.hasUnhandledPlanAction && (
              <div role="status" className="flex flex-wrap items-center gap-2 rounded-[var(--r-row)] bg-warning/10 px-2 py-1.5 text-xs">
                <span className="min-w-0 flex-1">{t('agent.recovery.interrupted')}</span>
                <button type="button" className="text-accent hover:underline disabled:opacity-40"
                  disabled={!enabled || providerMissing || !!pageLoading || !!interjecting || (!!queued?.length && !queuePaused)}
                  onClick={() => {
                    void useAgent.getState().continueInterrupted(chatId, interrupted.id).then(accepted => {
                      if (accepted) followQueue()
                    })
                  }}>{t('agent.recovery.continue')}</button>
                <button type="button" aria-label={t('common.close')} className="rounded p-1 text-muted hover:bg-hover"
                  onClick={() => setDismissedTurn(interrupted.id)}>
                  <Icon name="close" size={12} />
                </button>
              </div>
            )}
            {queued?.length ? (
              <AgentQueue key={chatId} chatId={chatId} items={queued} paused={queuePaused} running={running}
                busy={!!interjecting || !!writeDecision} unavailable={!enabled || !!providerMissing || !!pageLoading}
                waiting={!!pendingQuestion || !!pendingPlan || !!page?.hasPendingQuestion || !!page?.hasUnhandledPlanAction}
                onFollow={followQueue} />
            ) : null}
            {replyQuote ? (
              <div
                role="group"
                aria-label={t('agent.reply.replyingTo', {
                  name: t(replyQuote.author === 'assistant' ? 'agent.reply.assistant' : 'agent.you'),
                })}
                className="flex items-center gap-2 rounded-[var(--r-row)] bg-agent-block px-2 py-1 text-2xs text-muted"
              >
                <Icon name="reply" size={12} className="shrink-0 text-accent" />
                <button
                  type="button"
                  aria-label={t('agent.reply.jumpToQuote')} data-tip={t('agent.reply.jumpToQuote')}
                  onClick={() => jumpToMessage(replyQuote.messageId)}
                  className="flex min-w-0 flex-1 items-center gap-1.5 text-left"
                >
                  <span className="shrink-0 font-medium text-fg/80">
                    {t(replyQuote.author === 'assistant' ? 'agent.reply.assistant' : 'agent.you')}
                  </span>
                  <span className="min-w-0 truncate text-muted">{replyQuote.text}</span>
                </button>
                <button
                  type="button"
                  aria-label={t('agent.reply.cancel')}
                  data-tip={t('agent.reply.cancel')}
                  onClick={() => useAgent.getState().setReplyTarget(chatId, null)}
                  className="flex h-5 w-5 shrink-0 items-center justify-center rounded-[var(--r-row)] text-muted/70 hover:bg-hover hover:text-fg"
                >
                  <Icon name="close" size={10} />
                </button>
              </div>
            ) : null}
            {providerMissing ? (
              <div className="flex flex-wrap items-center gap-1.5 text-2xs text-warning">
                <Icon name="alert-circle" size={11} className="shrink-0" />
                <span className="min-w-0">
                  {providerWarning}
                </span>
                <button
                  type="button"
                  onClick={() => openSettings('agent')}
                  className="text-accent hover:underline"
                >
                  {t('settings.section.agent.label')}
                </button>
              </div>
            ) : null}
            {!enabled ? (
              <div className="flex flex-wrap items-center gap-1.5 text-2xs text-muted">
                <Icon name="info" size={11} className="shrink-0" />
                {t('agent.disabled')}
                <button
                  type="button"
                  onClick={() => openSettings('agent')}
                  className="text-accent hover:underline"
                >
                  {t('settings.section.agent.label')}
                </button>
              </div>
            ) : null}
            {chat.sessionAction === 'fork' && chat.status === 'error' ? (
              <button onClick={() => useAgent.getState().restartSession(chatId)} className="text-xs text-accent">{t('agent.local.restart')}</button>
            ) : null}
            {localPicker ? (
              <div role="dialog" aria-modal="false" aria-label={t(`agent.local.${localPicker.kind}.label`)} className="overlay-popover-surface flex flex-col gap-1 p-2">
                <button className="self-end text-xs" onClick={() => useAgent.setState({ localPicker: null })}>{t('tabs.close')}</button>
                {localPicker.kind === 'model' ? (
                  <ModelPicker provider={chat.provider} customProviderId={chat.customProviderId} value={chat.model} onPick={model => {
                    useAgent.getState().setChatOptions(chatId, { model })
                    useAgent.setState({ localPicker: null })
                  }} />
                ) : (['read-only', 'workspace-write', 'full-access'] as const).map(mode => (
                  <button key={mode} className="text-left text-xs hover:text-accent" onClick={() => {
                    useAgent.setState({ localPicker: null })
                    useAgent.getState().setPermissionMode(chatId, mode)
                  }}>{t(`agent.permission.${mode}`)}</button>
                ))}
              </div>
            ) : null}
            <ChatComposer
              chatId={chatId}
              planId={pendingPlan?.item.id}
              resumeFollowing={resumeFollowing}
              popupBoundaryRef={popupBoundaryRef}
              outlined={initialConversation}
              root={chat.root}
              provider={chat.provider}
              customProviderId={chat.customProviderId}
              model={chat.model}
              effort={chat.effort}
              permissionMode={chat.permissionMode}
              running={running}
              queueState={queuePaused ? 'paused' : queued?.length ? 'pending' : undefined}
              disabled={!enabled}
              blocked={providerMissing || !!interjecting}
              blockedReason={providerWarning ?? (interjecting ? t('agent.queue.interjecting') : undefined)}
              pendingQuestion={pendingQuestion !== null || page?.hasPendingQuestion}
              pendingPlan={pendingPlan !== null || page?.hasUnhandledPlanAction}
              canContinuePlan={pendingPlan !== null && pendingPlan.item.actionState !== 'launching' && !running}
              autoFocusKey={focused ? `${chatId}:${focusRequest}` : undefined}
            />
          </div>
        </div>
      </div>
    </div>
  )
}

// Keep callbacks and the usage popup stable while only transcript output changes.
type ChatComposerProps = Pick<ComponentProps<typeof AgentComposer>,
  'popupBoundaryRef' | 'outlined' | 'root' | 'provider' | 'customProviderId' | 'model' | 'effort' |
  'permissionMode' | 'running' | 'queueState' | 'disabled' | 'blocked' | 'blockedReason' | 'pendingQuestion' |
  'pendingPlan' | 'canContinuePlan' | 'autoFocusKey'> & {
  chatId: string
  planId?: string
  resumeFollowing: () => void
}

const ChatComposer = memo(function ChatComposer({
  chatId, planId, resumeFollowing, ...props
}: ChatComposerProps) {
  const draft: AgentDraft = useAgent(s => s.chatDrafts[chatId]) ?? { text: '', mentions: [] }
  return (
    <AgentComposer
      {...props}
      dropChatId={chatId}
      contextUsage={<AgentContextUsage chatId={chatId} continuingPlan={planId !== undefined} />}
      draft={draft.text}
      mentions={draft.mentions}
      attachments={draft.attachments}
      onRemoveAttachment={id => {
        const state = useAgent.getState()
        const attachments = state.chatDrafts[chatId]?.attachments
        const item = attachments?.find(attachment => attachment.id === id)
        if (!item) return
        if (item.kind === 'pasted-text') state.removePastedText(chatId, id)
        else state.setChatDraft(chatId, { attachments: attachments?.filter(attachment => attachment.id !== id) })
      }}
      onRemovePastedText={id => useAgent.getState().removePastedText(chatId, id)}
      command={draft.command}
      commandOption={draft.commandOption}
      skills={draft.skills ?? []}
      onCustomProvider={(id) => useAgent.getState().setChatCustomProvider(chatId, id)}
      onPermission={mode => useAgent.getState().setPermissionMode(chatId, mode)}
      onDraft={(text) => useAgent.getState().setComposerText(chatId, text)}
      onMentions={(mentions) => useAgent.getState().setChatDraft(chatId, { mentions })}
      onCommand={(command, option) => useAgent.getState().setChatDraft(chatId, { command, commandOption: option })}
      onSkills={(skills) => useAgent.getState().setChatDraft(chatId, { skills })}
      onPasteText={(text, from, to) => useAgent.getState().insertPastedText(chatId, text, from, to)}
      onAttachFile={(file) => attachDroppedFile(chatId, props.root, file)}
      onProvider={(provider) => useAgent.getState().setChatProvider(chatId, provider)}
      onModel={(model) => useAgent.getState().setChatOptions(chatId, { model })}
      onEffort={(effort) => useAgent.getState().setChatOptions(chatId, { effort })}
      onStop={() => void useAgent.getState().stop(chatId)}
      onSend={() => {
        if (planId !== undefined) {
          if (!hasAgentDraftContent(draft)) return
          resumeFollowing()
          void useAgent.getState().continuePlan(chatId, planId, draft)
          return
        }
        if (!hasAgentDraftContent(draft) && draft.command !== 'plan') return
        resumeFollowing()
        void useAgent.getState().sendMessage(chatId, draft)
      }}
    />
  )
})

function MessageRow({ nodes, id, ...props }: ComponentProps<'div'> & {
  nodes: Map<string, HTMLDivElement>; id: string
}) {
  const register = useCallback((node: HTMLDivElement | null) => {
    if (node) nodes.set(id, node)
    else nodes.delete(id)
  }, [nodes, id])
  return <div {...props} data-agent-message={id} ref={register} />
}
