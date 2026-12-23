import { registerCommandHandlers } from '../lib/commandRuntime'
import { matchesShortcut, useShortcutTip } from '../lib/useShortcut'
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { listen } from '@tauri-apps/api/event'
import { api } from '../lib/ipc'
import { AgentProjectDefaults } from './AgentProjectDefaults'
import { latestChangeMessage } from '../lib/agentTurnChanges'
import { chatTabId, findPendingPlanAction, findPendingQuestion, useAgent } from '../store/agent'
import { useTabs } from '../store/tabs'
import { useUi } from '../store/ui'
import { useWorkspace } from '../store/workspace'
import type { AgentDraft } from '../lib/agentCommand'
import { useSettings } from '../store/settings'
import { useT } from '../i18n'
import { attachBrowserPage, attachDroppedFile, openSettings } from '../lib/actions'
import { AgentComposer } from './AgentComposer'
import { AgentProviderIcon } from './AgentProviderIcon'
import { AssistantMessage, UserMessage } from './AgentMessage'
import { commandOptionLabel } from './AgentTags'
import { AgentSpinner } from './AgentSpinner'
import { Icon } from './Icon'
import { ModelPicker } from './AgentPickers'
import { AgentContextUsage } from './AgentContextUsage'
import { CopyButton } from './CopyButton'
import { AgentAttachments } from './AgentAttachments'
import { serializeInlineAttachments } from '../lib/agentContext'
import { expandPasteTokens, hasAgentDraftContent, topAttachments } from '../lib/agentPaste'
import { AgentInlineText } from './AgentInlineText'
import { agentContextPercent } from '../lib/agentUsage'
import { isContextFull } from '../lib/agentContextLimit'
import { serializeReplyQuote } from '../lib/agentReplyContext'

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

function endGap(el: HTMLElement) {
  return el.scrollHeight - el.scrollTop - el.clientHeight
}

/** Queued prompt plus the metadata that will be sent with it. */
function serializeQueuedMessage(item: AgentDraft): string {
  const parts: string[] = []
  if (item.quote) parts.push(serializeReplyQuote(item.quote))
  if (item.command) {
    const optionLabel = commandOptionLabel(item.command, item.commandOption)
    parts.push(optionLabel ? `/${item.command} · ${optionLabel}` : `/${item.command}`)
  }
  for (const skill of item.skills ?? []) parts.push(`$${skill.name} (${skill.path})`)
  for (const mention of item.mentions ?? []) parts.push(`@${mention.rel}`)
  const attachments = serializeInlineAttachments(item.text, item.attachments)
  if (attachments) parts.push(attachments)
  if (item.text) parts.push(expandPasteTokens(item.text, item.attachments))
  return parts.join('\n')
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
  const draftState = useAgent((s) => s.chatDrafts[chatId])
  const queued = useAgent((s) => s.queues[chatId])
  const interjecting = useAgent(s => s.interjecting[chatId])
  const providers = useAgent((s) => s.providers)
  const historyEnabled = useSettings((s) => s.agentHistoryEnabled)
  const enabled = useSettings((s) => s.agentEnabled)
  const browserEnabled = useSettings((s) => s.browserEnabled)
  // The browser button only appears when the feature is on, so an off setting leaves no dead icon.
  const [browserOpen, setBrowserOpen] = useState(false)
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
  const settleEpoch = useRef(0)
  // Our own end writes can emit scroll events; remember the written offset so they never read as
  // reading intent or as a return to the end.
  const autoScrollTop = useRef<number | null>(null)
  const lastScrollHeight = useRef(0)
  // Completion folds and WebKit scroll anchoring can move the viewport upward without input.
  // Ignore upward scrolls for a short layout window so they cannot pause following.
  const layoutSettling = useRef(false)
  const layoutSettleTimer = useRef<number | null>(null)
  const displayedChat = useRef(chatId)
  const completionState = useRef<{ chatId: string; status: string | undefined }>({ chatId, status: chat?.status })
  const anchor = useRef<{ id: string; offset: number } | null>(null)
  const setFollowingIntent = useCallback((value: boolean) => {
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
  const writeEnd = useCallback(() => {
    const el = scrollRef.current
    if (!el) return
    const height = el.scrollHeight
    el.scrollTop = height
    lastScrollHeight.current = height
    autoScrollTop.current = el.scrollTop
    lastScrollTop.current = el.scrollTop
    setAtBottom(endGap(el) <= END_EPSILON)
  }, [])
  const scrollToEnd = useCallback(() => {
    if (!following.current) return
    writeEnd()
  }, [writeEnd])
  const settleToEnd = useCallback(() => {
    if (scrollFrame.current !== null) cancelAnimationFrame(scrollFrame.current)
    const epoch = ++settleEpoch.current
    const deadline = performance.now() + SETTLE_BUDGET_MS
    const step = () => {
      scrollFrame.current = null
      if (epoch !== settleEpoch.current || !following.current) return
      scrollToEnd()
      const el = scrollRef.current
      if (!el || !following.current) return
      const gap = endGap(el)
      setAtBottom(gap <= END_EPSILON)
      if (gap > END_EPSILON && performance.now() < deadline) {
        scrollFrame.current = requestAnimationFrame(step)
      }
    }
    scrollFrame.current = requestAnimationFrame(step)
  }, [scrollToEnd])
  const captureAnchor = useCallback(() => {
    const el = scrollRef.current
    if (!el) return
    const top = el.getBoundingClientRect().top
    const row = [...el.querySelectorAll<HTMLElement>('[data-agent-message]')].find(row => row.getBoundingClientRect().bottom > top)
    anchor.current = row ? { id: row.dataset.agentMessage!, offset: row.getBoundingClientRect().top - top } : null
  }, [])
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
    const row = [...el.querySelectorAll<HTMLElement>('[data-agent-message]')].find(row => row.dataset.agentMessage === saved.id)
    if (row) el.scrollTop += row.getBoundingClientRect().top - el.getBoundingClientRect().top - saved.offset
    lastScrollTop.current = el.scrollTop
    captureAnchor()
  }, [chat?.messages, chat?.status, atBottom, visible, captureAnchor])
  const navigate = (direction: 'earlier' | 'later' | 'pending') => {
    pauseFollowing()
    void useAgent.getState().loadPage(chatId, direction)
  }
  const jumpToMessage = useCallback((messageId: string, behavior: ScrollBehavior = 'smooth') => {
    const el = scrollRef.current
    if (!el) return
    const row = [...el.querySelectorAll<HTMLElement>('[data-agent-message]')]
      .find(item => item.dataset.agentMessage === messageId)
    if (!row) return
    row.scrollIntoView?.({ block: 'center', behavior })
    setHighlightId(messageId)
    if (highlightTimer.current !== null) window.clearTimeout(highlightTimer.current)
    highlightTimer.current = window.setTimeout(() => setHighlightId(null), 1200)
  }, [])

  const running = chat?.status === 'running'
  const replyQuote = draftState?.quote
  const jumpTip = useShortcutTip('context.openOrLatest', 'agent.jumpToLatest')

  // Escape clears a pending quote first, then stops the turn. Pickers and the context-usage popup
  // handle Escape first and stop propagation, so dismissing them must not cancel either action.
  useEffect(() => {
    if (!focused || (!running && !replyQuote)) return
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
  }, [chatId, focused, running, replyQuote])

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
    if (!focused) return
    const unregister = registerCommandHandlers({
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
  }, [focused, jumpToLatest])

  const chatLoaded = Boolean(chat)
  const last = chat && chat.messages.length > 0 ? chat.messages[chat.messages.length - 1] : undefined
  const changeOwner = chat && !running && !pageLoading && !page?.hasLater && !queued?.length && !interjecting
    ? latestChangeMessage(chat.messages)?.id : undefined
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
      settleEpoch.current += 1
    }
  }, [chatId, visible, chatLoaded, resumeFollowing])

  useLayoutEffect(() => {
    if (!visible || !historyTarget || !chat?.messages.some(item => item.id === historyTarget.messageId)) return
    pauseFollowing()
    setFollowingUi(false)
    jumpToMessage(historyTarget.messageId, 'auto')
    captureAnchor()
    useAgent.setState({ historyTarget: null })
  }, [visible, historyTarget, chat?.messages, pauseFollowing, jumpToMessage, captureAnchor])

  // Completion can change the final reply layout. Settle only a transcript that is still
  // following; a paused reader keeps its anchor and the jump control tracks the gap.
  useLayoutEffect(() => {
    const previous = completionState.current
    const status = chat?.status
    const completed = previous.chatId === chatId && previous.status === 'running' && status !== 'running'
    completionState.current = { chatId, status }
    if (!visible || !completed || !following.current) return
    markLayoutSettling()
    scrollToEnd()
    settleToEnd()
  }, [chatId, chat?.status, markLayoutSettling, visible, settleToEnd, scrollToEnd])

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
      if (following.current) settleToEnd()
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

  if (!chat) {
    return (
      <div className="absolute inset-0 flex flex-col items-center justify-center gap-2 bg-bg text-xs text-muted">
        {loading ? (
          <>
            <AgentSpinner size={18} />
            {t('agent.loading')}
          </>
        ) : (
          <>{t('agent.missingChat')}</>
        )}
      </div>
    )
  }

  const pendingQuestion = findPendingQuestion(chat.messages)
  const pendingPlan = findPendingPlanAction(chat.messages)
  const draft: AgentDraft = draftState ?? { text: '', mentions: [] }
  const providerInfo = providers?.find((provider) => provider.id === chat.provider)
  const providerMissing =
    providers !== null && (!providerInfo || !providerInfo.installed || !providerInfo.supported)
  const providerName = (provider: string) => providers?.find(item => item.id === provider)?.name ||
    (provider === 'codex' ? 'Codex' : provider === 'claude' ? 'Claude Code' : provider) || t('agent.noAgents')
  const providerLabel = providerName(chat.provider)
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
        <div className="flex h-5 w-5 shrink-0 items-center justify-center rounded-[5px] bg-accent/15 text-accent">
          <AgentProviderIcon provider={chat.provider} size={13} className="text-accent" />
        </div>
        <span className="min-w-0 max-w-[280px] truncate text-sm font-medium text-fg/90">
          {chat.title || t('agent.newChat')}
        </span>
        <span className="sr-only">
          {providerLabel}
        </span>
        <div className="ml-auto flex shrink-0 items-center gap-1.5">
          <AgentProjectDefaults root={chat.root} chatId={chatId} disabled={running || !enabled} hasProvider={!!chat.provider} />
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
              className="flex h-6 w-6 items-center justify-center rounded-[var(--r-control)] text-muted transition-colors duration-fast hover:bg-hover hover:text-fg"
            >
              <Icon name="clock" size={13} />
            </button>
          ) : null}
          <button
            type="button"
            data-tip={t('agent.newChat')}
            aria-label={t('agent.newChat')}
            onClick={() => useAgent.getState().newChatFrom(chatId)}
            className="flex h-6 w-6 items-center justify-center rounded-[var(--r-control)] text-muted transition-colors duration-fast hover:bg-hover hover:text-fg"
          >
            <Icon name="plus" size={14} />
          </button>
        </div>
      </div>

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
              const gap = endGap(el)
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
              {!initialConversation && chat.error ? <div role="alert" className="text-xs text-danger">{chat.error}</div> : null}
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
              {chat.messages.map((message) => (
                // Every loaded row participates in layout: estimated intrinsic sizes made scrollHeight
                // (and therefore the native scrollbar) jump as history rendered. The store caps the
                // loaded transcript, so rendering it fully is the stable tradeoff.
                <div
                  key={message.id}
                  data-agent-message={message.id}
                  className={`rounded-[var(--r-popup)] transition-colors duration-300 ${highlightId === message.id ? 'bg-accent/5' : ''}`}
                >
                  {message.role === 'user' ? (
                    <UserMessage key={message.id} chatId={chatId} root={chat.root} message={message} />
                  ) : (
                    <AssistantMessage
                      key={message.id}
                      chatId={chatId}
                      root={chat.root}
                      message={message}
                      provider={message.provider || chat.provider}
                      providerLabel={providerName(message.provider || chat.provider)}
                      running={running && message.id === last?.id}
                      pendingQuestionId={pendingQuestion?.item.id ?? null}
                      latest={message.id === changeOwner}
                      openReview={visible && historyTarget?.review && historyTarget.messageId === message.id}
                    />
                  )}
                </div>
              ))}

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
              data-tip={jumpTip}
              onClick={() => void jumpToLatest()}
              className="absolute bottom-2 left-1/2 z-10 flex h-8 w-8 -translate-x-1/2 items-center justify-center rounded-full border border-line bg-agent-field p-1.5 text-muted shadow-popup transition-colors duration-fast hover:bg-hover hover:text-fg"
            >
              <Icon name="arrow-down" size={14} className="shrink-0" />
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
            {initialConversation && chat.error ? <div role="alert" className="text-xs text-danger">{chat.error}</div> : null}
            {queued && queued.length > 0 ? (
              <div className="flex max-h-[240px] flex-col gap-1 overflow-y-auto">
                {queued.map((item) => {
                  const optionLabel = item.command ? commandOptionLabel(item.command, item.commandOption) : ''
                  return (
                  <div
                    key={item.id}
                    className="flex flex-wrap items-center gap-1.5 rounded-[var(--r-row)] border border-line-soft bg-agent-field px-2 py-1 text-2xs text-muted"
                  >
                    {topAttachments(item.text, item.attachments).length ? (
                      <div className="w-full min-w-0">
                        <AgentAttachments attachments={topAttachments(item.text, item.attachments)} />
                      </div>
                    ) : null}
                    {item.quote ? (
                      <div className="flex w-full min-w-0 items-center gap-1 text-[10px] text-muted">
                        <Icon name="reply" size={10} className="shrink-0 text-accent" />
                        <span className="min-w-0 truncate">{item.quote.text}</span>
                      </div>
                    ) : null}
                    <Icon name="clock" size={11} className="shrink-0" />
                    <span className="shrink-0">{t('agent.queue.badge')}</span>
                    {item.command ? (
                      <span className="shrink-0 rounded-[3px] bg-accent/10 px-1 font-mono text-[10px] text-accent">
                        /{item.command}{optionLabel ? ` · ${optionLabel}` : ''}
                      </span>
                    ) : null}
                    {(item.skills ?? []).slice(0, 2).map((skill) => (
                      <span
                        key={skill.path}
                        className="max-w-[110px] shrink-0 truncate rounded-[3px] bg-agent-field px-1 font-mono text-[10px] text-fg/70"
                      >
                        ${skill.name}
                      </span>
                    ))}
                    {(item.skills?.length ?? 0) > 2 ? (
                      <span className="shrink-0 text-[10px] text-muted">
                        +{(item.skills?.length ?? 0) - 2}
                      </span>
                    ) : null}
                    <div className="min-w-0 flex-1 truncate text-fg/80">
                      <AgentInlineText text={item.text} attachments={item.attachments} className="block overflow-hidden text-ellipsis whitespace-nowrap" />
                    </div>
                    {item.action ? null : (
                      <button
                        type="button"
                        data-tip={t('agent.queue.pending')}
                        disabled={!!interjecting || !enabled || providerMissing || pageLoading ||
                          !!pendingQuestion || !!pendingPlan || page?.hasPendingQuestion || page?.hasUnhandledPlanAction}
                        onClick={() => {
                          void useAgent.getState().interjectQueued(chatId, item.id).then(accepted => {
                            if (accepted && displayedChat.current === chatId) resumeFollowing()
                          })
                        }}
                        className="shrink-0 rounded-[3px] px-1 py-0.5 text-accent hover:bg-accent/10 disabled:cursor-not-allowed disabled:opacity-40"
                      >
                        {t('agent.queue.send')}
                      </button>
                    )}
                    <CopyButton
                      text={serializeQueuedMessage(item)}
                      label={t('agent.copy.queued')}
                      tip={t('agent.copy.queued')}
                      iconOnly
                      className="h-4 w-4"
                    />
                    <button
                      type="button"
                      aria-label={t('agent.queue.edit')}
                      data-tip={t('agent.queue.edit')}
                      disabled={interjecting === item.id}
                      onClick={() => useAgent.getState().editQueued(chatId, item.id)}
                      className="flex h-4 w-4 shrink-0 items-center justify-center rounded-[3px] text-muted/70 hover:bg-hover hover:text-fg disabled:cursor-not-allowed disabled:opacity-40"
                    >
                      <Icon name="edit" size={10} />
                    </button>
                    <button
                      type="button"
                      aria-label={t('agent.queue.remove')}
                      data-tip={t('agent.queue.remove')}
                      disabled={interjecting === item.id}
                      onClick={() => useAgent.getState().removeQueued(chatId, item.id)}
                      className="flex h-4 w-4 shrink-0 items-center justify-center rounded-[3px] text-muted/70 hover:bg-hover hover:text-fg"
                    >
                      <Icon name="close" size={10} />
                    </button>
                  </div>
                  )
                })}
              </div>
            ) : null}
            {draft.quote ? (
              <div
                role="group"
                aria-label={t('agent.reply.replyingTo', {
                  name: t(draft.quote.author === 'assistant' ? 'agent.reply.assistant' : 'agent.you'),
                })}
                className="flex items-center gap-2 rounded-[var(--r-row)] border border-line-soft bg-agent-block px-2 py-1.5 text-2xs text-muted"
              >
                <Icon name="reply" size={12} className="shrink-0 text-accent" />
                <button
                  type="button"
                  data-tip={t('agent.reply.jumpToQuote')}
                  title={t('agent.reply.jumpToQuote')}
                  onClick={() => jumpToMessage(draft.quote!.messageId)}
                  className="flex min-w-0 flex-1 items-center gap-1.5 text-left"
                >
                  <span className="shrink-0 font-medium text-fg/80">
                    {t(draft.quote.author === 'assistant' ? 'agent.reply.assistant' : 'agent.you')}
                  </span>
                  <span className="min-w-0 truncate text-muted">{draft.quote.text}</span>
                </button>
                <button
                  type="button"
                  aria-label={t('agent.reply.cancel')}
                  data-tip={t('agent.reply.cancel')}
                  title={t('agent.reply.cancel')}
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
                  {chat.provider
                    ? t('agent.providerMissing', { name: providerLabel })
                    : t('agent.noAgentsHint')}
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
              <div className="flex items-center gap-1.5 text-2xs text-muted">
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
            <AgentComposer
              popupBoundaryRef={popupBoundaryRef}
              dropChatId={chatId}
              outlined={initialConversation}
              contextUsage={<AgentContextUsage chatId={chatId} continuingPlan={!!pendingPlan} />}
              root={chat.root}
              draft={draft.text}
              mentions={draft.mentions}
              attachments={draft.attachments}
              onRemoveAttachment={id => {
                const item = draft.attachments?.find(attachment => attachment.id === id)
                if (item?.kind === 'pasted-text') useAgent.getState().removePastedText(chatId, id)
                else useAgent.getState().setChatDraft(chatId, {
                  attachments: draft.attachments?.filter(attachment => attachment.id !== id),
                })
              }}
              onRemovePastedText={id => useAgent.getState().removePastedText(chatId, id)}
              command={draft.command}
              commandOption={draft.commandOption}
              skills={draft.skills ?? []}
              provider={chat.provider}
              customProviderId={chat.customProviderId}
              onCustomProvider={(id) => useAgent.getState().setChatCustomProvider(chatId, id)}
              model={chat.model}
              effort={chat.effort}
              permissionMode={chat.permissionMode}
              onPermission={mode => useAgent.getState().setPermissionMode(chatId, mode)}
              running={running}
              disabled={!enabled}
              blocked={providerMissing || !!interjecting}
              pendingQuestion={pendingQuestion !== null || page?.hasPendingQuestion}
              pendingPlan={pendingPlan !== null || page?.hasUnhandledPlanAction}
              canContinuePlan={pendingPlan !== null && pendingPlan.item.actionState !== 'launching' && !running}
              autoFocusKey={focused ? `${chatId}:${focusRequest}` : undefined}
              onDraft={(text) => useAgent.getState().setComposerText(chatId, text)}
              onMentions={(mentions) => useAgent.getState().setChatDraft(chatId, { mentions })}
              onCommand={(command, option) => useAgent.getState().setChatDraft(chatId, { command, commandOption: option })}
              onSkills={(skills) => useAgent.getState().setChatDraft(chatId, { skills })}
onPasteText={(text, from, to) => useAgent.getState().insertPastedText(chatId, text, from, to)}
              onAttachFile={(file) => attachDroppedFile(chatId, chat.root, file)}
              onReadPage={browserEnabled ? () => void attachBrowserPage(chatId) : undefined}
              readPageEnabled={browserOpen}
              onProvider={(provider) => useAgent.getState().setChatProvider(chatId, provider)}
              onModel={(model) => useAgent.getState().setChatOptions(chatId, { model })}
              onEffort={(effort) => useAgent.getState().setChatOptions(chatId, { effort })}
              onStop={() => void useAgent.getState().stop(chatId)}
              onSend={() => {
                if (pendingPlan) {
                  if (!hasAgentDraftContent(draft)) return
                  resumeFollowing()
                  void useAgent.getState().continuePlan(chatId, pendingPlan.item.id, draft)
                  return
                }
                if (!hasAgentDraftContent(draft) && draft.command !== 'plan') return
                resumeFollowing()
                void useAgent.getState().sendMessage(chatId, draft)
              }}
            />
          </div>
        </div>
      </div>
    </div>
  )
}
