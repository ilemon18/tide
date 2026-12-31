// @vitest-environment jsdom
import React from 'react'
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { readTaskPage } from '../store/agent'
import type { AgentChat as Chat, AgentMessage as Message, AgentQueuedMessage } from '../store/agent'
import { projectChoice } from '../lib/agentProjectDefaults'
import type { AgentDraft } from '../lib/agentCommand'
import { attachBrowserPage } from '../lib/actions'
import { api, type AgentChatPage } from '../lib/ipc'
const listeners = vi.hoisted(() => new Set<() => void>())
const { state, initialChat, actions, settings } = vi.hoisted(() => {
  const initialChat: Chat = { v: 1, id: 'chat', title: 'Example', root: '/repo', provider: 'codex', model: '', effort: '',
    status: 'running', sessionId: null, error: null, createdAt: 0, updatedAt: 0,
    messages: [{ id: 'reply', role: 'assistant', at: 0, items: [{ id: 'text', type: 'text', text: 'Latest output' }] }],
  }
  const actions = { stop: vi.fn(), markChatFocused: vi.fn(), loadProviders: vi.fn(), loadCatalog: vi.fn(), loadPage: vi.fn(), loadHistory: vi.fn(), prefetchHistory: vi.fn().mockResolvedValue(undefined), clearHistory: vi.fn(), deleteChat: vi.fn().mockResolvedValue(true), resumeChat: vi.fn().mockResolvedValue(true), loadChat: vi.fn().mockResolvedValue(undefined), openChatTab: vi.fn(), sendMessage: vi.fn(), continuePlan: vi.fn(), continueInterrupted: vi.fn().mockResolvedValue(false), setQueuePaused: vi.fn().mockReturnValue(true), moveQueued: vi.fn(), interjectQueued: vi.fn(), removeQueued: vi.fn(), editQueued: vi.fn().mockReturnValue(true), resetChat: vi.fn().mockResolvedValue(true), newChatFrom: vi.fn() }
  const settings = { browserEnabled: false, agentEnabled: true, agentHistoryEnabled: true, shortcutOverrides: {} }
  return { initialChat, actions, settings, state: {
    chats: { chat: initialChat } as Record<string, Chat>, pages: {} as Record<string, Partial<AgentChatPage>>,
    pageLoading: {} as Record<string, boolean>, loadingChats: {} as Record<string, boolean>, deletingChats: {} as Record<string, boolean>,
    running: { chat: Date.now() } as Record<string, number>, chatDrafts: {} as Record<string, AgentDraft>,
    pausedQueues: {} as Record<string, true>,
    writeDecisions: {} as Record<string, { runId: string; waiting: boolean; canOverride: boolean; decide: (choice: string) => void }>,
    queues: {} as Record<string, AgentQueuedMessage[]>, interjecting: {} as Record<string, string>,
    historyTarget: null as { chatId: string; messageId: string; review?: true } | null,
    focusRequests: {}, localPicker: null, historyByRoot: {} as Record<string, import('../store/agent').AgentHistory>,
    providers: [{ id: 'codex', installed: true, supported: true }] as Array<{ id: string; name?: string; installed: boolean; supported: boolean }> | null,
  } }
})
const { ui, tabs, frames, observers, platform } = vi.hoisted(() => ({
  ui: { historyOpen: false, openHistory: vi.fn(), closeHistory: vi.fn(), overlay: false, confirmReq: null as object | null, confirm: vi.fn<(options: unknown) => Promise<boolean>>(), toast: vi.fn() }, tabs: { activeId: 'chat:chat', tabs: [{ id: 'chat:chat', root: '/repo' }] }, platform: { mac: false },
  frames: new Map<number, FrameRequestCallback>(), observers: [] as Array<{ callback: () => void; targets: Element[] }>,
}))
const { composerBoundary, replyRendering, planGate } = vi.hoisted(() => ({
  composerBoundary: { render: vi.fn(), value: undefined as React.RefObject<HTMLDivElement | null> | undefined },
  replyRendering: { markdown: false, render: vi.fn(), review: vi.fn() },
  planGate: { value: null as unknown },
}))
vi.mock('../store/agent', () => ({
  useAgent: Object.assign((select: (state: unknown) => unknown) => React.useSyncExternalStore(
    listener => { listeners.add(listener); return () => { listeners.delete(listener) } },
    () => select(state)), {
    getState: () => ({ ...state, ...actions }), setState: (patch: Partial<typeof state>) => Object.assign(state, patch),
  }),
  readTaskPage: vi.fn(),
  chatTabId: (id: string) => `chat:${id}`, findPendingQuestion: () => null, findPendingPlanAction: () => planGate.value,
}))
vi.mock('../store/tabs', () => ({ useTabs: (select: (state: unknown) => unknown) => select(tabs) }))
vi.mock('../store/settings', () => ({ useSettings: Object.assign((select: (state: unknown) => unknown) => select(settings), { getState: () => settings }) }))
vi.mock('../store/ui', () => ({ useUi: Object.assign((select: (state: typeof ui) => unknown) => select(ui), { getState: () => ui }) }))
vi.mock('../store/workspace', () => ({ useWorkspace: { getState: () => ({ setActiveRoot: vi.fn() }) } }))
vi.mock('../lib/paths', async importOriginal => ({
  ...await importOriginal<typeof import('../lib/paths')>(), isMac: () => platform.mac,
}))
vi.mock('../lib/actions', () => ({ openSettings: vi.fn(), attachBrowserPage: vi.fn() }))
vi.mock('@tauri-apps/api/event', () => ({ listen: async () => () => {} }))
vi.mock('../i18n', () => ({ useT: () => (key: string) => key }))
vi.mock('./AgentComposer', () => ({ AgentComposer: ({ draft, onSend, popupBoundaryRef, autoFocusKey, blockedReason }: {
  blockedReason?: string
  autoFocusKey?: string
  draft: string; onSend: () => void; popupBoundaryRef: React.RefObject<HTMLDivElement | null>
}) => {
  composerBoundary.render(draft)
  composerBoundary.value = popupBoundaryRef
  return <>
    <input aria-label="composer" data-focus-key={autoFocusKey} value={draft} readOnly onKeyDown={event => { if (event.key === 'Enter') onSend() }} />
    <button aria-label="agent.send" aria-description={blockedReason} onClick={onSend}>Send</button>
  </>
} }))
vi.mock('./AgentMessage', async () => {
  const { AgentStreamText } = await import('./AgentStreamText')
  return {
    AssistantMessage: ({ root, message, running, providerLabel, openReview }: { root: string; message: Message; running: boolean; providerLabel: string; openReview?: boolean }) => {
      replyRendering.render(message.id)
      if (openReview) replyRendering.review(message.id)
      return replyRendering.markdown
        ? <AgentStreamText root={root} text={message.items?.find(item => item.type === 'text')?.text ?? ''} live={running} />
        : <div data-root={root} data-provider={providerLabel}>Latest output</div>
    },
    UserMessage: (_props: { chatId: string }) => null,
  }
})
vi.mock('./AgentContextUsage', () => ({ AgentContextUsage: () => null }))
vi.mock('./AgentTaskSummaryDialog', () => ({
  default: ({ id, hasEarlier }: { id: string; hasEarlier: boolean }) => <div role="dialog">{id + '-' + hasEarlier}</div>,
}))
vi.mock('./AgentPickers', () => ({ ModelPicker: () => null, CustomProviderPicker: () => null }))
vi.mock('./Icon', () => ({ Icon: () => null }))
import { AgentChat } from './AgentChat'
beforeEach(() => {
  vi.clearAllMocks()
  replyRendering.markdown = false
  frames.clear()
  observers.length = 0
  let frameId = 0
  vi.stubGlobal('requestAnimationFrame', (callback: FrameRequestCallback) => { frames.set(++frameId, callback); return frameId })
  vi.stubGlobal('cancelAnimationFrame', (id: number) => { frames.delete(id) })
  vi.stubGlobal('PointerEvent', MouseEvent)
  vi.stubGlobal('ResizeObserver', class {
    entry: { callback: () => void; targets: Element[] }
    constructor(callback: () => void) { this.entry = { callback, targets: [] }; observers.push(this.entry) }
    observe(target: Element) { this.entry.targets.push(target) }
    disconnect() {}
  })
  tabs.activeId = 'chat:chat'
  ui.historyOpen = false
  ui.overlay = false
  ui.confirmReq = null
  ui.confirm.mockReset().mockResolvedValue(false)
  platform.mac = false
  state.historyTarget = null
  state.chats.chat = structuredClone(initialChat)
  state.running = { chat: Date.now() }
  state.pages = {}
  state.pageLoading = {}
  state.loadingChats = {}
  state.deletingChats = {}
  state.chatDrafts = {}
  state.queues = {}
  state.pausedQueues = {}
  state.writeDecisions = {}
  state.interjecting = {}
  actions.moveQueued.mockClear()
  actions.setQueuePaused.mockClear()
  state.historyByRoot = {}
  state.providers = [{ id: 'codex', installed: true, supported: true }]
  settings.browserEnabled = false
  settings.agentEnabled = true
  settings.agentHistoryEnabled = true
  planGate.value = null
  actions.loadHistory.mockClear()
  actions.clearHistory.mockClear()
  actions.resumeChat.mockClear()
  actions.loadChat.mockClear()
  actions.openChatTab.mockClear()
  actions.editQueued.mockClear()
  actions.sendMessage.mockReset()
})
afterEach(() => { cleanup(); vi.unstubAllGlobals(); vi.useRealTimers() })
function openMore() {
  fireEvent.click(screen.getByRole('button', { name: 'agent.moreActions' }))
}

it('offers explicit parallel writes only for overridable conflicts and keeps waiting cancellable', () => {
  const decide = vi.fn()
  state.writeDecisions.chat = { runId: 'run', waiting: false, canOverride: true, decide }
  const { rerender } = render(<AgentChat chatId="chat" />)
  expect(screen.getByText('agent.write.risk')).toBeTruthy()
  for (const [key, action] of [['agent.write.wait', 'wait'], ['agent.write.readOnly', 'read-only'],
    ['flow.variants', 'variants'], ['agent.write.parallel', 'parallel']]) {
    fireEvent.click(screen.getByRole('button', { name: key }))
    expect(decide).toHaveBeenLastCalledWith(action)
  }
  state.writeDecisions.chat = { ...state.writeDecisions.chat, canOverride: false }
  rerender(<AgentChat chatId="chat" />)
  expect(screen.queryByText('agent.write.parallel')).toBeNull()
  expect(screen.getByText('agent.write.exclusive')).toBeTruthy()
  state.writeDecisions.chat = { ...state.writeDecisions.chat, waiting: true }
  rerender(<AgentChat chatId="chat" />)
  expect(screen.getByText('agent.write.waiting')).toBeTruthy()
  fireEvent.click(screen.getByRole('button', { name: 'common.cancel' }))
  expect(decide).toHaveBeenLastCalledWith('cancel')
})

it('keeps frequent actions visible and dismisses extra actions before stopping a turn', () => {
  render(<AgentChat chatId="chat" />)
  for (const name of ['agent.findChat', 'agent.history.title', 'agent.newChat']) {
    expect(screen.getByRole('button', { name })).toBeTruthy()
  }
  expect(screen.queryByRole('button', { name: 'agent.summary.title' })).toBeNull()
  expect(screen.queryByRole('button', { name: 'agent.project.label' })).toBeNull()
  openMore()
  expect(screen.getByRole('menu')).toBeTruthy()
  fireEvent.keyDown(window, { key: 'Escape' })
  expect(screen.queryByRole('menu')).toBeNull()
  expect(actions.stop).not.toHaveBeenCalled()
})

it('attaches a browser page to the current draft only when the browser is open and the chat is idle', async () => {
  state.chats.chat.status = 'idle'
  const { rerender } = render(<AgentChat chatId="chat" />)
  openMore()
  expect(screen.queryByRole('button', { name: 'browser.read' })).toBeNull()

  const browser = vi.spyOn(api, 'browserState').mockResolvedValue({ open: true, url: 'https://example.com' })
  settings.browserEnabled = true
  rerender(<AgentChat chatId="chat" />)
  const button = screen.getByRole<HTMLButtonElement>('button', { name: 'browser.read' })
  expect(button.disabled).toBe(true)
  await act(async () => { await Promise.resolve() })
  browser.mockRestore()
  fireEvent.click(button)
  expect(attachBrowserPage).toHaveBeenCalledWith('chat')
  expect(actions.sendMessage).not.toHaveBeenCalled()

  state.chats.chat.status = 'running'
  rerender(<AgentChat chatId="chat" />)
  openMore()
  expect(screen.getByRole<HTMLButtonElement>('button', { name: 'browser.read' }).disabled).toBe(true)
})

it('opens summaries only for idle chats and releases the dialog when the pane is hidden', async () => {
  const { rerender } = render(<AgentChat chatId="chat" />)
  openMore()
  const button = () => screen.getByRole('button', { name: 'agent.summary.title' })
  expect(button().hasAttribute('disabled')).toBe(true)
  state.chats.chat = { ...initialChat, status: 'idle' }
  state.pages.chat = { hasEarlier: true }
  settings.agentHistoryEnabled = false
  rerender(<AgentChat chatId="chat" />)
  fireEvent.click(button())
  expect((await screen.findByRole('dialog')).textContent).toBe('chat-true')
  rerender(<AgentChat chatId="chat" visible={false} />)
  rerender(<AgentChat chatId="chat" />)
  expect(screen.queryByRole('dialog')).toBeNull()
  expect(actions.loadPage).not.toHaveBeenCalled()
  expect(actions.sendMessage).not.toHaveBeenCalled()
})

it('requests composer focus only for the active pane after a split is restored', () => {
  tabs.activeId = 'file'
  const { rerender } = render(<AgentChat chatId="chat" />)
  expect(screen.getByLabelText('composer').hasAttribute('data-focus-key')).toBe(false)
  tabs.activeId = 'chat:chat'
  rerender(<AgentChat chatId="chat" />)
  expect(screen.getByLabelText('composer').getAttribute('data-focus-key')).toBe('chat:0')
})

it('lets the current project remember its choices only after the turn ends', () => {
  const { rerender } = render(<AgentChat chatId="chat" />)
  openMore()
  const toggle = screen.getByRole('button', { name: 'agent.project.label' }) as HTMLButtonElement
  expect(toggle.disabled).toBe(true)
  state.chats.chat = { ...initialChat, status: 'idle', model: 'chosen', effort: 'high' }
  state.running = {}
  rerender(<AgentChat chatId="chat" />)
  fireEvent.click(toggle)
  expect(projectChoice('/repo')).toEqual({ provider: 'codex', model: 'chosen', effort: 'high' })
  openMore()
  fireEvent.click(screen.getByRole('button', { name: 'agent.project.label', pressed: true }))
  expect(projectChoice('/repo')).toBeNull()
  expect(state.chats.chat.model).toBe('chosen')
})

it('forwards a review request only once when the matching pane becomes visible', () => {
  state.chats.chat = { ...state.chats.chat, status: 'idle' }
  state.historyTarget = { chatId: 'chat', messageId: 'reply', review: true }
  const { container, rerender } = render(<AgentChat chatId="chat" visible={false} />)
  expect(replyRendering.review).not.toHaveBeenCalled()
  container.querySelector<HTMLElement>('[data-agent-message="reply"]')!.scrollIntoView = vi.fn()
  rerender(<AgentChat chatId="chat" visible />)
  expect(state.historyTarget).toBeNull()
  rerender(<AgentChat chatId="chat" visible />)
  expect(replyRendering.review).toHaveBeenCalledExactlyOnceWith('reply')
})

it('centers a search hit once when its pane becomes visible', () => {
  state.historyTarget = { chatId: 'chat', messageId: 'reply' }
  const { container, rerender } = render(<AgentChat chatId="chat" visible={false} />)
  const row = container.querySelector<HTMLElement>('[data-agent-message="reply"]')!
  row.scrollIntoView = vi.fn()
  rerender(<AgentChat chatId="chat" visible />)
  expect(row.scrollIntoView).toHaveBeenCalledWith({ block: 'center', behavior: 'auto' })
  expect(state.historyTarget).toBeNull()
})

it('opens the history drawer without opening a dialog or loading history in the chat', () => {
  const { rerender } = render(<AgentChat chatId="chat" />)
  fireEvent.click(screen.getByRole('button', { name: 'agent.history.title' }))
  expect(ui.openHistory).toHaveBeenCalledOnce()
  expect(screen.queryByRole('dialog')).toBeNull()
  expect(actions.loadHistory).not.toHaveBeenCalled()
  settings.agentHistoryEnabled = false
  rerender(<AgentChat chatId="chat" />)
  expect(screen.queryByRole('button', { name: 'agent.history.title' })).toBeNull()
})

it.each([
  { stored: 'codex', current: 'claude', catalogName: undefined, expected: 'Codex' },
  { stored: 'claude', current: 'codex', catalogName: undefined, expected: 'Claude Code' },
  { stored: undefined, current: 'claude', catalogName: undefined, expected: 'Claude Code' },
  { stored: 'custom', current: 'codex', catalogName: undefined, expected: 'custom' },
  { stored: 'codex', current: 'claude', catalogName: 'Installed Codex', expected: 'Installed Codex' },
])('passes the saved or legacy provider name to replies: $expected', ({ stored, current, catalogName, expected }) => {
  state.chats.chat = { ...initialChat, provider: current,
    messages: [{ ...initialChat.messages[0], provider: stored }] }
  state.providers = catalogName ? [{ id: 'codex', name: catalogName, installed: true, supported: true }] : []
  const { rerender } = render(<AgentChat chatId="chat" />)
  expect(screen.getByText('Latest output').getAttribute('data-provider')).toBe(expected)
  state.providers = null
  rerender(<AgentChat chatId="chat" />)
  expect(screen.getByText('Latest output').getAttribute('data-provider'))
    .toBe(stored === 'codex' ? 'Codex' : expected)
})

it.each(['Enter', 'click'])('keeps an empty composer mounted after the first send by %s', inputMethod => {
  emptyChat()
  const draft = { text: 'First message', mentions: [] }
  state.chatDrafts.chat = draft
  const { rerender } = render(<AgentChat chatId="chat" />)
  const input = screen.getByRole('textbox') as HTMLInputElement
  expect(input.value).toBe('First message')
  actions.sendMessage.mockImplementation(() => {
    state.chatDrafts.chat = { text: '', mentions: [] }
    state.chats.chat = { ...state.chats.chat, status: 'running', messages: [
      { id: 'user', role: 'user', at: 1, text: draft.text },
      { id: 'reply', role: 'assistant', at: 1, provider: 'codex', items: [] },
    ] }
    rerender(<AgentChat chatId="chat" />)
  })
  if (inputMethod === 'Enter') fireEvent.keyDown(input, { key: 'Enter' })
  else fireEvent.click(screen.getByRole('button', { name: 'agent.send' }))
  expect(actions.sendMessage).toHaveBeenCalledExactlyOnceWith('chat', draft)
  expect(screen.getByRole('textbox')).toBe(input)
  expect(input.value).toBe('')
  expect(screen.queryByRole('heading', { name: 'agent.empty' })).toBeNull()
})

it('continues a pending plan from the composer instead of sending a normal message', () => {
  emptyChat()
  const item = { id: 'plan-action', type: 'plan' as const, text: 'Plan', resolved: false }
  planGate.value = {
    message: { id: 'plan-message', role: 'assistant' as const, at: 1, items: [item] },
    item,
  }
  state.chatDrafts.chat = { text: 'Cover retries', mentions: [] }
  render(<AgentChat chatId="chat" />)
  fireEvent.keyDown(screen.getByRole('textbox'), { key: 'Enter' })
  expect(actions.continuePlan).toHaveBeenCalledExactlyOnceWith('chat', 'plan-action', state.chatDrafts.chat)
  expect(actions.sendMessage).not.toHaveBeenCalled()
})

it('keeps chat Escape available while the history drawer is open and focus is outside it', () => {
  render(<AgentChat chatId="chat" />)
  ui.historyOpen = true
  fireEvent.keyDown(window, { key: 'Escape' })
  expect(actions.stop).toHaveBeenCalledExactlyOnceWith('chat')
})

it('pauses follow observers, focus and Escape while hidden and resumes them on reveal', () => {
  const { rerender } = render(<AgentChat chatId="chat" visible={false} />)
  expect(observers).toHaveLength(0)
  expect(actions.markChatFocused).not.toHaveBeenCalled()
  fireEvent.keyDown(window, { key: 'Escape' })
  expect(actions.stop).not.toHaveBeenCalled()

  rerender(<AgentChat chatId="chat" visible />)
  expect(observers.length).toBeGreaterThan(0)
  expect(actions.markChatFocused).toHaveBeenCalledWith('chat')
  fireEvent.keyDown(window, { key: 'Escape' })
  expect(actions.stop).toHaveBeenCalledExactlyOnceWith('chat')
})

it('leaves Escape to the history drawer when its search field has focus', () => {
  render(<AgentChat chatId="chat" />)
  const drawer = document.createElement('div')
  drawer.setAttribute('data-history-drawer', '')
  const input = document.createElement('input')
  drawer.append(input)
  document.body.append(drawer)
  input.focus()
  fireEvent.keyDown(input, { key: 'Escape' })
  expect(actions.stop).not.toHaveBeenCalled()
  drawer.remove()
})

it('keeps the transcript before the composer without a separate running strip', () => {
  const { container } = render(<AgentChat chatId="chat" />)
  const output = screen.getByText('Latest output')
  expect(screen.queryByText('agent.status.running')).toBeNull()
  expect(output.compareDocumentPosition(screen.getByRole('textbox')) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
  expect(container.querySelector('.overflow-y-auto')?.contains(output)).toBe(true)
  expect(output.getAttribute('data-root')).toBe('/repo')
})

it('bounds composer suggestions to the content below the conversation header', () => {
  const { container } = render(<AgentChat chatId="chat" />)
  const content = container.querySelector('[data-agent-content]')!
  expect(composerBoundary.value?.current).toBe(content)
  expect(content.contains(screen.getByText('Example'))).toBe(false)
  expect(content.contains(screen.getByRole('textbox'))).toBe(true)
})

it('renders every loaded row without estimated intrinsic heights', () => {
  state.chats.chat.messages.unshift({ id: 'previous', role: 'assistant', at: 0, completion: 'completed' })
  const { container } = render(<AgentChat chatId="chat" />)
  const previous = container.querySelector<HTMLElement>('[data-agent-message="previous"]')!
  const live = container.querySelector<HTMLElement>('[data-agent-message="reply"]')!
  const { el } = scrollMetrics(container)
  flushFrames()
  expect(previous.style.contentVisibility).toBe('')
  expect(previous.style.containIntrinsicSize).toBe('')
  expect(live.style.contentVisibility).toBe('')
  expect(live.style.containIntrinsicSize).toBe('')
  expect(el.style.overflowAnchor).toBe('none')
})

it('keeps the conversation title and provider without a duplicate result label', () => {
  state.chats.chat.status = 'error'
  render(<AgentChat chatId="chat" />)
  expect(screen.getByText('Example')).toBeTruthy()
  expect(screen.getByText('Codex')).toBeTruthy()
  expect(document.querySelector('[style*="mask-image"]')).toBeTruthy()
  expect(screen.queryByText('agent.status.failed')).toBeNull()
})

function emptyChat() {
  state.chats.chat = { ...state.chats.chat, status: 'idle', messages: [] }
}

it('keeps composer focus after the first message', () => {
  emptyChat()
  const { rerender } = render(<AgentChat chatId="chat" />)
  expect(screen.getByRole('heading', { name: 'agent.empty' })).toBeTruthy()
  const input = screen.getByRole('textbox')
  input.focus()
  state.chats.chat = structuredClone(initialChat)
  rerender(<AgentChat chatId="chat" />)
  expect(screen.queryByRole('heading', { name: 'agent.empty' })).toBeNull()
  expect(screen.getByRole('textbox')).toBe(input)
  expect(document.activeElement).toBe(input)
})

it.each([
  { total: 10 }, { hasEarlier: true }, { hasLater: true },
  { hasPendingQuestion: true }, { hasUnhandledPlanAction: true },
])('does not show a new conversation for unloaded history: %j', page => {
  emptyChat()
  state.pages.chat = page
  render(<AgentChat chatId="chat" />)
  expect(screen.queryByRole('heading', { name: 'agent.empty' })).toBeNull()
})

it.each(['loading', 'paging', 'running', 'session'] as const)('does not show a new conversation during %s', phase => {
  emptyChat()
  if (phase === 'loading') state.loadingChats.chat = true
  if (phase === 'paging') state.pageLoading.chat = true
  if (phase === 'running') state.chats.chat.status = 'running'
  if (phase === 'session') state.chats.chat.sessionId = 'existing-session'
  render(<AgentChat chatId="chat" />)
  expect(screen.queryByRole('heading', { name: 'agent.empty' })).toBeNull()
})

it('keeps errors and missing-provider guidance visible in the centered layout', () => {
  emptyChat()
  state.chats.chat.error = 'Launch failed'
  state.providers = [{ id: 'codex', installed: false, supported: true }]
  render(<AgentChat chatId="chat" />)
  expect(screen.getByRole('alert').textContent).toBe('Launch failed')
  expect(screen.getByText('agent.providerMissing')).toBeTruthy()
  expect(screen.getByLabelText('agent.send').getAttribute('aria-description')).toBe('agent.providerMissing')
})

function domRect(top: number, height = 100, width = 800): DOMRect {
  return { x: 0, y: top, top, left: 0, right: width, bottom: top + height, width, height, toJSON: () => ({}) }
}
function scrollMetrics(container: HTMLElement) {
  const el = container.querySelector<HTMLDivElement>('.h-full.overflow-y-auto')!
  const metrics = { height: 1000, viewport: 200, top: 800, growth: 0, extra: 0, writes: 0 }
  Object.defineProperties(el, {
    scrollHeight: { configurable: true, get: () => metrics.height + metrics.extra },
    clientHeight: { configurable: true, get: () => metrics.viewport },
    scrollTop: { configurable: true, get: () => metrics.top,
      set: (value: number) => {
        metrics.writes++
        metrics.top = Math.max(0, Math.min(value, metrics.height + metrics.extra - metrics.viewport))
        metrics.extra += metrics.growth
      } },
  })
  return { el, metrics }
}
function flushFrames() {
  // A settle pass can chain another frame when late layout still leaves a gap. Drain the chain so
  // assertions never read a half-settled scroll position.
  for (let pass = 0; pass < 8 && frames.size > 0; pass += 1) {
    act(() => {
      const callbacks = [...frames.values()]
      frames.clear()
      for (const callback of callbacks) callback(0)
    })
  }
}
function updateOutput() {
  state.chats.chat = { ...state.chats.chat, messages: [...state.chats.chat.messages] }
}

it.each([false, true])('uses the active chat modifier+Down shortcut without Shift (mac=%s)', mac => {
  platform.mac = mac
  const { container } = render(<AgentChat chatId="chat" />)
  const { el, metrics } = scrollMetrics(container)
  flushFrames()
  fireEvent.wheel(el, { deltaY: -100 })
  metrics.top = 200
  fireEvent.scroll(el)
  expect(screen.getByRole('button', { name: 'agent.jumpToLatest' }).getAttribute('data-tip'))
    .toBe(`agent.jumpToLatest (${mac ? '⌘↓' : 'Ctrl+↓'})`)
  fireEvent.keyDown(screen.getByRole('textbox'), { key: 'ArrowDown', ctrlKey: !mac, metaKey: mac })
  expect(metrics.top).toBe(800)
  expect(screen.queryByRole('button', { name: 'agent.jumpToLatest' })).toBeNull()
})

it.each(['inactive', 'overlay', 'composition', 'prevented', 'shift', 'alt', 'repeat', 'ime229'])(
  'does not jump for %s keyboard events', reason => {
    const { container, rerender } = render(<AgentChat chatId="chat" />)
    const { el, metrics } = scrollMetrics(container)
    flushFrames()
    fireEvent.wheel(el, { deltaY: -100 })
    metrics.top = 200
    fireEvent.scroll(el)
    if (reason === 'inactive') { tabs.activeId = 'other'; rerender(<AgentChat chatId="chat" />) }
    if (reason === 'overlay') ui.overlay = true
    const event = new KeyboardEvent('keydown', { key: 'ArrowDown', ctrlKey: true, bubbles: true, cancelable: true,
      isComposing: reason === 'composition', shiftKey: reason === 'shift', altKey: reason === 'alt',
      repeat: reason === 'repeat', keyCode: reason === 'ime229' ? 229 : 0 })
    if (reason === 'prevented') event.preventDefault()
    fireEvent(screen.getByRole('textbox'), event)
    expect(metrics.top).toBe(200)
  },
)

it('follows committed output, deferred content, viewport resizing and final output after Enter', () => {
  state.chatDrafts.chat = { text: 'Next message', mentions: [] }
  const { container, rerender } = render(<AgentChat chatId="chat" />)
  const { el, metrics } = scrollMetrics(container)
  flushFrames()
  fireEvent.wheel(el, { deltaY: -100 })
  metrics.top = 100
  fireEvent.scroll(el)
  fireEvent.keyDown(screen.getByRole('textbox'), { key: 'Enter' })
  expect(actions.sendMessage).toHaveBeenCalledWith('chat', state.chatDrafts.chat)
  expect(metrics.top).toBe(800)
  metrics.height = 1400
  // A growth-generated scroll event must not clear following intent.
  fireEvent.scroll(el)
  updateOutput()
  rerender(<AgentChat chatId="chat" />)
  expect(metrics.top).toBe(1200)
  metrics.height = 1800
  const observer = observers.find(entry => entry.targets.includes(el))!
  expect(observer.targets).toContain(el.firstElementChild)
  act(() => observer.callback())
  flushFrames()
  expect(metrics.top).toBe(1600)
  metrics.viewport = 100
  act(() => observer.callback())
  flushFrames()
  expect(metrics.top).toBe(1700)
  metrics.height = 2000
  state.chats.chat = { ...state.chats.chat, status: 'idle' }
  rerender(<AgentChat chatId="chat" />)
  flushFrames()
  expect(metrics.top).toBe(1900)
})

it('keeps following after a shrink and regrowth deliver an upward layout scroll after Enter', () => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
  state.chatDrafts.chat = { text: 'Next message', mentions: [] }
  const { container, rerender } = render(<AgentChat chatId="chat" />)
  const { el, metrics } = scrollMetrics(container)
  flushFrames()
  fireEvent.wheel(el, { deltaY: -100 })
  metrics.top = 100
  fireEvent.scroll(el)
  fireEvent.keyDown(screen.getByRole('textbox'), { key: 'Enter' })
  flushFrames()
  expect(metrics.top).toBe(800)

  // The browser clamps the old offset, but delivers its scroll event after content grows again.
  metrics.height = 600
  el.scrollTop = metrics.top
  expect(metrics.top).toBe(400)
  metrics.height = 1400
  fireEvent.scroll(el)
  expect(screen.queryByRole('button', { name: 'agent.jumpToLatest' })).toBeNull()
  flushFrames()
  expect(metrics.top).toBe(1200)

  metrics.height = 1800
  updateOutput()
  rerender(<AgentChat chatId="chat" />)
  act(() => observers.find(entry => entry.targets.includes(el))!.callback())
  flushFrames()
  expect(metrics.top).toBe(1600)
})

it('anchors the first send after the hidden transcript becomes visible and its layout settles', () => {
  emptyChat()
  state.chatDrafts.chat = { text: 'First message', mentions: [] }
  const { container, rerender } = render(<AgentChat chatId="chat" />)
  const { el, metrics } = scrollMetrics(container)
  metrics.height = 0
  metrics.viewport = 0
  metrics.top = 0
  flushFrames()
  const input = screen.getByRole('textbox')
  fireEvent.keyDown(input, { key: 'Enter' })
  expect(actions.sendMessage).toHaveBeenCalledWith('chat', state.chatDrafts.chat)

  state.chats.chat = structuredClone(initialChat)
  metrics.height = 1400
  metrics.viewport = 200
  rerender(<AgentChat chatId="chat" />)
  expect(screen.getByRole('textbox')).toBe(input)
  expect(screen.queryByRole('heading', { name: 'agent.empty' })).toBeNull()
  expect(metrics.top).toBe(1200)

  metrics.height = 1800
  act(() => observers.find(entry => entry.targets.includes(el))!.callback())
  flushFrames()
  expect(metrics.top).toBe(1600)
})

it('follows the resized transcript when another send adds a queued card during a running turn', () => {
  state.chatDrafts.chat = { text: 'Queued work', mentions: [] }
  const { container, rerender } = render(<AgentChat chatId="chat" />)
  const { el, metrics } = scrollMetrics(container)
  flushFrames()
  fireEvent.wheel(el, { deltaY: -100 })
  metrics.top = 100
  fireEvent.scroll(el)
  fireEvent.keyDown(screen.getByRole('textbox'), { key: 'Enter' })
  expect(metrics.top).toBe(800)
  expect(actions.sendMessage).toHaveBeenCalledWith('chat', state.chatDrafts.chat)

  state.queues.chat = [{ id: 'queued', ...state.chatDrafts.chat }]
  metrics.viewport = 120
  rerender(<AgentChat chatId="chat" />)
  expect(screen.getByText('Queued work')).toBeTruthy()
  act(() => observers.find(entry => entry.targets.includes(el))!.callback())
  flushFrames()
  expect(metrics.top).toBe(880)

  metrics.height = 1600
  updateOutput()
  rerender(<AgentChat chatId="chat" />)
  flushFrames()
  expect(metrics.top).toBe(1480)
})

it('pauses for scrollbar dragging, keeps the reading position during output and resumes after Enter', () => {
  state.chatDrafts.chat = { text: 'Next message', mentions: [] }
  const { container, rerender } = render(<AgentChat chatId="chat" />)
  const { el, metrics } = scrollMetrics(container)
  flushFrames()
  fireEvent.pointerDown(el, { button: 0 })
  metrics.top = 200
  fireEvent.scroll(el)
  fireEvent.pointerUp(el)
  metrics.height = 1400
  updateOutput()
  rerender(<AgentChat chatId="chat" />)
  act(() => observers.find(entry => entry.targets.includes(el))!.callback())
  flushFrames()
  expect(metrics.top).toBe(200)
  expect(screen.getByRole('button', { name: 'agent.jumpToLatest' })).toBeTruthy()

  fireEvent.keyDown(screen.getByRole('textbox'), { key: 'Enter' })
  expect(metrics.top).toBe(1200)
  expect(screen.queryByRole('button', { name: 'agent.jumpToLatest' })).toBeNull()
})

it('opens a restored idle history at the newest message and stays pinned until the reader scrolls', () => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
  state.chats.chat = { ...state.chats.chat, status: 'idle' }
  state.pages.chat = { hasEarlier: true }
  const { container, rerender } = render(<AgentChat chatId="chat" />)
  const { el, metrics } = scrollMetrics(container)
  metrics.top = 0
  flushFrames()
  expect(metrics.top).toBe(800)
  expect(screen.queryByRole('button', { name: 'agent.jumpToLatest' })).toBeNull()

  // Late Markdown, image or font layout still lands at the true end while nobody has scrolled.
  metrics.height = 1600
  updateOutput()
  rerender(<AgentChat chatId="chat" />)
  act(() => observers.find(entry => entry.targets.includes(el))!.callback())
  flushFrames()
  expect(metrics.top).toBe(1400)

  // Native scrollbar drags may deliver only scroll events; the reader's position must hold.
  fireEvent.wheel(el, { deltaY: -100 })
  metrics.top = 200
  fireEvent.scroll(el)
  expect(metrics.top).toBe(200)
  expect(screen.getByRole('button', { name: 'agent.jumpToLatest' })).toBeTruthy()
  expect(el.style.overflowAnchor).toBe('auto')

  // Once released, idle output growth must not pull the parked reader back.
  metrics.height = 2000
  updateOutput()
  rerender(<AgentChat chatId="chat" />)
  act(() => observers.find(entry => entry.targets.includes(el))!.callback())
  flushFrames()
  expect(metrics.top).toBe(200)

  // Returning to the end resumes following.
  metrics.top = 1800
  fireEvent.scroll(el)
  expect(screen.queryByRole('button', { name: 'agent.jumpToLatest' })).toBeNull()
  metrics.height = 2400
  act(() => observers.find(entry => entry.targets.includes(el))!.callback())
  flushFrames()
  expect(metrics.top).toBe(2200)
})

it('retries a missing chat only in its tab project', () => {
  delete state.chats.chat
  render(<AgentChat chatId="chat" />)
  fireEvent.click(screen.getByRole('button', { name: 'common.retry' }))
  expect(actions.loadChat).toHaveBeenCalledWith('chat', '/repo')
})

it('refreshes just the live reply until an earlier message changes', () => {
  const tail = initialChat.messages[0]
  const earlier = { ...tail, id: 'earlier' }
  state.chats.chat = { ...initialChat, messages: [earlier, tail] }
  const { rerender } = render(<AgentChat chatId="chat" />)
  replyRendering.render.mockClear()
  state.chats.chat = { ...initialChat, messages: [earlier, { ...tail }] }
  rerender(<AgentChat chatId="chat" />)
  expect(replyRendering.render).toHaveBeenCalledExactlyOnceWith('reply')
  state.chats.chat = { ...initialChat, messages: [{ ...earlier }, tail] }
  rerender(<AgentChat chatId="chat" />)
  expect(replyRendering.render).toHaveBeenCalledWith('earlier')
})

it('reuses transcript rows across draft edits and refreshes them on new output', () => {
  const { rerender } = render(<AgentChat chatId="chat" />)
  replyRendering.render.mockClear()
  state.chatDrafts.chat = { text: 'draft', mentions: [] }
  act(() => { for (const listener of [...listeners]) listener() })
  expect(replyRendering.render).not.toHaveBeenCalled()
  expect(composerBoundary.render).toHaveBeenLastCalledWith('draft')
  composerBoundary.render.mockClear()
  state.chats.chat = { ...initialChat, messages: structuredClone(initialChat.messages) }
  rerender(<AgentChat chatId="chat" />)
  expect(replyRendering.render).toHaveBeenCalledWith('reply')
  expect(composerBoundary.render).not.toHaveBeenCalled()
  state.chats.chat = { ...state.chats.chat, model: 'next' }
  rerender(<AgentChat chatId="chat" />)
  expect(composerBoundary.render).toHaveBeenCalledWith('draft')
})

it('starts at the end when chat data arrives after the component mounts', () => {
  const chat = state.chats.chat
  delete state.chats.chat
  state.loadingChats.chat = true
  const { container, rerender } = render(<AgentChat chatId="chat" />)
  expect(container.querySelector('.h-full.overflow-y-auto')).toBeNull()
  state.chats.chat = chat
  state.loadingChats.chat = false
  rerender(<AgentChat chatId="chat" />)
  const { metrics } = scrollMetrics(container)
  metrics.top = 0
  flushFrames()
  expect(metrics.top).toBe(800)
})

it('pauses when a scrollbar drag targets a child in the right gutter', () => {
  const { container, rerender } = render(<AgentChat chatId="chat" />)
  const { el, metrics } = scrollMetrics(container)
  flushFrames()
  el.getBoundingClientRect = () => domRect(0, 200, 300)
  Object.defineProperties(el, {
    offsetWidth: { configurable: true, value: 300 },
    clientWidth: { configurable: true, value: 286 },
  })
  fireEvent.pointerDown(screen.getByText('Latest output'), { button: 0, clientX: 295 })
  metrics.top = 400
  fireEvent.scroll(el)
  metrics.height = 1600
  updateOutput()
  rerender(<AgentChat chatId="chat" />)
  act(() => observers.find(entry => entry.targets.includes(el))!.callback())
  flushFrames()
  expect(metrics.top).toBe(400)
  expect(screen.getByRole('button', { name: 'agent.jumpToLatest' })).toBeTruthy()
})

it('keeps the first visible row in place when an earlier page is prepended', () => {
  state.chats.chat.messages = [
    { id: 'a', role: 'assistant', at: 0, items: [{ id: 'ta', type: 'text', text: 'A' }] },
    { id: 'b', role: 'assistant', at: 1, items: [{ id: 'tb', type: 'text', text: 'B' }] },
  ]
  const { container, rerender } = render(<AgentChat chatId="chat" />)
  const { el, metrics } = scrollMetrics(container)
  flushFrames()
  const tops: Record<string, number> = { a: 100, b: 300 }
  const originalRect = HTMLElement.prototype.getBoundingClientRect
  HTMLElement.prototype.getBoundingClientRect = function (this: HTMLElement) {
    const id = this.dataset?.agentMessage
    return domRect(id ? tops[id] ?? 0 : 0, 200)
  }
  try {
    fireEvent.wheel(el, { deltaY: -100 })
    metrics.top = 800
    fireEvent.scroll(el)

    tops.z = 0
    tops.a = 200
    tops.b = 400
    metrics.height = 1400
    state.chats.chat = { ...state.chats.chat, messages: [
      { id: 'z', role: 'assistant', at: 0, items: [{ id: 'tz', type: 'text', text: 'Z' }] },
      ...state.chats.chat.messages,
    ] }
    rerender(<AgentChat chatId="chat" />)
    expect(metrics.top).toBe(900)
  } finally {
    HTMLElement.prototype.getBoundingClientRect = originalRect
  }
})

it('keeps following when message content is pressed', () => {
  const { container, rerender } = render(<AgentChat chatId="chat" />)
  const { el, metrics } = scrollMetrics(container)
  flushFrames()
  fireEvent.pointerDown(screen.getByText('Latest output'), { button: 0 })
  metrics.height = 1400
  updateOutput()
  rerender(<AgentChat chatId="chat" />)
  flushFrames()
  expect(metrics.top).toBe(1200)
  expect(screen.queryByRole('button', { name: 'agent.jumpToLatest' })).toBeNull()
})

it.each([
  { format: 'code block', prefix: '`', text: '```ts\nconst value = 1\n```\n\nMore', selector: 'pre code' },
  { format: 'table', prefix: '|', text: '| Name | Value |\n| --- | --- |\n| answer | 42 |\n\nMore', selector: 'table' },
])('follows a batched Markdown $format commit and its later layout growth', async ({ prefix, text, selector }) => {
  vi.useFakeTimers()
  replyRendering.markdown = true
  const message = state.chats.chat.messages[0]
  message.items = [{ id: 'text', type: 'text', text: prefix }]
  const { container, rerender } = render(<AgentChat chatId="chat" />)
  const { el, metrics } = scrollMetrics(container)
  flushFrames()
  expect(el.querySelector(selector)).toBeNull()

  message.items = [{ id: 'text', type: 'text', text }]
  updateOutput()
  rerender(<AgentChat chatId="chat" />)
  flushFrames()
  expect(metrics.top).toBe(800)
  // Batched stream text renders with the store update; the typewriter deferral is gone.
  expect(el.querySelector(selector)).toBeTruthy()

  // Layout growth after the commit still re-follows through the resize notification alone.
  metrics.height = 1800
  act(() => {
    observers.find(entry => entry.targets.includes(el))!.callback()
    vi.advanceTimersByTime(1000)
  })
  expect(metrics.top).toBe(1600)
  expect(screen.queryByRole('button', { name: 'agent.jumpToLatest' })).toBeNull()

  // Further batches update the existing formatted text node, rather than replacing the Markdown tree.
  message.items = [{ id: 'text', type: 'text', text: text + ' output' }]
  updateOutput()
  rerender(<AgentChat chatId="chat" />)
  flushFrames()
  metrics.height = 2200
  act(() => {
    observers.find(entry => entry.targets.includes(el))!.callback()
    vi.advanceTimersByTime(1000)
  })
  flushFrames()
  expect(el.textContent).toContain('More output')
  expect(metrics.top).toBe(2000)
})

it('keeps the reading position when deferred code formatting commits after following was paused', async () => {
  vi.useFakeTimers()
  replyRendering.markdown = true
  const message = state.chats.chat.messages[0]
  message.items = [{ id: 'text', type: 'text', text: '`' }]
  const { container, rerender } = render(<AgentChat chatId="chat" />)
  const { el, metrics } = scrollMetrics(container)
  flushFrames()
  message.items = [{ id: 'text', type: 'text', text: '```ts\nconst value = 1\n```' }]
  updateOutput()
  rerender(<AgentChat chatId="chat" />)
  flushFrames()

  fireEvent.wheel(el, { deltaY: -100 })
  metrics.top = 200
  fireEvent.scroll(el)
  await act(async () => {
    metrics.height = 1800
    vi.advanceTimersByTime(1000)
  })
  expect(el.querySelector('pre code')?.textContent).toBe('const value = 1')
  flushFrames()
  expect(metrics.top).toBe(200)
  expect(screen.getByRole('button', { name: 'agent.jumpToLatest' })).toBeTruthy()
})

it('keeps the completed reply at the bottom after its final layout settles', () => {
  const { container, rerender } = render(<AgentChat chatId="chat" />)
  const { el, metrics } = scrollMetrics(container)
  flushFrames()
  metrics.height = 1400
  state.chats.chat = { ...state.chats.chat, status: 'idle' }
  rerender(<AgentChat chatId="chat" />)
  expect(metrics.top).toBe(1200)
  metrics.height = 1800
  act(() => observers.find(entry => entry.targets.includes(el))!.callback())
  flushFrames()
  expect(metrics.top).toBe(1600)
})

it('shares the pending follow frame and skips another write when already pinned', () => {
  const { container, rerender } = render(<AgentChat chatId="chat" />)
  const { metrics } = scrollMetrics(container)
  flushFrames()
  metrics.height = 1200
  updateOutput()
  rerender(<AgentChat chatId="chat" />)
  const pending = [...frames.keys()]
  expect(pending.length).toBeGreaterThan(0)
  metrics.height = 1400
  updateOutput()
  rerender(<AgentChat chatId="chat" />)
  expect([...frames.keys()]).toEqual(pending)
  const writes = metrics.writes
  flushFrames()
  expect(metrics.top).toBe(1200)
  expect(metrics.writes).toBe(writes)
})

it('keeps following through repeated completion layout growth', () => {
  const { container, rerender } = render(<AgentChat chatId="chat" />)
  const { el, metrics } = scrollMetrics(container)
  flushFrames()
  metrics.height = 1400
  state.chats.chat = { ...state.chats.chat, status: 'idle' }
  rerender(<AgentChat chatId="chat" />)
  expect(metrics.top).toBe(1200)

  const observer = observers.find(entry => entry.targets.includes(el))!
  metrics.height = 1800
  act(() => observer.callback())
  flushFrames()
  expect(metrics.top).toBe(1600)

  // A second shift can land after the first settle (for example an idle overflow measurement).
  metrics.height = 2200
  act(() => observer.callback())
  flushFrames()
  expect(metrics.top).toBe(2000)
})

it('recovers the completed reply after an upward scroll-anchor adjustment', () => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
  const { container, rerender } = render(<AgentChat chatId="chat" />)
  const { el, metrics } = scrollMetrics(container)
  flushFrames()
  metrics.height = 1400
  state.chats.chat = { ...state.chats.chat, status: 'idle' }
  rerender(<AgentChat chatId="chat" />)
  flushFrames()
  expect(metrics.top).toBe(1200)

  // WebKit scroll anchoring can move the viewport after the completion commit.
  metrics.top = 600
  fireEvent.scroll(el)
  flushFrames()
  expect(metrics.top).toBe(1200)
  expect(screen.queryByRole('button', { name: 'agent.jumpToLatest' })).toBeNull()
})

it('shows jump-to-latest when late growth outruns the settle frames', () => {
  const { container, rerender } = render(<AgentChat chatId="chat" />)
  const { metrics } = scrollMetrics(container)
  flushFrames()
  // Every scroll write discovers another layout growth, as a repeatedly re-estimated tail can.
  metrics.growth = 400
  state.chats.chat = { ...state.chats.chat, status: 'idle' }
  rerender(<AgentChat chatId="chat" />)
  flushFrames()
  expect(metrics.top).toBeLessThan(metrics.height + metrics.extra - metrics.viewport)
  expect(screen.getByRole('button', { name: 'agent.jumpToLatest' })).toBeTruthy()
})

it('keeps the reading position when a paused turn completes', () => {
  const { container, rerender } = render(<AgentChat chatId="chat" />)
  const { el, metrics } = scrollMetrics(container)
  flushFrames()
  fireEvent.wheel(el, { deltaY: -100 })
  metrics.top = 100
  fireEvent.scroll(el)
  metrics.height = 1400
  state.chats.chat = { ...state.chats.chat, status: 'idle' }
  rerender(<AgentChat chatId="chat" />)
  flushFrames()
  expect(metrics.top).toBe(100)
  expect(screen.getByRole('button', { name: 'agent.jumpToLatest' })).toBeTruthy()

  // Late completion layout growth must not resume following either.
  metrics.height = 1800
  act(() => observers.find(entry => entry.targets.includes(el))!.callback())
  flushFrames()
  expect(metrics.top).toBe(100)

  fireEvent.click(screen.getByRole('button', { name: 'agent.jumpToLatest' }))
  expect(metrics.top).toBe(1600)
  expect(screen.queryByRole('button', { name: 'agent.jumpToLatest' })).toBeNull()
})

it('pauses on upward scrolling, preserves history during output and resumes on the latest button', () => {
  const { container, rerender } = render(<AgentChat chatId="chat" />)
  const { el, metrics } = scrollMetrics(container)
  flushFrames()
  fireEvent.wheel(el, { deltaY: -20 })
  metrics.top = 780
  fireEvent.scroll(el)
  metrics.height = 1500
  updateOutput()
  rerender(<AgentChat chatId="chat" />)
  act(() => observers.find(entry => entry.targets.includes(el))!.callback())
  flushFrames()
  expect(metrics.top).toBe(780)
  fireEvent.click(screen.getByRole('button', { name: 'agent.jumpToLatest' }))
  expect(metrics.top).toBe(1300)
})

it('loads the latest page before completing a jump from old history', async () => {
  state.pages.chat = { hasLater: true }
  actions.loadPage.mockImplementationOnce(async () => { state.pages.chat = { hasLater: false }; updateOutput() })
  const { container, rerender } = render(<AgentChat chatId="chat" />)
  const { metrics } = scrollMetrics(container)
  await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'agent.jumpToLatest' })) })
  expect(actions.loadPage).toHaveBeenCalledWith('chat', 'latest')
  metrics.height = 1600
  rerender(<AgentChat chatId="chat" />)
  flushFrames()
  expect(metrics.top).toBe(1400)
})

it('edits and interjects the selected queued message before resuming following', async () => {
  state.queues.chat = [{ id: 'queued', text: 'Queued work', mentions: [] }]
  actions.interjectQueued.mockResolvedValueOnce(true)
  const { container, rerender } = render(<AgentChat chatId="chat" />)
  expect(screen.getByRole('button', { name: 'agent.copy.queued' })).toBeTruthy()
  const edit = screen.getByRole('button', { name: 'agent.queue.edit' })
  fireEvent.click(edit)
  expect(actions.editQueued).toHaveBeenCalledWith('chat', 'queued')
  const { el, metrics } = scrollMetrics(container)
  flushFrames()
  fireEvent.wheel(el, { deltaY: -100 })
  metrics.top = 100
  fireEvent.scroll(el)
  await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'agent.queue.send' })) })
  expect(actions.interjectQueued).toHaveBeenCalledWith('chat', 'queued')
  expect(metrics.top).toBe(800)
  state.interjecting.chat = 'queued'
  rerender(<AgentChat chatId="chat" />)
  expect((screen.getByRole('button', { name: 'agent.queue.send' }) as HTMLButtonElement).disabled).toBe(true)
  expect((screen.getByRole('button', { name: 'agent.queue.edit' }) as HTMLButtonElement).disabled).toBe(true)
  expect((screen.getByRole('button', { name: 'agent.queue.remove' }) as HTMLButtonElement).disabled).toBe(true)
})

it('offers explicit continuation only for an interrupted latest turn', async () => {
  state.chats.chat = { ...initialChat, status: 'cancelled' }
  state.pages.chat = { header: { id: 'chat', root: '/repo', status: 'cancelled' } }
  const { rerender } = render(<AgentChat chatId="chat" />)
  expect(screen.queryByText('agent.recovery.continue')).toBeNull()
  state.pages.chat = { header: { id: 'chat', root: '/repo', status: 'running' } }
  rerender(<AgentChat chatId="chat" />)
  expect(actions.continueInterrupted).not.toHaveBeenCalled()
  await act(async () => { fireEvent.click(screen.getByText('agent.recovery.continue')) })
  expect(actions.continueInterrupted).toHaveBeenCalledWith('chat', 'reply')
  expect(actions.sendMessage).not.toHaveBeenCalled()
  state.pages.chat = { ...state.pages.chat, hasLater: true }
  rerender(<AgentChat chatId="chat" />)
  expect(screen.queryByText('agent.recovery.continue')).toBeNull()
})

it('reveals a dismissed continuation on a direct jump to the interrupted reply without starting it', () => {
  state.chats.chat = { ...initialChat, status: 'cancelled' }
  state.pages.chat = { header: { id: 'chat', root: '/repo', status: 'running' } }
  const { container, rerender } = render(<AgentChat chatId="chat" />)
  fireEvent.click(screen.getByRole('button', { name: 'common.close' }))
  expect(screen.queryByText('agent.recovery.continue')).toBeNull()
  container.querySelector<HTMLElement>('[data-agent-message="reply"]')!.scrollIntoView = vi.fn()
  state.historyTarget = { chatId: 'chat', messageId: 'reply' }
  rerender(<AgentChat chatId="chat" />)
  expect(screen.getByText('agent.recovery.continue')).toBeTruthy()
  expect(state.historyTarget).toBeNull()
  expect(actions.continueInterrupted).not.toHaveBeenCalled()
  expect(actions.sendMessage).not.toHaveBeenCalled()
})

it('pauses or resumes the displayed queue and keeps its controls available when collapsed', () => {
  state.queues.chat = [{ id: 'a', text: 'Next prompt', mentions: [] }, { id: 'b', text: 'Later prompt', mentions: [] }]
  const { rerender } = render(<AgentChat chatId="chat" />)
  const up = screen.getAllByRole('button', { name: 'agent.queue.up' }) as HTMLButtonElement[]
  expect(up[0].disabled).toBe(true)
  fireEvent.click(up[1])
  expect(actions.moveQueued).toHaveBeenCalledWith('chat', 'b', -1)
  fireEvent.click(screen.getByText('agent.queue.pause'))
  expect(actions.setQueuePaused).toHaveBeenCalledWith('chat', 'a', true)
  state.pausedQueues.chat = true
  rerender(<AgentChat chatId="chat" />)
  fireEvent.click(screen.getByText('agent.queue.paused'))
  expect(screen.queryByText('Next prompt')).toBeNull()
  fireEvent.click(screen.getByText('agent.queue.resume'))
  expect(actions.setQueuePaused).toHaveBeenCalledWith('chat', 'a', false)
  expect(actions.interjectQueued).not.toHaveBeenCalled()
})

it('keeps session controls fixed and waits for user decisions before sending', () => {
  state.chats.chat = { ...initialChat, status: 'cancelled' }
  state.queues.chat = [
    { id: 'a', text: 'Now', mentions: [] },
    { id: 'reset', action: 'reset-chat', text: '/new', mentions: [] },
    { id: 'b', text: 'Later', mentions: [] },
  ]
  const { rerender } = render(<AgentChat chatId="chat" />)
  expect(screen.queryByRole('button', { name: 'agent.queue.up' })).toBeNull()
  expect(screen.queryByRole('button', { name: 'agent.queue.down' })).toBeNull()
  expect(screen.getAllByText('agent.queue.now')).toHaveLength(1)
  expect(screen.getByText('agent.queue.resume')).toBeTruthy()
  state.pages.chat = { hasPendingQuestion: true }
  state.pausedQueues.chat = true
  rerender(<AgentChat chatId="chat" />)
  expect(screen.getByText('agent.queue.waiting')).toBeTruthy()
  expect((screen.getByRole('button', { name: 'agent.queue.resume' }) as HTMLButtonElement).disabled).toBe(true)
  expect((screen.getByRole('button', { name: 'agent.queue.now' }) as HTMLButtonElement).disabled).toBe(true)
})

it('sends the header new-chat control through the store request instead of resetting directly', () => {
  render(<AgentChat chatId="chat" />)
  fireEvent.click(screen.getByRole('button', { name: 'agent.newChat' }))
  expect(actions.newChatFrom).toHaveBeenCalledWith('chat')
  expect(actions.resetChat).not.toHaveBeenCalled()
})

it('queues the context-full start-over control while the current turn is still running', () => {
  state.chats.chat = { ...initialChat, contextExhausted: true }
  render(<AgentChat chatId="chat" />)
  const startOver = screen.getByRole('button', { name: 'agent.context.startOver' }) as HTMLButtonElement
  expect(startOver.disabled).toBe(false)
  fireEvent.click(startOver)
  expect(actions.resetChat).toHaveBeenCalledWith('chat')
})

it('shows a queued session control without offering a provider interject', () => {
  state.queues.chat = [{ id: 'reset', action: 'reset-chat', text: '/new', mentions: [] }]
  render(<AgentChat chatId="chat" />)
  expect(screen.getByText('/new')).toBeTruthy()
  expect(screen.queryByRole('button', { name: 'agent.queue.send' })).toBeNull()
  fireEvent.click(screen.getByRole('button', { name: 'agent.queue.remove' }))
  expect(actions.removeQueued).toHaveBeenCalledWith('chat', 'reset')
  expect(actions.interjectQueued).not.toHaveBeenCalled()
})

it.each(['expansion', 'touch', 'keyboard'])('pauses following for %s reading gestures', gesture => {
  const { container, rerender } = render(<AgentChat chatId="chat" />)
  const { el, metrics } = scrollMetrics(container)
  flushFrames()
  if (gesture === 'expansion') {
    const button = document.createElement('button')
    button.setAttribute('aria-expanded', 'false')
    el.firstElementChild!.appendChild(button)
    fireEvent.click(button)
  } else if (gesture === 'touch') {
    fireEvent.touchStart(el, { touches: [{ clientY: 100 }] })
    fireEvent.touchMove(el, { touches: [{ clientY: 150 }] })
  } else if (gesture === 'keyboard') {
    fireEvent.keyDown(el, { key: 'PageUp' })
  }
  metrics.top = 200
  fireEvent.scroll(el)
  const top = metrics.top
  metrics.height = 1600
  updateOutput()
  rerender(<AgentChat chatId="chat" />)
  act(() => observers.find(entry => entry.targets.includes(el))!.callback())
  flushFrames()
  expect(metrics.top).toBe(top)
  expect(screen.getByRole('button', { name: 'agent.jumpToLatest' })).toBeTruthy()
})

it('navigates questions and searches visible reply text without stopping the running turn', async () => {
  state.chats.chat.messages.unshift({ id: 'question', role: 'user', at: 1, text: 'Explain the update' })
  render(<AgentChat chatId="chat" />)
  fireEvent.click(screen.getByRole('button', { name: 'agent.findChat' }))
  const input = await screen.findByRole('searchbox')
  expect(await screen.findByText('Explain the update')).toBeTruthy()
  fireEvent.compositionStart(input)
  fireEvent.change(input, { target: { value: 'output' } })
  expect(screen.getByText('search.searching')).toBeTruthy()
  fireEvent.compositionEnd(input)
  const hit = await screen.findByRole('button', { name: /Latest output/ })
  fireEvent.click(hit)
  expect(screen.queryByRole('searchbox')).toBeNull()
  expect(actions.stop).not.toHaveBeenCalled()
  expect(actions.loadPage).not.toHaveBeenCalled()
})

it('searches earlier messages without moving the chat until a result is selected', async () => {
  state.chats.chat.status = 'idle'
  state.running = {}
  state.pages.chat = { hasEarlier: true }
  const previous: Message = { id: 'earlier', role: 'user', text: 'Earlier request', at: 1 }
  vi.mocked(readTaskPage).mockResolvedValueOnce({ messages: [previous], hasEarlier: false, hasLater: true })
  actions.loadPage.mockImplementationOnce(async () => {
    state.chats.chat = { ...state.chats.chat, messages: [previous] }
  })
  render(<AgentChat chatId="chat" />)
  fireEvent.click(screen.getByRole('button', { name: 'agent.findChat' }))
  const hit = await screen.findByText('Earlier request')
  expect(actions.loadPage).not.toHaveBeenCalled()
  await act(async () => { fireEvent.click(hit) })
  expect(actions.loadPage).toHaveBeenCalledWith('chat', 'pending', expect.objectContaining({ messageId: 'earlier' }))
  expect(screen.queryByRole('searchbox')).toBeNull()
})

it('signals new output and completion without moving a paused reader', () => {
  const { container, rerender } = render(<AgentChat chatId="chat" />)
  const { el, metrics } = scrollMetrics(container)
  flushFrames()
  fireEvent.wheel(el, { deltaY: -100 })
  metrics.top = 200
  fireEvent.scroll(el)
  flushFrames()
  state.chats.chat = { ...initialChat, messages: [{ ...initialChat.messages[0],
    items: [{ id: 'text', type: 'text', text: 'more' }] }] }
  rerender(<AgentChat chatId="chat" />)
  expect(screen.getByText('agent.newContent')).toBeTruthy()
  state.chats.chat = { ...state.chats.chat, status: 'idle',
    messages: [{ ...state.chats.chat.messages[0], completion: 'completed' }] }
  rerender(<AgentChat chatId="chat" />)
  expect(metrics.top).toBe(200)
  fireEvent.click(screen.getByText('agent.replyComplete'))
  expect(metrics.top).toBe(800)
})
