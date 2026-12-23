// @vitest-environment jsdom
import React from 'react'
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import type { AgentHistory, AgentHistorySection } from '../store/agent'

type MenuEntry = { type?: string; label?: string; disabled?: boolean; description?: string; onClick?: () => void }

const { state, actions, workspace, ui } = vi.hoisted(() => ({
  state: {
    historyByRoot: {} as Record<string, AgentHistory>,
    providers: [{ id: 'codex', name: 'Codex', supportsFork: true }] as Array<{ id: string; name: string; supportsFork?: boolean }>,
    running: {} as Record<string, number>,
    interjecting: {} as Record<string, string>,
    chats: {} as Record<string, { status: string }>,
    deletingChats: {} as Record<string, boolean>, deletingAllChats: false, resumingChatId: null as string | null,
    archivingChats: {} as Record<string, boolean>,
    forkingChatId: null as string | null,
  },
  actions: {
    loadHistory: vi.fn(), clearHistory: vi.fn(), prefetchHistory: vi.fn(), preloadChat: vi.fn(), resumeChat: vi.fn(), deleteChat: vi.fn(),
    deleteAllChats: vi.fn(),
    renameChat: vi.fn(), setChatPinned: vi.fn(), setChatArchived: vi.fn(), forkChat: vi.fn(),
  },
  workspace: { activeRootId: '/repo', roots: [{ id: '/repo', name: 'Example project', lifetime: Symbol('/repo') }] },
  ui: {
    historyOpen: true, historyTasks: false, historyEpoch: 0, historySearchFocus: 0, closeHistory: vi.fn(), toast: vi.fn(),
    confirm: vi.fn(), askText: vi.fn(), focusHistorySearch: vi.fn(),
  },
}))

vi.mock('../store/agent', () => ({
  AGENT_HISTORY_PAGE_SIZE: 50,
  useAgent: Object.assign((select: (state: unknown) => unknown) => select(state), { getState: () => ({ ...state, ...actions }) }),
}))
vi.mock('../store/workspace', () => ({ useWorkspace: (select: (state: unknown) => unknown) => select(workspace) }))
vi.mock('../store/ui', () => ({ useUi: Object.assign((select: (state: unknown) => unknown) => select(ui), { getState: () => ui }) }))
vi.mock('../i18n', () => ({ DEFAULT_LOCALE: 'en', useT: () => (key: string, params?: Record<string, unknown>) =>
  params ? `${key} ${Object.values(params).join(' ')}` : key }))
vi.mock('./ContextMenu', () => ({
  ContextMenu: ({ items, onClose, anchor }: { items: MenuEntry[]; onClose: () => void; anchor?: HTMLElement | null }) => (
    <div role="menu" data-anchored={String(Boolean(anchor))}>
      {items.map((item, index) => item.type === 'separator'
        ? <hr key={index} />
        : <button key={item.label} role="menuitem" disabled={item.disabled} title={item.description}
            onClick={() => { onClose(); item.onClick?.() }}>{item.label}</button>)}
    </div>
  ),
}))
import codexIcon from '../assets/agentIcons/codex.svg'
import { AgentHistoryPage } from './AgentHistoryPage'
import { WindowChromeProvider } from './WindowChrome'

const NOW = Date.parse('2026-01-01T00:00:00Z')
const summary = (id = 'saved', provider = 'codex', updatedAt = NOW - 30_000, pinned = false, archived = false) => ({
  id, provider, root: '/repo', title: 'Saved conversation', model: '', updatedAt, messageCount: 2, pinned, archived,
})
const section = (patch: Partial<AgentHistorySection> = {}): AgentHistorySection => ({
  chats: [summary()], total: 16, nextOffset: null, loaded: true,
  loading: false, loadingMore: false, error: false, ...patch,
})
const history = (patch: Partial<Omit<AgentHistory, 'pending' | 'archived'>> & Partial<AgentHistorySection> & {
  pending?: Partial<AgentHistorySection>
  archived?: Partial<AgentHistorySection>
} = {}): AgentHistory => {
  const pending = section({
    ...(patch.chats ? { chats: patch.chats } : {}),
    ...(patch.total !== undefined ? { total: patch.total } : {}),
    ...(patch.nextOffset !== undefined ? { nextOffset: patch.nextOffset } : {}),
    ...(patch.loading !== undefined ? { loading: patch.loading } : {}),
    ...(patch.loadingMore !== undefined ? { loadingMore: patch.loadingMore } : {}),
    ...(patch.loaded !== undefined ? { loaded: patch.loaded } : {}),
    ...(patch.error !== undefined ? { error: patch.error } : {}),
    ...patch.pending,
  })
  return {
    query: patch.query ?? '', filter: patch.filter,
    pending,
    archived: section({ chats: [], total: 0, ...patch.archived }),
    pendingTotal: patch.pendingTotal ?? pending.total,
  }
}

const openActions = () => fireEvent.click(screen.getByRole('button', { name: 'agent.history.actions Saved conversation' }))
const openHeaderMenu = () => fireEvent.click(screen.getByRole('button', { name: 'agent.history.moreActions' }))
const menuItem = (label: string) => screen.getByRole('menuitem', { name: label }) as HTMLButtonElement

beforeEach(() => {
  vi.useFakeTimers()
  vi.setSystemTime(NOW)
  vi.clearAllMocks()
  state.historyByRoot = { '/repo': history() }
  state.providers = [{ id: 'codex', name: 'Codex', supportsFork: true }]
  state.running = {}
  state.interjecting = {}
  state.chats = {}
  state.deletingChats = {}
  state.archivingChats = {}
  state.deletingAllChats = false
  state.resumingChatId = null
  state.forkingChatId = null
  workspace.roots = [{ id: '/repo', name: 'Example project', lifetime: Symbol('/repo') }]
  workspace.activeRootId = '/repo'
  ui.historyOpen = true
  ui.historyTasks = false
  ui.historyEpoch = 0
  ui.historySearchFocus = 0
  ui.confirm.mockResolvedValue(false)
  ui.askText.mockResolvedValue(null)
  actions.resumeChat.mockResolvedValue(true)
  actions.deleteChat.mockResolvedValue(true)
  actions.deleteAllChats.mockResolvedValue(true)
  actions.renameChat.mockResolvedValue(true)
  actions.setChatPinned.mockResolvedValue(true)
  actions.setChatArchived.mockResolvedValue(true)
  actions.forkChat.mockResolvedValue(true)
})
afterEach(() => { cleanup(); vi.clearAllTimers(); vi.useRealTimers(); vi.restoreAllMocks() })

it('renders compact single-line rows with the provider icon and no default delete button', () => {
  const { container, unmount } = render(<AgentHistoryPage />)
  expect(screen.getByRole('complementary', { name: 'agent.history.title' })).toBeTruthy()
  expect(screen.queryByText('Example project')).toBeNull()
  expect(actions.loadHistory).toHaveBeenCalledExactlyOnceWith('/repo', { query: '' })
  const row = screen.getByRole('button', { name: 'agent.history.open Saved conversation' })
  expect(row.className).toContain('items-center')
  expect(container.querySelector('[data-history-chat-id]')!.className).toContain('h-[30px]')
  const logo = row.querySelector<HTMLElement>('[style*="mask-image"]')!
  expect(logo).toBeTruthy()
  expect(logo.getAttribute('style')).toContain(codexIcon)
  expect(row.getAttribute('title')).toBe('Saved conversation')
  expect(screen.getByText('30s')).toBeTruthy()
  expect(screen.queryByRole('button', { name: /agent\.history\.delete/ })).toBeNull()
  expect(screen.queryByText('Codex')).toBeNull()
  expect(screen.queryByText('saved')).toBeNull()
  actions.clearHistory.mockClear()
  unmount()
  expect(actions.clearHistory).not.toHaveBeenCalled()
})

it('uses the shared caption row and places the history drawer window-control slot after its actions', () => {
  const { container } = render(
    <WindowChromeProvider
      slots={{
        leadingOwner: null,
        trailingOwner: 'history',
        trailing: <span data-testid="history-caption-slot" />,
      }}
    >
      <AgentHistoryPage />
    </WindowChromeProvider>,
  )
  const header = container.querySelector('.tide-history-header')!
  const close = screen.getByRole('button', { name: 'agent.history.close' })
  const slot = screen.getByTestId('history-caption-slot')
  expect(header.hasAttribute('data-window-caption-row')).toBe(true)
  expect(header.contains(slot)).toBe(true)
  expect(close.compareDocumentPosition(slot) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
})

it('windows a long history list instead of mounting every loaded row', () => {
  vi.spyOn(HTMLElement.prototype, 'clientHeight', 'get').mockReturnValue(300)
  state.historyByRoot['/repo'] = history({
    chats: Array.from({ length: 200 }, (_, index) => summary(`chat-${index}`, 'codex', NOW - index * 1000)),
    total: 200,
  })
  const view = render(<AgentHistoryPage />)
  const rendered = view.container.querySelectorAll('[data-history-chat-id]')
  expect(rendered.length).toBeGreaterThan(10)
  expect(rendered.length).toBeLessThan(80)
  expect(view.container.querySelector('[data-history-chat-id="chat-0"]')).toBeTruthy()
  expect(view.container.querySelector('[data-history-chat-id="chat-199"]')).toBeNull()
  const total = view.container.querySelector<HTMLElement>('[data-history-virtual-total]')
  expect(total?.style.height).toBe(`${200 * 31 + 2 * 31 + 49 - 1}px`)
})

it('prefetches a transcript only after a row is hovered long enough', () => {
  render(<AgentHistoryPage />)
  const row = screen.getByRole('button', { name: 'agent.history.open Saved conversation' })
  fireEvent.pointerEnter(row)
  act(() => { vi.advanceTimersByTime(179) })
  expect(actions.preloadChat).not.toHaveBeenCalled()
  fireEvent.pointerLeave(row)
  act(() => { vi.advanceTimersByTime(50) })
  expect(actions.preloadChat).not.toHaveBeenCalled()
  fireEvent.pointerEnter(row)
  act(() => { vi.advanceTimersByTime(180) })
  expect(actions.preloadChat).toHaveBeenCalledExactlyOnceWith('saved', '/repo')
})

it('uses the generic Agent icon and the localized fallback title', () => {
  state.historyByRoot['/repo'] = history({ chats: [{ ...summary('unknown', 'custom-agent'), title: '' }] })
  render(<AgentHistoryPage />)
  const row = screen.getByRole('button', { name: 'agent.history.open agent.newChat' })
  expect(row.querySelector('img')).toBeNull()
  expect(row.querySelector('svg')).toBeTruthy()
  expect(row.getAttribute('title')).toBe('agent.newChat')
  expect(screen.queryByText('custom-agent')).toBeNull()
})

it('shows a pin glyph for pinned chats', () => {
  state.historyByRoot['/repo'] = history({ chats: [summary('saved', 'codex', NOW - 30_000, true)] })
  render(<AgentHistoryPage />)
  expect(screen.getByTitle('agent.history.pinned')).toBeTruthy()
})

it('shows compact relative ages with absolute tooltips and refreshes them while mounted', () => {
  state.historyByRoot['/repo'] = history({
    chats: [
      summary('seconds', 'codex', NOW - 30_000),
      summary('days', 'codex', NOW - 2 * 86_400_000),
      summary('longer', 'codex', NOW - 10 * 86_400_000),
      summary('months', 'codex', NOW - 60 * 86_400_000),
    ],
  })
  render(<AgentHistoryPage />)
  const expectedTooltip = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short' }).format(new Date(NOW - 30_000))
  expect(screen.getByText('30s').getAttribute('title')).toBe(expectedTooltip)
  expect(screen.getByText('2d')).toBeTruthy()
  expect(screen.getByText('10d')).toBeTruthy()
  expect(screen.getByText('2m')).toBeTruthy()
  act(() => { vi.advanceTimersByTime(30_000) })
  expect(screen.getByText('1min')).toBeTruthy()
})

it('opens a selected conversation and never deletes it from the row click', async () => {
  render(<AgentHistoryPage />)
  await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'agent.history.open Saved conversation' })) })
  expect(actions.resumeChat).toHaveBeenCalledExactlyOnceWith('saved', '/repo')
  expect(actions.deleteChat).not.toHaveBeenCalled()
})

it('does not restore the same conversation twice from a double click', async () => {
  render(<AgentHistoryPage />)
  const row = screen.getByRole('button', { name: 'agent.history.open Saved conversation' })
  fireEvent.click(row, { detail: 1 })
  fireEvent.click(row, { detail: 2 })
  await act(async () => {})
  expect(actions.resumeChat).toHaveBeenCalledOnce()
})

it('retains the page after a failed restore and allows selecting the conversation again', async () => {
  actions.resumeChat.mockResolvedValueOnce(false)
  render(<AgentHistoryPage />)
  const open = screen.getByRole('button', { name: 'agent.history.open Saved conversation' })
  await act(async () => { fireEvent.click(open) })
  expect(ui.closeHistory).not.toHaveBeenCalled()
  expect(ui.toast).toHaveBeenCalledWith('agent.missingChat', 'error')
  await act(async () => { fireEvent.click(open) })
  expect(actions.resumeChat).toHaveBeenCalledTimes(2)
})

it('opens the same actions menu from the ellipsis and from a right-click', () => {
  render(<AgentHistoryPage />)
  expect(screen.queryByRole('menu')).toBeNull()
  openActions()
  expect(screen.getByRole('menu').getAttribute('data-anchored')).toBe('true')
  expect(screen.getByRole('menuitem', { name: 'common.rename' })).toBeTruthy()
  expect(screen.getByRole('menuitem', { name: 'agent.history.pin' })).toBeTruthy()
  expect(screen.getByRole('menuitem', { name: 'agent.history.fork' })).toBeTruthy()
  expect(screen.getByRole('menuitem', { name: 'agent.history.deleteTitle' })).toBeTruthy()

  fireEvent.click(menuItem('common.rename'))
  expect(screen.queryByRole('menu')).toBeNull()
  fireEvent.contextMenu(screen.getByRole('button', { name: 'agent.history.open Saved conversation' }))
  expect(screen.getByRole('menu')).toBeTruthy()
  expect(screen.getByRole('menuitem', { name: 'agent.history.deleteTitle' })).toBeTruthy()
})

it('renames through the shared prompt and forwards the trimmed title', async () => {
  ui.askText.mockResolvedValueOnce('  Renamed  ')
  render(<AgentHistoryPage />)
  openActions()
  await act(async () => { fireEvent.click(menuItem('common.rename')) })
  expect(ui.askText).toHaveBeenCalledWith({
    title: 'common.rename', value: 'Saved conversation', confirmText: 'common.rename',
  })
  expect(actions.renameChat).toHaveBeenCalledExactlyOnceWith('saved', '/repo', '  Renamed  ')
  expect(actions.resumeChat).not.toHaveBeenCalled()
})

it('pins and unpins from the menu', async () => {
  render(<AgentHistoryPage />)
  openActions()
  await act(async () => { fireEvent.click(menuItem('agent.history.pin')) })
  expect(actions.setChatPinned).toHaveBeenLastCalledWith('saved', '/repo', true)

  cleanup()
  state.historyByRoot['/repo'] = history({ chats: [summary('saved', 'codex', NOW - 30_000, true)] })
  render(<AgentHistoryPage />)
  openActions()
  await act(async () => { fireEvent.click(menuItem('agent.history.unpin')) })
  expect(actions.setChatPinned).toHaveBeenLastCalledWith('saved', '/repo', false)
})

it('renders pending and archived sections in order with their counts', () => {
  state.historyByRoot['/repo'] = history({
    chats: [summary('pending')], pending: { total: 3 },
    archived: { chats: [summary('archived', 'codex', NOW - 60_000, false, true)], total: 2 },
  })
  render(<AgentHistoryPage />)
  expect(screen.getAllByRole('heading', { level: 2 }).map(node => node.textContent)).toEqual([
    'agent.history.pendingReview', 'agent.history.archived',
  ])
  expect(screen.getByText('3')).toBeTruthy()
  expect(screen.getByText('2')).toBeTruthy()
})

it('archives and unarchives from the row context menu', async () => {
  render(<AgentHistoryPage />)
  openActions()
  await act(async () => { fireEvent.click(menuItem('agent.history.archive')) })
  expect(actions.setChatArchived).toHaveBeenLastCalledWith('saved', '/repo', true)

  cleanup()
  state.historyByRoot['/repo'] = history({
    chats: [], pending: { total: 0 },
    archived: { chats: [summary('saved', 'codex', NOW - 30_000, false, true)], total: 1 },
  })
  render(<AgentHistoryPage />)
  openActions()
  await act(async () => { fireEvent.click(menuItem('agent.history.unarchive')) })
  expect(actions.setChatArchived).toHaveBeenLastCalledWith('saved', '/repo', false)
})

it('keeps archive actions disabled while a chat is running', () => {
  state.running = { saved: 1 }
  render(<AgentHistoryPage />)
  openActions()
  expect(menuItem('agent.history.archive').disabled).toBe(true)
})

it('forks a saved conversation from the actions menu without restoring it', async () => {
  render(<AgentHistoryPage />)
  openActions()
  await act(async () => { fireEvent.click(menuItem('agent.history.fork')) })
  expect(actions.forkChat).toHaveBeenCalledExactlyOnceWith('saved', '/repo')
  expect(actions.resumeChat).not.toHaveBeenCalled()
  expect(ui.closeHistory).toHaveBeenCalledOnce()
})

it('disables fork when the provider does not advertise native session support', () => {
  state.providers = [{ id: 'codex', name: 'Codex', supportsFork: false }]
  render(<AgentHistoryPage />)
  openActions()
  const fork = menuItem('agent.history.fork')
  expect(fork.disabled).toBe(true)
  expect(fork.title).toBe('agent.local.forkUnsupported')
})

it.each([false, true])('requires confirmation before deleting from the menu (confirmed=%s)', async confirmed => {
  ui.confirm.mockResolvedValueOnce(confirmed)
  render(<AgentHistoryPage />)
  openActions()
  await act(async () => { fireEvent.click(menuItem('agent.history.deleteTitle')) })
  expect(ui.confirm).toHaveBeenCalledWith({ title: 'agent.history.deleteTitle', message: 'agent.history.deleteMessage Saved conversation',
    confirmText: 'agent.history.deleteTitle', danger: true, confirmOnEnter: true })
  if (confirmed) expect(actions.deleteChat).toHaveBeenCalledExactlyOnceWith('saved', '/repo')
  else expect(actions.deleteChat).not.toHaveBeenCalled()
  expect(actions.resumeChat).not.toHaveBeenCalled()
  expect(document.activeElement).toBe(screen.getByRole('searchbox'))
})

it('blocks repeated delete confirmations while a decision is pending', async () => {
  let answer!: (confirmed: boolean) => void
  ui.confirm.mockImplementationOnce(() => new Promise(resolve => { answer = resolve }))
  render(<AgentHistoryPage />)
  openActions()
  fireEvent.click(menuItem('agent.history.deleteTitle'))
  openActions()
  fireEvent.click(menuItem('agent.history.deleteTitle'))
  expect(ui.confirm).toHaveBeenCalledOnce()
  await act(async () => { answer(false) })
  expect(actions.deleteChat).not.toHaveBeenCalled()
})

it.each([false, true])('requires confirmation before deleting all chats (confirmed=%s)', async confirmed => {
  ui.confirm.mockResolvedValueOnce(confirmed)
  render(<AgentHistoryPage />)
  openHeaderMenu()
  await act(async () => { fireEvent.click(menuItem('agent.history.deleteAll')) })
  expect(ui.confirm).toHaveBeenCalledWith({
    title: 'agent.history.deleteAllTitle', message: 'agent.history.deleteAllMessage',
    confirmText: 'agent.history.deleteAllTitle', danger: true, confirmOnEnter: true,
  })
  if (confirmed) expect(actions.deleteAllChats).toHaveBeenCalledExactlyOnceWith('/repo')
  else expect(actions.deleteAllChats).not.toHaveBeenCalled()
})

it('allows delete all while a chat is running because active chats are protected', async () => {
  state.running = { saved: 1 }
  ui.confirm.mockResolvedValueOnce(true)
  render(<AgentHistoryPage />)
  openHeaderMenu()
  const item = menuItem('agent.history.deleteAll')
  expect(item.disabled).toBe(false)
  expect(item.title).toBe('')
  await act(async () => { fireEvent.click(item) })
  expect(actions.deleteAllChats).toHaveBeenCalledExactlyOnceWith('/repo')
})

it('disables menu actions for running or deleting chats and locks row selection during restore', () => {
  state.running = { saved: 1 }
  const { rerender } = render(<AgentHistoryPage />)
  openActions()
  expect(menuItem('agent.history.deleteTitle').disabled).toBe(true)
  expect(menuItem('common.rename').disabled).toBe(true)
  expect(menuItem('agent.history.fork').disabled).toBe(true)
  expect(screen.getByTitle('agent.history.deleteRunning')).toBeTruthy()

  state.running = {}
  state.deletingChats = { saved: true }
  rerender(<AgentHistoryPage />)
  expect((screen.getByRole('button', { name: 'agent.history.open Saved conversation' }) as HTMLButtonElement).disabled).toBe(true)

  state.deletingChats = {}
  state.resumingChatId = 'saved'
  rerender(<AgentHistoryPage />)
  expect((screen.getByRole('button', { name: 'agent.history.open Saved conversation' }) as HTMLButtonElement).disabled).toBe(true)

  state.resumingChatId = null
  state.forkingChatId = 'saved'
  rerender(<AgentHistoryPage />)
  expect((screen.getByRole('button', { name: 'agent.history.open Saved conversation' }) as HTMLButtonElement).disabled).toBe(true)
})

it('debounces name search and reloads from the first offset when cleared', () => {
  state.historyByRoot['/repo'] = history({ nextOffset: 50 })
  render(<AgentHistoryPage />)
  actions.loadHistory.mockClear()
  const input = screen.getByRole('searchbox')
  fireEvent.change(input, { target: { value: '  Saved chat  ' } })
  expect(actions.clearHistory).toHaveBeenCalled()
  act(() => { vi.advanceTimersByTime(249) })
  expect(actions.loadHistory).not.toHaveBeenCalled()
  act(() => { vi.advanceTimersByTime(1) })
  expect(actions.loadHistory).toHaveBeenCalledExactlyOnceWith('/repo', { query: 'Saved chat' })
  fireEvent.change(input, { target: { value: '' } })
  expect(actions.loadHistory).toHaveBeenLastCalledWith('/repo', { query: '' })
})

it('does not search incomplete IME text or allow its timer to survive a project switch', () => {
  const { rerender } = render(<AgentHistoryPage />)
  actions.loadHistory.mockClear()
  const input = screen.getByRole('searchbox')
  fireEvent.compositionStart(input)
  fireEvent.change(input, { target: { value: '\u4e2d' } })
  act(() => { vi.advanceTimersByTime(500) })
  expect(actions.loadHistory).not.toHaveBeenCalled()
  fireEvent.compositionEnd(input, { data: '\u4e2d' })
  act(() => { vi.advanceTimersByTime(250) })
  expect(actions.loadHistory).toHaveBeenCalledExactlyOnceWith('/repo', { query: '\u4e2d' })
  actions.loadHistory.mockClear()
  fireEvent.change(input, { target: { value: 'old project' } })
  workspace.roots = [{ id: '/other', name: 'Other project', lifetime: Symbol('/other') }]
  workspace.activeRootId = '/other'
  rerender(<AgentHistoryPage />)
  act(() => { vi.advanceTimersByTime(500) })
  expect(actions.loadHistory).toHaveBeenCalledExactlyOnceWith('/other', { query: '' })
})

it('resets search when the same workspace path has a new symbol lifetime', () => {
  const { rerender } = render(<AgentHistoryPage />)
  fireEvent.change(screen.getByRole('searchbox'), { target: { value: 'old search' } })
  actions.loadHistory.mockClear()
  workspace.roots = [{ ...workspace.roots[0], lifetime: Symbol('/repo') }]
  rerender(<AgentHistoryPage />)
  act(() => { vi.advanceTimersByTime(500) })
  expect((screen.getByRole('searchbox') as HTMLInputElement).value).toBe('')
  expect(actions.loadHistory).toHaveBeenCalledExactlyOnceWith('/repo', { query: '' })
})

it('appends the next offset from Load more instead of replacing the list', () => {
  state.historyByRoot['/repo'] = history({ nextOffset: 50, total: 51 })
  render(<AgentHistoryPage />)
  fireEvent.click(screen.getByRole('button', { name: 'common.loadMore' }))
  expect(actions.loadHistory).toHaveBeenLastCalledWith('/repo', { query: '', append: true, group: 'pending' })
})

it('loads more from the archived sublist without reloading the pending list', () => {
  state.historyByRoot['/repo'] = history({
    pending: { nextOffset: 50, total: 51 },
    archived: { chats: [summary('archived', 'codex', NOW - 60_000, false, true)], total: 2, nextOffset: 1 },
  })
  render(<AgentHistoryPage />)
  const buttons = screen.getAllByRole('button', { name: 'common.loadMore' })
  fireEvent.click(buttons[1])
  expect(actions.loadHistory).toHaveBeenLastCalledWith('/repo', { query: '', append: true, group: 'archived' })
})

it('shows a loading spinner on Load more and hides it when the window is complete', () => {
  state.historyByRoot['/repo'] = history({ nextOffset: 50, total: 51, loadingMore: true })
  const { rerender } = render(<AgentHistoryPage />)
  const more = screen.getByRole('button', { name: 'agent.history.loading' }) as HTMLButtonElement
  expect(more.disabled).toBe(true)
  expect(more.querySelector('svg')).toBeTruthy()
  state.historyByRoot['/repo'] = history({ nextOffset: null, total: 51 })
  rerender(<AgentHistoryPage />)
  expect(screen.queryByRole('button', { name: 'common.loadMore' })).toBeNull()
})

it('focuses and selects the page search when Find is requested', () => {
  const { rerender } = render(<AgentHistoryPage />)
  const input = screen.getByRole('searchbox') as HTMLInputElement
  fireEvent.change(input, { target: { value: 'keyword' } })
  screen.getByRole('button', { name: 'agent.history.close' }).focus()
  ui.historySearchFocus++
  rerender(<AgentHistoryPage />)
  expect(document.activeElement).toBe(input)
  expect(input.value).toBe('keyword')
  expect(input.selectionStart).toBe(0)
  expect(input.selectionEnd).toBe('keyword'.length)
})

it.each([
  { patch: { chats: [], total: 0 }, label: 'agent.history.pendingEmpty' },
  { patch: { chats: [], total: 0, error: true }, label: 'agent.history.retry' },
  { patch: { chats: [], total: 0, loading: true }, label: 'agent.history.loading' },
])('renders the $label state', ({ patch, label }) => {
  state.historyByRoot['/repo'] = history(patch)
  render(<AgentHistoryPage />)
  expect(screen.getByText(label)).toBeTruthy()
})

it('shows no results for a keyword and retries with the active query', () => {
  state.historyByRoot['/repo'] = history({ chats: [], total: 0 })
  const { rerender } = render(<AgentHistoryPage />)
  fireEvent.change(screen.getByRole('searchbox'), { target: { value: 'missing' } })
  act(() => { vi.advanceTimersByTime(250) })
  expect(screen.getAllByText('agent.history.noResults')).toHaveLength(2)
  state.historyByRoot['/repo'] = history({ chats: [], total: 0, error: true })
  rerender(<AgentHistoryPage />)
  fireEvent.click(screen.getByRole('button', { name: 'agent.history.retry' }))
  expect(actions.loadHistory).toHaveBeenLastCalledWith('/repo', { query: 'missing', refresh: ['pending'] })
})

it('disables bulk deletion when the project only has archived chats', () => {
  state.historyByRoot['/repo'] = history({
    chats: [], pending: { total: 0 }, pendingTotal: 0,
    archived: { chats: [summary('archived', 'codex', NOW - 60_000, false, true)], total: 1 },
  })
  render(<AgentHistoryPage />)
  openHeaderMenu()
  expect(menuItem('agent.history.deleteAll').disabled).toBe(true)
})

it('explains the missing project without querying history and can close the drawer', () => {
  workspace.roots = []
  render(<AgentHistoryPage />)
  expect(screen.getByText('agent.history.noProject')).toBeTruthy()
  expect(actions.loadHistory).not.toHaveBeenCalled()
  fireEvent.click(screen.getByRole('button', { name: 'agent.history.close' }))
  expect(ui.closeHistory).toHaveBeenCalledOnce()
})

it('closes the drawer from its close button and Escape, and restores the opener on unmount', () => {
  const opener = document.createElement('button')
  document.body.append(opener)
  opener.focus()
  const { unmount } = render(<AgentHistoryPage />)
  fireEvent.click(screen.getByRole('button', { name: 'agent.history.close' }))
  expect(ui.closeHistory).toHaveBeenCalledOnce()
  fireEvent.keyDown(screen.getByRole('searchbox'), { key: 'Escape' })
  expect(ui.closeHistory).toHaveBeenCalledTimes(2)
  unmount()
  expect(document.activeElement).toBe(opener)
  opener.remove()
})

it('opens all project tasks from an existing drawer and jumps to the review source', () => {
  const view = render(<AgentHistoryPage />)
  ui.historyTasks = true
  ui.historyEpoch++
  state.historyByRoot['/repo'] = history({ filter: { task: 'all' }, chats: [{
    ...summary(), task: { stage: 'review', files: 1, totalFiles: 3, durationMs: 62000, messageId: 'source' },
  }] })
  view.rerender(<AgentHistoryPage />)
  expect(actions.loadHistory).toHaveBeenLastCalledWith('/repo', { query: '', filter: { task: 'all' } })
  expect(screen.getByText('1m 02s')).toBeTruthy()
  expect(screen.getByText('agent.tasks.files 3')).toBeTruthy()
  fireEvent.click(screen.getByRole('button', { name: 'agent.history.open Saved conversation' }))
  expect(actions.resumeChat).toHaveBeenCalledWith('saved', '/repo', 'source', 'review')
})

it('batches rapid review changes behind a read-only review reply into one filtered reload', async () => {
  ui.historyTasks = true
  const saved = (paths: string[]) => ({ id: 'saved', root: '/repo', status: 'idle', messages: [
    { id: 'source', role: 'assistant', changes: { files: [{ path: 'a' }, { path: 'b' }], reviewedPaths: paths } },
    { id: 'request', role: 'user', command: 'review' },
    { id: 'answer', role: 'assistant', readOnly: true, completion: 'completed' },
  ] })
  state.chats.saved = saved([])
  const view = render(<AgentHistoryPage />)
  actions.loadHistory.mockClear()
  for (const paths of [['a'], ['a', 'b']]) {
    state.chats.saved = saved(paths)
    view.rerender(<AgentHistoryPage />)
  }
  expect(actions.loadHistory).not.toHaveBeenCalled()
  await act(async () => { await vi.advanceTimersByTimeAsync(250) })
  expect(actions.loadHistory).toHaveBeenCalledExactlyOnceWith('/repo', { query: '', filter: { task: 'all' } })
})

it('combines a task filter with debounced message search and opens the matching message', async () => {
  const view = render(<AgentHistoryPage />)
  fireEvent.click(screen.getByRole('button', { name: 'agent.tasks.filter' }))
  fireEvent.click(menuItem('agent.tasks.review'))
  expect(actions.loadHistory).toHaveBeenLastCalledWith('/repo', { query: '', filter: { task: 'review' } })
  fireEvent.click(screen.getByRole('button', { name: 'agent.history.body' }))
  const field = screen.getByRole('searchbox', { name: 'agent.history.bodyPlaceholder' })
  fireEvent.change(field, { target: { value: '  keyword ' } })
  await act(async () => { await vi.advanceTimersByTimeAsync(250) })
  const filter = { body: true, task: 'review' } as const
  expect(actions.loadHistory).toHaveBeenLastCalledWith('/repo', { query: 'keyword', filter })
  state.historyByRoot['/repo'] = history({ filter, query: 'keyword', chats: [{
    ...summary(), hit: { messageId: 'older', excerpt: 'found keyword here' }, task: { stage: 'review', files: 2, messageId: 'review-source' },
  }] })
  view.rerender(<AgentHistoryPage />)
  expect(screen.getByText('found keyword here')).toBeTruthy()
  expect(screen.getByText('agent.tasks.files 2')).toBeTruthy()
  fireEvent.click(screen.getByRole('button', { name: 'agent.history.open Saved conversation' }))
  expect(actions.resumeChat).toHaveBeenCalledWith('saved', '/repo', 'older')
})
