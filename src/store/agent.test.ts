import { beforeEach, afterEach, describe, expect, it, vi } from 'vitest'
import { api, type AgentChatListPage, type AgentChatSummary, type AgentContextAttachment, type AgentPlanAction,
  type AgentPermissionMode, type AgentProviderInfo } from '../lib/ipc'
vi.mock('../lib/ipc', () => ({ api: { gitTurnDiff: vi.fn(), agentChatOpen: vi.fn(), agentChatApply: vi.fn(), agentSend: vi.fn(), agentWriteBlocked: vi.fn(),
  agentChatPage: vi.fn(), agentChatList: vi.fn(), agentChatDelete: vi.fn(), agentChatDeleteAll: vi.fn(), agentChatUpdateMeta: vi.fn(), agentChatClone: vi.fn(), agentChatReset: vi.fn(), agentMenuBarQueue: vi.fn().mockResolvedValue(undefined), agentMenuBarUnqueue: vi.fn().mockResolvedValue(undefined), agentMenuBarRemove: vi.fn().mockResolvedValue(undefined), agentCancel: vi.fn(), agentPermissionRespond: vi.fn(), agentModels: vi.fn(), agentProviders: vi.fn() }, errorCode: (error: unknown) => (error as { code?: string } | null)?.code ?? null, errorText: (error: unknown) => {
    // Mirrors the real `errorText`: a coded error carries its text in `params.message`, and the
    // overflow detection reads exactly that text.
    if (error instanceof Error) return error.message
    const coded = error as { params?: { message?: string } } | null
    return coded?.params?.message ?? String(error)
  } }))
vi.mock('../i18n', () => ({ t: (key: string, params?: Record<string, string | number>) =>
  params?.name ? `${key}:${params.name}` : key }))
const { settings, patchSettings } = vi.hoisted(() => {
  const settings = { agentEnabled: true, agentHistoryEnabled: true, agentDefaultProvider: '', agentDefaultModel: '', agentDefaultEffort: '',
    agentDefaultPermissionMode: 'workspace-write' as AgentPermissionMode, flush: vi.fn() }
  const patchSettings = vi.fn((patch: Partial<typeof settings>) => Object.assign(settings, patch))
  return { settings, patchSettings }
})
vi.mock('./settings', () => ({ useSettings: { getState: () => ({ ...settings, patch: patchSettings }) } }))
const { setTabName, openChat, openChatInRight, openChatForHistory, replaceChatTab, closeTab, closeTabs, contextTabs, ui, workspace } = vi.hoisted(() => ({
  setTabName: vi.fn(), openChat: vi.fn(), openChatInRight: vi.fn(), openChatForHistory: vi.fn(), replaceChatTab: vi.fn(), closeTab: vi.fn(), closeTabs: vi.fn(),
  contextTabs: { activeId: null as string | null, tabs: [] as Array<{ id: string; kind: string; root: string }>, groups: [] as Array<{ activeId: string }> },
  ui: { historyOpen: false, historyEpoch: 0, openHistory: vi.fn(), closeHistory: vi.fn(), toast: vi.fn(), confirm: vi.fn(), openProjectTool: vi.fn() },
  workspace: { activeRootId: '/tmp/project', roots: [{ id: '/tmp/project', lifetime: 1 }] as Array<{ id: string; name?: string; lifetime: number; isGitRepo?: boolean }>, setActiveRoot: vi.fn() },
}))
vi.mock('./tabs', () => ({ useTabs: { getState: () => ({ ...contextTabs, setTabName, openChat, openChatInRight, openChatForHistory, replaceChatTab, close: closeTab, closeTabs }) } }))
vi.mock('../lib/agentBridge', () => ({ agentBridge: { onChatDeleted: vi.fn() } }))
vi.mock('./ui', () => ({ useUi: { getState: () => ui } }))
vi.mock('./workspace', () => ({ activeRoot: () => workspace.roots.find(root => root.id === workspace.activeRootId), useWorkspace: { getState: () => workspace } }))
const { requestRepoReconcile } = vi.hoisted(() => ({ requestRepoReconcile: vi.fn() }))
vi.mock('../lib/repoReconcile', () => ({ requestRepoReconcile }))
import { findPendingPlanAction, findPendingQuestion, readTaskPage, reclaimAgentMemory, releaseAgentHistory, useAgent, type AgentChat,
  type AgentHistory, type AgentHistorySection } from './agent'
import { openTask } from '../lib/agentTasks'
import { projectChoice, saveProjectChoice } from '../lib/agentProjectDefaults'
import { agentBridge } from '../lib/agentBridge'
import { en } from '../i18n/messages/en'
import { es } from '../i18n/messages/es'
import { ja } from '../i18n/messages/ja'
import { ko } from '../i18n/messages/ko'
import { zhCN } from '../i18n/messages/zh-CN'
import { zhTW } from '../i18n/messages/zh-TW'
import { budget, setMemoryProfile } from '../lib/memoryBudget'
import type { AgentDraft } from '../lib/agentCommand'
import { pasteToken, referencedPasteIds } from '../lib/agentPaste'

const chat = (): AgentChat => ({ v: 1, id: 'chat-test', root: '/tmp/project', title: 'test', provider: 'codex',
  model: '', effort: '', sessionId: 'session-1', messages: [{ id: 'a1', role: 'assistant', at: 1, items: [] }],
  status: 'idle', error: null, createdAt: 1, updatedAt: 1 })
const page = () => ({ header: chat(), messages: chat().messages, hasEarlier: false, hasLater: false,
  total: 1, hasPendingQuestion: false, hasUnhandledPlanAction: false, pendingMessageId: null })
const historySection = (chats: AgentChatSummary[] = [], patch: Partial<AgentHistorySection> = {}): AgentHistorySection => ({
  chats, total: chats.length, nextOffset: null, loading: false, loadingMore: false, loaded: true, error: false, ...patch,
})
const historyEntry = (chats: AgentChatSummary[] = [], patch: Partial<Omit<AgentHistory, 'pending' | 'archived'>> & {
  pending?: Partial<AgentHistorySection>
  archived?: Partial<AgentHistorySection>
} = {}): AgentHistory => {
  const { pending: pendingPatch, archived: archivedPatch, ...rest } = patch
  const pending = historySection(chats, pendingPatch)
  return {
    query: '', pending,
    archived: historySection([], archivedPatch),
    pendingTotal: pending.total,
    ...rest,
  }
}
const listPage = (patch: Partial<AgentChatListPage> = {}): AgentChatListPage => ({
  chats: [], nextOffset: null, total: 0, ...patch,
})
const listResult = (pending: Partial<AgentChatListPage> = {}, archived: Partial<AgentChatListPage> = {}, pendingTotal?: number) => ({
  pending: listPage(pending), archived: listPage(archived),
  pendingTotal: pendingTotal ?? pending.total ?? pending.chats?.length ?? 0,
})
const historyRow = (id = 'chat-test', patch: Partial<AgentChatSummary> = {}): AgentChatSummary => ({
  id, root: '/tmp/project', title: id, provider: 'codex', model: '', updatedAt: 1, messageCount: 2, ...patch,
})
const contextAttachment = (id = 'context-1'): AgentContextAttachment => ({ id, kind: 'terminal-selection',
  sourceRoot: '/tmp/project', capturedAt: 1, text: 'captured error', label: 'Terminal', startupRel: '' })

const pastedAttachment = (id = 'paste-1', text = 'one\ntwo'): AgentContextAttachment => ({
  id, kind: 'pasted-text', sourceRoot: '/tmp/project', capturedAt: 1, text, label: 'Pasted text',
})

describe('context attachment flow', () => {
  it('passes bounded visible context and the full project name to the native menu-bar task', async () => {
    workspace.roots = [{ id: '/tmp/project', name: 'ds-web', lifetime: 1 }]
    contextTabs.tabs = [{ id: 'chat:chat-test', kind: 'chat', root: '/tmp/project' }]
    useAgent.setState({ chatDrafts: { 'chat-test': { text: '  Review   auth flow\nkeep the rest private', mentions: [] } } })
    await useAgent.getState().sendMessage('chat-test', useAgent.getState().chatDrafts['chat-test'])
    expect(api.agentSend).toHaveBeenLastCalledWith(expect.objectContaining({
      menuBarTask: expect.objectContaining({
        id: expect.stringMatching(/^t-/),
        summary: 'Review auth flow',
        projectName: 'ds-web',
        title: 'test',
        revision: expect.any(Number),
      }),
    }))
  })

  it('does not register a menu-bar task after the chat tab is already closed', async () => {
    workspace.roots = [{ id: '/tmp/project', name: 'ds-web', lifetime: 1 }]
    contextTabs.tabs = []
    await useAgent.getState().sendMessage('chat-test', { text: 'Background run', mentions: [] })
    expect(api.agentMenuBarQueue).not.toHaveBeenCalled()
    expect(api.agentSend).toHaveBeenLastCalledWith(expect.objectContaining({ menuBarTask: null }))
  })

  it('does not register queued follow-ups after the chat tab is closed', async () => {
    workspace.roots = [{ id: '/tmp/project', name: 'ds-web', lifetime: 1 }]
    contextTabs.tabs = []
    useAgent.setState({
      chats: { 'chat-test': { ...chat(), status: 'running', activeRunId: 'run-current', eventSequence: 0 } },
      running: { 'chat-test': 1 },
    })
    await useAgent.getState().sendMessage('chat-test', { text: 'Closed-tab follow-up', mentions: [] })
    expect(useAgent.getState().queues['chat-test']).toHaveLength(1)
    expect(api.agentMenuBarQueue).not.toHaveBeenCalled()
  })

  it('registers queued messages with a stable menu-bar id and reuses it when the queue drains', async () => {
    workspace.roots = [{ id: '/tmp/project', name: 'ds-web', lifetime: 1 }]
    contextTabs.tabs = [{ id: 'chat:chat-test', kind: 'chat', root: '/tmp/project' }]
    useAgent.setState({
      chats: { 'chat-test': { ...chat(), status: 'running', activeRunId: 'run-current', eventSequence: 0 } },
      running: { 'chat-test': 1 },
    })
    await useAgent.getState().sendMessage('chat-test', { text: 'Queued follow-up', mentions: [] })
    const queued = useAgent.getState().queues['chat-test'][0]
    expect(api.agentMenuBarQueue).toHaveBeenCalledWith({
      chatId: 'chat-test',
      root: '/tmp/project',
      provider: 'codex',
      menuBarTask: { id: queued.id, summary: 'Queued follow-up', projectName: 'ds-web', title: 'test', revision: expect.any(Number) },
    })
    useAgent.getState().applyEvent({
      chatId: 'chat-test', runId: 'run-current', sequence: 1,
      event: { kind: 'done', ok: true, cancelled: false, code: 0, durationMs: 1_000, completedAt: 1 },
    })
    await vi.advanceTimersByTimeAsync(0)
    expect(api.agentSend).toHaveBeenLastCalledWith(expect.objectContaining({
      menuBarTask: expect.objectContaining({ id: queued.id, summary: 'Queued follow-up' }),
    }))
  })

  it('discards only the closed composer and queue while its transcript settles', () => {
    const draft = { text: 'private', mentions: [] }
    const queue = [{ id: 'queued', text: 'later', mentions: [] }]
    const chats = useAgent.getState().chats
    useAgent.setState({
      chatDrafts: { 'chat-test': draft, other: draft },
      queues: { 'chat-test': queue, other: queue },
      pausedQueues: { 'chat-test': true, other: true },
    })
    useAgent.getState().discardUnsentWork('chat-test')
    expect(useAgent.getState().chats).toBe(chats)
    expect(useAgent.getState().chatDrafts).toEqual({ other: draft })
    expect(useAgent.getState().queues).toEqual({ other: queue })
    expect(useAgent.getState().pausedQueues).toEqual({ other: true })
    expect(api.agentMenuBarUnqueue).toHaveBeenCalledExactlyOnceWith('chat-test', 'queued')
    expect(api.agentSend).not.toHaveBeenCalled()
    expect(api.agentChatDelete).not.toHaveBeenCalled()
  })

  it('unregisters queued menu-bar tasks when removed, edited, or forgotten', () => {
    const first = { id: 'queued-first', text: 'First', mentions: [] }
    const second = { id: 'queued-second', text: 'Second', mentions: [] }
    const last = { id: 'queued-last', text: 'Last', mentions: [] }
    useAgent.setState({ queues: { 'chat-test': [first, second, last] } })
    useAgent.getState().removeQueued('chat-test', first.id)
    expect(api.agentMenuBarUnqueue).toHaveBeenCalledWith('chat-test', first.id)
    expect(useAgent.getState().editQueued('chat-test', second.id)).toBe(true)
    expect(api.agentMenuBarUnqueue).toHaveBeenCalledWith('chat-test', second.id)
    useAgent.getState().forgetChat('chat-test')
    expect(api.agentMenuBarUnqueue).toHaveBeenCalledWith('chat-test', last.id)
    expect(api.agentMenuBarRemove).toHaveBeenCalledWith('chat-test', expect.any(Number))
  })

  it('keeps queued session controls out of the menu bar and can return /new to the composer', () => {
    const control = { id: 'reset', action: 'reset-chat' as const, text: '/new', mentions: [] }
    const prompt = { id: 'prompt', text: 'Later', mentions: [] }
    useAgent.setState({ queues: { 'chat-test': [control, prompt] } })

    useAgent.getState().removeQueued('chat-test', control.id)
    expect(api.agentMenuBarUnqueue).not.toHaveBeenCalled()
    expect(useAgent.getState().queues['chat-test']).toEqual([prompt])

    useAgent.setState({ queues: { 'chat-test': [control] } })
    expect(useAgent.getState().editQueued('chat-test', control.id)).toBe(true)
    expect(useAgent.getState().chatDrafts['chat-test']).toEqual({ text: '/new', mentions: [] })
    expect(useAgent.getState().queues['chat-test']).toBeUndefined()
    expect(api.agentMenuBarUnqueue).not.toHaveBeenCalled()
  })

  it('inserts multiple pasted snapshots at their caret positions and sends them without typed text', async () => {
    useAgent.setState({ chatDrafts: { 'chat-test': { text: 'before after', mentions: [] } } })
    const first = useAgent.getState().insertPastedText('chat-test', 'first\nsnapshot', 7)
    expect(first?.text).toBe(`before ${first?.token}after`)
    const second = useAgent.getState().insertPastedText('chat-test', 'second\nsnapshot', 0)
    expect(second?.text.startsWith(second.token)).toBe(true)
    const draft = useAgent.getState().chatDrafts['chat-test']
    expect(draft.attachments).toHaveLength(2)
    expect(draft.attachments?.map(item => item.kind)).toEqual(['pasted-text', 'pasted-text'])
    expect(referencedPasteIds(draft.text)).toEqual([draft.attachments![1].id, draft.attachments![0].id])
    await useAgent.getState().sendMessage('chat-test', draft)
    expect(api.agentSend).toHaveBeenCalledWith(expect.objectContaining({
      prompt: expect.stringContaining('[Pasted text #'),
      attachments: draft.attachments,
    }))
  })

  it('prunes pasted snapshots when their inline placeholder is removed', () => {
    useAgent.setState({ chatDrafts: { 'chat-test': { text: '', mentions: [] } } })
    const inserted = useAgent.getState().insertPastedText('chat-test', 'first\nsnapshot', 0)!
    useAgent.getState().setComposerText('chat-test', `keep ${inserted.token}`)
    expect(useAgent.getState().chatDrafts['chat-test'].attachments).toHaveLength(1)
    useAgent.getState().removePastedText('chat-test', useAgent.getState().chatDrafts['chat-test'].attachments![0].id)
    expect(useAgent.getState().chatDrafts['chat-test']).toMatchObject({ text: 'keep ', attachments: undefined })
  })

  it('sends a converted pasted snapshot as ordinary text without its attachment', async () => {
    useAgent.setState({ chatDrafts: { 'chat-test': { text: '', mentions: [] } } })
    const inserted = useAgent.getState().insertPastedText('chat-test', 'first\nsnapshot', 0)!
    const attachment = useAgent.getState().chatDrafts['chat-test'].attachments![0]
    expect(inserted.token).toBe(`{{tide-paste:${attachment.id}}}`)

    const expanded = `before ${attachment.text} after`
    useAgent.getState().setComposerText('chat-test', expanded)
    const draft = useAgent.getState().chatDrafts['chat-test']
    expect(draft).toMatchObject({ text: expanded, attachments: undefined })

    await useAgent.getState().sendMessage('chat-test', draft)
    expect(api.agentSend).toHaveBeenCalledWith(expect.objectContaining({
      prompt: expect.stringContaining(expanded),
      attachments: undefined,
    }))
    expect(vi.mocked(api.agentSend).mock.calls.at(-1)?.[0].prompt).not.toContain('[Pasted text #')
  })

  it('preserves legacy pasted attachments that have no inline placeholder', () => {
    useAgent.setState({ chatDrafts: { 'chat-test': { text: '', mentions: [], attachments: [pastedAttachment()] } } })
    useAgent.getState().setComposerText('chat-test', 'hello')
    expect(useAgent.getState().chatDrafts['chat-test'].attachments).toEqual([pastedAttachment()])
  })

  it('keeps an attachment-only message in the queue while the chat is running', async () => {
    useAgent.setState({ chats: { 'chat-test': { ...chat(), status: 'running' } },
      chatDrafts: { 'chat-test': { text: '', mentions: [], attachments: [pastedAttachment()] } } })
    await useAgent.getState().sendMessage('chat-test', useAgent.getState().chatDrafts['chat-test'])
    expect(useAgent.getState().queues['chat-test']).toHaveLength(1)
    expect(useAgent.getState().queues['chat-test'][0].attachments).toEqual([pastedAttachment()])
    expect(api.agentSend).not.toHaveBeenCalled()
  })

  it('prefers a visible same-root chat, appends instructions, and preserves draft metadata and permissions', () => {
    const current = { ...chat(), planning: true, permissionMode: 'read-only' as const }
    useAgent.setState({ chats: { 'chat-test': current, hidden: { ...chat(), id: 'hidden' } },
      chatFocusOrder: { hidden: 1000 },
      chatDrafts: { 'chat-test': { text: 'Keep this', mentions: [{ rel: 'a.ts', isDir: false }], command: 'plan' } } })
    contextTabs.tabs = [{ id: 'chat:hidden', kind: 'chat', root: '/tmp/project' },
      { id: 'chat:chat-test', kind: 'chat', root: '/tmp/project' }]
    contextTabs.groups = [{ activeId: 'chat:chat-test' }]
    expect(useAgent.getState().addContext('/tmp/project', [contextAttachment()], 'explain')).toBe(true)
    expect(useAgent.getState().chatDrafts['chat-test']).toMatchObject({ text: 'Keep this\n\nagent.context.explainPrompt',
      mentions: [{ rel: 'a.ts', isDir: false }], command: 'plan', attachments: [contextAttachment()] })
    expect(useAgent.getState().chats['chat-test']).toMatchObject({ planning: true, permissionMode: 'read-only' })
    expect(api.agentSend).not.toHaveBeenCalled()
    expect(useAgent.getState().focusRequests['chat-test']).toBe(1)
  })

  it('creates a source-root chat and rejects mismatches and oversized additions atomically', () => {
    expect(useAgent.getState().addContext('/tmp/project', [contextAttachment()])).toBe(true)
    const id = Object.keys(useAgent.getState().chatDrafts)[0]
    const before = useAgent.getState().chatDrafts[id]
    expect(before.attachments?.[0].text).toBe('captured error')
    expect(useAgent.getState().addContext('/other', [contextAttachment('other')])).toBe(false)
    expect(useAgent.getState().addContext('/tmp/project', [{ ...contextAttachment('large'), text: 'x'.repeat(32769) }])).toBe(false)
    expect(useAgent.getState().chatDrafts[id]).toBe(before)
    expect(api.agentSend).not.toHaveBeenCalled()
  })

  it('reconciles Git when a turn completes, including roots that may have become repositories', () => {
    const running = useAgent.getState().chats['chat-test']
    useAgent.setState({ chats: { 'chat-test': { ...running, status: 'running', activeRunId: 'run-git', eventSequence: 0 } } })
    useAgent.getState().applyEvent({ chatId: 'chat-test', runId: 'run-git', sequence: 1,
      event: { kind: 'done', ok: true, cancelled: false, code: 0 } })
    expect(requestRepoReconcile).toHaveBeenCalledWith('/tmp/project', { debounce: true, touch: true })

    requestRepoReconcile.mockClear()
    workspace.roots = [{ id: '/tmp/project', lifetime: 1, isGitRepo: false }]
    const next = useAgent.getState().chats['chat-test']
    useAgent.setState({ chats: { 'chat-test': { ...next, status: 'running', activeRunId: 'run-plain', eventSequence: 0 } } })
    useAgent.getState().applyEvent({ chatId: 'chat-test', runId: 'run-plain', sequence: 1,
      event: { kind: 'done', ok: true, cancelled: false, code: 0 } })
    expect(requestRepoReconcile).toHaveBeenCalledWith('/tmp/project', { debounce: true, touch: true })
  })

  it('keeps snapshots through queue drain and preserves a newer draft', async () => {
    await useAgent.getState().sendMessage('chat-test', { text: 'first', mentions: [] })
    const attachment = contextAttachment()
    await useAgent.getState().sendMessage('chat-test', { text: 'second', mentions: [], attachments: [attachment] })
    attachment.text = 'later mutation'
    useAgent.getState().setChatDraft('chat-test', { text: 'newer', attachments: [contextAttachment('new')] })
    const running = useAgent.getState().chats['chat-test']
    useAgent.getState().applyEvent({ chatId: running.id, runId: running.activeRunId!, sequence: 1,
      event: { kind: 'done', ok: true, cancelled: false, code: 0 } })
    await vi.advanceTimersByTimeAsync(0)
    expect(api.agentSend).toHaveBeenLastCalledWith(expect.objectContaining({ attachments: [contextAttachment()] }))
    expect(useAgent.getState().chatDrafts['chat-test'].text).toBe('newer')
    expect(useAgent.getState().chats['chat-test'].messages.find(message => message.text === 'second')?.attachments).toEqual([contextAttachment()])
  })

  it('stores a turn change summary on the reply and patches it when the undo runs', async () => {
    await useAgent.getState().sendMessage('chat-test', { text: 'edit files', mentions: [] })
    const running = useAgent.getState().chats['chat-test']
    const messageId = running.messages.at(-1)!.id
    const changes = {
      snapshot: { worktree: 'tree-start' },
      files: [{ path: 'a.ts', status: 'M' as const, additions: 1, deletions: 2, binary: false }],
      additions: 1, deletions: 2, truncated: false,
    }
    useAgent.getState().applyEvent({ chatId: running.id, runId: running.activeRunId!, sequence: 1,
      event: { kind: 'turnChanges', changes } })
    expect(useAgent.getState().chats['chat-test'].messages.at(-1)?.changes).toMatchObject({ additions: 1 })
    await vi.advanceTimersByTimeAsync(700)
    expect(api.agentChatApply).toHaveBeenCalledWith('chat-test', expect.objectContaining({
      upserts: expect.arrayContaining([expect.objectContaining({ id: messageId, changes })]),
    }))

    useAgent.getState().applyEvent({ chatId: running.id, runId: running.activeRunId!, sequence: 2,
      event: { kind: 'done', ok: true, cancelled: false, code: 0 } })
    expect(useAgent.getState().chats['chat-test'].messages.at(-1)?.completion).toBe('completed')

    useAgent.getState().markTurnChangesReverted('chat-test', messageId)
    expect(useAgent.getState().chats['chat-test'].messages.at(-1)?.changes?.revertedAt).toBeTypeOf('number')
    useAgent.getState().markTurnChangesStale('chat-test', messageId)
    expect(useAgent.getState().chats['chat-test'].messages.at(-1)?.changes?.stale).toBe(true)
  })

  it('retains attachments after launch failure and persists them with the user turn', async () => {
    const draft = { text: 'Analyze', mentions: [], attachments: [contextAttachment()] }
    useAgent.getState().setChatDraft('chat-test', draft)
    vi.mocked(api.agentSend).mockRejectedValueOnce(new Error('launch failed'))
    await useAgent.getState().sendMessage('chat-test', draft)
    expect(useAgent.getState().chatDrafts['chat-test'].attachments).toEqual(draft.attachments)
    expect(api.agentChatApply).toHaveBeenCalledWith('chat-test', expect.objectContaining({
      upserts: expect.arrayContaining([expect.objectContaining({ role: 'user', attachments: draft.attachments })]),
    }))
  })

  it('recovers captured text from old compatible history without reading its source', async () => {
    useAgent.setState({ chats: {} })
    vi.mocked(api.agentChatOpen).mockResolvedValueOnce({ ...page(), messages: [
      { id: 'old', role: 'user', at: 1, text: 'legacy' },
      { id: 'new', role: 'user', at: 2, text: 'Analyze', attachments: [contextAttachment()] },
    ] })
    await useAgent.getState().loadChat('chat-test', '/tmp/project')
    expect(useAgent.getState().chats['chat-test'].messages[0].attachments).toBeUndefined()
    expect(useAgent.getState().chats['chat-test'].messages[1].attachments).toEqual([contextAttachment()])
  })

  it('applies a context selection only to its original draft without touching queues or history', () => {
    const draft: AgentDraft = { text: 'before' + pasteToken('paste-1') + 'after', mentions: [],
      attachments: [pastedAttachment(), contextAttachment()] }
    const queues = { 'chat-test': [{ ...draft, id: 'queued' }] }
    useAgent.setState({ chatDrafts: { 'chat-test': draft, other: draft }, queues })
    const { removeDraftContext, setChatDraft, chats } = useAgent.getState()
    const keys = new Set(['attachment:paste-1'])
    setChatDraft('chat-test', { text: draft.text + '!' })
    const current = useAgent.getState().chatDrafts['chat-test']
    expect(removeDraftContext('chat-test', draft, keys)).toBe(false)
    expect(useAgent.getState().chatDrafts['chat-test']).toBe(current)
    expect(removeDraftContext('chat-test', current, keys)).toBe(true)
    const state = useAgent.getState()
    expect(state.chatDrafts['chat-test']).toMatchObject({ text: 'beforeafter!', attachments: [contextAttachment()] })
    expect(state.chatDrafts.other).toBe(draft)
    expect(state.chats).toBe(chats)
    expect(state.queues).toBe(queues)
    expect(api.agentSend).not.toHaveBeenCalled()
  })

  it('enforces the shared light-mode draft and queue budget without consuming an addition', () => {
    setMemoryProfile('light')
    try {
      useAgent.setState({ queues: { other: Array.from({ length: 4 }, (_, index) => ({ id: String(index), text: 'queued', mentions: [],
        attachments: Array.from({ length: 4 }, (_, part) => ({ ...contextAttachment(index + '-' + part), text: 'x'.repeat(32768) })),
      })) } })
      const before = useAgent.getState().chatDrafts
      expect(useAgent.getState().addContext('/tmp/project', [contextAttachment()])).toBe(false)
      expect(useAgent.getState().attachFile('chat-test', '/tmp/a.txt', 'a.txt', '中')).toBe(false)
      expect(useAgent.getState().chatDrafts).toBe(before)
      expect(useAgent.getState().queues.other).toHaveLength(4)
    } finally { setMemoryProfile('normal') }
  })

  it.each(['question', 'plan'] as const)('allows draft attachments while the %s gate continues blocking sends', async gate => {
    contextTabs.tabs = [{ id: 'chat:chat-test', kind: 'chat', root: '/tmp/project' }]
    useAgent.setState({ pages: { 'chat-test': { ...page(), hasPendingQuestion: gate === 'question', hasUnhandledPlanAction: gate === 'plan' } } })
    expect(useAgent.getState().addContext('/tmp/project', [contextAttachment()], 'explain')).toBe(true)
    await useAgent.getState().sendMessage('chat-test', useAgent.getState().chatDrafts['chat-test'])
    expect(api.agentSend).not.toHaveBeenCalled()
    expect(useAgent.getState().chatDrafts['chat-test'].attachments).toEqual([contextAttachment()])
  })
})
beforeEach(() => {
  vi.useFakeTimers()
  vi.clearAllMocks()
  useAgent.getState().clearHistory()
  contextTabs.activeId = null
  ui.historyOpen = false
  ui.historyEpoch = 0
  ui.openHistory.mockImplementation(() => { if (!ui.historyOpen) { ui.historyOpen = true; ui.historyEpoch++ } })
  ui.closeHistory.mockImplementation(() => { if (ui.historyOpen) { ui.historyOpen = false; ui.historyEpoch++ } })
  workspace.roots = [{ id: '/tmp/project', lifetime: 1, isGitRepo: true }]
  workspace.activeRootId = '/tmp/project'
  workspace.setActiveRoot.mockImplementation(root => { workspace.activeRootId = root })
  openChatInRight.mockImplementation((id, root) => { contextTabs.tabs.push({ id: `chat:${id}`, root, kind: 'chat' }); contextTabs.activeId = `chat:${id}` })
  openChatForHistory.mockImplementation((id, root) => { contextTabs.tabs.push({ id: `chat:${id}`, root, kind: 'chat' }); contextTabs.activeId = `chat:${id}` })
  replaceChatTab.mockImplementation((oldId, id, root) => {
    contextTabs.tabs = contextTabs.tabs.map(tab => tab.id === `chat:${oldId}` ? { ...tab, id: `chat:${id}`, root } : tab)
    return true
  })
  contextTabs.tabs = []
  contextTabs.groups = []
  Object.assign(settings, { agentEnabled: true, agentHistoryEnabled: true, agentDefaultProvider: '', agentDefaultModel: '', agentDefaultEffort: '',
    agentDefaultPermissionMode: 'workspace-write' })
  useAgent.setState({ chatFocusOrder: {}, historyTarget: null, chats: { 'chat-test': chat() }, pages: {}, pageLoading: {}, loadingChats: {}, deletingChats: {}, archivingChats: {}, deletingAllChats: false, resumingChatId: null, forkingChatId: null, historyByRoot: {}, queues: {}, pausedQueues: {}, interjecting: {}, running: {}, chatDrafts: {}, focusRequests: {}, localPicker: null,
    catalogs: {}, catalogLoading: {}, chatDefaults: { provider: '', model: '', effort: '' },
    providers: [{ id: 'codex', name: 'Codex', installed: true, supported: true, command: 'codex', version: '1', supportsFork: true }] })
  vi.mocked(api.agentModels).mockResolvedValue({ provider: 'codex', models: [], efforts: ['low', 'medium', 'high'], defaultModel: '' })
  vi.mocked(api.agentProviders).mockResolvedValue([])
  vi.mocked(api.agentChatApply).mockResolvedValue(page())
  vi.mocked(api.agentChatReset).mockResolvedValue({ ...page(), header: { ...chat(), title: '', sessionId: null, messages: [] }, messages: [], total: 0 })
  vi.mocked(api.agentChatOpen).mockReset().mockResolvedValue(page())
  vi.mocked(api.agentChatList).mockResolvedValue(listResult())
  vi.mocked(api.agentChatDelete).mockResolvedValue(undefined)
  vi.mocked(api.agentChatDeleteAll).mockResolvedValue([])
  vi.mocked(api.agentChatUpdateMeta).mockResolvedValue(undefined)
  vi.mocked(api.agentSend).mockResolvedValue(undefined)
  vi.mocked(api.agentWriteBlocked).mockReset().mockResolvedValue(false)
  vi.mocked(api.agentMenuBarQueue).mockResolvedValue(undefined)
  vi.mocked(api.agentMenuBarUnqueue).mockResolvedValue(undefined)
  vi.mocked(api.agentMenuBarRemove).mockResolvedValue(undefined)
  vi.mocked(api.agentCancel).mockResolvedValue(undefined)
})

describe('provider discovery concurrency', () => {
  it('shares an in-flight scan and runs a forced refresh after it', async () => {
    let finishFirst!: (providers: AgentProviderInfo[]) => void
    let finishSecond!: (providers: AgentProviderInfo[]) => void
    let startSecond!: () => void
    const secondStarted = new Promise<void>(resolve => { startSecond = resolve })
    const first = [{ id: 'codex', name: 'Codex', installed: true, supported: true, command: '/old/codex', version: '0.134.0', supportsFork: true }]
    const second = [{ ...first[0], command: '/new/codex', version: '0.173.0' }]
    useAgent.setState({
      catalogs: { codex: { provider: 'codex', models: [], efforts: [], defaultModel: '' } },
    })
    vi.mocked(api.agentProviders)
      .mockImplementationOnce(() => new Promise<AgentProviderInfo[]>(resolve => { finishFirst = resolve }))
      .mockImplementationOnce(() => {
        startSecond()
        return new Promise<AgentProviderInfo[]>(resolve => { finishSecond = resolve })
      })

    const initial = useAgent.getState().loadProviders()
    const shared = useAgent.getState().loadProviders()
    const refresh = useAgent.getState().loadProviders(true)
    let refreshFinished = false
    void refresh.then(() => { refreshFinished = true })
    expect(api.agentProviders).toHaveBeenCalledTimes(1)
    expect(api.agentProviders).toHaveBeenNthCalledWith(1, false)

    finishFirst(first)
    await secondStarted
    expect(api.agentProviders).toHaveBeenCalledTimes(2)
    expect(api.agentProviders).toHaveBeenNthCalledWith(2, true)
    expect(refreshFinished).toBe(false)
    finishSecond(second)
    await Promise.all([initial, shared, refresh])

    expect(useAgent.getState().providers?.[0]).toMatchObject({ command: '/new/codex', version: '0.173.0' })
    expect(api.agentModels).toHaveBeenCalledWith('codex', false)
    expect(useAgent.getState().catalogs.codex).toEqual({
      provider: 'codex', models: [], efforts: ['low', 'medium', 'high'], defaultModel: '',
    })
  })
})

describe('deleting project chat history', () => {
  const summary = (id: string, archived = false) => ({
    id, root: '/tmp/project', title: id, provider: 'codex', model: '', updatedAt: 1, messageCount: 2, archived,
  })

  it('clears local state, closes the tab and removes the history row without reloading the list', async () => {
    const remaining = summary('remaining')
    useAgent.setState({
      historyByRoot: { '/tmp/project': historyEntry([summary('chat-test'), remaining]) },
      chatDrafts: { 'chat-test': { text: 'unsent', mentions: [] } }, queues: { 'chat-test': [{ id: 'queued', text: 'queued', mentions: [] }] },
      pages: { 'chat-test': page() }, focusRequests: { 'chat-test': 1 }, chatFocusOrder: { 'chat-test': 1 },
    })
    useAgent.getState().setChatOptions('chat-test', { effort: 'high' })
    expect(await useAgent.getState().deleteChat('chat-test', '/tmp/project')).toBe(true)
    expect(api.agentChatDelete).toHaveBeenCalledExactlyOnceWith('chat-test', '/tmp/project')
    expect(closeTab).toHaveBeenCalledWith('chat:chat-test', true)
    expect(agentBridge.onChatDeleted).toHaveBeenCalledOnce()
    for (const entries of [useAgent.getState().chats, useAgent.getState().chatDrafts, useAgent.getState().queues,
      useAgent.getState().pages, useAgent.getState().focusRequests, useAgent.getState().chatFocusOrder,
      useAgent.getState().loadingChats, useAgent.getState().pageLoading, useAgent.getState().deletingChats]) {
      expect(entries['chat-test']).toBeUndefined()
    }
    expect(useAgent.getState().historyByRoot['/tmp/project'].pending.chats).toEqual([remaining])
    expect(useAgent.getState().historyByRoot['/tmp/project'].pending.total).toBe(1)
    expect(api.agentChatList).not.toHaveBeenCalled()
    useAgent.getState().forgetChat('chat-test') // The delayed tab cleanup must not write the record back.
    await vi.runAllTimersAsync()
    expect(api.agentChatApply).not.toHaveBeenCalled()
  })

  it('deletes returned closed chats while keeping every open and active chat', async () => {
    const open = { ...chat(), id: 'chat-open' }
    const openSecond = { ...chat(), id: 'chat-open-2' }
    const running = { ...chat(), id: 'chat-running', status: 'running' as const }
    const target = { ...chat(), id: 'chat-target' }
    const other = { ...chat(), id: 'chat-other', root: '/other' }
    useAgent.setState({
      chats: { 'chat-open': open, 'chat-open-2': openSecond, 'chat-running': running, 'chat-target': target, 'chat-other': other },
      historyByRoot: { '/tmp/project': historyEntry([
        summary('chat-open'), summary('chat-open-2'), summary('chat-running'), summary('chat-target'), summary('chat-hidden'),
      ]) },
      chatDrafts: { 'chat-open': { text: 'keep draft', mentions: [] }, 'chat-target': { text: 'delete draft', mentions: [] } },
      queues: { 'chat-running': [{ id: 'queued', text: 'keep queued', mentions: [] }], 'chat-target': [{ id: 'queued', text: 'delete queued', mentions: [] }] },
    })
    contextTabs.tabs = [
      { id: 'chat:chat-open', kind: 'chat', root: '/tmp/project' },
      { id: 'chat:chat-open-2', kind: 'chat', root: '/tmp/project' },
      { id: 'chat:chat-other', kind: 'chat', root: '/other' },
    ]
    contextTabs.activeId = 'chat:chat-open'
    vi.mocked(api.agentChatDeleteAll).mockResolvedValueOnce(['chat-target', 'chat-hidden'])

    expect(await useAgent.getState().deleteAllChats('/tmp/project')).toBe(true)
    expect(api.agentChatDeleteAll).toHaveBeenCalledOnce()
    const [requestedRoot, protectedIds] = vi.mocked(api.agentChatDeleteAll).mock.calls[0]
    expect(requestedRoot).toBe('/tmp/project')
    expect(new Set(protectedIds)).toEqual(new Set(['chat-open', 'chat-open-2', 'chat-running']))
    expect(api.agentChatDelete).not.toHaveBeenCalled()
    expect(closeTabs).not.toHaveBeenCalled()
    expect(useAgent.getState().chats['chat-open']).toBe(open)
    expect(useAgent.getState().chats['chat-open-2']).toBe(openSecond)
    expect(useAgent.getState().chats['chat-running']).toBe(running)
    expect(useAgent.getState().chats['chat-other']).toBe(other)
    expect(useAgent.getState().chats['chat-target']).toBeUndefined()
    expect(useAgent.getState().chatDrafts['chat-open']?.text).toBe('keep draft')
    expect(useAgent.getState().queues['chat-running']?.[0]?.text).toBe('keep queued')
    expect(useAgent.getState().chatDrafts['chat-target']).toBeUndefined()
    expect(useAgent.getState().deletingChats).toEqual({})
    expect(useAgent.getState().deletingAllChats).toBe(false)
    for (let index = 0; index < 5; index++) await Promise.resolve()
    expect(api.agentChatList).toHaveBeenCalled()
    expect(agentBridge.onChatDeleted).not.toHaveBeenCalled()
  })

  it('excludes archived chats from bulk deletion and keeps their loaded rows', async () => {
    const archived = summary('chat-archived', true)
    useAgent.setState({
      chats: {},
      historyByRoot: { '/tmp/project': historyEntry([summary('chat-delete'), summary('chat-hidden')], {
        archived: { chats: [archived], total: 1 },
      }) },
    })
    vi.mocked(api.agentChatDeleteAll).mockResolvedValueOnce(['chat-delete', 'chat-hidden'])

    expect(await useAgent.getState().deleteAllChats('/tmp/project')).toBe(true)
    expect(api.agentChatDeleteAll).toHaveBeenCalledExactlyOnceWith('/tmp/project', [])
    await vi.advanceTimersByTimeAsync(0)
    expect(useAgent.getState().historyByRoot['/tmp/project'].archived.chats).toEqual([archived])
    expect(api.agentChatList).toHaveBeenCalledExactlyOnceWith('/tmp/project', {
      query: '', pending: { offset: 0, limit: 50 },
    })
  })

  it('refreshes the same task and message search after deleting other conversations', async () => {
    const root = '/tmp/project'
    const filter = { task: 'review', body: true } as const
    const open = summary('chat-test')
    contextTabs.tabs = [{ id: 'chat:chat-test', kind: 'chat', root }]
    useAgent.setState({ historyByRoot: { [root]: historyEntry([open, summary('closed')], { query: 'keyword', filter }) } })
    vi.mocked(api.agentChatDeleteAll).mockResolvedValueOnce(['closed'])
    vi.mocked(api.agentChatList).mockResolvedValueOnce(listResult({ chats: [open], total: 1 }))
    expect(await useAgent.getState().deleteAllChats(root)).toBe(true)
    await vi.advanceTimersByTimeAsync(0)
    expect(api.agentChatDeleteAll).toHaveBeenCalledWith(root, ['chat-test'])
    expect(api.agentChatList).toHaveBeenCalledExactlyOnceWith(root, {
      query: 'keyword', filter: { ...filter, live: {} }, pending: { offset: 0, limit: 50 },
    })
    expect(useAgent.getState().historyByRoot[root]).toMatchObject({ filter, query: 'keyword', pending: { chats: [open] } })
    expect(closeTabs).not.toHaveBeenCalled()
  })

  it('leaves history and tabs untouched when the backend deletes nothing', async () => {
    const open = { ...chat(), id: 'chat-open' }
    const history = historyEntry([summary('chat-open')], { query: 'open' })
    useAgent.setState({ chats: { 'chat-open': open }, historyByRoot: { '/tmp/project': history } })
    contextTabs.tabs = [{ id: 'chat:chat-open', kind: 'chat', root: '/tmp/project' }]
    vi.mocked(api.agentChatDeleteAll).mockResolvedValueOnce([])

    expect(await useAgent.getState().deleteAllChats('/tmp/project')).toBe(true)
    expect(api.agentChatDeleteAll).toHaveBeenCalledExactlyOnceWith('/tmp/project', ['chat-open'])
    expect(useAgent.getState().chats['chat-open']).toBe(open)
    expect(useAgent.getState().historyByRoot['/tmp/project']).toEqual(history)
    expect(closeTabs).not.toHaveBeenCalled()
    expect(api.agentChatList).not.toHaveBeenCalled()
  })

  it('blocks unloaded targets from opening or forking while bulk deletion is in flight', async () => {
    let finish: (ids: string[]) => void = () => {}
    vi.mocked(api.agentChatDeleteAll).mockImplementationOnce(() => new Promise(resolve => { finish = resolve }))
    const deleting = useAgent.getState().deleteAllChats('/tmp/project')
    expect(useAgent.getState().deletingAllChats).toBe(true)
    expect(await useAgent.getState().resumeChat('chat-unseen', '/tmp/project')).toBe(false)
    expect(await useAgent.getState().forkChat('chat-unseen', '/tmp/project')).toBe(false)
    finish([])
    expect(await deleting).toBe(true)
    expect(useAgent.getState().deletingAllChats).toBe(false)
  })

  it('keeps chats and tabs and reloads history when bulk deletion fails', async () => {
    const original = chat()
    useAgent.setState({
      chats: { 'chat-test': original },
      historyByRoot: { '/tmp/project': historyEntry([summary('chat-test')]) },
    })
    contextTabs.tabs = [{ id: 'chat:chat-other', kind: 'chat', root: '/tmp/project' }]
    vi.mocked(api.agentChatDeleteAll).mockRejectedValueOnce(new Error('disk unavailable'))

    expect(await useAgent.getState().deleteAllChats('/tmp/project')).toBe(false)
    expect(useAgent.getState().chats['chat-test']).toBe(original)
    expect(useAgent.getState().deletingChats).toEqual({})
    expect(useAgent.getState().deletingAllChats).toBe(false)
    expect(closeTabs).not.toHaveBeenCalled()
    expect(ui.toast).toHaveBeenCalledWith('disk unavailable', 'error')
    for (let index = 0; index < 5; index++) await Promise.resolve()
    expect(api.agentChatList).toHaveBeenCalled()
  })

  it('preserves the record and tab after a failed deletion and allows retry', async () => {
    const original = useAgent.getState().chats['chat-test']
    const remaining = summary('remaining')
    useAgent.setState({ historyByRoot: { '/tmp/project': historyEntry([remaining, summary('chat-test')]) } })
    vi.mocked(api.agentChatDelete).mockRejectedValueOnce(new Error('disk unavailable'))
    expect(await useAgent.getState().deleteChat('chat-test', '/tmp/project')).toBe(false)
    expect(useAgent.getState().chats['chat-test']).toBe(original)
    expect(useAgent.getState().deletingChats).toEqual({})
    expect(closeTab).not.toHaveBeenCalled()
    expect(useAgent.getState().historyByRoot['/tmp/project']).toMatchObject({
      pending: { chats: [remaining, summary('chat-test')], total: 2, loading: false, error: false },
    })
    expect(await useAgent.getState().deleteChat('chat-test', '/tmp/project')).toBe(true)
    expect(useAgent.getState().historyByRoot['/tmp/project']).toMatchObject({ pending: { chats: [remaining], total: 1 } })
  })

  it('rejects running chats and mismatched project roots before deleting', async () => {
    useAgent.setState({ chats: { 'chat-test': { ...chat(), status: 'running' } } })
    expect(await useAgent.getState().deleteChat('chat-test', '/tmp/project')).toBe(false)
    useAgent.setState({ chats: { 'chat-test': chat() } })
    expect(await useAgent.getState().deleteChat('chat-test', '/other')).toBe(false)
    expect(api.agentChatDelete).not.toHaveBeenCalled()
    expect(closeTab).not.toHaveBeenCalled()
  })

  it('waits for an accepted save and blocks duplicate delete, send, reset and resume during removal', async () => {
    let finishSave!: (value: ReturnType<typeof page>) => void
    vi.mocked(api.agentChatApply).mockImplementationOnce(() => new Promise(resolve => { finishSave = resolve }))
    const remaining = summary('remaining')
    useAgent.setState({ historyByRoot: { '/tmp/project': historyEntry([remaining, summary('chat-test')]) } })
    useAgent.getState().setChatOptions('chat-test', { effort: 'high' })
    await vi.advanceTimersByTimeAsync(700)
    const deleting = useAgent.getState().deleteChat('chat-test', '/tmp/project')
    expect(useAgent.getState().deletingChats['chat-test']).toBe(true)
    expect(api.agentChatDelete).not.toHaveBeenCalled()
    expect(useAgent.getState().historyByRoot['/tmp/project']).toMatchObject({ pending: { chats: [remaining], total: 1, loading: false } })
    expect(await useAgent.getState().deleteChat('chat-test', '/tmp/project')).toBe(false)
    expect(await useAgent.getState().resumeChat('chat-test', '/tmp/project')).toBe(false)
    expect(await useAgent.getState().resetChat('chat-test')).toBe(false)
    await useAgent.getState().sendMessage('chat-test', { text: 'do not launch', mentions: [] })
    expect(api.agentSend).not.toHaveBeenCalled()
    finishSave(page())
    expect(await deleting).toBe(true)
    await vi.runAllTimersAsync()
    expect(api.agentChatApply).toHaveBeenCalledOnce()
    expect(useAgent.getState().chats['chat-test']).toBeUndefined()
  })

  it('discards a transcript read that finishes after deletion', async () => {
    useAgent.setState({ chats: {} })
    let finishRead!: (value: ReturnType<typeof page>) => void
    vi.mocked(api.agentChatOpen).mockImplementationOnce(() => new Promise(resolve => { finishRead = resolve }))
    const reading = useAgent.getState().loadChat('chat-test', '/tmp/project')
    expect(await useAgent.getState().deleteChat('chat-test', '/tmp/project')).toBe(true)
    finishRead(page())
    await reading
    expect(useAgent.getState().chats['chat-test']).toBeUndefined()
    expect(useAgent.getState().loadingChats['chat-test']).toBeUndefined()
  })

  it('discards a page that finishes after deletion', async () => {
    let finishPage!: (value: ReturnType<typeof page>) => void
    let pageRequested!: () => void
    const started = new Promise<void>(resolve => { pageRequested = resolve })
    vi.mocked(api.agentChatPage).mockImplementationOnce(() => new Promise(resolve => { finishPage = resolve; pageRequested() }))
    const reading = useAgent.getState().loadPage('chat-test', 'earlier')
    await started
    expect(api.agentChatPage).toHaveBeenCalled()
    expect(await useAgent.getState().deleteChat('chat-test', '/tmp/project')).toBe(true)
    finishPage(page())
    await reading
    expect(useAgent.getState().chats['chat-test']).toBeUndefined()
    expect(useAgent.getState().pages['chat-test']).toBeUndefined()
  })

  it('removes failed closing-save snapshots so reopening cannot restore a deleted chat', async () => {
    useAgent.getState().setChatOptions('chat-test', { effort: 'high' })
    vi.mocked(api.agentChatApply).mockRejectedValueOnce(new Error('save failed'))
    useAgent.getState().forgetChat('chat-test')
    await vi.advanceTimersByTimeAsync(0)
    expect(await useAgent.getState().deleteChat('chat-test', '/tmp/project')).toBe(true)
    vi.mocked(api.agentChatOpen).mockResolvedValueOnce(null)
    await useAgent.getState().loadChat('chat-test', '/tmp/project')
    expect(api.agentChatOpen).toHaveBeenCalledWith('chat-test', 80, '/tmp/project')
    expect(useAgent.getState().chats['chat-test']).toBeUndefined()
    await vi.runAllTimersAsync()
    expect(api.agentChatApply).toHaveBeenCalledOnce()
  })

  it('invalidates an old history list after optimistic deletion and settles with a silent refresh', async () => {
    let finishList!: (value: ReturnType<typeof listResult>) => void
    let listRequested!: () => void
    const started = new Promise<void>(resolve => { listRequested = resolve })
    vi.mocked(api.agentChatList).mockImplementationOnce(() => new Promise(resolve => { finishList = resolve; listRequested() }))
    const reading = useAgent.getState().loadHistory('/tmp/project')
    await started
    expect(await useAgent.getState().deleteChat('chat-test', '/tmp/project')).toBe(true)
    await vi.advanceTimersByTimeAsync(0)
    finishList(listResult({ chats: [summary('chat-test')], nextOffset: 15, total: 16 }))
    await reading
    expect(api.agentChatList).toHaveBeenCalledTimes(2)
    expect(api.agentChatList).toHaveBeenLastCalledWith('/tmp/project', { query: '', pending: { offset: 0, limit: 50 } })
    expect(useAgent.getState().historyByRoot['/tmp/project'].pending.chats).toEqual([])
  })
})

describe('project chat history', () => {
  it('keeps message and task filters through paging, with only this project’s live approvals', async () => {
    const active: AgentChat = { ...chat(), status: 'running', activeRunId: 'r',
      messages: [{ id: 'a1', role: 'assistant', at: 1, items: [
        { id: 'p', type: 'permission', text: 'allow?', runId: 'r', permissionState: 'pending' },
      ] }] }
    useAgent.setState({ chats: { 'chat-test': active, other: { ...active, root: '/other', id: 'other' } } })
    vi.mocked(api.agentChatList).mockResolvedValueOnce(listResult({ nextOffset: 50, total: 51 }))
    const filter = { body: true, task: 'waiting' } as const
    await useAgent.getState().loadHistory('/tmp/project', { query: ' edit ', filter })
    expect(api.agentChatList).toHaveBeenCalledWith('/tmp/project', {
      query: 'edit', filter: { ...filter, live: { 'chat-test': true } },
      pending: { offset: 0, limit: 50 }, archived: { offset: 0, limit: 50 },
    })
    await useAgent.getState().loadHistory('/tmp/project', { append: true })
    expect(api.agentChatList).toHaveBeenLastCalledWith('/tmp/project', {
      query: 'edit', filter: { ...filter, live: { 'chat-test': true } }, pending: { offset: 50, limit: 50 },
    })
    await useAgent.getState().loadHistory('/tmp/project', { query: '' })
    expect(api.agentChatList).toHaveBeenLastCalledWith('/tmp/project', {
      query: '', pending: { offset: 0, limit: 50 }, archived: { offset: 0, limit: 50 },
    })
    useAgent.setState({ chats: { 'chat-test': chat() } })
  })

  it('keeps a matching message when a title changes and prevents idle prefetch from replacing search', async () => {
    ui.openHistory()
    vi.mocked(api.agentChatList).mockResolvedValueOnce(listResult({
      chats: [{ id: 'chat-test', root: '/tmp/project', title: 'Title', provider: 'codex', model: '',
        updatedAt: 1, messageCount: 1, hit: { messageId: 'a1', excerpt: 'inside' } }],
      nextOffset: null, total: 1,
    }))
    await useAgent.getState().loadHistory('/tmp/project', { query: 'inside', filter: { body: true } })
    await useAgent.getState().renameChat('chat-test', '/tmp/project', 'New title')
    await useAgent.getState().prefetchHistory('/tmp/project')
    expect(api.agentChatList).toHaveBeenCalledOnce()
    expect(useAgent.getState().historyByRoot['/tmp/project'].pending.chats[0]).toMatchObject({
      title: 'New title', hit: { messageId: 'a1', excerpt: 'inside' },
    })
  })

  it('loads the window containing an older message hit before opening the chat', async () => {
    const older = { id: 'older', role: 'user' as const, at: 1, text: 'found me' }
    vi.mocked(api.agentChatPage)
      .mockResolvedValueOnce({ ...page(), messages: [{ ...older, id: 'previous' }] })
      .mockResolvedValueOnce({ ...page(), messages: [older], hasEarlier: true, hasLater: true, total: 90 })
    expect(await useAgent.getState().resumeChat('chat-test', '/tmp/project', 'older')).toBe(true)
    expect(api.agentChatPage).toHaveBeenCalledWith('chat-test', { beforeId: 'older', limit: 1 })
    expect(api.agentChatPage).toHaveBeenCalledWith('chat-test', { afterId: 'previous', limit: 80 })
    expect(useAgent.getState().historyTarget).toEqual({ chatId: 'chat-test', messageId: 'older' })
    expect(useAgent.getState().chats['chat-test'].messages[0].text).toBe('found me')
  })

  it('waits for an accepted closing-tab write before reading summaries', async () => {
    let finish!: (result: ReturnType<typeof page>) => void
    vi.mocked(api.agentChatApply).mockImplementationOnce(() => new Promise(resolve => { finish = resolve }))
    useAgent.getState().setChatOptions('chat-test', { model: 'latest-model' })
    useAgent.getState().forgetChat('chat-test')
    const loading = useAgent.getState().loadHistory('/tmp/project')
    await vi.advanceTimersByTimeAsync(0)
    expect(api.agentChatApply).toHaveBeenCalledOnce()
    expect(api.agentChatList).not.toHaveBeenCalled()
    finish(page())
    await loading
    expect(api.agentChatList).toHaveBeenCalledExactlyOnceWith('/tmp/project', {
      query: '', pending: { offset: 0, limit: 50 }, archived: { offset: 0, limit: 50 },
    })
  })

  it('retries a failed closing-tab save before reading history', async () => {
    vi.mocked(api.agentChatApply).mockRejectedValueOnce(new Error('save failed'))
    useAgent.getState().setChatOptions('chat-test', { model: 'latest-model' })
    useAgent.getState().forgetChat('chat-test')
    await vi.advanceTimersByTimeAsync(0)
    await useAgent.getState().loadHistory('/tmp/project')
    expect(api.agentChatApply).toHaveBeenCalledTimes(2)
    expect(api.agentChatList).toHaveBeenCalledExactlyOnceWith('/tmp/project', {
      query: '', pending: { offset: 0, limit: 50 }, archived: { offset: 0, limit: 50 },
    })
  })

  it('loads fifty summaries and appends the next offset without replacing loaded rows', async () => {
    const chats = Array.from({ length: 50 }, (_, i) => ({ id: `chat-${i}`, root: '/tmp/project', title: `Chat ${i}`, provider: 'codex', model: '', updatedAt: 50 - i, messageCount: 2 }))
    vi.mocked(api.agentChatList).mockResolvedValueOnce(listResult({ chats, nextOffset: 50, total: 51 }))
      .mockResolvedValueOnce(listResult({ chats: [chats[0], { ...chats[0], id: 'chat-50', updatedAt: 0 }], nextOffset: null, total: 51 }))
    await useAgent.getState().loadHistory('/tmp/project')
    expect(api.agentChatList).toHaveBeenLastCalledWith('/tmp/project', {
      query: '', pending: { offset: 0, limit: 50 }, archived: { offset: 0, limit: 50 },
    })
    expect(useAgent.getState().historyByRoot['/tmp/project'].pending).toMatchObject({ nextOffset: 50, total: 51 })
    expect(useAgent.getState().historyByRoot['/tmp/project'].pending.chats).toHaveLength(50)
    await useAgent.getState().loadHistory('/tmp/project', { append: true })
    expect(api.agentChatList).toHaveBeenLastCalledWith('/tmp/project', { query: '', pending: { offset: 50, limit: 50 } })
    expect(useAgent.getState().historyByRoot['/tmp/project'].pending).toMatchObject({ nextOffset: null, total: 51 })
    expect(useAgent.getState().historyByRoot['/tmp/project'].pending.chats.map(chat => chat.id)).toHaveLength(51)
    expect(useAgent.getState().historyByRoot['/tmp/project'].pending.chats.at(-1)?.id).toBe('chat-50')
  })

  it('pages the archived group independently without replacing pending rows', async () => {
    const pending = [historyRow('pending')]
    const archived = Array.from({ length: 50 }, (_, index) => historyRow(`archived-${index}`, {
      updatedAt: 50 - index, archived: true,
    }))
    vi.mocked(api.agentChatList).mockResolvedValueOnce(listResult(
      { chats: pending, total: 1 },
      { chats: archived, nextOffset: 50, total: 51 },
      1,
    )).mockResolvedValueOnce(listResult({}, {
      chats: [{ ...archived[0], id: 'archived-50' }], nextOffset: null, total: 51,
    }, 1))
    await useAgent.getState().loadHistory('/tmp/project')
    await useAgent.getState().loadHistory('/tmp/project', { append: true, group: 'archived' })
    expect(api.agentChatList).toHaveBeenLastCalledWith('/tmp/project', {
      query: '', archived: { offset: 50, limit: 50 },
    })
    const history = useAgent.getState().historyByRoot['/tmp/project']
    expect(history.pending.chats.map(row => row.id)).toEqual(['pending'])
    expect(history.archived.nextOffset).toBeNull()
    expect(history.archived.chats).toHaveLength(51)
    expect(history.archived.chats.at(-1)?.id).toBe('archived-50')
  })

  it('renders a cached first page while refreshing it in place', async () => {
    const cached = { id: 'chat-test', root: '/tmp/project', title: 'Cached', provider: 'codex', model: '', updatedAt: 1, messageCount: 2 }
    useAgent.setState({ chats: {}, historyByRoot: { '/tmp/project': historyEntry([cached]) } })
    vi.mocked(api.agentChatList).mockResolvedValueOnce(listResult({ chats: [{ ...cached, title: 'Fresh' }], total: 1 }))
    const refreshing = useAgent.getState().loadHistory('/tmp/project')
    expect(useAgent.getState().historyByRoot['/tmp/project'].pending).toMatchObject({ loading: false, loaded: true })
    expect(useAgent.getState().historyByRoot['/tmp/project'].pending.chats[0].title).toBe('Cached')
    await refreshing
    expect(api.agentChatList).toHaveBeenCalledExactlyOnceWith('/tmp/project', {
      query: '', pending: { offset: 0, limit: 50 }, archived: { offset: 0, limit: 50 },
    })
    expect(useAgent.getState().historyByRoot['/tmp/project'].pending.chats[0].title).toBe('Fresh')
  })

  it('prefetches one history page and coalesces concurrent readers', async () => {
    useAgent.setState({ chats: {} })
    vi.mocked(api.agentChatList).mockResolvedValueOnce(listResult({ chats: [{
      id: 'chat-test', root: '/tmp/project', title: 'test', provider: 'codex', model: '', updatedAt: 1, messageCount: 1,
    }], total: 1 }))
    const first = useAgent.getState().prefetchHistory('/tmp/project')
    const second = useAgent.getState().prefetchHistory('/tmp/project')
    await Promise.all([first, second])
    expect(api.agentChatList).toHaveBeenCalledExactlyOnceWith('/tmp/project', {
      query: '', pending: { offset: 0, limit: 50 }, archived: { offset: 0, limit: 50 },
    })
    await useAgent.getState().prefetchHistory('/tmp/project')
    expect(api.agentChatList).toHaveBeenCalledOnce()
  })

  it('promotes a hovered transcript without a second history read', async () => {
    useAgent.setState({ chats: {} })
    vi.mocked(api.agentChatOpen).mockResolvedValueOnce({ ...page(), header: { ...chat(), id: 'chat-prefetched' } })
    await useAgent.getState().preloadChat('chat-prefetched', '/tmp/project')
    await useAgent.getState().loadChat('chat-prefetched', '/tmp/project')
    expect(api.agentChatOpen).toHaveBeenCalledExactlyOnceWith('chat-prefetched', 80, '/tmp/project')
    expect(useAgent.getState().chats['chat-prefetched'].title).toBe('test')
    expect(useAgent.getState().pages['chat-prefetched'].total).toBe(1)
  })

  it('shares a pending hover read with an explicit open in the same project', async () => {
    useAgent.setState({ chats: {} })
    const hover = useAgent.getState().preloadChat('chat-test', '/tmp/project')
    await Promise.all([hover, useAgent.getState().loadChat('chat-test', '/tmp/project')])
    expect(api.agentChatOpen).toHaveBeenCalledOnce()
    expect(useAgent.getState().chats['chat-test'].title).toBe('test')
  })

  it('falls back to a fresh read when shared preloading fails', async () => {
    useAgent.setState({ chats: {} })
    vi.mocked(api.agentChatOpen).mockRejectedValueOnce(new Error('transient'))
    const hover = useAgent.getState().preloadChat('chat-test', '/tmp/project')
    await Promise.all([hover, useAgent.getState().loadChat('chat-test', '/tmp/project')])
    expect(api.agentChatOpen).toHaveBeenCalledTimes(2)
    expect(useAgent.getState().chats['chat-test'].title).toBe('test')
  })

  it('keeps a reopened project independent of an older hover read', async () => {
    const root = '/tmp/project'
    useAgent.setState({ chats: {}, historyByRoot: { [root]: historyEntry(), '/other': historyEntry() } })
    let finish!: (value: ReturnType<typeof page>) => void
    vi.mocked(api.agentChatOpen).mockReturnValueOnce(new Promise(resolve => { finish = resolve }))
    const old = useAgent.getState().preloadChat('chat-test', root)
    releaseAgentHistory(root)
    expect(Object.keys(useAgent.getState().historyByRoot)).toEqual(['/other'])
    await useAgent.getState().preloadChat('chat-test', root)
    finish({ ...page(), header: { ...chat(), title: 'stale' } })
    await old
    await useAgent.getState().loadChat('chat-test', root)
    expect(api.agentChatOpen).toHaveBeenCalledTimes(2)
    expect(useAgent.getState().chats['chat-test'].title).toBe('test')
  })

  it('expires unused hover reads at the cache deadline', async () => {
    useAgent.setState({ chats: {} })
    await useAgent.getState().preloadChat('chat-test', '/tmp/project')
    await vi.advanceTimersByTimeAsync(30_000)
    await useAgent.getState().loadChat('chat-test', '/tmp/project')
    expect(api.agentChatOpen).toHaveBeenCalledTimes(2)
  })

  it('passes trimmed search to the backend and rejects an older query response', async () => {
    useAgent.setState({ chats: {} })
    let finish!: (page: ReturnType<typeof listResult>) => void
    vi.mocked(api.agentChatList).mockImplementationOnce(() => new Promise(resolve => { finish = resolve }))
    const old = useAgent.getState().loadHistory('/tmp/project', { query: 'old' })
    await vi.advanceTimersByTimeAsync(0)
    await useAgent.getState().loadHistory('/tmp/project', { query: '  NEW  ' })
    expect(api.agentChatList).toHaveBeenLastCalledWith('/tmp/project', {
      query: 'NEW', pending: { offset: 0, limit: 50 }, archived: { offset: 0, limit: 50 },
    })
    finish(listResult({ total: 20 }))
    await old
    expect(useAgent.getState().historyByRoot['/tmp/project']).toMatchObject({ query: 'NEW', pending: { total: 0, loading: false } })
  })

  it('discards responses after leaving the history page or changing projects', async () => {
    useAgent.setState({ chats: {} })
    let finish!: (page: ReturnType<typeof listResult>) => void
    vi.mocked(api.agentChatList).mockImplementationOnce(() => new Promise(resolve => { finish = resolve }))
    const old = useAgent.getState().loadHistory('/tmp/project')
    await vi.advanceTimersByTimeAsync(0)
    useAgent.getState().clearHistory()
    await useAgent.getState().loadHistory('/other/project')
    finish(listResult({ total: 99 }))
    await old
    expect(Object.keys(useAgent.getState().historyByRoot)).toEqual(['/other/project'])
    expect(useAgent.getState().historyByRoot['/other/project'].pending.total).toBe(0)
  })

  it('keeps search and reloads the first window after deleting the only loaded row', async () => {
    const row = { id: 'chat-test', root: '/tmp/project', title: 'chat-test', provider: 'codex', model: '', updatedAt: 1, messageCount: 2 }
    useAgent.setState({ historyByRoot: { '/tmp/project': historyEntry([row], {
      query: 'chat', pending: { total: 31, nextOffset: 1 },
    }) } })
    vi.mocked(api.agentChatList).mockResolvedValue(listResult({ total: 30 }))
    expect(await useAgent.getState().deleteChat('chat-test', '/tmp/project')).toBe(true)
    await vi.advanceTimersByTimeAsync(0)
    expect(api.agentChatList).toHaveBeenCalledExactlyOnceWith('/tmp/project', { query: 'chat', pending: { offset: 0, limit: 50 } })
    expect(useAgent.getState().historyByRoot['/tmp/project']).toMatchObject({
      query: 'chat', pending: { total: 30, loading: false },
    })
  })

  it('renames a closed chat through the header IPC and keeps the row updated', async () => {
    const row = { id: 'chat-test', root: '/tmp/project', title: 'test', provider: 'codex', model: '', updatedAt: 1, messageCount: 2 }
    useAgent.setState({ chats: {}, historyByRoot: { '/tmp/project': historyEntry([row]) } })
    expect(await useAgent.getState().renameChat('chat-test', '/tmp/project', '  Renamed  ')).toBe(true)
    expect(api.agentChatUpdateMeta).toHaveBeenCalledExactlyOnceWith('chat-test', '/tmp/project', { title: 'Renamed' })
    expect(useAgent.getState().historyByRoot['/tmp/project'].pending.chats[0].title).toBe('Renamed')
  })

  it('renames an open chat in memory, updates its tab and does not race the disk patch', async () => {
    expect(await useAgent.getState().renameChat('chat-test', '/tmp/project', 'Renamed')).toBe(true)
    expect(api.agentChatUpdateMeta).not.toHaveBeenCalled()
    expect(useAgent.getState().chats['chat-test'].title).toBe('Renamed')
    expect(setTabName).toHaveBeenCalledWith('chat:chat-test', 'Renamed')
    await vi.advanceTimersByTimeAsync(700)
    expect(api.agentChatApply).toHaveBeenCalled()
  })

  it('rolls a closed rename back when the header write fails', async () => {
    const row = { id: 'chat-test', root: '/tmp/project', title: 'Original', provider: 'codex', model: '', updatedAt: 1, messageCount: 2 }
    useAgent.setState({ chats: {}, historyByRoot: { '/tmp/project': historyEntry([row]) } })
    vi.mocked(api.agentChatUpdateMeta).mockRejectedValueOnce(new Error('write failed'))
    expect(await useAgent.getState().renameChat('chat-test', '/tmp/project', 'Renamed')).toBe(false)
    expect(useAgent.getState().historyByRoot['/tmp/project'].pending.chats[0].title).toBe('Original')
    expect(ui.toast).toHaveBeenCalledWith('write failed', 'error')
  })

  it('drops a renamed row that no longer matches the active search', async () => {
    const row = { id: 'chat-test', root: '/tmp/project', title: 'Original', provider: 'codex', model: '', updatedAt: 1, messageCount: 2 }
    useAgent.setState({ chats: {}, historyByRoot: { '/tmp/project': historyEntry([row], { query: 'orig' }) } })
    expect(await useAgent.getState().renameChat('chat-test', '/tmp/project', 'Renamed')).toBe(true)
    expect(useAgent.getState().historyByRoot['/tmp/project'].pending.chats).toEqual([])
    expect(useAgent.getState().historyByRoot['/tmp/project'].pending.total).toBe(0)
  })

  it('pins a closed chat through the header IPC and moves it to the front', async () => {
    const rows = [
      { id: 'chat-new', root: '/tmp/project', title: 'New', provider: 'codex', model: '', updatedAt: 2, messageCount: 2, pinned: false },
      { id: 'chat-old', root: '/tmp/project', title: 'Old', provider: 'codex', model: '', updatedAt: 1, messageCount: 2, pinned: false },
    ]
    useAgent.setState({ chats: {}, historyByRoot: { '/tmp/project': historyEntry(rows) } })
    expect(await useAgent.getState().setChatPinned('chat-old', '/tmp/project', true)).toBe(true)
    expect(api.agentChatUpdateMeta).toHaveBeenCalledExactlyOnceWith('chat-old', '/tmp/project', { pinned: true })
    expect(useAgent.getState().historyByRoot['/tmp/project'].pending.chats.map(chat => chat.id)).toEqual(['chat-old', 'chat-new'])
  })

  it('keeps a closed pin unchanged when the header write fails', async () => {
    const rows = [
      { id: 'chat-new', root: '/tmp/project', title: 'New', provider: 'codex', model: '', updatedAt: 2, messageCount: 2, pinned: false },
      { id: 'chat-old', root: '/tmp/project', title: 'Old', provider: 'codex', model: '', updatedAt: 1, messageCount: 2, pinned: false },
    ]
    useAgent.setState({ chats: {}, historyByRoot: { '/tmp/project': historyEntry(rows) } })
    vi.mocked(api.agentChatUpdateMeta).mockRejectedValueOnce(new Error('pin failed'))
    expect(await useAgent.getState().setChatPinned('chat-old', '/tmp/project', true)).toBe(false)
    expect(useAgent.getState().historyByRoot['/tmp/project'].pending.chats.map(chat => chat.id)).toEqual(['chat-new', 'chat-old'])
    expect(ui.toast).toHaveBeenCalledWith('pin failed', 'error')
  })

  it('pins an open chat in memory and persists through the save queue', async () => {
    const rows = [
      { id: 'chat-test', root: '/tmp/project', title: 'test', provider: 'codex', model: '', updatedAt: 1, messageCount: 2, pinned: false },
      { id: 'chat-new', root: '/tmp/project', title: 'New', provider: 'codex', model: '', updatedAt: 2, messageCount: 2, pinned: false },
    ]
    useAgent.setState({ historyByRoot: { '/tmp/project': historyEntry(rows) } })
    expect(await useAgent.getState().setChatPinned('chat-test', '/tmp/project', true)).toBe(true)
    expect(api.agentChatUpdateMeta).not.toHaveBeenCalled()
    expect(useAgent.getState().chats['chat-test'].pinned).toBe(true)
    expect(useAgent.getState().historyByRoot['/tmp/project'].pending.chats.map(chat => chat.id)).toEqual(['chat-test', 'chat-new'])
    await vi.advanceTimersByTimeAsync(700)
    expect(api.agentChatApply).toHaveBeenCalled()
  })

  it('moves closed chats between archive groups and preserves both group totals', async () => {
    useAgent.setState({
      chats: {},
      historyByRoot: { '/tmp/project': historyEntry([
        historyRow('chat-test'), historyRow('chat-other'),
      ]) },
    })
    expect(await useAgent.getState().setChatArchived('chat-test', '/tmp/project', true)).toBe(true)
    expect(api.agentChatUpdateMeta).toHaveBeenCalledExactlyOnceWith('chat-test', '/tmp/project', { archived: true })
    let history = useAgent.getState().historyByRoot['/tmp/project']
    expect(history.pending.chats.map(row => row.id)).toEqual(['chat-other'])
    expect(history.archived.chats.map(row => row.id)).toEqual(['chat-test'])
    expect(history.pending.total).toBe(1)
    expect(history.archived.total).toBe(1)
    expect(history.pendingTotal).toBe(1)

    expect(await useAgent.getState().setChatArchived('chat-test', '/tmp/project', false)).toBe(true)
    expect(api.agentChatUpdateMeta).toHaveBeenLastCalledWith('chat-test', '/tmp/project', { archived: false })
    history = useAgent.getState().historyByRoot['/tmp/project']
    expect(history.pending.chats.map(row => row.id)).toEqual(['chat-test', 'chat-other'])
    expect(history.archived.chats).toEqual([])
    expect(history.pendingTotal).toBe(2)
  })

  it('rolls a closed archive move back when the metadata write fails', async () => {
    const row = historyRow('chat-test')
    useAgent.setState({ chats: {}, historyByRoot: { '/tmp/project': historyEntry([row]) } })
    vi.mocked(api.agentChatUpdateMeta).mockRejectedValueOnce(new Error('archive failed'))
    expect(await useAgent.getState().setChatArchived('chat-test', '/tmp/project', true)).toBe(false)
    const history = useAgent.getState().historyByRoot['/tmp/project']
    expect(history.pending.chats).toMatchObject([row])
    expect(history.pending.chats[0].archived).toBe(false)
    expect(history.archived.chats).toEqual([])
    expect(history.pendingTotal).toBe(1)
    expect(ui.toast).toHaveBeenCalledWith('archive failed', 'error')
  })

  it('persists an open archive through the transcript save queue and blocks bulk deletion meanwhile', async () => {
    let finish!: (value: ReturnType<typeof page>) => void
    vi.mocked(api.agentChatApply).mockImplementationOnce(() => new Promise(resolve => { finish = resolve }))
    useAgent.setState({ historyByRoot: { '/tmp/project': historyEntry([historyRow('chat-test')]) } })
    const archiving = useAgent.getState().setChatArchived('chat-test', '/tmp/project', true)
    await vi.advanceTimersByTimeAsync(0)
    expect(useAgent.getState().chats['chat-test'].archived).toBe(true)
    expect(await useAgent.getState().deleteAllChats('/tmp/project')).toBe(false)
    finish(page())
    expect(await archiving).toBe(true)
    expect(api.agentChatUpdateMeta).not.toHaveBeenCalled()
    expect(api.agentChatApply).toHaveBeenLastCalledWith('chat-test', expect.objectContaining({
      header: expect.objectContaining({ archived: true }),
    }))
    const history = useAgent.getState().historyByRoot['/tmp/project']
    expect(history.pending.chats).toEqual([])
    expect(history.archived.chats.map(row => row.id)).toEqual(['chat-test'])
  })

  it('does not request history while the preference is disabled', async () => {
    settings.agentHistoryEnabled = false
    await useAgent.getState().loadHistory('/tmp/project')
    expect(api.agentChatList).not.toHaveBeenCalled()
  })

  it('focuses an already open history chat without consuming another empty tab', async () => {
    contextTabs.tabs = [{ id: 'chat:chat-test', root: '/tmp/project', kind: 'chat' }]
    expect(await useAgent.getState().resumeChat('chat-test', '/tmp/project')).toBe(true)
    expect(openChat).toHaveBeenCalledWith('chat-test', '/tmp/project', 'test')
    expect(replaceChatTab).not.toHaveBeenCalled()
    expect(openChatInRight).not.toHaveBeenCalled()
    expect(openChatForHistory).not.toHaveBeenCalled()
    expect(ui.closeHistory).toHaveBeenCalledOnce()
    expect(useAgent.getState().focusRequests['chat-test']).toBe(1)
  })

  it('waits for an already-open tab hydration before activating the history chat', async () => {
    useAgent.setState({ chats: {} })
    contextTabs.tabs = [{ id: 'chat:chat-test', root: '/tmp/project', kind: 'chat' }]
    let finish!: (result: ReturnType<typeof page>) => void
    vi.mocked(api.agentChatOpen).mockImplementationOnce(() => new Promise(resolve => { finish = resolve }))
    const hydrating = useAgent.getState().loadChat('chat-test', '/tmp/project')
    const restoring = useAgent.getState().resumeChat('chat-test', '/tmp/project')
    await vi.advanceTimersByTimeAsync(0)
    expect(openChat).not.toHaveBeenCalled()
    finish(page())
    await hydrating
    expect(await restoring).toBe(true)
    expect(api.agentChatOpen).toHaveBeenCalledOnce()
    expect(openChat).toHaveBeenCalledWith('chat-test', '/tmp/project', 'test')
    expect(openChatInRight).not.toHaveBeenCalled()
    expect(openChatForHistory).not.toHaveBeenCalled()
  })

  const emptyChat = (id = 'empty'): AgentChat => ({ ...chat(), id, title: '', sessionId: null, messages: [] })
  it('reuses the active same-project empty tab before a more recently focused empty tab', async () => {
    useAgent.setState({ chats: { 'chat-test': chat(), empty: emptyChat(), recent: emptyChat('recent') }, chatFocusOrder: { recent: 99 } })
    contextTabs.activeId = 'chat:empty'
    contextTabs.tabs = ['empty', 'recent'].map(id => ({ id: `chat:${id}`, root: '/tmp/project', kind: 'chat' }))
    expect(await useAgent.getState().resumeChat('chat-test', '/tmp/project')).toBe(true)
    expect(replaceChatTab).toHaveBeenCalledWith('empty', 'chat-test', '/tmp/project', 'test')
    expect(useAgent.getState().chats.empty).toBeUndefined()
    expect(useAgent.getState().chats.recent).toBeDefined()
    expect(useAgent.getState().chats['chat-test'].sessionId).toBe('session-1')
    expect(api.agentChatDelete).not.toHaveBeenCalled()
    expect(api.agentSend).not.toHaveBeenCalled()
  })

  it('prefers the last-focused empty tab when the active tab is a file', async () => {
    useAgent.setState({ chats: { 'chat-test': chat(), empty: emptyChat(), recent: emptyChat('recent') }, chatFocusOrder: { recent: 99 } })
    contextTabs.activeId = 'file'
    contextTabs.tabs = ['empty', 'recent'].map(id => ({ id: `chat:${id}`, root: '/tmp/project', kind: 'chat' }))
    await useAgent.getState().resumeChat('chat-test', '/tmp/project')
    expect(replaceChatTab).toHaveBeenCalledWith('recent', 'chat-test', '/tmp/project', 'test')
  })

  it.each([
    { name: 'text', draft: { text: 'unsent', mentions: [] } },
    { name: 'whitespace', draft: { text: ' ', mentions: [] } },
    { name: 'quote', draft: { text: '', mentions: [], quote: { messageId: 'a1', author: 'assistant' as const, text: 'earlier' } } },
    { name: 'attachment', draft: { text: '', mentions: [], attachments: [contextAttachment()] } },
    { name: 'mention', draft: { text: '', mentions: [{ rel: 'src', isDir: true }] } },
    { name: 'command', draft: { text: '', mentions: [], command: 'plan' as const } },
    { name: 'skill', draft: { text: '', mentions: [], skills: [{ name: 'review', path: '/tmp/project/SKILL.md', source: 'project' as const }] } },
  ])('preserves an otherwise empty tab containing a draft $name', async ({ draft }) => {
    useAgent.setState({ chats: { 'chat-test': chat(), empty: emptyChat() }, chatDrafts: { empty: draft } })
    contextTabs.tabs = [{ id: 'chat:empty', root: '/tmp/project', kind: 'chat' }]
    await useAgent.getState().resumeChat('chat-test', '/tmp/project')
    expect(replaceChatTab).not.toHaveBeenCalled()
    expect(openChatForHistory).toHaveBeenCalledWith('chat-test', '/tmp/project', 'test')
    expect(openChatInRight).not.toHaveBeenCalled()
    expect(useAgent.getState().chatDrafts.empty).toEqual(draft)
  })

  it.each([
    { name: 'native session', patch: { sessionId: 'native' } },
    { name: 'compaction', patch: { compactSummary: 'summary' } },
    { name: 'running', patch: { status: 'running' as const } },
    { name: 'failed turn', patch: { status: 'error' as const } },
    { name: 'other project', patch: { root: '/other/project' } },
  ])('does not reuse a tab with $name', async ({ patch }) => {
    useAgent.setState({ chats: { 'chat-test': chat(), empty: { ...emptyChat(), ...patch } } })
    contextTabs.tabs = [{ id: 'chat:empty', root: '/tmp/project', kind: 'chat' }]
    await useAgent.getState().resumeChat('chat-test', '/tmp/project')
    expect(replaceChatTab).not.toHaveBeenCalled()
  })

  it.each(['unloaded', 'pending', 'queue', 'loading', 'deleting'] as const)('does not reuse empty-looking tabs with %s state', async kind => {
    useAgent.setState({ chats: { 'chat-test': chat(), empty: emptyChat() },
      pages: kind === 'unloaded' || kind === 'pending' ? { empty: { ...page(), total: kind === 'unloaded' ? 80 : 0, hasPendingQuestion: kind === 'pending' } } : {},
      queues: kind === 'queue' ? { empty: [{ id: 'queued', text: 'later', mentions: [] }] } : {},
      loadingChats: kind === 'loading' ? { empty: true } : {},
      deletingChats: kind === 'deleting' ? { empty: true } : {},
    })
    contextTabs.tabs = [{ id: 'chat:empty', root: '/tmp/project', kind: 'chat' }]
    await useAgent.getState().resumeChat('chat-test', '/tmp/project')
    expect(replaceChatTab).not.toHaveBeenCalled()
  })

  it('rechecks blank drafts after loading, locks duplicate restores and preserves native options', async () => {
    useAgent.setState({ chats: { empty: emptyChat() } })
    contextTabs.tabs = [{ id: 'chat:empty', root: '/tmp/project', kind: 'chat' }]
    let finish!: (value: ReturnType<typeof page>) => void
    vi.mocked(api.agentChatOpen).mockImplementationOnce(() => new Promise(resolve => { finish = resolve }))
    const restoring = useAgent.getState().resumeChat('chat-test', '/tmp/project')
    expect(await useAgent.getState().resumeChat('chat-test', '/tmp/project')).toBe(false)
    expect(api.agentChatOpen).toHaveBeenCalledTimes(1)
    useAgent.getState().setChatDraft('empty', { text: 'new draft' })
    finish({ ...page(), header: { ...chat(), model: 'saved-model', permissionMode: 'read-only' }, hasPendingQuestion: true })
    expect(await restoring).toBe(true)
    expect(replaceChatTab).not.toHaveBeenCalled()
    expect(useAgent.getState().chats['chat-test']).toMatchObject({ sessionId: 'session-1', model: 'saved-model', permissionMode: 'read-only' })
    expect(useAgent.getState().pages['chat-test'].hasPendingQuestion).toBe(true)
    expect(useAgent.getState().resumingChatId).toBeNull()
  })

  it.each(['leave', 'project', 'lifetime', 'round-trip'] as const)('does not navigate after the user changes %s during restore', async change => {
    useAgent.setState({ chats: {} })
    ui.historyOpen = true
    let finish!: (value: ReturnType<typeof page>) => void
    vi.mocked(api.agentChatOpen).mockImplementationOnce(() => new Promise(resolve => { finish = resolve }))
    const restoring = useAgent.getState().resumeChat('chat-test', '/tmp/project')
    if (change === 'leave') ui.historyOpen = false
    if (change === 'round-trip') { ui.closeHistory(); ui.openHistory() }
    if (change === 'project') workspace.activeRootId = '/other/project'
    if (change === 'lifetime') workspace.roots = [{ id: '/tmp/project', lifetime: 2 }]
    finish(page())
    expect(await restoring).toBe(false)
    expect(openChatInRight).not.toHaveBeenCalled()
    expect(openChatForHistory).not.toHaveBeenCalled()
    expect(useAgent.getState().chats['chat-test']).toBeUndefined()
    expect(useAgent.getState().resumingChatId).toBeNull()
  })

  it('routes /resume to the history drawer without sending a turn', async () => {
    await useAgent.getState().sendMessage('chat-test', { text: '/resume', mentions: [] })
    expect(ui.openHistory).toHaveBeenCalledOnce()
    expect(workspace.setActiveRoot).toHaveBeenCalledWith('/tmp/project')
    expect(api.agentSend).not.toHaveBeenCalled()
    expect(useAgent.getState().localPicker).toBeNull()
  })

  it('restores a history entry only when its stored project root matches', async () => {
    useAgent.setState({ chats: {} })
    vi.mocked(api.agentChatOpen).mockResolvedValueOnce({ ...page(), header: { ...chat(), root: '/other/project' } })
    expect(await useAgent.getState().resumeChat('chat-test', '/tmp/project')).toBe(false)
    expect(api.agentChatOpen).toHaveBeenCalledWith('chat-test', 80, '/tmp/project')
    expect(useAgent.getState().chats['chat-test']).toBeUndefined()

    vi.mocked(api.agentChatOpen).mockResolvedValueOnce(page())
    expect(await useAgent.getState().resumeChat('chat-test', '/tmp/project')).toBe(true)
    expect(useAgent.getState().chats['chat-test'].sessionId).toBe('session-1')
    expect(useAgent.getState().chats['chat-test'].title).toBe('test')
    expect(setTabName).toHaveBeenCalledWith('chat:chat-test', 'test')
  })
})
afterEach(async () => {
  for (const current of Object.values(useAgent.getState().chats)) {
    if (current.status === 'running') {
      useAgent.getState().applyEvent({ chatId: current.id, runId: current.activeRunId!,
        sequence: (current.eventSequence ?? 0) + 1,
        event: { kind: 'done', ok: false, cancelled: true, code: null } })
    }
  }
  // Persist and eviction chains resolve on their own schedule, and an eviction in flight makes the
  // next test's `boundWorkingSet` return early: the eviction-window test was the first to see a
  // message survive that should have been dropped. Drain real timers as well as fake ones.
  await vi.runAllTimersAsync()
  vi.useRealTimers()
  for (let turn = 0; turn < 8; turn++) await new Promise(resolve => setTimeout(resolve, 0))
})

describe('project Agent choices', () => {
  const root = '/tmp/project'
  beforeEach(() => {
    const data = new Map<string, string>()
    vi.stubGlobal('localStorage', {
      getItem: (key: string) => data.get(key) ?? null,
      setItem: (key: string, value: string) => data.set(key, value),
      removeItem: (key: string) => data.delete(key),
    })
    Object.assign(settings, { agentDefaultProvider: 'codex', agentDefaultModel: 'global', agentDefaultEffort: 'low' })
    saveProjectChoice(root, chat())
  })
  afterEach(() => vi.unstubAllGlobals())

  it('scopes subsequent choices to this project and leaves existing chats and global permissions alone', () => {
    useAgent.getState().setChatOptions('chat-test', { model: 'local', effort: 'high' })
    expect(patchSettings).not.toHaveBeenCalled()
    const id = useAgent.getState().newChat(root)!
    const other = useAgent.getState().newChat('/tmp/other')!
    expect(useAgent.getState().chats[id]).toMatchObject({ model: 'local', effort: 'high', permissionMode: 'workspace-write' })
    expect(useAgent.getState().chats[other]).toMatchObject({ model: 'global', effort: 'low' })
    saveProjectChoice(root, null)
    const reset = useAgent.getState().newChat(root)!
    expect(useAgent.getState().chats[reset].model).toBe('global')
    expect(useAgent.getState().chats[id].model).toBe('local')
  })

  it('clears the previous endpoint in both the project selection and persisted transcript', async () => {
    const current = { ...chat(), customProviderId: 'old-endpoint' }
    saveProjectChoice(root, current)
    useAgent.setState({ chats: { 'chat-test': current } })
    useAgent.getState().setChatCustomProvider('chat-test', null)
    expect(projectChoice(root)?.customProviderId).toBeUndefined()
    expect(patchSettings).not.toHaveBeenCalled()
    await vi.advanceTimersByTimeAsync(700)
    expect(api.agentChatApply).toHaveBeenCalledWith('chat-test', expect.objectContaining({
      header: expect.objectContaining({ customProviderId: null }),
    }))
    await useAgent.getState().resetChat('chat-test')
    expect(api.agentChatReset).toHaveBeenCalledWith('chat-test', expect.objectContaining({ customProviderId: null }))
  })

  it('never writes to global settings if the local write fails', () => {
    localStorage.setItem = () => { throw new Error('full') }
    useAgent.getState().setChatOptions('chat-test', { model: 'new-model' })
    expect(useAgent.getState().chats['chat-test'].model).toBe('new-model')
    expect(projectChoice(root)?.model).toBe('')
    expect(patchSettings).not.toHaveBeenCalled()
  })

  it('does not automatically send a Git snapshot to a fallback provider', async () => {
    saveProjectChoice(root, { ...chat(), customProviderId: 'removed' })
    const staged = { patch: '+private', fingerprint: 'tree', subjects: [], truncated: false }
    expect(await useAgent.getState().startGitTask(root, { kind: 'review', staged })).toBeNull()
    expect(api.agentSend).not.toHaveBeenCalled()
    expect(projectChoice(root)?.customProviderId).toBe('removed')
    const manual = useAgent.getState().newChat(root)!
    expect(useAgent.getState().chats[manual].model).toBe('global')
  })
})

describe('remembered Agent choices', () => {
  it('starts new chats with the last selected model, effort and permissions', () => {
    useAgent.getState().setChatOptions('chat-test', { model: 'custom-model' })
    useAgent.getState().setChatOptions('chat-test', { effort: 'high' })
    useAgent.getState().setPermissionMode('chat-test', 'full-access')
    expect(patchSettings).toHaveBeenCalledWith({ agentDefaultProvider: 'codex', agentDefaultModel: 'custom-model', agentDefaultEffort: 'high' })
    expect(patchSettings).toHaveBeenCalledWith({ agentDefaultPermissionMode: 'full-access' })
    const id = useAgent.getState().newChat('/tmp/project')!
    expect(useAgent.getState().chats[id]).toMatchObject({ provider: 'codex', model: 'custom-model', effort: 'high', permissionMode: 'full-access' })
  })

  it('persists empty model and effort when the user selects Default', () => {
    useAgent.getState().setChatOptions('chat-test', { model: 'custom-model', effort: 'high' })
    useAgent.getState().setChatOptions('chat-test', { model: '', effort: '' })
    expect(patchSettings).toHaveBeenLastCalledWith({ agentDefaultProvider: 'codex', agentDefaultModel: '', agentDefaultEffort: '' })
    const id = useAgent.getState().newChat('/tmp/project')!
    expect(useAgent.getState().chats[id]).toMatchObject({ provider: 'codex', model: '', effort: '' })
  })

  it('remembers the corrected effort after switching to an incompatible model', () => {
    useAgent.setState({ catalogs: { codex: { provider: 'codex', defaultModel: '', efforts: ['high', 'low'],
      models: [{ id: 'small', label: 'Small', efforts: ['low'], defaultEffort: 'low' }] } },
      chats: { 'chat-test': { ...chat(), effort: 'high' } } })
    useAgent.getState().setChatOptions('chat-test', { model: 'small' })
    expect(settings).toMatchObject({ agentDefaultProvider: 'codex', agentDefaultModel: 'small', agentDefaultEffort: 'low' })
    expect(useAgent.getState().chats['chat-test'].effort).toBe('low')
  })

  it('resets model and effort when the user switches providers', () => {
    Object.assign(settings, { agentDefaultProvider: 'codex', agentDefaultModel: 'codex-model', agentDefaultEffort: 'high', agentDefaultPermissionMode: 'full-access' })
    useAgent.getState().setChatProvider('chat-test', 'claude')
    expect(patchSettings).toHaveBeenLastCalledWith({ agentDefaultProvider: 'claude', agentDefaultModel: '', agentDefaultEffort: '' })
    expect(settings.agentDefaultPermissionMode).toBe('full-access')
    expect(useAgent.getState().chats['chat-test']).toMatchObject({ provider: 'claude', model: '', effort: '', sessionId: null })
  })

  it('applies automatic provider fallback without overwriting the saved choice', () => {
    Object.assign(settings, { agentDefaultProvider: 'claude', agentDefaultModel: 'claude-model', agentDefaultEffort: 'high' })
    useAgent.setState({ chats: { 'chat-test': { ...chat(), provider: '' } } })
    useAgent.getState().resolveDefaults()
    useAgent.getState().setChatProvider('chat-test', useAgent.getState().chatDefaults.provider, { remember: false })
    expect(useAgent.getState().chats['chat-test']).toMatchObject({ provider: 'codex', model: '', effort: '' })
    expect(patchSettings).not.toHaveBeenCalled()
    expect(settings.agentDefaultProvider).toBe('claude')
  })

  it('restores historical chat options without changing saved defaults', async () => {
    Object.assign(settings, { agentDefaultProvider: 'codex', agentDefaultModel: 'new-model', agentDefaultEffort: 'high', agentDefaultPermissionMode: 'full-access' })
    useAgent.setState({ chats: {} })
    vi.mocked(api.agentChatOpen).mockResolvedValueOnce({ ...page(),
      header: { ...chat(), model: 'old-model', effort: 'low', permissionMode: 'read-only' } })
    await useAgent.getState().loadChat('chat-test')
    expect(useAgent.getState().chats['chat-test']).toMatchObject({ model: 'old-model', effort: 'low', permissionMode: 'read-only' })
    expect(patchSettings).not.toHaveBeenCalled()
    const id = useAgent.getState().newChat('/tmp/project')!
    expect(useAgent.getState().chats[id]).toMatchObject({ model: 'new-model', effort: 'high', permissionMode: 'full-access' })
  })

  it('uses the same persistence for local model and permissions commands', async () => {
    await useAgent.getState().sendMessage('chat-test', { text: '/model custom-model', mentions: [] })
    expect(settings).toMatchObject({ agentDefaultProvider: 'codex', agentDefaultModel: 'custom-model' })
    await useAgent.getState().sendMessage('chat-test', { text: '/model default', mentions: [] })
    expect(settings.agentDefaultModel).toBe('')
    await useAgent.getState().sendMessage('chat-test', { text: '/permissions read-only', mentions: [] })
    expect(settings.agentDefaultPermissionMode).toBe('read-only')
    expect(api.agentSend).not.toHaveBeenCalled()
  })

  it('keeps temporary Plan permissions out of saved preferences', async () => {
    useAgent.getState().setPermissionMode('chat-test', 'full-access')
    patchSettings.mockClear()
    await useAgent.getState().sendMessage('chat-test', { text: '', command: 'plan', mentions: [] })
    expect(useAgent.getState().chats['chat-test']).toMatchObject({ permissionMode: 'read-only', planning: true })
    await useAgent.getState().sendMessage('chat-test', { text: '', command: 'plan', mentions: [] })
    expect(settings.agentDefaultPermissionMode).toBe('full-access')
    expect(patchSettings).not.toHaveBeenCalled()
  })

  it('does not save rejected picker changes during a running turn', () => {
    useAgent.setState({ chats: { 'chat-test': { ...chat(), status: 'running', activeRunId: 'run-test' } } })
    useAgent.getState().setChatOptions('chat-test', { model: 'custom-model', effort: 'high' })
    useAgent.getState().setPermissionMode('chat-test', 'full-access')
    useAgent.getState().setChatProvider('chat-test', 'claude')
    expect(patchSettings).not.toHaveBeenCalled()
  })
})

describe('overlapping writable launches', () => {
  const id = 'chat-test'
  const draft = { text: 'Make changes', mentions: [], attachments: [contextAttachment()] }
  function blocked() {
    vi.mocked(api.agentSend).mockResolvedValueOnce({ token: 'writer-a' })
    useAgent.getState().setChatDraft(id, draft)
    return useAgent.getState().sendMessage(id, useAgent.getState().chatDrafts[id])
  }

  it('confirms only the current writers and rebuilds a read-only retry without changing defaults', async () => {
    const pending = blocked()
    vi.mocked(api.agentSend).mockResolvedValueOnce({ token: 'writer-b' })
    await vi.advanceTimersByTimeAsync(0)
    const first = useAgent.getState().writeDecisions[id]
    expect(first.waiting).toBe(false)
    first.decide('parallel')
    await vi.advanceTimersByTimeAsync(0)
    expect(api.agentSend).toHaveBeenLastCalledWith(expect.objectContaining({ readOnly: false }), 'writer-a')
    first.decide('parallel')
    useAgent.getState().writeDecisions[id].decide('read-only')
    await pending
    expect(api.agentSend).toHaveBeenCalledTimes(3)
    expect(api.agentSend).toHaveBeenLastCalledWith(expect.objectContaining({
      runId: first.runId, readOnly: true, permissionMode: 'read-only',
      prompt: expect.stringContaining('Read-only mode:'), attachments: draft.attachments,
    }))
    expect(useAgent.getState().chats[id].messages).toHaveLength(3)
    expect(useAgent.getState().chats[id].messages.at(-1)).toMatchObject({ readOnly: true, writePending: false })
    expect(useAgent.getState().writeDecisions[id]).toBeUndefined()
    expect(patchSettings).not.toHaveBeenCalled()
  })

  it('waits on a lightweight probe, then retries without overriding a race at launch', async () => {
    const pending = blocked()
    vi.mocked(api.agentWriteBlocked).mockResolvedValueOnce(true)
    await vi.advanceTimersByTimeAsync(0)
    useAgent.getState().writeDecisions[id].decide('wait')
    await vi.advanceTimersByTimeAsync(0)
    expect(useAgent.getState().writeDecisions[id].waiting).toBe(true)
    expect(api.agentSend).toHaveBeenCalledTimes(1)
    vi.mocked(api.agentSend).mockResolvedValueOnce({ token: 'another' })
    await vi.advanceTimersByTimeAsync(2000)
    await pending
    expect(api.agentSend).toHaveBeenCalledTimes(3)
    expect(vi.mocked(api.agentSend).mock.calls.every(args => args.length === 1)).toBe(true)
    expect(useAgent.getState().writeDecisions[id]).toBeUndefined()
  })

  it('opens worktrees with text only, rolls back the unsent pair and keeps newer input', async () => {
    const pending = blocked()
    await vi.advanceTimersByTimeAsync(0)
    useAgent.getState().setChatDraft(id, { text: 'New thought' })
    useAgent.getState().writeDecisions[id].decide('variants')
    await pending
    await vi.advanceTimersByTimeAsync(0)
    expect(ui.openProjectTool).toHaveBeenCalledExactlyOnceWith({
      root: '/tmp/project', chatId: id, mode: 'variants', prompt: draft.text,
    })
    expect(useAgent.getState().chatDrafts[id].text).toBe('New thought')
    expect(useAgent.getState().queues[id][0]).toMatchObject(draft)
    expect(useAgent.getState().pausedQueues[id]).toBe(true)
    expect(useAgent.getState().chats[id].messages).toEqual(chat().messages)
    expect(vi.mocked(api.agentChatApply).mock.calls.at(-1)?.[1].removeMessageIds).toHaveLength(2)
    expect(api.agentSend).toHaveBeenCalledTimes(1)
  })

  it('restores a cancelled FIFO head and never starts a delayed retry after stop', async () => {
    const first = { id: 'q1', ...draft }
    const second = { id: 'q2', text: 'Later', mentions: [] }
    useAgent.setState({ queues: { [id]: [first, second] }, pausedQueues: { [id]: true } })
    vi.mocked(api.agentSend).mockResolvedValueOnce({ token: null })
    vi.mocked(api.agentWriteBlocked).mockResolvedValueOnce(true)
    useAgent.getState().setQueuePaused(id, first.id, false)
    await vi.advanceTimersByTimeAsync(0)
    const decision = useAgent.getState().writeDecisions[id]
    expect(decision.canOverride).toBe(false)
    decision.decide('parallel')
    decision.decide('wait')
    await useAgent.getState().stop(id)
    await vi.advanceTimersByTimeAsync(3000)
    expect(useAgent.getState().queues[id]).toEqual([first, second])
    expect(useAgent.getState().pausedQueues[id]).toBe(true)
    expect(api.agentSend).toHaveBeenCalledTimes(1)
    expect(api.agentCancel).not.toHaveBeenCalled()
  })

  it('recovers a prompt held before launch only by explicit edit and preserves other drafts', async () => {
    const saved: AgentChat = { ...chat(), status: 'running', messages: [
      { id: 'input', at: 1, role: 'user', ...draft },
      { id: 'held', at: 1, role: 'assistant', writePending: true, items: [] },
    ] }
    useAgent.setState({ chats: {}, chatDrafts: { [id]: { text: 'Newer draft', mentions: [] } } })
    vi.mocked(api.agentChatOpen).mockResolvedValueOnce({ ...page(), header: saved, messages: saved.messages })
    await useAgent.getState().loadChat(id)
    expect(useAgent.getState().chats[id].messages.at(-1)?.completion).toBe('stopped')
    expect(useAgent.getState().restoreWriteDraft(id, 'held')).toBe(false)
    useAgent.getState().setChatDraft(id, { text: '' })
    expect(useAgent.getState().restoreWriteDraft(id, 'held')).toBe(true)
    expect(useAgent.getState().chatDrafts[id]).toMatchObject(draft)
    expect(api.agentSend).not.toHaveBeenCalled()
  })

  it.each(['overlap', 'unavailable'] as const)('retains %s without a change card across reload', async reason => {
    await useAgent.getState().sendMessage(id, draft)
    const runId = useAgent.getState().chats[id].activeRunId!
    useAgent.getState().applyEvent({ chatId: id, runId, sequence: 1, event: { kind: 'changeWarning', reason } })
    finishTurn()
    const saved = useAgent.getState().chats[id]
    useAgent.setState({ chats: {} })
    vi.mocked(api.agentChatOpen).mockResolvedValueOnce({ ...page(), header: saved, messages: saved.messages })
    await useAgent.getState().loadChat(id)
    expect(useAgent.getState().chats[id].messages.at(-1)?.changeWarning).toBe(reason)
  })
})

describe('chat protocol state', () => {
  it.each(['save', 'launch'] as const)('clears the first draft with the transcript update before a slow %s', async stage => {
    useAgent.setState({ chats: { 'chat-test': { ...chat(), title: '', sessionId: null, messages: [] } } })
    const draft: AgentDraft = { text: 'First message', mentions: [{ rel: 'src', isDir: true }],
      skills: [{ name: 'review', path: '/tmp/project/.agents/skills/review/SKILL.md', source: 'project' }], attachments: [contextAttachment()] }
    useAgent.getState().setChatDraft('chat-test', draft)
    let release!: () => void
    const gate = new Promise<void>(resolve => { release = resolve })
    if (stage === 'save') vi.mocked(api.agentChatApply).mockImplementationOnce(async () => { await gate; return page() })
    else vi.mocked(api.agentSend).mockReturnValueOnce(gate)
    const observed: Array<{ running: boolean; draft: string }> = []
    const unsubscribe = useAgent.subscribe(state => observed.push({
      running: state.chats['chat-test'].status === 'running', draft: state.chatDrafts['chat-test']?.text ?? '',
    }))
    try {
      const pending = useAgent.getState().sendMessage('chat-test', draft)
      expect(useAgent.getState().chatDrafts['chat-test']).toEqual({ text: '', mentions: [] })
      expect(useAgent.getState().chats['chat-test'].messages).toEqual([
        expect.objectContaining({ role: 'user', ...draft }),
        expect.objectContaining({ role: 'assistant', provider: 'codex' }),
      ])
      await vi.advanceTimersByTimeAsync(0)
      expect(observed.some(state => state.running && state.draft !== '')).toBe(false)
      expect(api.agentSend).toHaveBeenCalledTimes(stage === 'save' ? 0 : 1)
      release()
      await pending
      expect(api.agentSend).toHaveBeenCalledTimes(1)
      expect(api.agentSend).toHaveBeenCalledWith(expect.objectContaining({
        mentions: draft.mentions, attachments: draft.attachments, prompt: expect.stringContaining('First message'),
      }))
      expect(useAgent.getState().chatDrafts['chat-test']?.text ?? '').toBe('')
    } finally { release(); unsubscribe() }
  })

  it('preserves a draft edited while loading the latest history before sending', async () => {
    let loaded!: (value: ReturnType<typeof page>) => void
    useAgent.setState({ pages: { 'chat-test': { ...page(), hasLater: true } } })
    vi.mocked(api.agentChatOpen).mockReturnValueOnce(new Promise(resolve => { loaded = resolve }))
    useAgent.getState().setChatDraft('chat-test', { text: 'Send this' })
    const pending = useAgent.getState().sendMessage('chat-test', useAgent.getState().chatDrafts['chat-test'])
    useAgent.getState().setChatDraft('chat-test', { text: 'Newer draft', attachments: [contextAttachment('newer')] })
    const newer = useAgent.getState().chatDrafts['chat-test']
    loaded(page())
    await pending
    expect(api.agentSend).toHaveBeenCalledWith(expect.objectContaining({ prompt: expect.stringContaining('Send this') }))
    expect(useAgent.getState().chatDrafts['chat-test']).toBe(newer)
  })

  it.each(['save', 'launch'] as const)('restores the unnormalized draft and metadata after a failed %s', async stage => {
    const draft: AgentDraft = { text: '/review Keep spacing  \n', mentions: [{ rel: 'src', isDir: true }],
      skills: [{ name: 'review', path: '/tmp/project/.agents/skills/review/SKILL.md', source: 'project' }], attachments: [contextAttachment()] }
    useAgent.getState().setChatDraft('chat-test', draft)
    if (stage === 'save') vi.mocked(api.agentChatApply).mockRejectedValueOnce(new Error('save failed'))
    else vi.mocked(api.agentSend).mockRejectedValueOnce(new Error('launch failed'))
    await useAgent.getState().sendMessage('chat-test', draft)
    expect(useAgent.getState().chatDrafts['chat-test']).toEqual(draft)
    expect(useAgent.getState().chats['chat-test'].status).toBe('error')
    expect(api.agentSend).toHaveBeenCalledTimes(stage === 'save' ? 0 : 1)
  })

  it.each(['typing', 'cleared', 'queued'] as const)('does not restore an older failed draft after newer input is %s', async edit => {
    let reject!: (error: Error) => void
    vi.mocked(api.agentSend).mockReturnValueOnce(new Promise<void>((_, fail) => { reject = fail }))
    useAgent.getState().setChatDraft('chat-test', { text: 'First message' })
    const pending = useAgent.getState().sendMessage('chat-test', useAgent.getState().chatDrafts['chat-test'])
    await vi.advanceTimersByTimeAsync(0)
    useAgent.getState().setChatDraft('chat-test', { text: 'Next message', attachments: [contextAttachment('next')] })
    if (edit === 'cleared') useAgent.getState().setChatDraft('chat-test', { text: '', attachments: [] })
    if (edit === 'queued') await useAgent.getState().sendMessage('chat-test', useAgent.getState().chatDrafts['chat-test'])
    const newer = useAgent.getState().chatDrafts['chat-test']
    reject(new Error('launch failed'))
    await pending
    expect(useAgent.getState().chatDrafts['chat-test']).toBe(newer)
    if (edit === 'queued') expect(useAgent.getState().queues['chat-test']).toEqual([
      expect.objectContaining({ text: 'Next message', attachments: [contextAttachment('next')] }),
    ])
  })

  it.each(['reset', 'closed', 'new run'] as const)('ignores an old launch failure after the chat is %s', async change => {
    let reject!: (error: Error) => void
    vi.mocked(api.agentSend).mockReturnValueOnce(new Promise<void>((_, fail) => { reject = fail }))
    useAgent.getState().setChatDraft('chat-test', { text: 'First message' })
    const pending = useAgent.getState().sendMessage('chat-test', useAgent.getState().chatDrafts['chat-test'])
    await vi.advanceTimersByTimeAsync(0)
    if (change === 'reset') {
      finishTurn(false, true)
      expect(await useAgent.getState().resetChat('chat-test')).toBe(true)
    } else if (change === 'closed') useAgent.getState().forgetChat('chat-test')
    else {
      finishTurn(true, false)
      await useAgent.getState().sendMessage('chat-test', { text: 'Another run', mentions: [] })
    }
    const current = useAgent.getState().chats['chat-test']
    reject(new Error('old launch failed'))
    await pending
    expect(useAgent.getState().chats['chat-test']).toBe(current)
    expect(useAgent.getState().chatDrafts['chat-test']?.text ?? '').toBe('')
  })

  it('keeps the sent provider through a switch, persistence and reopen', async () => {
    await useAgent.getState().sendMessage('chat-test', { text: 'First provider', mentions: [] })
    finishTurn(true, false)
    useAgent.getState().setChatProvider('chat-test', 'claude')
    await useAgent.getState().sendMessage('chat-test', { text: 'Second provider', mentions: [] })
    expect(vi.mocked(api.agentSend).mock.calls.at(-1)?.[0]).not.toHaveProperty('threadName')
    finishTurn(true, false)
    const current = useAgent.getState().chats['chat-test']
    expect(current.messages.filter(message => message.role === 'assistant' && message.provider).map(message => message.provider))
      .toEqual(['codex', 'claude'])
    expect(api.agentChatApply).toHaveBeenLastCalledWith('chat-test', expect.objectContaining({
      upserts: expect.arrayContaining([
        expect.objectContaining({ role: 'assistant', provider: 'codex' }),
        expect.objectContaining({ role: 'assistant', provider: 'claude' }),
      ]),
    }))
    useAgent.getState().forgetChat('chat-test')
    vi.mocked(api.agentChatOpen).mockResolvedValueOnce({ ...page(), header: current, messages: current.messages })
    await useAgent.getState().loadChat('chat-test', '/tmp/project')
    expect(useAgent.getState().chats['chat-test'].messages.map(message => message.provider))
      .toEqual(current.messages.map(message => message.provider))
  })

  it.each([
    { name: 'trimmed first line', text: '  \n  Fix login failure  \nMore details here  ', title: 'Fix login failure' },
    { name: 'exactly 48 characters', text: 'x'.repeat(48), title: 'x'.repeat(48) },
    { name: 'over 48 characters', text: 'x'.repeat(49), title: `${'x'.repeat(48)}…` },
    { name: 'Unicode code points', text: '\u{1f680}'.repeat(49), title: `${'\u{1f680}'.repeat(48)}…` },
  ])('uses the first prompt for the conversation, tab and Codex thread title: $name', async ({ text, title }) => {
    useAgent.setState({ chats: { 'chat-test': { ...chat(), title: '', sessionId: null, messages: [] } } })

    await useAgent.getState().sendMessage('chat-test', { text, mentions: [] })

    expect(useAgent.getState().chats['chat-test'].title).toBe(title)
    expect(setTabName).toHaveBeenCalledWith('chat:chat-test', title)
    expect(api.agentChatApply).toHaveBeenCalledWith('chat-test', expect.objectContaining({
      header: expect.objectContaining({ title }),
    }))
    expect(api.agentSend).toHaveBeenCalledTimes(1)
    expect(api.agentSend).toHaveBeenCalledWith(expect.objectContaining({ threadName: title }))
  })

  it('uses the attachment basename for a Codex thread without a text title', async () => {
    useAgent.setState({ chats: { 'chat-test': { ...chat(), title: '', sessionId: null, messages: [] } } })
    const path = '/tmp/private/screenshot.png'
    await useAgent.getState().sendMessage('chat-test', { text: '', mentions: [], attachments: [
      { id: 'file-1', kind: 'file', sourceRoot: '/tmp/project', capturedAt: 1, label: path, path, text: '' },
    ] })
    expect(api.agentSend).toHaveBeenCalledWith(expect.objectContaining({ threadName: 'screenshot.png' }))
  })

  it.each([
    { name: 'successful', ok: true, cancelled: false },
    { name: 'failed', ok: false, cancelled: false },
    { name: 'cancelled', ok: false, cancelled: true },
  ])('keeps the chat tab title stable during and after a $name turn', async ({ ok, cancelled }) => {
    await useAgent.getState().sendMessage('chat-test', { text: 'Continue work', mentions: [] })
    expect(setTabName).toHaveBeenCalledTimes(1)
    expect(setTabName).toHaveBeenCalledWith('chat:chat-test', 'test')
    setTabName.mockClear()

    await vi.advanceTimersByTimeAsync(65_000)
    expect(useAgent.getState().chats['chat-test'].status).toBe('running')
    expect(setTabName).not.toHaveBeenCalled()

    finishTurn(ok, cancelled)
    await vi.advanceTimersByTimeAsync(2_000)
    expect(setTabName).not.toHaveBeenCalled()
    expect(useAgent.getState().chats['chat-test'].title).toBe('test')
  })

  it('sends explicit resume and keeps a changed draft while starting', async () => {
    let finish!: () => void
    vi.mocked(api.agentSend).mockReturnValueOnce(new Promise<void>(resolve => { finish = resolve }))
    const draft = { text: 'continue', mentions: [] }
    useAgent.getState().setChatDraft('chat-test', draft)
    const pending = useAgent.getState().sendMessage('chat-test', draft)
    useAgent.getState().setChatDraft('chat-test', { text: 'next thought' })
    finish()
    await pending
    expect(api.agentSend).toHaveBeenCalledWith(expect.objectContaining({
      sessionAction: 'resume', sessionId: 'session-1', threadName: 'test',
    }))
    expect(useAgent.getState().chatDrafts['chat-test'].text).toBe('next thought')
  })
  it('preserves the draft when launch fails', async () => {
    vi.mocked(api.agentSend).mockRejectedValueOnce(new Error('resume failed'))
    const draft = { text: 'keep this', mentions: [] }
    useAgent.getState().setChatDraft('chat-test', draft)
    await useAgent.getState().sendMessage('chat-test', draft)
    expect(useAgent.getState().chatDrafts['chat-test'].text).toBe('keep this')
    expect(useAgent.getState().chats['chat-test'].sessionId).toBe('session-1')
    expect(api.agentSend).toHaveBeenCalledTimes(1)
    expect(setTabName).toHaveBeenCalledTimes(1)
    expect(setTabName).toHaveBeenCalledWith('chat:chat-test', 'test')
  })
  it('rejects duplicate and stale events and completion', () => {
    useAgent.setState({ chats: { other: { ...chat(), id: 'other', status: 'running', activeRunId: 'r2', lastEventAt: 1 }, 'chat-test': { ...chat(), status: 'running', activeRunId: 'run-1' } } })
    const event = { chatId: 'chat-test', runId: 'run-1', sequence: 1,
      event: { kind: 'textDelta' as const, itemId: 'text', text: 'one' } }
    const notify = vi.fn()
    const unsubscribe = useAgent.subscribe(notify)
    useAgent.getState().applyEvent(event)
    useAgent.getState().applyEvent(event)
    useAgent.getState().applyEvent({ ...event, runId: 'old', sequence: 100 })
    unsubscribe()
    expect(notify).toHaveBeenCalledTimes(1)
    expect(useAgent.getState().chats.other.lastEventAt).toBe(1)
    expect(useAgent.getState().chats['chat-test'].lastEventAt).toEqual(expect.any(Number))
    expect(useAgent.getState().chats['chat-test'].messages[0].items?.[0].text).toBe('one')
    useAgent.getState().applyEvent({ ...event, sequence: 2, event: { kind: 'done', ok: false, cancelled: false, code: 1 } })
    useAgent.getState().applyEvent({ ...event, sequence: 3 })
    expect(useAgent.getState().chats['chat-test'].status).toBe('error')
    expect(useAgent.getState().chats['chat-test'].lastEventAt).toBeUndefined()
    expect(api.agentSend).not.toHaveBeenCalled()
  })
  it('blocks sends for an unloaded pending question', async () => {
    useAgent.setState({ pages: { 'chat-test': { ...page(), hasPendingQuestion: true, pendingMessageId: 'old' } } })
    await useAgent.getState().sendMessage('chat-test', { text: 'should wait', mentions: [] })
    expect(api.agentSend).not.toHaveBeenCalled()
  })
  it('dispatches help locally without sending a prompt', async () => {
    await useAgent.getState().sendMessage('chat-test', { text: '/help', mentions: [] })
    expect(api.agentSend).not.toHaveBeenCalled()
    expect(useAgent.getState().chats['chat-test'].messages.at(-1)?.items?.[0].text).toBe('agent.local.helpText')
    const commands = ['/new', '/resume', '/fork', '/compact', '/status', '/model', '/permissions', '/plan', '/goal', '/review', '/test', '/explain', '/help']
    for (const catalog of [en, es, ja, ko, zhCN, zhTW]) {
      for (const command of commands) expect(catalog['agent.local.helpText']).toContain(command)
    }
  })
  it('resets /new in the current chat and keeps the selected agent options', async () => {
    const current = useAgent.getState().chats['chat-test']
    useAgent.setState({
      chats: { 'chat-test': { ...current, title: 'Keep provider', model: 'custom', effort: 'high', permissionMode: 'full-access', sessionUsage: { inputTokens: 1, cachedInputTokens: 0, cacheWriteInputTokens: 0, outputTokens: 2, reasoningOutputTokens: 0, totalTokens: 3, costUsd: null }, messages: [{ id: 'old', role: 'user', at: 1, text: 'old' }] } },
      chatDrafts: { 'chat-test': { text: 'draft', mentions: [{ rel: 'src', isDir: true }], skills: [{ name: 'audit', path: 'audit', source: 'project' }] } },
    })
    vi.mocked(api.agentChatReset).mockResolvedValueOnce({
      ...page(),
      header: { ...current, title: '', model: 'custom', effort: 'high', permissionMode: 'full-access', sessionId: null, sessionUsage: null, messages: [] },
      messages: [],
      total: 0,
    })
    await useAgent.getState().sendMessage('chat-test', { text: '/new', mentions: [] })
    const next = useAgent.getState().chats['chat-test']
    expect(api.agentChatReset).toHaveBeenCalledWith('chat-test', expect.objectContaining({ messages: [] }))
    expect(next.id).toBe('chat-test')
    expect(next.messages).toEqual([])
    expect(next.sessionId).toBeNull()
    expect(next.sessionUsage).toBeUndefined()
    expect(next.provider).toBe('codex')
    expect(next.model).toBe('custom')
    expect(next.effort).toBe('high')
    expect(next.permissionMode).toBe('full-access')
    expect(useAgent.getState().chatDrafts['chat-test']).toBeUndefined()
    expect(useAgent.getState().queues['chat-test']).toBeUndefined()
  })
  it('clears the tab title on /new and names it from the next prompt', async () => {
    await useAgent.getState().sendMessage('chat-test', { text: '/new', mentions: [] })

    expect(useAgent.getState().chats['chat-test'].title).toBe('')
    expect(setTabName).toHaveBeenLastCalledWith('chat:chat-test', '')
    expect(api.agentSend).not.toHaveBeenCalled()
    setTabName.mockClear()

    await useAgent.getState().sendMessage('chat-test', { text: 'Investigate a new issue\nSteps to reproduce', mentions: [] })

    expect(useAgent.getState().chats['chat-test'].title).toBe('Investigate a new issue')
    expect(setTabName).toHaveBeenCalledWith('chat:chat-test', 'Investigate a new issue')
    expect(api.agentSend).toHaveBeenCalledTimes(1)

    finishTurn()
    await useAgent.getState().sendMessage('chat-test', { text: 'Continue investigating', mentions: [] })

    expect(useAgent.getState().chats['chat-test'].title).toBe('Investigate a new issue')
    expect(setTabName).toHaveBeenLastCalledWith('chat:chat-test', 'Investigate a new issue')
    expect(api.agentSend).toHaveBeenCalledTimes(2)
  })
  it('queues /new behind a running turn and drains it before the following prompt', async () => {
    contextTabs.tabs = [{ id: 'chat:chat-test', kind: 'chat', root: '/tmp/project' }]
    const current = useAgent.getState().chats['chat-test']
    const running = { ...current, status: 'running' as const, activeRunId: 'run-1', eventSequence: 1,
      messages: [{ id: 'old', role: 'assistant' as const, at: 1, items: [{ id: 'text', type: 'text' as const, text: 'still working' }] }] }
    useAgent.setState({
      chats: { 'chat-test': running },
      chatDrafts: { 'chat-test': { text: '/new', mentions: [] } },
    })

    await useAgent.getState().sendMessage('chat-test', { text: '/new', mentions: [] })
    expect(api.agentCancel).not.toHaveBeenCalled()
    expect(api.agentChatReset).not.toHaveBeenCalled()
    expect(api.agentMenuBarQueue).not.toHaveBeenCalled()
    expect(useAgent.getState().chats['chat-test'].messages[0].id).toBe('old')
    expect(useAgent.getState().chatDrafts['chat-test']).toBeUndefined()
    expect(useAgent.getState().queues['chat-test']).toEqual([
      expect.objectContaining({ action: 'reset-chat', text: '/new' }),
    ])

    await useAgent.getState().sendMessage('chat-test', { text: 'Follow up', mentions: [] })
    expect(useAgent.getState().queues['chat-test']).toHaveLength(2)
    expect(api.agentMenuBarQueue).toHaveBeenCalledTimes(1)

    finishTurn()
    await vi.advanceTimersByTimeAsync(0)

    expect(api.agentCancel).not.toHaveBeenCalled()
    expect(api.agentChatReset).toHaveBeenCalledTimes(1)
    expect(api.agentSend).toHaveBeenCalledTimes(1)
    expect(api.agentSend).toHaveBeenCalledWith(expect.objectContaining({
      prompt: expect.stringContaining('Follow up'),
      sessionAction: 'new',
    }))
    expect(vi.mocked(api.agentChatReset).mock.invocationCallOrder[0])
      .toBeLessThan(vi.mocked(api.agentSend).mock.invocationCallOrder[0])
    expect(useAgent.getState().chats['chat-test']).toMatchObject({ title: 'Follow up', sessionId: null })
    expect(useAgent.getState().queues['chat-test']).toBeUndefined()
  })

  it('keeps FIFO order when queued work precedes /new', async () => {
    const current = useAgent.getState().chats['chat-test']
    useAgent.setState({
      chats: { 'chat-test': { ...current, status: 'running', activeRunId: 'run-1', eventSequence: 1 } },
      queues: { 'chat-test': [{ id: 'older', text: 'Older work', mentions: [] }] },
    })

    await useAgent.getState().sendMessage('chat-test', { text: '/new', mentions: [] })
    expect(useAgent.getState().queues['chat-test'].map((item) => item.text)).toEqual(['Older work', '/new'])

    finishTurn()
    await vi.advanceTimersByTimeAsync(0)
    expect(api.agentSend).toHaveBeenCalledTimes(1)
    expect(api.agentSend).toHaveBeenCalledWith(expect.objectContaining({ prompt: expect.stringContaining('Older work') }))
    expect(api.agentChatReset).not.toHaveBeenCalled()

    finishTurn()
    await vi.advanceTimersByTimeAsync(0)
    expect(api.agentChatReset).toHaveBeenCalledTimes(1)
    expect(api.agentSend).toHaveBeenCalledTimes(1)
  })

  it('restores a failed queued /new before later messages and does not launch them', async () => {
    const current = useAgent.getState().chats['chat-test']
    useAgent.setState({
      chats: { 'chat-test': { ...current, status: 'running', activeRunId: 'run-1', eventSequence: 1 } },
    })
    await useAgent.getState().sendMessage('chat-test', { text: '/new', mentions: [] })
    await useAgent.getState().sendMessage('chat-test', { text: 'After reset', mentions: [] })
    vi.mocked(api.agentChatReset).mockRejectedValueOnce(new Error('reset failed'))

    finishTurn()
    await vi.advanceTimersByTimeAsync(0)

    expect(useAgent.getState().queues['chat-test'].map((item) => item.text)).toEqual(['/new', 'After reset'])
    expect(useAgent.getState().queues['chat-test'][0].action).toBe('reset-chat')
    expect(api.agentSend).not.toHaveBeenCalled()
    expect(useAgent.getState().chats['chat-test'].error).toBe('reset failed')
  })

  it.each([{ cancelled: false }, { cancelled: true }])('retains a queued /new when the active turn does not succeed: %j', async ({ cancelled }) => {
    const current = useAgent.getState().chats['chat-test']
    useAgent.setState({
      chats: { 'chat-test': { ...current, status: 'running', activeRunId: 'run-1', eventSequence: 1 } },
    })
    await useAgent.getState().sendMessage('chat-test', { text: '/new', mentions: [] })

    finishTurn(false, cancelled)
    await vi.advanceTimersByTimeAsync(0)

    expect(api.agentChatReset).not.toHaveBeenCalled()
    expect(useAgent.getState().queues['chat-test']).toEqual([
      expect.objectContaining({ action: 'reset-chat', text: '/new' }),
    ])
  })

  it('runs a queued /new after a successful turn even when a question is pending', async () => {
    const current = useAgent.getState().chats['chat-test']
    useAgent.setState({
      chats: { 'chat-test': { ...current, status: 'running', activeRunId: 'run-1', eventSequence: 1,
        messages: [{ id: 'source', role: 'assistant', at: 1, items: [{ id: 'question', type: 'question', text: '', header: 'Pick', question: 'Which?', complete: true,
          options: [{ label: 'A', description: 'Use A' }, { label: 'B', description: 'Use B' }] }] }] } },
    })
    await useAgent.getState().sendMessage('chat-test', { text: '/new', mentions: [] })

    finishTurn()
    await vi.advanceTimersByTimeAsync(0)

    expect(api.agentChatReset).toHaveBeenCalledTimes(1)
    expect(useAgent.getState().chats['chat-test'].messages).toEqual([])
    expect(useAgent.getState().queues['chat-test']).toBeUndefined()
  })

  it('opens a separate chat tab immediately from a running chat in the same project', () => {
    const source = { ...useAgent.getState().chats['chat-test'], status: 'running' as const, activeRunId: 'run-1' }
    useAgent.setState({ chats: { 'chat-test': source } })

    useAgent.getState().newChatFrom('chat-test')

    const { chats, queues } = useAgent.getState()
    const id = Object.keys(chats).find(key => key !== 'chat-test')!
    expect(openChatInRight).toHaveBeenCalledWith(id, source.root, '')
    expect(chats[id]).toMatchObject({ root: source.root, messages: [], sessionId: null, status: 'idle' })
    expect(chats['chat-test']).toBe(source)
    expect(queues['chat-test']).toBeUndefined()
    expect(api.agentCancel).not.toHaveBeenCalled()
    expect(api.agentChatReset).not.toHaveBeenCalled()
  })

  it('keeps queued /new commands out of interjection', async () => {
    const current = useAgent.getState().chats['chat-test']
    useAgent.setState({ chats: { 'chat-test': { ...current, status: 'running', activeRunId: 'run-1', eventSequence: 1 } } })

    await useAgent.getState().sendMessage('chat-test', { text: '/new', mentions: [] })
    const queued = useAgent.getState().queues['chat-test'][0]
    expect(queued).toMatchObject({ action: 'reset-chat', text: '/new' })
    expect(api.agentCancel).not.toHaveBeenCalled()
    expect(api.agentChatReset).not.toHaveBeenCalled()
    expect(await useAgent.getState().interjectQueued('chat-test', queued.id)).toBe(false)
    expect(api.agentCancel).not.toHaveBeenCalled()
    expect(api.agentSend).not.toHaveBeenCalled()
  })

  it('queues a fresh-session restart behind active work without clearing the transcript', async () => {
    const current = useAgent.getState().chats['chat-test']
    useAgent.setState({ chats: { 'chat-test': { ...current, status: 'running', activeRunId: 'run-1', eventSequence: 1 } } })

    useAgent.getState().restartSession('chat-test')
    expect(useAgent.getState().queues['chat-test']).toEqual([
      expect.objectContaining({ action: 'restart-session', text: 'agent.local.restart' }),
    ])
    expect(useAgent.getState().chats['chat-test'].sessionId).toBe('session-1')

    finishTurn()
    await vi.advanceTimersByTimeAsync(0)
    expect(useAgent.getState().chats['chat-test']).toMatchObject({ sessionId: null, status: 'idle' })
    expect(useAgent.getState().chats['chat-test'].messages.length).toBeGreaterThan(0)
    expect(api.agentChatReset).not.toHaveBeenCalled()
    expect(api.agentSend).not.toHaveBeenCalled()
  })
  it('does not start a new turn while the in-place reset is pending', async () => {
    let finishReset!: (value: ReturnType<typeof page>) => void
    vi.mocked(api.agentChatReset).mockReturnValueOnce(new Promise(resolve => { finishReset = resolve }))

    const reset = useAgent.getState().resetChat('chat-test')
    await Promise.resolve()
    await useAgent.getState().sendMessage('chat-test', { text: 'must wait', mentions: [] })
    expect(api.agentSend).not.toHaveBeenCalled()

    finishReset({ ...page(), header: { ...chat(), title: '', sessionId: null, messages: [] }, messages: [], total: 0 })
    expect(await reset).toBe(true)
  })
  it('merges a history page without saving it over unloaded messages', async () => {
    useAgent.setState({ pages: { 'chat-test': { ...page(), hasEarlier: true } } })
    vi.mocked(api.agentChatPage).mockResolvedValueOnce({ ...page(), hasLater: true,
      messages: [{ id: 'older', role: 'user', at: 0, text: 'old message' }] })
    await useAgent.getState().loadPage('chat-test', 'earlier')
    expect(api.agentChatPage).toHaveBeenCalledWith('chat-test', { beforeId: 'a1', limit: 40 })
    expect(useAgent.getState().chats['chat-test'].messages.map(message => message.id)).toEqual(['older', 'a1'])
    expect(useAgent.getState().pages['chat-test'].hasLater).toBe(false)
    expect(api.agentChatApply).not.toHaveBeenCalled()
  })
  it.each(['earlier', 'later'] as const)('keeps the requested %s edge when overlapping pages exceed the budget', async direction => {
    const messages = Array.from({ length: 160 }, (_, i) => ({ id: String(i), role: 'user' as const, at: i, text: 'row' }))
    useAgent.setState({ chats: { 'chat-test': { ...chat(), messages } } })
    const extra = { id: 'extra', role: 'user', at: 1, text: 'new' }
    vi.mocked(api.agentChatPage).mockResolvedValueOnce({ ...page(),
      messages: direction === 'earlier' ? [extra, messages[0]] : [messages[159], extra] })
    await useAgent.getState().loadPage('chat-test', direction)
    const state = useAgent.getState()
    const ids = state.chats['chat-test'].messages.map(item => item.id)
    expect(ids).toHaveLength(160)
    expect(new Set(ids).size).toBe(160)
    expect(ids.at(direction === 'earlier' ? 0 : -1)).toBe('extra')
    expect(state.pages['chat-test'][direction === 'earlier' ? 'hasLater' : 'hasEarlier']).toBe(true)
  })

  it('keeps the displayed page on a failed navigation', async () => {
    vi.mocked(api.agentChatPage).mockRejectedValueOnce(new Error('read failed'))
    await useAgent.getState().loadPage('chat-test', 'earlier')
    expect(useAgent.getState().chats['chat-test'].messages[0].id).toBe('a1')
    expect(useAgent.getState().chats['chat-test'].error).toContain('read failed')
    expect(useAgent.getState().pageLoading['chat-test']).toBe(false)
  })

})

async function startPlanning() {
  await useAgent.getState().sendMessage('chat-test', { text: 'Plan a fix', command: 'plan', mentions: [] })
}

function finishTurn(ok = true, cancelled = false) {
  const current = useAgent.getState().chats['chat-test']
  useAgent.getState().applyEvent({ chatId: current.id, runId: current.activeRunId!,
    sequence: (current.eventSequence ?? 0) + 1,
    event: { kind: 'done', ok, cancelled, code: ok ? 0 : 1 } })
}

function streamPlan(text = 'Update the handler and cover retries.') {
  const current = useAgent.getState().chats['chat-test']
  useAgent.getState().applyEvent({ chatId: current.id, runId: current.activeRunId!,
    sequence: (current.eventSequence ?? 0) + 1,
    event: { kind: 'textDelta', itemId: 'plan-text', text } })
}

function pendingPlan() {
  return findPendingPlanAction(useAgent.getState().chats['chat-test'].messages)
}

describe('plan completion and actions', () => {
  it('does not gate sends while a structured question is still streaming', async () => {
    await startPlanning()
    const current = useAgent.getState().chats['chat-test']
    useAgent.getState().applyEvent({ chatId: current.id, runId: current.activeRunId!, sequence: 1,
      event: { kind: 'question', itemId: 'question', header: 'Scope', question: 'Which scope?',
        multiSelect: false, options: [{ label: 'Small', description: 'One module' }, { label: 'Large', description: 'All modules' }] } })
    expect(findPendingQuestion(useAgent.getState().chats['chat-test'].messages)).toBeNull()
    expect(useAgent.getState().chats['chat-test'].messages.at(-1)?.items?.at(-1)).toMatchObject({ type: 'question', complete: false })
    await useAgent.getState().sendMessage('chat-test', { text: 'continue after output', mentions: [] })
    expect(useAgent.getState().queues['chat-test']).toHaveLength(1)
    finishTurn(true, true)
    expect(findPendingQuestion(useAgent.getState().chats['chat-test'].messages)).toBeNull()
    expect(useAgent.getState().queues['chat-test']).toHaveLength(1)
  })

  it('adds one choice card, keeps the plan text, and blocks queued and direct sends immediately', async () => {
    await startPlanning()
    streamPlan()
    await useAgent.getState().sendMessage('chat-test', { text: 'queued work', mentions: [] })
    const running = useAgent.getState().chats['chat-test']
    finishTurn()
    expect(pendingPlan()?.item).toMatchObject({ type: 'plan', text: '', resolved: false })
    expect(pendingPlan()?.message.items?.filter(item => item.type === 'text')).toHaveLength(1)
    await useAgent.getState().sendMessage('chat-test', { text: 'bypass choice', mentions: [] })
    useAgent.getState().applyEvent({ chatId: running.id, runId: running.activeRunId!, sequence: 99,
      event: { kind: 'done', ok: true, cancelled: false, code: 0 } })
    expect(pendingPlan()?.message.items?.filter(item => item.type === 'plan')).toHaveLength(1)
    expect(api.agentSend).toHaveBeenCalledTimes(1)
    expect(useAgent.getState().queues['chat-test']).toHaveLength(1)
  })

  it.each([
    { name: 'failed', ok: false, cancelled: false, readOnly: true, text: 'Partial plan' },
    { name: 'cancelled', ok: true, cancelled: true, readOnly: true, text: 'Partial plan' },
    { name: 'empty', ok: true, cancelled: false, readOnly: true, text: ' ' },
    { name: 'ordinary', ok: true, cancelled: false, readOnly: false, text: 'Normal reply' },
  ])('does not offer execution after a $name turn', async ({ ok, cancelled, readOnly, text }) => {
    await useAgent.getState().sendMessage('chat-test', {
      text: 'task', command: readOnly ? 'plan' : undefined, mentions: [],
    })
    streamPlan(text)
    finishTurn(ok, cancelled)
    expect(pendingPlan()).toBeNull()
  })

  it('waits for a clarification answer and offers execution after the read-only follow-up', async () => {
    await startPlanning()
    streamPlan('Need a decision first.')
    const current = useAgent.getState().chats['chat-test']
    useAgent.getState().applyEvent({ chatId: current.id, runId: current.activeRunId!, sequence: 2,
      event: { kind: 'question', itemId: 'question', header: 'Scope', question: 'Which scope?',
        multiSelect: false, options: [{ label: 'Small', description: 'One module' }, { label: 'Large', description: 'All modules' }] } })
    expect(findPendingQuestion(useAgent.getState().chats['chat-test'].messages)).toBeNull()
    finishTurn()
    expect(useAgent.getState().chats['chat-test'].messages.at(-1)?.items?.find(item => item.id === 'question')).toMatchObject({ complete: true })
    expect(pendingPlan()).toBeNull()
    expect(await useAgent.getState().answerQuestion('chat-test', 'question', 'Small')).toBe(true)
    expect(api.agentSend).toHaveBeenLastCalledWith(expect.objectContaining({ readOnly: true }))
    streamPlan()
    finishTurn()
    expect(pendingPlan()).not.toBeNull()
  })

  it.each(['read-only', 'workspace-write', 'full-access', undefined] as const)(
    'executes in the current session once and preserves or promotes permission mode %s', async permissionMode => {
    useAgent.setState({ chats: { 'chat-test': { ...chat(), permissionMode } } })
    await startPlanning(); streamPlan(); finishTurn()
    const id = pendingPlan()!.item.id
    const selected = useAgent.getState().resolvePlanAction('chat-test', id, 'implement-current', 'Keep the public API')
    expect(await useAgent.getState().resolvePlanAction('chat-test', id, 'implement-current')).toBe(false)
    expect(await selected).toBe(true)
    expect(api.agentSend).toHaveBeenLastCalledWith(expect.objectContaining({ readOnly: false, sessionAction: 'resume',
      permissionMode: permissionMode === 'full-access' ? 'full-access' : 'workspace-write',
      sessionId: 'session-1', prompt: expect.stringContaining('Keep the public API') }))
    expect(pendingPlan()).toBeNull()
    expect(useAgent.getState().chats['chat-test'].permissionMode).toBe(
      permissionMode === 'read-only' ? 'workspace-write' : permissionMode)
  })

  it('hands only the approved plan to a fresh session in the current chat tab', async () => {
    await startPlanning(); streamPlan(); finishTurn()
    const id = pendingPlan()!.item.id
    expect(await useAgent.getState().resolvePlanAction('chat-test', id, 'implement-fresh', 'Keep the public API')).toBe(true)
    const request = vi.mocked(api.agentSend).mock.calls.at(-1)![0]
    expect(request).toMatchObject({ chatId: 'chat-test', root: '/tmp/project', sessionAction: 'new', sessionId: null, readOnly: false })
    expect(request.prompt).toContain('Update the handler and cover retries.')
    expect(request.prompt).toContain('Keep the public API')
    expect(api.agentChatReset).toHaveBeenCalledWith('chat-test', expect.objectContaining({ title: 'test' }))
    const target = useAgent.getState().chats['chat-test']
    expect(target.title).toBe('test')
    expect(setTabName).toHaveBeenLastCalledWith('chat:chat-test', 'test')
    expect(target.messages).toHaveLength(2)
    expect(target.messages[0].text).not.toContain('Plan a fix')
    expect(useAgent.getState().chats['chat-test'].messages.flatMap(message => message.items ?? []).find(item => item.id === id)).toBeUndefined()
    expect(useAgent.getState().chats['chat-test'].sessionId).toBeNull()
  })

  it('continues planning by focusing an empty draft without launching another turn', async () => {
    await startPlanning(); streamPlan(); finishTurn()
    const id = pendingPlan()!.item.id
    expect(await useAgent.getState().resolvePlanAction('chat-test', id, 'continue-planning')).toBe(true)
    expect(api.agentSend).toHaveBeenCalledTimes(1)
    expect(useAgent.getState().chatDrafts['chat-test'].text).toBe('')
    expect(useAgent.getState().focusRequests['chat-test']).toBe(1)
    expect(useAgent.getState().chats['chat-test']).toMatchObject({ permissionMode: 'read-only', planning: true })
  })

  it('launches a read-only follow-up from the composer continuation', async () => {
    await startPlanning(); streamPlan(); finishTurn()
    const id = pendingPlan()!.item.id
    const draft = { text: 'Cover failures', mentions: [] }
    useAgent.getState().setChatDraft('chat-test', draft)
    expect(await useAgent.getState().continuePlan('chat-test', id, draft)).toBe(true)
    expect(api.agentSend).toHaveBeenLastCalledWith(expect.objectContaining({
      readOnly: true,
      prompt: expect.stringContaining('<plan>\nCover failures'),
    }))
    expect(pendingPlan()).toBeNull()
    expect(useAgent.getState().chatDrafts['chat-test']).toEqual({ text: '', mentions: [] })
    expect(useAgent.getState().chats['chat-test']).toMatchObject({ permissionMode: 'read-only', planning: true })
  })

  it('restores the plan card and composer draft when the continuation launch fails', async () => {
    await startPlanning(); streamPlan(); finishTurn()
    const id = pendingPlan()!.item.id
    const draft = { text: 'Cover failures', mentions: [] }
    useAgent.getState().setChatDraft('chat-test', draft)
    vi.mocked(api.agentSend).mockRejectedValueOnce(new Error('start failed'))
    expect(await useAgent.getState().continuePlan('chat-test', id, draft)).toBe(false)
    expect(pendingPlan()?.item.id).toBe(id)
    expect(useAgent.getState().chatDrafts['chat-test'].text).toBe('Cover failures')
    expect(useAgent.getState().chats['chat-test']).toMatchObject({ planning: true })
  })

  it('restores the pending card and queue guard when launching execution fails, then permits retry', async () => {
    await startPlanning()
    streamPlan()
    finishTurn()
    const id = pendingPlan()!.item.id
    useAgent.setState({ pages: { 'chat-test': { ...page(), hasUnhandledPlanAction: true, pendingMessageId: pendingPlan()!.message.id } } })
    vi.mocked(api.agentSend).mockRejectedValueOnce(new Error('resume failed'))
    expect(await useAgent.getState().resolvePlanAction('chat-test', id, 'implement-current')).toBe(false)
    expect(pendingPlan()?.item.id).toBe(id)
    expect(useAgent.getState().pages['chat-test'].hasUnhandledPlanAction).toBe(true)
    expect(useAgent.getState().chats['chat-test'].sessionId).toBe('session-1')
    await useAgent.getState().sendMessage('chat-test', { text: 'cannot bypass', mentions: [] })
    expect(api.agentSend).toHaveBeenCalledTimes(2)
    expect(await useAgent.getState().resolvePlanAction('chat-test', id, 'implement-current')).toBe(true)
    expect(useAgent.getState().pages['chat-test'].hasUnhandledPlanAction).toBe(false)
    expect(api.agentSend).toHaveBeenCalledTimes(3)
  })

  it('rejects unknown actions without resolving the card or starting a turn', async () => {
    await startPlanning()
    streamPlan()
    finishTurn()
    const id = pendingPlan()!.item.id
    expect(await useAgent.getState().resolvePlanAction('chat-test', id, 'unknown' as AgentPlanAction)).toBe(false)
    expect(pendingPlan()?.item.id).toBe(id)
    expect(api.agentSend).toHaveBeenCalledTimes(1)
  })

  it('offers a new choice after refinement while keeping the previous card resolved', async () => {
    await startPlanning()
    streamPlan()
    finishTurn()
    const oldId = pendingPlan()!.item.id
    await useAgent.getState().resolvePlanAction('chat-test', oldId, 'continue-planning', 'Cover failures')
    streamPlan('Updated plan covering failures.')
    finishTurn()
    expect(pendingPlan()?.item.id).not.toBe(oldId)
    const oldCard = useAgent.getState().chats['chat-test'].messages.flatMap(message => message.items ?? [])
      .find(item => item.id === oldId)
    expect(oldCard?.resolved).toBe(true)
  })

  it('blocks sends when an unresolved plan is outside the loaded page', async () => {
    useAgent.setState({ pages: { 'chat-test': { ...page(), hasUnhandledPlanAction: true, pendingMessageId: 'old-plan' } } })
    await useAgent.getState().sendMessage('chat-test', { text: 'wait', mentions: [] })
    expect(api.agentSend).not.toHaveBeenCalled()
  })

  it('preserves unresolved plan choices through persistence and reopening', async () => {
    let saved = page()
    vi.mocked(api.agentChatApply).mockImplementation(async (_id, patch) => {
      const messages = new Map(saved.messages.map(message => [message.id, message]))
      for (const id of patch.removeMessageIds) messages.delete(id)
      for (const message of patch.upserts as AgentChat['messages']) messages.set(message.id, message)
      saved = { ...page(), header: patch.header as AgentChat,
        messages: [...messages.values()], total: messages.size, hasUnhandledPlanAction: true, pendingMessageId: null }
      return saved
    })
    vi.mocked(api.agentChatOpen).mockImplementation(async () => saved)
    await startPlanning()
    streamPlan()
    finishTurn()
    const id = pendingPlan()!.item.id
    await vi.runAllTimersAsync()
    useAgent.setState({ chats: {}, pages: {} })
    await useAgent.getState().loadChat('chat-test')
    expect(pendingPlan()?.item.id).toBe(id)
    expect(pendingPlan()?.message.readOnly).toBe(true)
  })
})

describe('persistent modes, local commands and usage', () => {
  it('toggles /plan without a provider turn and keeps ordinary follow-ups read-only', async () => {
    await useAgent.getState().sendMessage('chat-test', { text: '/plan', mentions: [] })
    expect(api.agentSend).not.toHaveBeenCalled()
    expect(useAgent.getState().chats['chat-test']).toMatchObject({ planning: true, permissionMode: 'read-only' })
    await useAgent.getState().sendMessage('chat-test', { text: 'Inspect the handler', mentions: [] })
    expect(api.agentSend).toHaveBeenLastCalledWith(expect.objectContaining({ readOnly: true }))
    finishTurn(false)
    expect(useAgent.getState().chats['chat-test'].planning).toBe(true)
  })

  it('starts a read-only review of the latest turn without clearing the composer draft', async () => {
    useAgent.setState({
      chats: { 'chat-test': { ...chat(), messages: [{
        id: 'a1', role: 'assistant', at: 1, completion: 'completed', items: [{ id: 't', type: 'text', text: 'Done' }],
        changes: {
          snapshot: { worktree: 'tree-start' },
          files: [
            { path: 'src/a.ts', status: 'M', additions: 1, deletions: 0, binary: false },
            { path: 'src/new.ts', oldPath: 'src/old.ts', status: 'R', additions: 0, deletions: 0, binary: false },
          ],
          additions: 1, deletions: 0, truncated: false,
        },
      }] } },
      chatDrafts: { 'chat-test': { text: 'keep this draft', mentions: [] } },
    })

    expect(await useAgent.getState().reviewTurnChanges('chat-test', 'a1')).toBe(true)
    expect(api.agentSend).toHaveBeenCalledWith(expect.objectContaining({
      readOnly: true,
      permissionMode: 'read-only',
      prompt: expect.stringContaining('<review>'),
    }))
    const user = useAgent.getState().chats['chat-test'].messages.at(-2)
    expect(user).toMatchObject({ role: 'user', command: 'review' })
    expect(user?.text).toContain('agent.changes.reviewPrompt')
    expect(user?.text).toContain('- src/a.ts')
    expect(user?.text).toContain('- src/old.ts → src/new.ts')
    expect(useAgent.getState().chatDrafts['chat-test']).toEqual({ text: 'keep this draft', mentions: [] })
  })

  const turn = () => ({
    snapshot: { worktree: 'start-tree', afterWorktree: 'end-tree', index: 'start-index', afterIndex: 'end-index' },
    files: ['a.ts', 'b.ts'].map(path => ({ path, status: 'M' as const, additions: 1, deletions: 1, binary: false })),
    additions: 2, deletions: 2, truncated: false,
  })

  it('requests a panel only for a current review snapshot and keeps search targets unchanged', async () => {
    const source = { ...chat().messages[0], changes: turn() }
    useAgent.setState({ chats: { 'chat-test': { ...chat(), messages: [source] } } })
    const { resumeChat } = useAgent.getState()
    expect(await resumeChat('chat-test', '/tmp/project', 'a1', 'review')).toBe(true)
    expect(useAgent.getState().historyTarget).toEqual({ chatId: 'chat-test', messageId: 'a1', review: true })
    expect(await resumeChat('chat-test', '/tmp/project', 'a1')).toBe(true)
    expect(useAgent.getState().historyTarget).toEqual({ chatId: 'chat-test', messageId: 'a1' })
    useAgent.getState().markTurnChangesStale('chat-test', 'a1')
    expect(await resumeChat('chat-test', '/tmp/project', 'a1', 'review')).toBe(true)
    expect(useAgent.getState().historyTarget).toEqual({ chatId: 'chat-test', messageId: 'a1' })
  })

  it('keeps the existing draft and adds the selected diff as context without sending it', () => {
    const id = 'chat-test'
    const { setChatDraft, attachContextText } = useAgent.getState()
    setChatDraft(id, { text: 'Keep this', mentions: [] })
    expect(attachContextText(id, 'selected diff', 'a.ts', 'explain')).toBe(true)
    const draft = useAgent.getState().chatDrafts[id]
    expect(draft.text).toBe('Keep this\n\nagent.context.explainPrompt')
    expect(draft.attachments).toEqual([expect.objectContaining({
      label: 'a.ts', kind: 'pasted-text', text: 'selected diff', sourceRoot: '/tmp/project',
    })])
    expect(useAgent.getState().focusRequests[id]).toBe(1)
    expect(attachContextText(id, 'x'.repeat(100_000), 'b.ts', 'refactor')).toBe(false)
    expect(useAgent.getState().chatDrafts[id]).toBe(draft)
    expect(api.agentSend).not.toHaveBeenCalled()
  })

  it('adds a verification fix request to the originating draft without sending or replacing prior input', () => {
    const { setChatDraft, attachContextText } = useAgent.getState()
    setChatDraft('chat-test', { text: 'Existing notes', mentions: [] })
    expect(attachContextText('chat-test', 'npm run test\nFailed', 'Test log', 'fixVerification')).toBe(true)
    expect(useAgent.getState().chatDrafts['chat-test']).toMatchObject({
      text: 'Existing notes\n\nagent.verify.fixPrompt',
      attachments: [{ text: 'npm run test\nFailed', label: 'Test log', sourceRoot: '/tmp/project' }],
    })
    expect(api.agentSend).not.toHaveBeenCalled()
  })

  it('marks the current task in one save, excluding reverted files and preserving history order', async () => {
    const { id, root } = chat()
    const changes = { ...turn(), revertedPaths: ['a.ts'] }
    const source = { ...chat().messages[0], changes }
    useAgent.setState({ chats: { [id]: { ...chat(), messages: [source] } } })
    const mark = useAgent.getState().markAllReviewed
    expect(mark(id, '/other', source.id)).toBe(false)
    expect(mark(id, root, 'old')).toBe(false)
    expect(mark(id, root, source.id)).toBe(true)
    expect(mark(id, root, source.id)).toBe(false)
    const updated = useAgent.getState().chats[id]
    expect(updated.updatedAt).toBe(1)
    expect(updated.messages[0].changes).toEqual({ ...changes, reviewedPaths: ['b.ts'] })
    expect(openTask(updated, undefined, undefined, 0)?.stage).toBe('completed')
    await vi.advanceTimersByTimeAsync(1000)
    expect(api.agentChatApply).toHaveBeenCalledOnce()
    expect(api.agentSend).not.toHaveBeenCalled()
  })

  it('rejects incomplete review snapshots and marks all files once the snapshot is complete', () => {
    const { id, root } = chat()
    const mark = useAgent.getState().markAllReviewed
    for (const truncated of [true, false]) {
      const source = { ...chat().messages[0], changes: { ...turn(), truncated } }
      useAgent.setState({ chats: { [id]: { ...chat(), messages: [source] } } })
      expect(mark(id, root, source.id)).toBe(!truncated)
      expect(useAgent.getState().chats[id].messages[0].changes?.reviewedPaths)
        .toEqual(truncated ? undefined : ['a.ts', 'b.ts'])
    }
  })

  it('pins task edits to a single transcript version and persists all owners together with the checkpoint', async () => {
    const first = { ...chat().messages[0], changes: turn() }
    const initial = { ...chat(), messages: [first, { ...first, id: 'a2' }, { ...chat().messages[0], id: 'followup' }] }
    const { id } = initial
    const read = () => useAgent.getState().chats[id]
    const { setTaskCheckpoints, updateTaskFiles } = useAgent.getState()
    const points = [{ name: 'Base', afterId: 'a1', point: { snapshot: { worktree: 'a'.repeat(40), index: 'b'.repeat(40) } } }]
    const owners = ['a1', 'a2'].map(messageId => ({ messageId, path: 'a.ts' }))
    useAgent.setState({ chats: { [id]: initial }, queues: { [id]: [{ id: 'q', text: 'pending', mentions: [] }] } })
    expect(setTaskCheckpoints(initial, points)).toBe(false)
    expect(updateTaskFiles(initial, owners, 'restore')).toBe(false)
    useAgent.setState({ queues: {} })
    expect(openTask(initial, undefined, undefined, 0)).toMatchObject({ stage: 'review', remaining: 2, messageId: 'a2' })
    expect(setTaskCheckpoints(initial, points)).toBe(true)
    expect(updateTaskFiles(initial, owners, 'restore')).toBe(false)
    expect(updateTaskFiles(read(), [...owners, { messageId: 'missing', path: 'a.ts' }], 'restore')).toBe(false)
    expect(read().messages).toBe(initial.messages)
    expect(updateTaskFiles(read(), [owners[1]], 'mark')).toBe(true)
    expect(openTask(read(), undefined, undefined, 0)?.remaining).toBe(1)
    expect(updateTaskFiles(read(), owners, 'restore')).toBe(true)
    expect(read().messages.map(m => m.changes?.revertedPaths)).toEqual([['a.ts'], ['a.ts'], undefined])
    expect(read().messages[1].changes?.reviewedPaths).toEqual([])
    expect(read().updatedAt).toBe(initial.updatedAt)
    await vi.advanceTimersByTimeAsync(1000)
    expect(api.agentChatApply).toHaveBeenCalledWith(id, expect.objectContaining({
      header: expect.objectContaining({ taskCheckpoints: points }),
      upserts: expect.arrayContaining(owners.map(({ messageId }) => expect.objectContaining({
        id: messageId, changes: expect.objectContaining({ revertedPaths: ['a.ts'] }),
      }))),
    }))
    expect(api.agentSend).not.toHaveBeenCalled()
  })

  it('accepts manual workspace review without turning incomplete evidence into undo authority', () => {
    const source: AgentChat = { ...chat(), messages: [
      { ...chat().messages[0], changeWarning: 'overlap', changes: { ...turn(), truncated: true } },
      { ...chat().messages[0], id: 'later' },
    ] }
    const { id } = source
    useAgent.setState({ chats: { [id]: source }, pages: { [id]: { ...page(), hasEarlier: true } } })
    expect(useAgent.getState().acknowledgeTask(source)).toBe(false)
    useAgent.setState({ pages: {} })
    expect(openTask(source, undefined, undefined, 0)?.stage).toBe('review')
    expect(useAgent.getState().acknowledgeTask(source)).toBe(true)
    const current = useAgent.getState().chats[id]
    expect(openTask(current, undefined, undefined, 0)).toMatchObject({ stage: 'completed', remaining: 0 })
    expect(current.messages[0]).toMatchObject({ changeWarning: 'overlap', changeAcknowledged: true,
      changes: { reviewedPaths: ['a.ts', 'b.ts'], truncated: true } })
    expect(useAgent.getState().updateTaskFiles(current, [{ messageId: 'a1', path: 'a.ts' }], 'restore')).toBe(false)
  })

  it('persists manual review independently of undo, without reordering history or launching a turn', async () => {
    const id = 'chat-test'
    const source = { ...chat().messages[0], changes: turn() }
    useAgent.setState({ chats: { [id]: { ...chat(), messages: [source] } } })
    const { setFileReviewed, markTurnChangesReverted } = useAgent.getState()
    const current = () => useAgent.getState().chats[id].messages[0].changes!
    setFileReviewed(id, 'a1', 'unknown', true)
    setFileReviewed(id, 'old', 'a.ts', true)
    expect(current()).toBe(source.changes)
    setFileReviewed(id, 'a1', 'a.ts', true)
    setFileReviewed(id, 'a1', 'a.ts', true)
    expect(current().reviewedPaths).toEqual(['a.ts'])
    expect(current().revertedPaths).toBeUndefined()
    expect(useAgent.getState().chats[id].updatedAt).toBe(1)
    await vi.advanceTimersByTimeAsync(1000)
    expect(api.agentChatApply).toHaveBeenCalledWith(id, expect.objectContaining({
      upserts: [expect.objectContaining({ changes: expect.objectContaining({ reviewedPaths: ['a.ts'] }) })],
    }))
    expect(api.agentSend).not.toHaveBeenCalled()
    expect(api.agentChatList).not.toHaveBeenCalled()
    setFileReviewed(id, 'a1', 'a.ts', false)
    expect(current().reviewedPaths).toEqual([])
    setFileReviewed(id, 'a1', 'a.ts', true)
    markTurnChangesReverted(id, 'a1', ['a.ts'])
    setFileReviewed(id, 'a1', 'a.ts', true)
    expect(current().reviewedPaths).toEqual([])
    expect(current().revertedPaths).toEqual(['a.ts'])
  })

  it('refuses review edits during a run, on older pages or after a new ordinary turn', () => {
    const source = { ...chat().messages[0], changes: turn() }
    const state = { ...chat(), messages: [source] }
    const mark = () => useAgent.getState().setFileReviewed(state.id, source.id, 'a.ts', true)
    useAgent.setState({ chats: { [state.id]: { ...state, status: 'running' } } })
    mark()
    expect(useAgent.getState().chats[state.id].messages[0]).toBe(source)
    useAgent.setState({ chats: { [state.id]: state }, pages: { [state.id]: { ...page(), hasLater: true } } })
    mark()
    expect(useAgent.getState().chats[state.id].messages[0]).toBe(source)
    useAgent.setState({ pages: {}, chats: { [state.id]: { ...state, messages: [source, { ...source, id: 'next' }] } } })
    mark()
    expect(useAgent.getState().chats[state.id].messages[0]).toBe(source)
  })

  it('keeps manual review on its original reply across read-only reviews and local notices', () => {
    const initial: AgentChat = { ...chat(), messages: [
      { ...chat().messages[0], changes: { ...turn(), revertedPaths: ['a.ts'] } },
      { id: 'u', role: 'user', command: 'review', at: 2 },
      { id: 'r', role: 'assistant', readOnly: true, completion: 'completed', durationMs: 800, at: 3 },
      { id: 'n', role: 'assistant', at: 4, items: [{ id: 'i', type: 'notice', text: 'CLI' }] },
    ] }
    const read = () => openTask(useAgent.getState().chats[initial.id], undefined, undefined, 0)
    useAgent.setState({ chats: { [initial.id]: initial } })
    expect(read()).toMatchObject({ stage: 'review', files: 2, remaining: 1, messageId: 'a1', durationMs: 800 })
    useAgent.getState().setFileReviewed(initial.id, 'a1', 'b.ts', true)
    expect(read()).toMatchObject({ stage: 'completed', remaining: 0 })
    initial.messages[0].changes = { ...turn(), reviewedPaths: ['a.ts', 'b.ts'], truncated: true }
    expect(openTask(initial, undefined, undefined, 0)?.stage).toBe('review')
  })

  it('keeps the original card actionable across read-only reviews and only reviews remaining changes', async () => {
    const changes = turn()
    useAgent.setState({ chats: { 'chat-test': { ...chat(), messages: [{ ...chat().messages[0], changes }] } } })
    const patch = '@@ -1 +1 @@\n-before\n+only in review prompt'
    vi.mocked(api.gitTurnDiff).mockResolvedValueOnce({ patch, binary: false, truncated: false })
    expect(await useAgent.getState().reviewTurnChanges('chat-test', 'a1')).toBe(true)
    expect(api.gitTurnDiff).toHaveBeenCalledWith('/tmp/project', changes.snapshot, changes.files)
    expect(api.agentSend).toHaveBeenLastCalledWith(expect.objectContaining({
      readOnly: true, permissionMode: 'read-only', prompt: expect.stringContaining(patch),
    }))
    expect(useAgent.getState().chats['chat-test'].messages.at(-2)?.text).not.toContain('only in review prompt')
    finishTurn()
    useAgent.getState().markTurnChangesReverted('chat-test', 'a1', ['a.ts'])
    const first = () => useAgent.getState().chats['chat-test'].messages[0].changes
    expect(first()?.revertedAt).toBeUndefined()
    expect(first()?.revertedPaths).toEqual(['a.ts'])
    vi.mocked(api.gitTurnDiff).mockResolvedValueOnce({ patch: 'partial', binary: false, truncated: true })
    expect(await useAgent.getState().reviewTurnChanges('chat-test', 'a1')).toBe(true)
    expect(api.gitTurnDiff).toHaveBeenLastCalledWith('/tmp/project', changes.snapshot, [changes.files[1]])
    const prompt = vi.mocked(api.agentSend).mock.calls.at(-1)![0].prompt
    expect(prompt).toContain('start-tree')
    expect(prompt).toContain('end-tree')
    expect(prompt).not.toContain('partial')
    expect(prompt).not.toContain('- a.ts')
    finishTurn()
    useAgent.getState().markTurnChangesReverted('chat-test', 'a1', ['b.ts'])
    expect(first()?.revertedPaths).toEqual(['a.ts', 'b.ts'])
    expect(first()?.revertedAt).toBeTypeOf('number')
    expect(await useAgent.getState().reviewTurnChanges('chat-test', 'a1')).toBe(false)
  })

  it('shows a run interrupted by restart as stopped without reactivating stale permissions', async () => {
    const data = page()
    data.header.status = 'running'
    data.messages[0].items = [{ type: 'permission', id: 'old', runId: 'gone', permissionState: 'pending', text: '' }]
    vi.mocked(api.agentChatOpen).mockResolvedValueOnce(data)
    useAgent.setState({ chats: {} })
    await useAgent.getState().loadChat('chat-test', '/tmp/project')
    const restored = useAgent.getState().chats['chat-test']
    expect(restored.messages[0].items?.[0].permissionState).toBe('expired')
    expect(openTask(restored, data, undefined, 0)?.stage).toBe('stopped')
  })

  it('waits for an in-flight review save when its tab closes before a filtered history read', async () => {
    let finish!: (result: ReturnType<typeof page>) => void
    vi.mocked(api.agentChatApply).mockImplementationOnce(() => new Promise(resolve => { finish = resolve }))
    useAgent.setState({ chats: { 'chat-test': { ...chat(), messages: [{ ...chat().messages[0], changes: turn() }] } } })
    useAgent.getState().setFileReviewed('chat-test', 'a1', 'a.ts', true)
    await vi.advanceTimersByTimeAsync(1000)
    useAgent.getState().forgetChat('chat-test')
    const reading = useAgent.getState().loadHistory('/tmp/project', { filter: { task: 'review' } })
    await vi.advanceTimersByTimeAsync(0)
    expect(api.agentChatList).not.toHaveBeenCalled()
    expect(api.agentChatApply).toHaveBeenCalledOnce()
    finish(page())
    await reading
    expect(api.agentChatList).toHaveBeenCalledOnce()
  })

  it('restores both trees and only known reviewed and undone paths when reopening a conversation', async () => {
    const changes = { ...turn(), revertedPaths: ['a.ts', 'unknown', 'a.ts'], reviewedPaths: ['a.ts', 'b.ts', 'unknown', 'b.ts'] }
    vi.mocked(api.agentChatOpen).mockResolvedValueOnce({ ...page(), messages: [{ ...chat().messages[0], changes }] })
    useAgent.setState({ chats: {} })
    await useAgent.getState().loadChat('chat-test', '/tmp/project')
    expect(useAgent.getState().chats['chat-test'].messages[0].changes).toEqual({ ...changes, revertedPaths: ['a.ts'], reviewedPaths: ['b.ts'] })
  })

  it('abandons a pending snapshot review if a newer ordinary reply takes its place', async () => {
    const initial = { ...chat().messages[0], changes: turn() }
    useAgent.setState({ chats: { 'chat-test': { ...chat(), messages: [initial] } } })
    vi.mocked(api.gitTurnDiff).mockResolvedValueOnce({ patch: 'old', binary: false, truncated: false })
    const pending = useAgent.getState().reviewTurnChanges('chat-test', 'a1')
    useAgent.setState({ chats: { 'chat-test': { ...chat(), messages: [
      initial, { id: 'u2', role: 'user', at: 2, text: 'explain' },
      { id: 'a2', role: 'assistant', at: 3, readOnly: true, items: [] },
    ] } } })
    expect(await pending).toBe(false)
    expect(await useAgent.getState().reviewTurnChanges('chat-test', 'a1')).toBe(false)
    expect(api.gitTurnDiff).toHaveBeenCalledOnce()
    expect(api.agentSend).not.toHaveBeenCalled()
  })

  it('does not turn an ordinary permissions read-only query into a plan card', async () => {
    await useAgent.getState().sendMessage('chat-test', { text: '/permissions read-only', mentions: [] })
    await useAgent.getState().sendMessage('chat-test', { text: 'What does this function do?', mentions: [] })
    streamPlan('It handles events.'); finishTurn()
    expect(pendingPlan()).toBeNull()
    expect(useAgent.getState().chats['chat-test'].permissionMode).toBe('read-only')
    expect(api.agentSend).toHaveBeenLastCalledWith(expect.objectContaining({ readOnly: true }))
  })

  it('opens model and permissions selectors without provider prompts', async () => {
    for (const kind of ['model', 'permissions'] as const) {
      await useAgent.getState().sendMessage('chat-test', { text: `/${kind}`, mentions: [] })
      expect(useAgent.getState().localPicker?.kind).toBe(kind)
    }
    expect(api.agentChatList).not.toHaveBeenCalled()
    expect(api.agentSend).not.toHaveBeenCalled()
  })

  it.each(['/new extra', '/fork extra', '/permissions unsafe', '/unknown'])('rejects invalid local input %s', async text => {
    await useAgent.getState().sendMessage('chat-test', { text, mentions: [] })
    expect(api.agentSend).not.toHaveBeenCalled()
    expect(useAgent.getState().chats['chat-test'].error).toBe('agent.local.invalidArgs')
  })

  it('replaces repeated turn usage and retains the current context when a history page loads', async () => {
    await useAgent.getState().sendMessage('chat-test', { text: 'hello', mentions: [] })
    const current = useAgent.getState().chats['chat-test']
    const usage = { inputTokens: 100, cachedInputTokens: 0, cacheWriteInputTokens: 0, outputTokens: 10,
      reasoningOutputTokens: 0, totalTokens: 110, costUsd: 0.01, contextTokens: 20, contextWindow: 100 }
    for (let sequence = 1; sequence <= 3; sequence++) useAgent.getState().applyEvent({ chatId: current.id,
      runId: current.activeRunId!, sequence, event: { kind: 'usage', usage } })
    expect(useAgent.getState().chats['chat-test'].sessionUsage?.totalTokens).toBe(110)
    expect(useAgent.getState().chats['chat-test'].currentContext?.contextTokens).toBe(20)
    finishTurn()
    const saved = useAgent.getState().chats['chat-test']
    vi.mocked(api.agentChatOpen).mockResolvedValue({ ...page(), header: saved, messages: saved.messages })
    vi.mocked(api.agentChatPage).mockResolvedValueOnce({ ...page(), header: saved, hasLater: true,
      messages: [{ id: 'old', role: 'assistant', at: 0, usage: { ...usage, contextTokens: 90 } }] })
    await useAgent.getState().loadPage('chat-test', 'earlier')
    expect(useAgent.getState().chats['chat-test'].currentContext?.contextTokens).toBe(20)
    useAgent.getState().restartSession('chat-test')
    expect(useAgent.getState().chats['chat-test'].sessionUsage).toBeUndefined()
    expect(useAgent.getState().chats['chat-test'].currentContext).toBeUndefined()
  })

  it('forks Codex only when the installed CLI advertises native fork support', async () => {
    vi.mocked(api.agentChatClone).mockResolvedValueOnce({ ...page(), header: { ...chat(), id: 'forked', sessionAction: 'fork' } })
    await useAgent.getState().sendMessage('chat-test', { text: '/fork', mentions: [] })
    expect(api.agentChatClone).toHaveBeenCalledWith('chat-test', expect.objectContaining({ sessionAction: 'fork' }))
    useAgent.setState({ providers: [] })
    await useAgent.getState().sendMessage('chat-test', { text: '/fork', mentions: [] })
    expect(useAgent.getState().chats['chat-test'].error).toBe('agent.local.forkUnsupported')
    expect(api.agentChatClone).toHaveBeenCalledTimes(1)
  })

  it('forks a closed history chat after reading and validating its native session', async () => {
    const source = { ...chat(), id: 'saved', title: 'Saved conversation' }
    useAgent.setState({ chats: {}, pages: {} })
    vi.mocked(api.agentChatOpen).mockResolvedValueOnce({ ...page(), header: source, messages: source.messages })
    vi.mocked(api.agentChatClone).mockImplementationOnce(async (_fromId, header) => {
      const id = String(header.id)
      return { ...page(), header: { ...source, ...header, id } as AgentChat, messages: source.messages }
    })

    expect(await useAgent.getState().forkChat('saved', '/tmp/project')).toBe(true)
    expect(api.agentChatOpen).toHaveBeenCalledWith('saved', 80, '/tmp/project')
    const [, header] = vi.mocked(api.agentChatClone).mock.calls[0]
    expect(header).toMatchObject({ pinned: false, sessionAction: 'fork', currentContext: null,
      sessionUsage: null, sessionCost: null })
    const forkId = String(header.id)
    expect(useAgent.getState().chats[forkId]).toMatchObject({ id: forkId, root: '/tmp/project', sessionId: 'session-1',
      sessionAction: 'fork', title: 'Saved conversation' })
    expect(useAgent.getState().chats.saved).toBeUndefined()
    expect(openChat).toHaveBeenCalledWith(forkId, '/tmp/project', 'Saved conversation')
    expect(useAgent.getState().forkingChatId).toBeNull()
  })

  it('rejects a history fork when the provider cannot fork or the source has a pending gate', async () => {
    const source = { ...chat(), id: 'saved' }
    useAgent.setState({ chats: {}, pages: {}, providers: [] })
    vi.mocked(api.agentChatOpen).mockResolvedValue({ ...page(), header: source, messages: source.messages })
    expect(await useAgent.getState().forkChat('saved', '/tmp/project')).toBe(false)
    expect(ui.toast).toHaveBeenCalledWith('agent.local.forkUnsupported', 'error')
    expect(api.agentChatClone).not.toHaveBeenCalled()

    useAgent.setState({ providers: [{ id: 'codex', name: 'Codex', installed: true, supported: true, command: 'codex',
      version: '1', supportsFork: true }] })
    vi.mocked(api.agentChatOpen).mockResolvedValueOnce({ ...page(), header: source, messages: source.messages,
      hasPendingQuestion: true })
    expect(await useAgent.getState().forkChat('saved', '/tmp/project')).toBe(false)
    expect(ui.toast).toHaveBeenLastCalledWith('agent.local.busy', 'error')
    expect(api.agentChatClone).not.toHaveBeenCalled()
  })

  it('keeps independent composer text, inline attachments and a quote while compacting from the toolbar', async () => {
    const draft: AgentDraft = { text: 'Review ' + pasteToken('paste-1'), mentions: [], attachments: [pastedAttachment()],
      quote: { messageId: 'u1', author: 'user', text: 'earlier' }, command: 'review', commandOption: 'branch' }
    useAgent.setState({ chatDrafts: { 'chat-test': draft }, chats: { 'chat-test': { ...chat(), messages: [
      { id: 'u1', role: 'user', at: 1, text: 'earlier', mentions: [] },
    ] } } })
    await useAgent.getState().sendMessage('chat-test', { text: '/compact', mentions: [] })
    expect(api.agentSend).toHaveBeenCalledWith(expect.objectContaining({ readOnly: true, quote: null }))
    expect(useAgent.getState().chatDrafts['chat-test']).toBe(draft)
    streamPlan('Summary'); finishTurn()
    await vi.advanceTimersByTimeAsync(0)
    expect(useAgent.getState().chatDrafts['chat-test']).toEqual(draft)
  })

  it('consumes the typed compact command itself', async () => {
    const command = { text: '/compact', mentions: [] }
    useAgent.setState({ chatDrafts: { 'chat-test': command }, chats: { 'chat-test': { ...chat(), messages: [
      { id: 'u1', role: 'user', at: 1, text: 'earlier', mentions: [] },
    ] } } })
    await useAgent.getState().sendMessage('chat-test', command)
    expect(useAgent.getState().chatDrafts['chat-test']?.text).toBe('')
  })

  it('compacts read-only, persists the summary before resetting the session, and uses it next turn', async () => {
    settings.agentDefaultPermissionMode = 'full-access'
    // Compacting summarises the transcript, so there has to be one: the shared fixture is a single
    // empty assistant turn, and an empty transcript yields no request at all.
    useAgent.setState({ chats: { 'chat-test': { ...chat(), messages: [
      { id: 'u1', role: 'user', at: 1, text: 'do the thing', mentions: [] },
      { id: 'a1', role: 'assistant', at: 2, items: [{ id: 't1', type: 'text', text: 'done' }] },
    ] } } })
    await useAgent.getState().sendMessage('chat-test', { text: '/compact', mentions: [] })
    // A compact request never resumes the old session: that is what made it fail exactly when the
    // context was full. It reads Tide's transcript and starts a fresh session instead.
    expect(api.agentSend).toHaveBeenLastCalledWith(expect.objectContaining({ readOnly: true, sessionAction: 'new' }))
    streamPlan('Task summary with remaining steps.'); finishTurn()
    await vi.advanceTimersByTimeAsync(0)
    expect(pendingPlan()).toBeNull()
    expect(useAgent.getState().chats['chat-test']).toMatchObject({ sessionId: null, compactSummary: 'Task summary with remaining steps.' })
    await useAgent.getState().sendMessage('chat-test', { text: 'continue', mentions: [] })
    expect(api.agentSend).toHaveBeenLastCalledWith(expect.objectContaining({ sessionAction: 'new', sessionId: null,
      prompt: expect.stringContaining('Previous conversation summary:') }))
    expect(useAgent.getState().chats['chat-test'].messages.some(message => message.items?.some(item => item.text === 'Task summary with remaining steps.'))).toBe(true)
    expect(settings.agentDefaultPermissionMode).toBe('full-access')
    expect(patchSettings).not.toHaveBeenCalled()
  })

  it('retains the original session if compact summary persistence fails', async () => {
    // Compacting summarises the transcript, so there must be one to summarise.
    useAgent.setState({ chats: { 'chat-test': { ...chat(), messages: [
      { id: 'u1', role: 'user', at: 1, text: 'do the thing', mentions: [] },
      { id: 'a1', role: 'assistant', at: 2, items: [{ id: 't1', type: 'text', text: 'done' }] },
    ] } } })
    await useAgent.getState().sendMessage('chat-test', { text: '/compact', mentions: [] })
    streamPlan('Summary')
    vi.mocked(api.agentChatApply).mockRejectedValueOnce(new Error('disk full'))
    finishTurn()
    await vi.advanceTimersByTimeAsync(0)
    expect(useAgent.getState().chats['chat-test'].sessionId).toBe('session-1')
    expect(useAgent.getState().chats['chat-test'].compactSummary).toBeUndefined()
    // Let the failed persistence chain settle here: it otherwise lands during the next test and its
    // eviction in flight makes `boundWorkingSet` return early.
    for (let turn = 0; turn < 4; turn++) await Promise.resolve()
  })
})

describe('transcript checkpoints', () => {
  const save = async (model: string) => {
    useAgent.getState().setChatOptions('chat-test', { model })
    await vi.advanceTimersByTimeAsync(750)
  }

  it('uses the save reply for metadata and sends only changed records on the next checkpoint', async () => {
    const first = chat().messages[0]
    const second = { ...first, id: 'a2' }
    const messages = [first, second]
    useAgent.setState({
      chats: { 'chat-test': { ...chat(), messages } },
      pages: { 'chat-test': { ...page(), hasEarlier: true } },
    })
    vi.mocked(api.agentChatApply).mockResolvedValueOnce({ ...page(), total: 12 })
    await save('one')
    expect(api.agentChatOpen).not.toHaveBeenCalled()
    const visible = useAgent.getState().pages['chat-test']
    expect(visible).toMatchObject({ total: 12, hasEarlier: true })
    expect(visible.messages).toBe(messages)
    const edited = { ...second, text: 'edited' }
    useAgent.setState({ chats: { 'chat-test': { ...chat(), messages: [first, edited] } } })
    await save('two')
    expect(api.agentChatApply).toHaveBeenLastCalledWith('chat-test', expect.objectContaining({
      requiredMessageIds: ['a1'], upserts: [edited],
    }))
  })

  it('retries missing records in full and never advances the baseline on failure', async () => {
    const messages = useAgent.getState().chats['chat-test'].messages
    await save('one')
    vi.mocked(api.agentChatApply).mockResolvedValueOnce(null).mockRejectedValueOnce(new Error('disk full'))
    await save('two')
    const calls = vi.mocked(api.agentChatApply).mock.calls
    expect(calls[1][1]).toMatchObject({ requiredMessageIds: ['a1'], upserts: [] })
    expect(calls[2][1].upserts).toEqual(messages)
    useAgent.getState().flushChats()
    await vi.advanceTimersByTimeAsync(0)
    expect(calls[3][1].upserts).toEqual(messages)
  })
})

describe('lightweight Agent reclamation', () => {
  it('trims other-root history on a profile switch without touching the visible transcript', () => {
    setMemoryProfile('light')
    try {
      const messages = Array.from({ length: 99 }, (_, i) => ({ id: `old-${i}`, role: 'user' as const, at: i, text: 'visible' }))
      const empty = historyEntry([])
      useAgent.setState({
        chats: { 'chat-test': { ...chat(), messages } },
        historyByRoot: { '/tmp/project': empty, '/other/project': empty },
      })
      reclaimAgentMemory('profile')
      expect(useAgent.getState().chats['chat-test'].messages).toHaveLength(99)
      expect(Object.keys(useAgent.getState().historyByRoot)).toEqual(['/tmp/project'])
    } finally {
      setMemoryProfile('normal')
    }
  })

  it('drops idle closed transcripts but preserves running, drafted and open-tab chats', () => {
    contextTabs.tabs = [{ id: 'chat:active', kind: 'chat', root: '/tmp/project' }]
    useAgent.setState({
      chats: {
        closed: { ...chat(), id: 'closed' },
        running: { ...chat(), id: 'running' },
        drafted: { ...chat(), id: 'drafted' },
        active: { ...chat(), id: 'active' },
      },
      running: { running: 1 },
      chatDrafts: { drafted: { text: 'keep', mentions: [] } },
      historyByRoot: { '/tmp/project': historyEntry([]) },
    })
    reclaimAgentMemory('hidden')
    expect(useAgent.getState().chats.closed).toBeUndefined()
    expect(useAgent.getState().chats.running).toBeDefined()
    expect(useAgent.getState().chats.drafted).toBeDefined()
    expect(useAgent.getState().chats.active).toBeDefined()
    expect(useAgent.getState().historyByRoot).toEqual({})
  })
})

describe('bounded history windows', () => {
  it('keeps the live lightweight transcript window at the lower budget', async () => {
    setMemoryProfile('light')
    try {
      const messages = Array.from({ length: 99 }, (_, i) => ({ id: `old-${i}`, role: 'user' as const, at: i, text: 'saved history' }))
      useAgent.setState({ chats: { 'chat-test': { ...chat(), messages } } })
      await useAgent.getState().sendMessage('chat-test', { text: 'new work', mentions: [] })
      await vi.advanceTimersByTimeAsync(0)
      expect(useAgent.getState().chats['chat-test'].messages.length).toBeLessThanOrEqual(80)
      expect(useAgent.getState().pages['chat-test'].hasEarlier).toBe(true)
    } finally {
      setMemoryProfile('normal')
    }
  })

  it('persists the complete prefix before keeping only the latest 160 records', async () => {
    const messages = Array.from({ length: 159 }, (_, i) => ({ id: `old-${i}`, role: 'user' as const, at: i, text: 'saved history' }))
    useAgent.setState({ chats: { 'chat-test': { ...chat(), messages } } })
    await useAgent.getState().sendMessage('chat-test', { text: 'new work', mentions: [] })
    await vi.advanceTimersByTimeAsync(0)
    const current = useAgent.getState().chats['chat-test']
    expect(current.messages.length).toBeLessThanOrEqual(160)
    expect(useAgent.getState().pages['chat-test'].hasEarlier).toBe(true)
    expect(vi.mocked(api.agentChatApply).mock.calls.some(([, patch]) => patch.upserts.some(message => message.id === 'old-0'))).toBe(true)
  })

  it('displays an oversized active message alone after persisting the preceding transcript', async () => {
    await useAgent.getState().sendMessage('chat-test', { text: 'large response', mentions: [] })
    streamPlan('x'.repeat(1024 * 1024 + 10))
    await vi.advanceTimersByTimeAsync(0)
    const current = useAgent.getState().chats['chat-test']
    expect(current.messages).toHaveLength(1)
    expect(current.messages[0].items?.[0].text.length).toBeGreaterThan(1024 * 1024)
    expect(vi.mocked(api.agentChatApply).mock.calls.some(([, patch]) => patch.upserts.some(message => message.id === 'a1'))).toBe(true)
  })

  it('measures each record once instead of reserializing the transcript per event', async () => {
    const serialize = vi.spyOn(JSON, 'stringify')
    const messages = Array.from({ length: 40 }, (_, i) => ({
      id: `m-${i}`, role: 'assistant' as const, at: i,
      items: Array.from({ length: 5 }, (_, n) => ({ id: `i-${i}-${n}`, type: 'text' as const, text: 'body' })),
    }))
    useAgent.setState({ chats: { 'chat-test': { ...chat(), messages } } })
    // A preserved transcript is measured once; later events may only measure the record they replace.
    await useAgent.getState().sendMessage('chat-test', { text: 'first', mentions: [] })
    const afterFirst = serialize.mock.calls.length
    streamPlan('a')
    await vi.advanceTimersByTimeAsync(0)
    // 40 unchanged records would add 40 serializations here if sizes were recomputed per event.
    expect(serialize.mock.calls.length - afterFirst).toBeLessThan(40)
    serialize.mockRestore()
  })
})

describe('action recovery and durable session resets', () => {
  it('restores the plan card when clearing the current chat fails', async () => {
    await startPlanning(); streamPlan(); finishTurn()
    const id = pendingPlan()!.item.id
    vi.mocked(api.agentSend).mockClear()
    vi.mocked(api.agentChatReset).mockRejectedValueOnce(new Error('reset failed'))
    expect(await useAgent.getState().resolvePlanAction('chat-test', id, 'implement-fresh')).toBe(false)
    expect(pendingPlan()?.item).toMatchObject({ action: 'implement-fresh', targetChatId: 'chat-test', actionState: 'failed', resolved: false })
    expect(api.agentSend).not.toHaveBeenCalled()
  })

  it('clears and retries fresh-context execution in the current chat tab', async () => {
    await startPlanning(); streamPlan(); finishTurn()
    const id = pendingPlan()!.item.id
    vi.mocked(api.agentSend).mockRejectedValueOnce(new Error('start failed'))
    expect(await useAgent.getState().resolvePlanAction('chat-test', id, 'implement-fresh')).toBe(false)
    const target = pendingPlan()!.item.targetChatId
    expect(target).toBe('chat-test')
    expect(api.agentChatReset).toHaveBeenCalledWith('chat-test', expect.anything())
    expect(openChatInRight).not.toHaveBeenCalled()
    expect(await useAgent.getState().resolvePlanAction('chat-test', id, 'implement-fresh')).toBe(true)
    expect(vi.mocked(api.agentSend).mock.calls.at(-1)![0]).toMatchObject({ chatId: target, sessionId: null, sessionAction: 'new' })
    expect(Object.keys(useAgent.getState().chats)).toEqual(['chat-test'])
    expect(findPendingPlanAction(useAgent.getState().chats['chat-test'].messages)).toBeNull()
  })

  it('ignores a legacy destination and reuses the current chat for fresh execution', async () => {
    const source = chat()
    source.messages = [{ id: 'plan', role: 'assistant', at: 0, items: [{ id: 'choice', type: 'plan', text: 'approved',
      resolved: false, action: 'implement-fresh', targetChatId: 'destination', actionState: 'failed' }] }]
    useAgent.setState({ chats: { 'chat-test': source, destination: { ...chat(), id: 'destination', sessionId: null,
      messages: [{ id: 'accepted', role: 'assistant', at: 1, planActionId: 'choice', launchAccepted: true, items: [] }] } } })
    expect(await useAgent.getState().resolvePlanAction('chat-test', 'choice', 'implement-fresh')).toBe(true)
    expect(api.agentSend).toHaveBeenLastCalledWith(expect.objectContaining({ chatId: 'chat-test', sessionId: null, sessionAction: 'new' }))
    expect(api.agentSend).not.toHaveBeenCalledWith(expect.objectContaining({ chatId: 'destination' }))
  })

  it('replaces unavailable streaming cost when the final priced snapshot arrives', async () => {
    await useAgent.getState().sendMessage('chat-test', { text: 'work', mentions: [] })
    const current = useAgent.getState().chats['chat-test']
    const usage = { inputTokens: 10, cachedInputTokens: 0, cacheWriteInputTokens: 0, outputTokens: 1,
      reasoningOutputTokens: 0, totalTokens: 11, costUsd: null }
    useAgent.getState().applyEvent({ chatId: current.id, runId: current.activeRunId!, sequence: 1, event: { kind: 'usage', usage } })
    expect(useAgent.getState().chats['chat-test'].sessionUsage?.costUsd).toBeNull()
    useAgent.getState().applyEvent({ chatId: current.id, runId: current.activeRunId!, sequence: 2,
      event: { kind: 'usage', usage: { ...usage, costUsd: 0.02 } } })
    expect(useAgent.getState().chats['chat-test'].sessionUsage?.costUsd).toBe(0.02)
  })

  it('serializes explicit nulls so Rust merge persistence clears reset session statistics', async () => {
    useAgent.getState().restartSession('chat-test')
    await vi.advanceTimersByTimeAsync(700)
    expect(api.agentChatApply).toHaveBeenCalledWith('chat-test', expect.objectContaining({
      header: expect.objectContaining({ sessionId: null, sessionUsage: null, currentContext: null, compactSummary: null }),
    }))
  })

  it('keeps a restored pending question when its read-only answer cannot launch', async () => {
    settings.agentDefaultPermissionMode = 'full-access'
    useAgent.setState({ chats: { 'chat-test': { ...chat(), permissionMode: 'full-access' } } })
    await startPlanning()
    const current = useAgent.getState().chats['chat-test']
    useAgent.getState().applyEvent({ chatId: current.id, runId: current.activeRunId!, sequence: 1,
      event: { kind: 'question', itemId: 'q', header: 'Scope', question: 'Which?', multiSelect: false,
        options: [{ label: 'A', description: 'A' }, { label: 'B', description: 'B' }] } })
    finishTurn()
    vi.mocked(api.agentSend).mockRejectedValueOnce(new Error('offline'))
    expect(await useAgent.getState().answerQuestion('chat-test', 'q', 'A')).toBe(false)
    expect(useAgent.getState().chats['chat-test'].messages.flatMap(message => message.items ?? []).find(item => item.id === 'q')?.answer).toBeUndefined()
    expect(api.agentSend).toHaveBeenLastCalledWith(expect.objectContaining({ readOnly: true, permissionMode: 'read-only' }))
    expect(useAgent.getState().chats['chat-test'].permissionMode).toBe('full-access')
    expect(settings.agentDefaultPermissionMode).toBe('full-access')
    expect(patchSettings).not.toHaveBeenCalled()
    expect(await useAgent.getState().answerQuestion('chat-test', 'q', 'A')).toBe(true)
    expect(api.agentSend).toHaveBeenCalledTimes(3)
    expect(api.agentSend).toHaveBeenLastCalledWith(expect.objectContaining({ readOnly: true, permissionMode: 'read-only' }))
  })
})

describe('question answer transactions', () => {
  beforeEach(() => {
    const source: AgentChat = { ...chat(), permissionMode: 'full-access', planning: true, messages: [
      { id: 'source', role: 'assistant', at: 1, readOnly: true, planning: true, items: [
        { id: 'question', type: 'question', text: '', header: 'Scope', question: 'Which scope?',
          options: [{ label: 'A', description: 'First' }, { label: 'B', description: 'Second' }] },
      ] },
    ] }
    useAgent.setState({ chats: { 'chat-test': source }, pages: { 'chat-test': { ...page(),
      header: source, messages: source.messages, hasPendingQuestion: true, pendingMessageId: 'source' } } })
  })

  it('waits for the launch result, claims the answer immediately, and rejects duplicates', async () => {
    let finish!: () => void
    vi.mocked(api.agentSend).mockReturnValueOnce(new Promise<void>(resolve => { finish = resolve }))
    let settled = false
    const submission = useAgent.getState().answerQuestion('chat-test', 'question', ' A ').then(result => { settled = true; return result })
    expect(findPendingQuestion(useAgent.getState().chats['chat-test'].messages)).toBeNull()
    expect(useAgent.getState().chats['chat-test'].messages[0].items![0].answer).toBe('A')
    expect(useAgent.getState().pages['chat-test'].hasPendingQuestion).toBe(false)
    expect(await useAgent.getState().answerQuestion('chat-test', 'question', 'B')).toBe(false)
    await vi.advanceTimersByTimeAsync(0)
    expect(settled).toBe(false)
    expect(api.agentSend).toHaveBeenCalledTimes(1)
    finish()
    expect(await submission).toBe(true)
    expect(api.agentSend).toHaveBeenLastCalledWith(expect.objectContaining({ readOnly: true, permissionMode: 'read-only' }))
  })

  it('restores just the failed answer and pending page gates, preserves newer edits, and retries once', async () => {
    let fail!: (error: Error) => void
    vi.mocked(api.agentSend).mockReturnValueOnce(new Promise<void>((_, reject) => { fail = reject }))
    useAgent.setState({ queues: { 'chat-test': [{ id: 'queued', text: 'Later work', mentions: [] }] } })
    const submission = useAgent.getState().answerQuestion('chat-test', 'question', 'A')
    await vi.advanceTimersByTimeAsync(0)
    const current = useAgent.getState().chats['chat-test']
    useAgent.setState({ chats: { 'chat-test': { ...current, messages: current.messages.map(message => message.id === 'source' ? {
      ...message, durationMs: 77, items: [
        ...message.items!.map(item => ({ ...item, header: 'Updated scope', complete: true })),
        { id: 'new-notice', type: 'notice' as const, text: 'Newer detail' },
      ],
    } : message) } } })
    fail(new Error('offline'))
    expect(await submission).toBe(false)
    const restored = useAgent.getState().chats['chat-test']
    expect(restored.status).toBe('error')
    expect(restored.error).toBe('offline')
    expect(restored.messages[0].durationMs).toBe(77)
    expect(restored.messages[0].items).toEqual([
      expect.objectContaining({ id: 'question', header: 'Updated scope', complete: true, answer: undefined }),
      { id: 'new-notice', type: 'notice', text: 'Newer detail' },
    ])
    expect(findPendingQuestion(restored.messages)?.item.id).toBe('question')
    expect(useAgent.getState().pages['chat-test']).toMatchObject({ hasPendingQuestion: true, pendingMessageId: 'source' })
    await useAgent.getState().sendMessage('chat-test', { text: 'Cannot bypass the question', mentions: [] })
    expect(api.agentSend).toHaveBeenCalledTimes(1)
    expect(useAgent.getState().queues['chat-test']?.map(item => item.id)).toEqual(['queued'])
    expect(await useAgent.getState().answerQuestion('chat-test', 'question', 'B')).toBe(true)
    expect(api.agentSend).toHaveBeenCalledTimes(2)
    expect(api.agentSend).toHaveBeenLastCalledWith(expect.objectContaining({ readOnly: true, permissionMode: 'read-only' }))
  })

  it('restores the question when launch setup throws before starting a run', async () => {
    settings.flush.mockImplementationOnce(() => { throw new Error('settings unavailable') })
    expect(await useAgent.getState().answerQuestion('chat-test', 'question', 'A')).toBe(false)
    expect(findPendingQuestion(useAgent.getState().chats['chat-test'].messages)?.item.id).toBe('question')
    expect(useAgent.getState().chats['chat-test']).toMatchObject({ status: 'idle', error: 'settings unavailable' })
    expect(useAgent.getState().pages['chat-test']).toMatchObject({ hasPendingQuestion: true, pendingMessageId: 'source' })
    expect(api.agentSend).not.toHaveBeenCalled()
    expect(await useAgent.getState().answerQuestion('chat-test', 'question', 'A')).toBe(true)
  })

  it('rolls back when navigating to recent history leaves the launch blocked', async () => {
    useAgent.setState({ pages: { 'chat-test': { ...useAgent.getState().pages['chat-test'], hasLater: true } } })
    vi.mocked(api.agentChatApply).mockRejectedValueOnce(new Error('save unavailable'))
    expect(await useAgent.getState().answerQuestion('chat-test', 'question', 'A')).toBe(false)
    expect(findPendingQuestion(useAgent.getState().chats['chat-test'].messages)?.item.id).toBe('question')
    expect(useAgent.getState().pages['chat-test']).toMatchObject({ hasPendingQuestion: true, pendingMessageId: 'source' })
    expect(api.agentSend).not.toHaveBeenCalled()
  })

  it('persists the restored source question after it leaves the loaded history window', async () => {
    const source = useAgent.getState().chats['chat-test'].messages[0]
    let fail!: (error: Error) => void
    vi.mocked(api.agentSend).mockReturnValueOnce(new Promise<void>((_, reject) => { fail = reject }))
    const submission = useAgent.getState().answerQuestion('chat-test', 'question', 'A')
    await vi.advanceTimersByTimeAsync(0)
    const current = useAgent.getState().chats['chat-test']
    useAgent.setState({ chats: { 'chat-test': { ...current, messages: current.messages.filter(message => message.id !== 'source') } } })
    fail(new Error('offline'))
    expect(await submission).toBe(false)
    expect(api.agentChatApply).toHaveBeenLastCalledWith('chat-test', expect.objectContaining({ upserts: [source] }))
    expect(useAgent.getState().chats['chat-test'].messages.some(message => message.id === 'source')).toBe(false)
    expect(useAgent.getState().pages['chat-test']).toMatchObject({ hasPendingQuestion: true, pendingMessageId: 'source' })
    await useAgent.getState().sendMessage('chat-test', { text: 'Cannot bypass unloaded question', mentions: [] })
    expect(api.agentSend).toHaveBeenCalledTimes(1)
  })

  it.each(['running', 'disabled', 'paging', 'blank', 'wrong-question'] as const)('rejects a %s answer without claiming it', async gate => {
    if (gate === 'running') useAgent.setState({ chats: { 'chat-test': { ...useAgent.getState().chats['chat-test'], status: 'running', activeRunId: 'existing-run' } } })
    if (gate === 'disabled') settings.agentEnabled = false
    if (gate === 'paging') useAgent.setState({ pageLoading: { 'chat-test': true } })
    expect(await useAgent.getState().answerQuestion('chat-test', gate === 'wrong-question' ? 'other' : 'question', gate === 'blank' ? ' ' : 'A')).toBe(false)
    expect(findPendingQuestion(useAgent.getState().chats['chat-test'].messages)?.item.answer).toBeUndefined()
    expect(useAgent.getState().pages['chat-test'].hasPendingQuestion).toBe(true)
    expect(api.agentSend).not.toHaveBeenCalled()
  })
})

it('handles status locally during streaming without diverting subsequent output to a notice', async () => {
  await useAgent.getState().sendMessage('chat-test', { text: 'work', mentions: [] })
  const assistantId = useAgent.getState().chats['chat-test'].messages.at(-1)!.id
  await useAgent.getState().sendMessage('chat-test', { text: '/status', mentions: [] })
  streamPlan('Still writing')
  expect(useAgent.getState().chats['chat-test'].messages.at(-1)).toMatchObject({ id: assistantId,
    items: [{ id: 'plan-text', type: 'text', text: 'Still writing' }] })
  expect(api.agentSend).toHaveBeenCalledTimes(1)
})

it('rejects a fork that reports the parent session instead of silently resuming it', () => {
  useAgent.setState({ chats: { 'chat-test': { ...chat(), sessionAction: 'fork', status: 'running', activeRunId: 'fork-run' } } })
  useAgent.getState().applyEvent({ chatId: 'chat-test', runId: 'fork-run', sequence: 1,
    event: { kind: 'session', sessionId: 'session-1' } })
  expect(useAgent.getState().chats['chat-test']).toMatchObject({ status: 'error', sessionAction: 'fork', sessionId: 'session-1' })
  expect(api.agentCancel).toHaveBeenCalledWith('chat-test')
})

it('persists the action result even when starting from a plan on an older page', async () => {
  await startPlanning(); streamPlan(); finishTurn()
  const source = pendingPlan()!.message
  const id = pendingPlan()!.item.id
  useAgent.setState({ pages: { 'chat-test': { ...page(), hasLater: true, hasUnhandledPlanAction: true, pendingMessageId: source.id } } })
  vi.mocked(api.agentChatOpen).mockImplementation(async () => ({ ...page(), header: useAgent.getState().chats['chat-test'],
    messages: [{ id: 'recent', role: 'user', at: 20, text: 'recent history' }], hasEarlier: true }))
  expect(await useAgent.getState().resolvePlanAction('chat-test', id, 'implement-current')).toBe(true)
  expect(useAgent.getState().chats['chat-test'].messages.some(message => message.id === source.id)).toBe(false)
  expect(vi.mocked(api.agentChatApply).mock.calls.some(([, patch]) => patch.upserts.some(message => message.id === source.id &&
    (message.items as Array<{ id: string; actionState: string }>).some(item => item.id === id && item.actionState === 'completed')))).toBe(true)
})

it('restores a dequeued prompt after a failed provider resume without consuming later entries', async () => {
  useAgent.setState({ queues: { 'chat-test': [{ id: 'first', text: 'queued first', mentions: [] }] } })
  vi.mocked(api.agentSend).mockRejectedValueOnce(new Error('resume unavailable'))
  await useAgent.getState().sendMessage('chat-test', { text: 'queued second', mentions: [] })
  await vi.advanceTimersByTimeAsync(0)
  expect(useAgent.getState().queues['chat-test'].map(item => item.text)).toEqual(['queued first', 'queued second'])
  expect(useAgent.getState().chats['chat-test'].sessionId).toBe('session-1')
})

describe('interrupted task continuation', () => {
  const id = 'chat-test'
  const interrupted = () => {
    const source = { ...chat(), status: 'cancelled' as const, sessionId: null,
      messages: [
        { id: 'original', at: 1, role: 'user' as const, text: 'Review the layout' },
        { id: 'partial', at: 2, role: 'assistant' as const, readOnly: true, items: [] },
      ] }
    useAgent.setState({
      chats: { [id]: source }, pages: { [id]: { ...page(), header: { ...source, status: 'running' } } },
      chatDrafts: { [id]: { text: 'Keep me', mentions: [] } },
      queues: { [id]: [{ id: 'later', text: 'Later', mentions: [] }] }, pausedQueues: { [id]: true },
    })
    return source
  }

  it('requires consent, preserves read-only access and never drains restored work', async () => {
    interrupted()
    const previous = useAgent.getState()
    ui.confirm.mockResolvedValueOnce(false).mockResolvedValueOnce(true)
    expect(await previous.continueInterrupted(id, 'partial')).toBe(false)
    expect(api.agentSend).not.toHaveBeenCalled()
    expect(await previous.continueInterrupted(id, 'partial')).toBe(true)
    expect(api.agentSend).toHaveBeenCalledWith(expect.objectContaining({
      readOnly: true, permissionMode: 'read-only', context: expect.stringContaining('Review the layout'),
      prompt: expect.stringContaining('agent.recovery.prompt'),
    }))
    finishTurn()
    await vi.advanceTimersByTimeAsync(0)
    expect(api.agentSend).toHaveBeenCalledOnce()
    expect(useAgent.getState().chatDrafts[id]).toBe(previous.chatDrafts[id])
    expect(useAgent.getState().queues[id]).toBe(previous.queues[id])
    expect(useAgent.getState().pausedQueues[id]).toBe(true)
  })

  it('rechecks ownership after confirmation and rejects stopped, historical and gated turns', async () => {
    const source = interrupted()
    const run = () => useAgent.getState().continueInterrupted(id, 'partial')
    ui.confirm.mockImplementationOnce(async () => {
      useAgent.setState({ chats: { [id]: { ...source, model: 'changed' } } })
      return true
    })
    expect(await run()).toBe(false)
    for (const patch of [{ hasLater: true }, { hasPendingQuestion: true }, { hasUnhandledPlanAction: true },
      { header: { ...source, status: 'cancelled' } }]) {
      useAgent.setState({ pages: { [id]: { ...page(), header: { ...source, status: 'running' }, ...patch } } })
      expect(await run()).toBe(false)
    }
    expect(ui.confirm).toHaveBeenCalledOnce()
    expect(api.agentSend).not.toHaveBeenCalled()
  })
})

describe('queue controls', () => {
  const id = 'chat-test'
  const first = { id: 'first', text: 'First', mentions: [] }
  const second = { id: 'second', text: 'Second', mentions: [], attachments: [contextAttachment()] }
  const reset = { id: 'reset', text: '/new', mentions: [], action: 'reset-chat' as const }
  const last = { id: 'last', text: 'Last', mentions: [] }

  it('finishes active work and holds even new messages until the user resumes the reordered queue', async () => {
    const agent = useAgent.getState()
    contextTabs.tabs = [{ id: 'chat:chat-test', kind: 'chat', root: '/tmp/project' }]
    await agent.sendMessage(id, { text: 'Current', mentions: [] })
    useAgent.setState({ queues: { [id]: [first, second] } })
    expect(agent.setQueuePaused(id, first.id, true)).toBe(true)
    expect(agent.moveQueued(id, second.id, -1)).toBe(true)
    expect(agent.setQueuePaused(id, first.id, false)).toBe(false)
    finishTurn()
    await agent.sendMessage(id, { text: 'New', mentions: [] })
    await vi.advanceTimersByTimeAsync(0)
    expect(api.agentCancel).not.toHaveBeenCalled()
    expect(api.agentSend).toHaveBeenCalledTimes(1)
    expect(useAgent.getState().queues[id].map(item => item.text)).toEqual(['Second', 'First', 'New'])
    expect(useAgent.getState().queues[id][0]).toBe(second)
    expect(agent.setQueuePaused(id, second.id, false)).toBe(true)
    expect(useAgent.getState().pausedQueues[id]).toBeUndefined()
    // Resuming persists the new head before launching it, so the send lands after the write queue settles.
    await vi.advanceTimersByTimeAsync(0)
    expect(api.agentSend).toHaveBeenLastCalledWith(expect.objectContaining({
      prompt: expect.stringContaining('Second'), menuBarTask: expect.objectContaining({ id: 'second' }),
      attachments: second.attachments,
    }))
    await vi.advanceTimersByTimeAsync(0)
    finishTurn()
    await vi.advanceTimersByTimeAsync(0)
    expect(api.agentSend).toHaveBeenLastCalledWith(expect.objectContaining({ prompt: expect.stringContaining('First') }))
    expect(useAgent.getState().queues[id].map(item => item.text)).toEqual(['New'])
  })

  it('resumes a stopped queue without adding a message and leaves a newer draft quote alone', async () => {
    const draft: AgentDraft = { text: 'Draft', mentions: [], quote: { author: 'assistant', messageId: 'a1', text: 'Keep' } }
    const queued = { ...first, quote: { author: 'assistant' as const, messageId: 'gone', text: 'Gone' } }
    useAgent.setState({ chats: { [id]: { ...chat(), status: 'cancelled' } },
      queues: { [id]: [queued, second] }, chatDrafts: { [id]: draft } })
    expect(useAgent.getState().setQueuePaused(id, first.id, false)).toBe(true)
    await vi.advanceTimersByTimeAsync(0)
    expect(api.agentSend).toHaveBeenCalledWith(expect.objectContaining({ quote: null, prompt: expect.stringContaining('First') }))
    expect(useAgent.getState().chatDrafts[id]).toBe(draft)
    expect(useAgent.getState().queues[id]).toEqual([second])
  })

  it('cannot cross a reset or restart via ordering or interjection', async () => {
    const agent = useAgent.getState()
    for (const action of ['reset-chat', 'restart-session'] as const) {
      const queue = [first, { ...reset, action }, second, last]
      useAgent.setState({ queues: { [id]: queue } })
      expect(agent.moveQueued(id, 'first', 1)).toBe(false)
      expect(agent.moveQueued(id, 'reset', -1)).toBe(false)
      expect(agent.moveQueued(id, 'second', -1)).toBe(false)
      expect(agent.moveQueued(id, 'first', -1)).toBe(false)
      expect(agent.moveQueued(id, 'missing', 1)).toBe(false)
      expect(await agent.interjectQueued(id, 'last')).toBe(false)
      expect(useAgent.getState().queues[id]).toBe(queue)
      expect(agent.moveQueued(id, 'second', 1)).toBe(true)
      expect(useAgent.getState().queues[id]).toEqual([first, queue[1], last, second])
    }
    expect(api.agentCancel).not.toHaveBeenCalled()
    expect(api.agentSend).not.toHaveBeenCalled()
  })

  it('preserves drafts written while a queued reset waits and releases its pause on resume', async () => {
    const agent = useAgent.getState()
    const draft = { text: 'Newer edits', mentions: [], attachments: [contextAttachment()] }
    useAgent.setState({ queues: { [id]: [reset, first] } })
    agent.setQueuePaused(id, reset.id, true)
    await agent.sendMessage(id, { text: 'Later', mentions: [] })
    useAgent.setState({ chatDrafts: { [id]: draft } })
    expect(api.agentChatReset).not.toHaveBeenCalled()
    agent.setQueuePaused(id, reset.id, false)
    await vi.advanceTimersByTimeAsync(0)
    expect(api.agentChatReset).toHaveBeenCalledOnce()
    expect(api.agentSend).toHaveBeenCalledOnce()
    expect(useAgent.getState().chatDrafts[id]).toBe(draft)
    expect(useAgent.getState().queues[id][0].text).toBe('Later')
  })

  it('sends a single chosen item while automatic dispatch stays paused, including after a failed launch', async () => {
    const agent = useAgent.getState()
    useAgent.setState({ queues: { [id]: [first, second] } })
    agent.setQueuePaused(id, 'first', true)
    expect(await agent.interjectQueued(id, 'second')).toBe(true)
    finishTurn()
    await vi.advanceTimersByTimeAsync(0)
    expect(api.agentSend).toHaveBeenCalledOnce()
    expect(useAgent.getState().queues[id]).toEqual([first])
    vi.mocked(api.agentSend).mockRejectedValueOnce(new Error('offline'))
    expect(await agent.interjectQueued(id, 'first')).toBe(false)
    expect(useAgent.getState().queues[id]).toEqual([first])
    expect(useAgent.getState().pausedQueues[id]).toBe(true)
    agent.removeQueued(id, first.id)
    expect(useAgent.getState().pausedQueues[id]).toBeUndefined()
  })

  it('keeps the pause on pending decisions and restores the head on a thrown launch error', async () => {
    const agent = useAgent.getState()
    useAgent.setState({ queues: { [id]: [first, second] }, pages: { [id]: { ...page(), hasPendingQuestion: true } } })
    agent.setQueuePaused(id, first.id, true)
    expect(agent.setQueuePaused(id, first.id, false)).toBe(false)
    expect(useAgent.getState().pausedQueues[id]).toBe(true)
    useAgent.setState({ pages: {} })
    settings.flush.mockImplementationOnce(() => { throw new Error('settings unavailable') })
    expect(agent.setQueuePaused(id, first.id, false)).toBe(true)
    await vi.advanceTimersByTimeAsync(0)
    expect(useAgent.getState().queues[id]).toEqual([first, second])
    expect(api.agentSend).not.toHaveBeenCalled()
  })

  it('honors a pause entered while fetching the latest page and retains the visible head', async () => {
    const agent = useAgent.getState()
    useAgent.setState({ queues: { [id]: [first, second] }, pages: { [id]: { ...page(), hasLater: true } } })
    vi.mocked(api.agentChatOpen).mockResolvedValueOnce(page())
    expect(agent.setQueuePaused(id, first.id, false)).toBe(true)
    expect(useAgent.getState().pageLoading[id]).toBe(true)
    expect(agent.setQueuePaused(id, first.id, true)).toBe(true)
    await vi.advanceTimersByTimeAsync(0)
    expect(useAgent.getState().pages[id].hasLater).toBe(false)
    expect(useAgent.getState().queues[id]).toEqual([first, second])
    expect(api.agentSend).not.toHaveBeenCalled()
  })

  it('rejects oversized draft merges and keeps the queue and original draft intact', () => {
    const draft = { text: 'Draft', mentions: [], attachments: Array.from({ length: 8 }, (_, n) => contextAttachment('draft-' + n)) }
    useAgent.setState({ queues: { [id]: [second] }, chatDrafts: { [id]: draft } })
    expect(useAgent.getState().editQueued(id, second.id)).toBe(false)
    expect(useAgent.getState().queues[id]).toEqual([second])
    expect(useAgent.getState().chatDrafts[id]).toBe(draft)
    expect(ui.toast).toHaveBeenCalledWith('agent.context.limit', 'error')
  })

  it('clears a pause only with its own queue and blocks mutations while interjecting', () => {
    const agent = useAgent.getState()
    useAgent.setState({ chats: { [id]: chat(), other: { ...chat(), id: 'other' } },
      queues: { [id]: [first, last], other: [second] } })
    agent.setQueuePaused(id, 'first', true)
    agent.setQueuePaused('other', 'second', true)
    useAgent.setState({ interjecting: { [id]: 'first' } })
    expect(agent.moveQueued(id, 'last', -1)).toBe(false)
    expect(agent.setQueuePaused(id, 'first', false)).toBe(false)
    agent.removeQueued(id, 'last')
    expect(useAgent.getState().queues[id]).toEqual([first, last])
    expect(agent.editQueued('other', 'second')).toBe(true)
    expect(useAgent.getState().pausedQueues).toEqual({ [id]: true })
    agent.forgetChat(id)
    expect(useAgent.getState().pausedQueues).toEqual({})
  })
})

describe('queued message interjection', () => {
  const first = { id: 'first', text: 'First queued', mentions: [] }
  const selected = { id: 'selected', text: '  Selected work\nKeep whitespace  ',
    mentions: [{ rel: 'src/a.ts', isDir: false }],
    attachments: [contextAttachment()],
    skills: [{ name: 'audit', path: 'skills/audit', source: 'project' as const }], command: 'plan' as const }
  const last = { id: 'last', text: 'Last queued', mentions: [] }
  const queue = () => useAgent.setState({ queues: { 'chat-test': [first, selected, last] } })

  it('moves a queued message back into the composer and appends it to the current draft', () => {
    const editable = { id: 'editable', text: 'Edit me', mentions: [{ rel: 'src/queued.ts', isDir: false }],
      attachments: [contextAttachment('queued')], skills: [{ name: 'audit', path: 'skills/audit', source: 'project' as const }],
      command: 'plan' as const }
    useAgent.setState({
      queues: { 'chat-test': [first, editable, last] },
      chatDrafts: { 'chat-test': {
        text: 'Current draft',
        mentions: [{ rel: 'src/current.ts', isDir: false }, { rel: 'src/queued.ts', isDir: false }],
        attachments: [contextAttachment('current'), contextAttachment('queued')],
        skills: [{ name: 'review', path: 'skills/review', source: 'project' as const },
          { name: 'audit', path: 'skills/audit', source: 'project' as const }],
        command: 'review',
      } },
    })
    expect(useAgent.getState().editQueued('chat-test', editable.id)).toBe(true)
    expect(useAgent.getState().queues['chat-test']).toEqual([first, last])
    expect(useAgent.getState().chatDrafts['chat-test']).toEqual({
      text: 'Current draft\n\nEdit me',
      mentions: [{ rel: 'src/current.ts', isDir: false }, { rel: 'src/queued.ts', isDir: false }],
      attachments: [contextAttachment('current'), contextAttachment('queued')],
      skills: [{ name: 'review', path: 'skills/review', source: 'project' },
        { name: 'audit', path: 'skills/audit', source: 'project' }],
      command: 'review',
    })
    expect(useAgent.getState().focusRequests['chat-test']).toBe(1)
  })

  it('restores the complete queued draft when the composer has no meaningful text', () => {
    useAgent.setState({ queues: { 'chat-test': [selected] } })
    expect(useAgent.getState().editQueued('chat-test', selected.id)).toBe(true)
    expect(useAgent.getState().chatDrafts['chat-test']).toEqual({
      text: selected.text, mentions: selected.mentions, attachments: selected.attachments,
      skills: selected.skills, command: selected.command,
    })
    useAgent.setState({ queues: { 'chat-test': [selected] }, chatDrafts: { 'chat-test': { text: '   ', mentions: [] } } })
    expect(useAgent.getState().editQueued('chat-test', selected.id)).toBe(true)
    expect(useAgent.getState().chatDrafts['chat-test'].text).toBe(selected.text)
  })

  it('does not move a queued message while it is interjecting or deleting', () => {
    queue()
    useAgent.setState({ interjecting: { 'chat-test': selected.id } })
    expect(useAgent.getState().editQueued('chat-test', selected.id)).toBe(false)
    expect(useAgent.getState().queues['chat-test']).toEqual([first, selected, last])
    useAgent.setState({ interjecting: {}, deletingChats: { 'chat-test': true } })
    expect(useAgent.getState().editQueued('chat-test', selected.id)).toBe(false)
  })

  it.each([true, false])('waits for Done and prioritizes the selection when the old turn succeeds=%s', async ok => {
    await useAgent.getState().sendMessage('chat-test', { text: 'Original work', mentions: [] })
    queue()
    const newDraft = { text: 'Still typing', mentions: [] }
    useAgent.setState({ chatDrafts: { 'chat-test': newDraft } })
    const pending = useAgent.getState().interjectQueued('chat-test', selected.id)
    await vi.advanceTimersByTimeAsync(0)
    expect(api.agentCancel).toHaveBeenCalledWith('chat-test')
    expect(api.agentSend).toHaveBeenCalledTimes(1)
    expect(useAgent.getState().interjecting['chat-test']).toBe(selected.id)
    expect(await useAgent.getState().interjectQueued('chat-test', first.id)).toBe(false)
    useAgent.getState().removeQueued('chat-test', selected.id)
    expect(useAgent.getState().queues['chat-test']).toEqual([first, selected, last])
    finishTurn(ok, !ok)
    expect(await pending).toBe(true)
    expect(api.agentSend).toHaveBeenCalledTimes(2)
    expect(api.agentSend).toHaveBeenLastCalledWith(expect.objectContaining({ mentions: selected.mentions, attachments: selected.attachments, readOnly: true }))
    expect(useAgent.getState().chats['chat-test'].messages.at(-2)).toMatchObject({ role: 'user',
      text: selected.text, mentions: selected.mentions, attachments: selected.attachments, command: selected.command, skills: selected.skills })
    expect(useAgent.getState().queues['chat-test']).toEqual([first, last])
    expect(useAgent.getState().chatDrafts['chat-test']).toBe(newDraft)
    expect(useAgent.getState().interjecting['chat-test']).toBeUndefined()
  })

  it('starts an idle selection immediately and resumes the remaining FIFO queue after success', async () => {
    queue()
    expect(await useAgent.getState().interjectQueued('chat-test', last.id)).toBe(true)
    expect(api.agentCancel).not.toHaveBeenCalled()
    expect(api.agentSend).toHaveBeenCalledTimes(1)
    expect(useAgent.getState().queues['chat-test']).toEqual([first, selected])
    finishTurn()
    await vi.advanceTimersByTimeAsync(0)
    expect(api.agentSend).toHaveBeenCalledTimes(2)
    expect(useAgent.getState().chats['chat-test'].messages.at(-2)?.text).toBe(first.text)
  })

  it('retains all messages and reports a cancellation error', async () => {
    await useAgent.getState().sendMessage('chat-test', { text: 'Original work', mentions: [] })
    queue()
    vi.mocked(api.agentCancel).mockRejectedValueOnce(new Error('Cannot stop the turn'))
    expect(await useAgent.getState().interjectQueued('chat-test', selected.id)).toBe(false)
    expect(useAgent.getState().queues['chat-test']).toEqual([first, selected, last])
    expect(useAgent.getState().chats['chat-test'].error).toBe('Cannot stop the turn')
    expect(useAgent.getState().interjecting['chat-test']).toBeUndefined()
    expect(api.agentSend).toHaveBeenCalledTimes(1)
  })

  it('restores a failed launch in its original queue position and keeps the composer draft', async () => {
    queue()
    const draft = { text: 'New draft', mentions: [] }
    useAgent.setState({ chatDrafts: { 'chat-test': draft } })
    vi.mocked(api.agentSend).mockRejectedValueOnce(new Error('Provider unavailable'))
    expect(await useAgent.getState().interjectQueued('chat-test', selected.id)).toBe(false)
    expect(useAgent.getState().queues['chat-test']).toEqual([first, selected, last])
    expect(useAgent.getState().chatDrafts['chat-test']).toBe(draft)
    expect(useAgent.getState().chats['chat-test'].error).toBe('Provider unavailable')
    expect(useAgent.getState().interjecting['chat-test']).toBeUndefined()
  })

  it.each(['question', 'plan', 'disabled', 'paging', 'missing'] as const)('respects the %s gate', async gate => {
    queue()
    if (gate === 'question') useAgent.setState({ pages: { 'chat-test': { ...page(), hasPendingQuestion: true } } })
    if (gate === 'plan') useAgent.setState({ pages: { 'chat-test': { ...page(), hasUnhandledPlanAction: true } } })
    if (gate === 'disabled') settings.agentEnabled = false
    if (gate === 'paging') useAgent.setState({ pageLoading: { 'chat-test': true } })
    expect(await useAgent.getState().interjectQueued('chat-test', gate === 'missing' ? 'missing' : selected.id)).toBe(false)
    expect(api.agentSend).not.toHaveBeenCalled()
    expect(api.agentCancel).not.toHaveBeenCalled()
    expect(useAgent.getState().queues['chat-test']).toEqual([first, selected, last])
  })

  it('rechecks question gates that arrive while cancellation is pending', async () => {
    await useAgent.getState().sendMessage('chat-test', { text: 'Original work', mentions: [] })
    queue()
    const pending = useAgent.getState().interjectQueued('chat-test', selected.id)
    await vi.advanceTimersByTimeAsync(0)
    useAgent.setState({ pages: { 'chat-test': { ...page(), hasPendingQuestion: true } } })
    finishTurn(false, true)
    expect(await pending).toBe(false)
    expect(api.agentSend).toHaveBeenCalledTimes(1)
    expect(useAgent.getState().queues['chat-test']).toEqual([first, selected, last])
  })

  it('loads the latest history page before sending an idle selection', async () => {
    queue()
    useAgent.setState({ pages: { 'chat-test': { ...page(), hasLater: true } } })
    expect(await useAgent.getState().interjectQueued('chat-test', selected.id)).toBe(true)
    expect(api.agentChatOpen).toHaveBeenCalledWith('chat-test', 80)
    expect(useAgent.getState().pages['chat-test'].hasLater).toBe(false)
  })

  it('waits for the original launch before cancelling and accepts Done before the cancel response', async () => {
    let launch!: () => void
    vi.mocked(api.agentSend).mockReturnValueOnce(new Promise<void>(resolve => { launch = resolve }))
    const original = useAgent.getState().sendMessage('chat-test', { text: 'Original work', mentions: [] })
    await vi.advanceTimersByTimeAsync(0)
    queue()
    const pending = useAgent.getState().interjectQueued('chat-test', last.id)
    await vi.advanceTimersByTimeAsync(0)
    expect(api.agentCancel).not.toHaveBeenCalled()
    vi.mocked(api.agentCancel).mockImplementationOnce(async () => { finishTurn(false, true) })
    launch()
    await original
    expect(await pending).toBe(true)
    expect(api.agentSend).toHaveBeenCalledTimes(2)
  })

  it('releases the pending interjection when its chat closes', async () => {
    await useAgent.getState().sendMessage('chat-test', { text: 'Original work', mentions: [] })
    queue()
    const pending = useAgent.getState().interjectQueued('chat-test', selected.id)
    await vi.advanceTimersByTimeAsync(0)
    useAgent.getState().forgetChat('chat-test')
    expect(await pending).toBe(false)
    expect(useAgent.getState().interjecting['chat-test']).toBeUndefined()
    expect(api.agentSend).toHaveBeenCalledTimes(1)
  })
})

describe('streaming permissions and completion records', () => {
  it('persists full access explicitly while planning sends a read-only override', async () => {
    useAgent.getState().setPermissionMode('chat-test', 'full-access')
    await useAgent.getState().sendMessage('chat-test', { text: 'run', mentions: [] })
    expect(api.agentSend).toHaveBeenLastCalledWith(expect.objectContaining({ permissionMode: 'full-access', readOnly: false }))
    const active = useAgent.getState().chats['chat-test']
    useAgent.getState().applyEvent({ chatId: active.id, runId: active.activeRunId!, sequence: 1,
      event: { kind: 'done', ok: true, cancelled: false, code: null, durationMs: 1200, completedAt: 9000 } })
    const completed = useAgent.getState().chats['chat-test'].messages.at(-1)!
    expect(completed).toMatchObject({ completion: 'completed', durationMs: 1200, completedAt: 9000 })
    await useAgent.getState().sendMessage('chat-test', { text: '/plan propose changes', mentions: [] })
    expect(api.agentSend).toHaveBeenLastCalledWith(expect.objectContaining({ permissionMode: 'read-only', readOnly: true }))
    expect(useAgent.getState().chats['chat-test'].permissionMode).toBe('full-access')
  })

  it('persists a permission decision before IPC and blocks duplicate clicks and stale runs', async () => {
    await useAgent.getState().sendMessage('chat-test', { text: 'run', mentions: [] })
    const active = useAgent.getState().chats['chat-test']
    useAgent.getState().applyEvent({ chatId: active.id, runId: active.activeRunId!, sequence: 1,
      event: { kind: 'permissionRequest', itemId: 'p', requestId: 'native-1', operation: 'Write', detail: '/outside', reason: 'Need access' } })
    const first = useAgent.getState().respondPermission(active.id, 'native-1', true)
    const second = useAgent.getState().respondPermission(active.id, 'native-1', true)
    await Promise.all([first, second])
    expect(api.agentPermissionRespond).toHaveBeenCalledTimes(1)
    expect(api.agentPermissionRespond).toHaveBeenCalledWith(active.id, active.activeRunId, 'native-1', true)
    expect(vi.mocked(api.agentChatApply).mock.calls.some(([, patch]) => patch.upserts.some(message =>
      Array.isArray(message.items) && message.items.some((item: { permissionState?: string }) => item.permissionState === 'submitting')))).toBe(true)
    useAgent.getState().applyEvent({ chatId: active.id, runId: active.activeRunId!, sequence: 2,
      event: { kind: 'done', ok: false, cancelled: true, code: null } })
    expect(useAgent.getState().chats[active.id].messages.at(-1)?.items?.find(item => item.id === 'p')?.permissionState).toBe('expired')
    await useAgent.getState().respondPermission(active.id, 'native-1', true)
    expect(api.agentPermissionRespond).toHaveBeenCalledTimes(1)
  })

  it('replaces final snapshots without appending them and keeps tool/text ordering', async () => {
    await useAgent.getState().sendMessage('chat-test', { text: 'run', mentions: [] })
    const active = useAgent.getState().chats['chat-test']
    const events = [
      { kind: 'textDelta', itemId: 'a', text: 'Before' },
      { kind: 'toolStart', itemId: 'cmd', title: 'pwd' },
      { kind: 'toolOutputDelta', itemId: 'cmd', text: '中文🙂' },
      { kind: 'toolEnd', itemId: 'cmd', ok: true, output: '中文🙂 complete' },
      { kind: 'textDelta', itemId: 'b', text: 'Aft' },
      { kind: 'itemComplete', itemId: 'b', text: 'After' },
    ] as const
    events.forEach((event, index) => useAgent.getState().applyEvent({ chatId: active.id, runId: active.activeRunId!, sequence: index + 1, event }))
    const items = useAgent.getState().chats[active.id].messages.at(-1)!.items!
    expect(items.map(item => item.id)).toEqual(['a', 'cmd', 'cmd-output-3', 'b'])
    expect(items[1].output).toBe('中文🙂 complete')
    expect(items[2].text).toBe('中文🙂 complete')
    expect(items[3].text).toBe('After')
  })

  it('hydrates old permissions conservatively and invalidates unfinished authorizations', async () => {
    vi.mocked(api.agentChatOpen).mockResolvedValueOnce({ ...page(), header: { ...chat(), permissionMode: 'workspace-write' },
      messages: [{ id: 'a', role: 'assistant', at: 1, items: [{ id: 'p', type: 'permission', text: '', permissionState: 'pending' }] }] })
    useAgent.setState({ chats: {} })
    await useAgent.getState().loadChat('chat-test')
    const restored = useAgent.getState().chats['chat-test']
    expect(restored.permissionMode).toBe('workspace-write')
    expect(restored.messages[0].items![0].permissionState).toBe('expired')
    expect(restored.messages[0].durationMs).toBeUndefined()
  })
})

it('keeps tool results after an intervening permission card and later text in event order', async () => {
  await useAgent.getState().sendMessage('chat-test', { text: 'run', mentions: [] })
  const active = useAgent.getState().chats['chat-test']
  const events = [
    { kind: 'toolStart', itemId: 'cmd', title: 'pwd' },
    { kind: 'permissionRequest', itemId: 'p', requestId: 'p', operation: 'command', detail: 'pwd', reason: '' },
    { kind: 'toolOutputDelta', itemId: 'cmd', text: 'first' },
    { kind: 'textDelta', itemId: 'comment', text: 'Meanwhile' },
    { kind: 'toolOutputDelta', itemId: 'cmd', text: ' second' },
    { kind: 'toolEnd', itemId: 'cmd', ok: true, output: 'first second' },
  ] as const
  events.forEach((event, i) => useAgent.getState().applyEvent({ chatId: active.id, runId: active.activeRunId!, sequence: i + 1, event }))
  const items = useAgent.getState().chats[active.id].messages.at(-1)!.items!
  expect(items.map(item => item.id)).toEqual(['cmd', 'p', 'cmd-output-3', 'comment', 'cmd-output-5'])
  expect(items.filter(item => item.type === 'tool-output').map(item => item.text).join('')).toBe('first second')
})

describe('new chat model refresh', () => {
  it('forces a catalog check and repairs a model that the CLI removed', async () => {
    Object.assign(settings, {
      agentDefaultProvider: 'codex',
      agentDefaultModel: 'old-model',
      agentDefaultEffort: 'high',
    })
    useAgent.setState({
      providers: [
        {
          id: 'codex',
          name: 'Codex',
          installed: true,
          supported: true,
          command: 'codex',
          version: '1',
          supportsFork: true,
        },
      ],
      chatDefaults: { provider: 'codex', model: 'old-model', effort: 'high' },
      catalogs: {
        codex: {
          provider: 'codex',
          models: [{ id: 'old-model', label: 'Old', efforts: ['low', 'high'], defaultEffort: '' }],
          efforts: ['low', 'high'],
          defaultModel: '',
        },
      },
    })
    vi.mocked(api.agentModels).mockResolvedValueOnce({
      provider: 'codex',
      models: [{ id: 'new-model', label: 'New', efforts: ['low', 'high'], defaultEffort: 'low' }],
      efforts: ['low', 'high'],
      defaultModel: 'new-model',
    })
    const id = useAgent.getState().newChat()
    expect(id).toBeTruthy()
    await vi.advanceTimersByTimeAsync(0)
    expect(api.agentModels).toHaveBeenCalledWith('codex', true)
    expect(useAgent.getState().chatDefaults).toMatchObject({
      provider: 'codex',
      model: 'new-model',
      effort: 'high',
    })
    expect(useAgent.getState().chats[id!].model).toBe('new-model')
    expect(settings).toMatchObject({ agentDefaultModel: 'new-model', agentDefaultEffort: 'high' })
  })
})

describe('stale Codex effort recovery', () => {
  it('repairs persisted defaults and idle chats against the refreshed model catalog', async () => {
    Object.assign(settings, {
      agentDefaultProvider: 'codex',
      agentDefaultModel: 'codex-standard',
      agentDefaultEffort: 'max',
    })
    useAgent.setState({
      chats: { 'chat-test': { ...chat(), model: 'codex-standard', effort: 'max' } },
      chatDefaults: { provider: 'codex', model: 'codex-standard', effort: 'max' },
    })
    vi.mocked(api.agentModels).mockResolvedValueOnce({
      provider: 'codex',
      models: [{ id: 'codex-standard', label: 'Standard', efforts: ['low', 'high'], defaultEffort: 'high' }],
      efforts: ['low', 'high', 'max'],
      defaultModel: '',
    })

    await useAgent.getState().loadCatalog('codex', true)

    expect(settings.agentDefaultEffort).toBe('high')
    expect(useAgent.getState().chatDefaults.effort).toBe('high')
    expect(useAgent.getState().chats['chat-test'].effort).toBe('high')
  })

  it('drops an unverified legacy effort before launching a Codex turn', async () => {
    useAgent.setState({
      chats: { 'chat-test': { ...chat(), root: '/tmp/legacy-effort', model: 'custom-model', effort: 'max' } },
      catalogs: {},
    })

    await useAgent.getState().sendMessage('chat-test', { text: 'hello', mentions: [] })

    expect(api.agentSend).toHaveBeenCalledWith(expect.objectContaining({ effort: null }))
    expect(useAgent.getState().chats['chat-test'].effort).toBe('')
  })
})

describe('context exhaustion recovery', () => {
  /** Start a turn so there is a live assistant message for the failure to land on. */
  async function startTurn(overrides: Partial<AgentChat> = {}) {
    useAgent.setState({ chats: { 'chat-test': { ...chat(), ...overrides } } })
    await useAgent.getState().sendMessage('chat-test', { text: 'hello', mentions: [] })
    return useAgent.getState().chats['chat-test']
  }

  it('records the overflow on the chat so the reply can offer recovery', async () => {
    vi.mocked(api.agentSend).mockResolvedValue(undefined)
    const running = await startTurn()
    useAgent.getState().applyEvent({ chatId: 'chat-test', runId: running.activeRunId!, sequence: 1,
      event: { kind: 'failure', error: { code: 'message', params: { message: 'contextWindowExceeded: prompt is too long' } } } })
    useAgent.getState().applyEvent({ chatId: 'chat-test', runId: running.activeRunId!, sequence: 2,
      event: { kind: 'done', ok: false, cancelled: false, code: null } })
    expect(useAgent.getState().chats['chat-test'].contextExhausted).toBe(true)
  })

  it('leaves transports and auth failures alone, so compacting is not offered for nothing', async () => {
    const running = await startTurn()
    useAgent.getState().applyEvent({ chatId: 'chat-test', runId: running.activeRunId!, sequence: 1,
      event: { kind: 'failure', error: { code: 'message', params: { message: '503 Service Unavailable: no available channel' } } } })
    useAgent.getState().applyEvent({ chatId: 'chat-test', runId: running.activeRunId!, sequence: 2,
      event: { kind: 'done', ok: false, cancelled: false, code: null } })
    expect(useAgent.getState().chats['chat-test'].contextExhausted).toBeUndefined()
  })

  it('clears the flag when the next turn starts, since that turn is the new attempt', async () => {
    vi.mocked(api.agentSend).mockResolvedValue(undefined)
    useAgent.setState({ chats: { 'chat-test': { ...chat(), contextExhausted: true, status: 'error' } } })
    await useAgent.getState().sendMessage('chat-test', { text: 'again', mentions: [] })
    expect(useAgent.getState().chats['chat-test'].contextExhausted).toBeUndefined()
  })

  it('starts a compact run as a fresh session instead of resuming the exhausted one', async () => {
    vi.mocked(api.agentSend).mockResolvedValue(undefined)
    // Compacting summarises the transcript, so the chat needs something to summarise — the default
    // fixture is one empty assistant turn, which yields no request at all.
    useAgent.setState({ chats: { 'chat-test': {
      ...chat(), contextExhausted: true, status: 'error',
      messages: [
        { id: 'u1', role: 'user', at: 1, text: 'fix the parser', mentions: [] },
        { id: 'a1', role: 'assistant', at: 2, items: [{ id: 't1', type: 'text', text: 'parser fixed' }] },
      ],
    } } })
    await useAgent.getState().sendMessage('chat-test', { text: '/compact', mentions: [] })
    const request = vi.mocked(api.agentSend).mock.calls.at(-1)![0]
    // Resuming is what made compaction fail exactly when the context was full
    expect(request.sessionAction).toBe('new')
    expect(request.sessionId).toBeNull()
    // The request is built from Tide's own transcript, so it never depends on that session at all
    expect(request.prompt).toContain('conversation below for a fresh context window')
    expect(request.prompt).toContain('fix the parser')
    expect(request.prompt).not.toContain('Previous conversation summary')
  })

  it('fits a full branch transcript and summary instructions in one compact request', async () => {
    vi.mocked(api.agentSend).mockResolvedValue(undefined)
    const limit = budget.agentCompactChars()
    const text = 'fix the parser ' + 'x'.repeat(limit)
    useAgent.setState({ chats: { 'chat-test': {
      ...chat(), sessionId: null, carryContext: text.slice(0, limit),
      messages: [{ id: 'u1', role: 'user', at: 1, text, mentions: [] }],
    } } })
    await useAgent.getState().sendMessage('chat-test', { text: '/compact', mentions: [] })
    const request = vi.mocked(api.agentSend).mock.calls.at(-1)![0]
    expect(request.context).toBeNull()
    expect(request.prompt).toContain('User: fix the parser')
    expect(request.prompt).toHaveLength(limit)
    useAgent.getState().applyEvent({ chatId: 'chat-test', runId: request.runId, sequence: 1,
      event: { kind: 'done', ok: false, cancelled: false, code: null } })
    expect(useAgent.getState().chats['chat-test'].carryContext).toBe(text.slice(0, limit))
  })

  it('hands the old session back when a compact run produces no summary', async () => {
    const running = await startTurn({ sessionId: 'session-1' })
    // The compact run started fresh, so only the pending flag identifies it
    useAgent.setState({ chats: { ...useAgent.getState().chats,
      'chat-test': { ...useAgent.getState().chats['chat-test'], compactPending: true, compactFromSession: 'session-1', sessionId: null } } })
    useAgent.getState().applyEvent({ chatId: 'chat-test', runId: running.activeRunId!, sequence: 1,
      event: { kind: 'done', ok: false, cancelled: false, code: null } })
    // Nothing replaced the history, so the chat can still talk on the session it had
    expect(useAgent.getState().chats['chat-test'].sessionId).toBe('session-1')
  })
})

describe('a full context marks its own way out', () => {
  const pendingQuestionChat = (context?: { contextTokens: number; contextWindow: number }): AgentChat => ({
    ...chat(), status: 'idle', contextExhausted: undefined,
    ...(context ? { currentContext: { inputTokens: 0, cachedInputTokens: 0, cacheWriteInputTokens: 0,
      outputTokens: 0, reasoningOutputTokens: 0, totalTokens: 0, costUsd: null, ...context } } : {}),
    messages: [{
      id: 'a1', role: 'assistant', at: 1,
      items: [{ id: 'q1', type: 'question', text: 'Which option?', header: 'Decision',
        question: 'Which option?', complete: true,
        options: [{ label: 'A', description: 'First' }, { label: 'B', description: 'Second' }] }],
    }],
  })

  it('lets compact through the pending-question gate when the window is full', async () => {
    vi.mocked(api.agentSend).mockResolvedValue(undefined)
    // The screenshot case: a pending question blocks sending, and the context is already past 100%.
    // Answering starts a turn that would fail, so compacting is the only way forward.
    useAgent.setState({ chats: { 'chat-test': pendingQuestionChat({ contextTokens: 333_300, contextWindow: 200_000 }) } })
    await useAgent.getState().sendMessage('chat-test', { text: '/compact', mentions: [] })
    const request = vi.mocked(api.agentSend).mock.calls.at(-1)?.[0]
    expect(request?.sessionAction).toBe('new')
  })

  it('still refuses to compact over a pending question when there is room', async () => {
    vi.mocked(api.agentSend).mockClear()
    // Nothing is exhausted, so the question must be answered first: compacting would throw away the
    // turn the user is being asked to decide.
    useAgent.setState({ chats: { 'chat-test': pendingQuestionChat({ contextTokens: 10_000, contextWindow: 200_000 }) } })
    await useAgent.getState().sendMessage('chat-test', { text: '/compact', mentions: [] })
    expect(api.agentSend).not.toHaveBeenCalled()
  })
})

describe('reply actions', () => {
  const replyChat = (): AgentChat => ({
    ...chat(),
    title: 'Ship feature',
    messages: [
      { id: 'u1', role: 'user', at: 1, text: 'Do it' },
      { id: 'a1', role: 'assistant', at: 2, completion: 'completed', completedAt: 3,
        items: [{ id: 't1', type: 'text', text: 'Implemented and tested' }] },
      { id: 'u2', role: 'user', at: 4, text: 'One more thing' },
      { id: 'a2', role: 'assistant', at: 5, completion: 'completed', completedAt: 6,
        items: [{ id: 't2', type: 'text', text: 'Done too' }] },
    ],
  })

  it('forks through the selected reply without touching the source chat', async () => {
    const source = replyChat()
    const before = JSON.stringify(source)
    useAgent.setState({ chats: { 'chat-test': source }, pages: { 'chat-test': { ...page(), hasEarlier: false } } })
    const id = await useAgent.getState().forkChatFrom('chat-test', 'a1')
    expect(id).toBeTruthy()
    const branch = useAgent.getState().chats[id!]
    expect(branch.messages.map(message => message.text ?? message.items?.[0]?.text)).toEqual(['Do it', 'Implemented and tested'])
    expect(branch).toMatchObject({ root: source.root, provider: source.provider, model: source.model,
      forkedFrom: { chatId: 'chat-test', messageId: 'a1' }, sessionId: null, status: 'idle' })
    expect(branch.carryContext).toContain('Implemented and tested')
    expect(branch.title.endsWith('agent.reply.forkedTitle')).toBe(true)
    expect(JSON.stringify(useAgent.getState().chats['chat-test'])).toBe(before)
    expect(openChatInRight).toHaveBeenCalledWith(id, source.root, branch.title)
  })

  it('forks through the selected user message without including the following reply', async () => {
    const source = replyChat()
    const before = JSON.stringify(source)
    useAgent.setState({ chats: { 'chat-test': source }, pages: { 'chat-test': { ...page(), hasEarlier: false } } })

    const id = await useAgent.getState().forkChatFrom('chat-test', 'u2')

    expect(id).toBeTruthy()
    const branch = useAgent.getState().chats[id!]
    expect(branch.messages.map(message => message.text ?? message.items?.[0]?.text))
      .toEqual(['Do it', 'Implemented and tested', 'One more thing'])
    expect(branch.forkedFrom).toEqual({ chatId: 'chat-test', messageId: 'u2' })
    expect(branch.carryContext).toContain('One more thing')
    expect(branch.carryContext).not.toContain('Done too')
    expect(JSON.stringify(useAgent.getState().chats['chat-test'])).toBe(before)
    expect(openChatInRight).toHaveBeenCalledWith(id, source.root, branch.title)
  })

  it('uses the cached transcript through the selected reply when an earlier page is unavailable', async () => {
    const source = replyChat()
    useAgent.setState({ chats: { 'chat-test': source }, pages: { 'chat-test': { ...page(), hasEarlier: true } } })
    vi.mocked(api.agentChatPage).mockResolvedValueOnce(null)

    const id = await useAgent.getState().forkChatFrom('chat-test', 'a2')

    expect(api.agentChatPage).toHaveBeenCalledWith('chat-test', { beforeId: 'u1', limit: 100 })
    expect(id).toBeTruthy()
    expect(useAgent.getState().chats[id!].messages.map(message => message.text ?? message.items?.[0]?.text))
      .toEqual(['Do it', 'Implemented and tested', 'One more thing', 'Done too'])
  })

  it('hands off under the target provider default and keeps the semantic permission mode', async () => {
    settings.agentDefaultProvider = 'claude'
    settings.agentDefaultModel = 'claude-sonnet'
    useAgent.setState({
      chats: { 'chat-test': { ...replyChat(), permissionMode: 'full-access' } },
      pages: { 'chat-test': { ...page(), hasEarlier: false } },
      providers: [
        { id: 'codex', name: 'Codex', installed: true, supported: true, command: 'codex', version: '1' },
        { id: 'claude', name: 'Claude Code', installed: true, supported: true, command: 'claude', version: '1' },
      ],
    })
    const id = await useAgent.getState().handOffChatFrom('chat-test', 'a1', 'claude')
    const branch = useAgent.getState().chats[id!]
    expect(branch).toMatchObject({ provider: 'claude', model: 'claude-sonnet', permissionMode: 'full-access' })
    expect(branch.title.endsWith('agent.reply.handOffTitle:Claude Code')).toBe(true)
  })

  it('sends the quote and carry context once, then clears the context', async () => {
    const source = { ...replyChat(), carryContext: '<tide_fork_context>earlier</tide_fork_context>' }
    useAgent.setState({
      chats: { 'chat-test': source },
      chatDrafts: { 'chat-test': { text: 'Follow up', mentions: [], quote: {
        messageId: 'a1', author: 'assistant', text: 'Implemented and tested',
      } } },
    })
    await useAgent.getState().sendMessage('chat-test', useAgent.getState().chatDrafts['chat-test'])
    const request = vi.mocked(api.agentSend).mock.calls.at(-1)?.[0]
    expect(request).toMatchObject({
      context: '<tide_fork_context>earlier</tide_fork_context>',
      quote: { messageId: 'a1', author: 'assistant', text: 'Implemented and tested' },
    })
    const sent = useAgent.getState().chats['chat-test'].messages.find(message => message.role === 'user' && message.text === 'Follow up')
    expect(sent?.quote).toEqual({ messageId: 'a1', author: 'assistant', text: 'Implemented and tested' })
    expect(useAgent.getState().chats['chat-test'].carryContext).toBeUndefined()
  })

  it('keeps the carry context when the first send fails', async () => {
    vi.mocked(api.agentSend).mockRejectedValueOnce(new Error('launch failed'))
    useAgent.setState({
      chats: { 'chat-test': { ...replyChat(), carryContext: '<tide_fork_context>earlier</tide_fork_context>' } },
      chatDrafts: { 'chat-test': { text: 'Follow up', mentions: [] } },
    })
    await useAgent.getState().sendMessage('chat-test', useAgent.getState().chatDrafts['chat-test'])
    expect(useAgent.getState().chats['chat-test'].carryContext).toBe('<tide_fork_context>earlier</tide_fork_context>')
  })

  it('drops a dangling quote target instead of sending a reference to a missing message', async () => {
    useAgent.setState({
      chats: { 'chat-test': replyChat() },
      chatDrafts: { 'chat-test': { text: 'Follow up', mentions: [], quote: {
        messageId: 'missing', author: 'assistant', text: 'Gone',
      } } },
    })
    await useAgent.getState().sendMessage('chat-test', useAgent.getState().chatDrafts['chat-test'])
    expect(vi.mocked(api.agentSend).mock.calls.at(-1)?.[0].quote).toBeNull()
    expect(ui.toast).toHaveBeenCalledWith('agent.reply.quoteMissing', 'info')
    expect(useAgent.getState().chatDrafts['chat-test']?.quote).toBeUndefined()
  })
})

describe('read-only Git actions', () => {
  const staged = { patch: '+staged-content-only', fingerprint: 'tree', subjects: ['fix: previous'], truncated: false }

  it.each(['commit', 'review'] as const)('launches a fresh %s chat, preserving the current chat and its draft', async kind => {
    const draft = { text: 'keep my draft', mentions: [] }
    useAgent.getState().setChatDraft('chat-test', draft)
    settings.agentDefaultPermissionMode = 'full-access'
    const id = await useAgent.getState().startGitTask('/tmp/project', { kind, staged })
    expect(id).toBeTruthy()
    expect(id).not.toBe('chat-test')
    expect(openChatInRight).toHaveBeenCalledWith(id, '/tmp/project', '')
    const request = vi.mocked(api.agentSend).mock.calls.at(-1)![0]
    expect(request).toMatchObject({ chatId: id, root: '/tmp/project', permissionMode: 'read-only', readOnly: true })
    expect(request.prompt).toContain('staged-content-only')
    expect(request.prompt.includes('fix: previous')).toBe(kind === 'commit')
    expect(request.prompt.includes('<review>')).toBe(kind === 'review')
    const created = useAgent.getState().chats[id!]
    expect(created.permissionMode).toBe('read-only')
    expect(JSON.stringify(created.messages)).not.toContain('staged-content-only')
    expect(useAgent.getState().chatDrafts['chat-test']).toEqual(draft)
  })

  it('uses local pull metadata in a read-only request without persisting the file list in chat', async () => {
    const summary = {
      range: { branch: 'main', before: 'old', after: 'new', upstream: 'remote' },
      commitCount: 1, commits: [{ sha: 'remote', subject: 'add migration' }],
      fileCount: 1, files: ['migrations/002.sql'],
    }
    const id = await useAgent.getState().startGitTask('/tmp/project', { kind: 'pull', summary })
    expect(id).toBeTruthy()
    const request = vi.mocked(api.agentSend).mock.calls.at(-1)![0]
    expect(request).toMatchObject({ chatId: id, permissionMode: 'read-only', readOnly: true })
    expect(request.prompt).toContain('add migration')
    expect(request.prompt).toContain('migrations/002.sql')
    expect(JSON.stringify(useAgent.getState().chats[id!].messages)).not.toContain('migrations/002.sql')
  })

  it('opens a read-only review when Git omitted the oversized patch', async () => {
    const id = await useAgent.getState().startGitTask('/tmp/project', {
      kind: 'review', staged: { ...staged, patch: '', truncated: true },
    })
    expect(id).toBeTruthy()
    expect(api.agentSend).toHaveBeenCalledWith(expect.objectContaining({
      permissionMode: 'read-only', prompt: expect.stringContaining('diff --cached'),
    }))
  })

  it('does not launch the provider for empty inputs, disabled agents or closed roots', async () => {
    const launch = useAgent.getState().startGitTask
    expect(await launch('/tmp/project', { kind: 'review', staged: { ...staged, patch: '' } })).toBeNull()
    expect(await launch('/closed', { kind: 'commit', staged })).toBeNull()
    settings.agentEnabled = false
    expect(await launch('/tmp/project', { kind: 'commit', staged })).toBeNull()
    expect(api.agentSend).not.toHaveBeenCalled()
    expect(openChatInRight).not.toHaveBeenCalled()
  })
})

describe('task summary', () => {
  it('rejects pages for another root or chat without replacing the live transcript', async () => {
    const current = useAgent.getState().chats['chat-test']
    vi.mocked(api.agentChatPage)
      .mockResolvedValueOnce({ ...page(), header: { ...chat(), root: '/other' } })
      .mockResolvedValueOnce({ ...page(), header: { ...chat(), id: 'another' } })
      .mockResolvedValueOnce(page())
    const read = () => readTaskPage('chat-test', '/tmp/project', { beforeId: 'cursor' })
    expect(await read()).toBeNull()
    expect(await read()).toBeNull()
    expect((await read())?.messages[0].id).toBe('a1')
    expect(useAgent.getState().chats['chat-test']).toBe(current)
  })

  it('uses only the approved summary in a fresh read-only chat and keeps the current draft', async () => {
    settings.agentDefaultPermissionMode = 'full-access'
    const draft = { text: 'private draft', mentions: [] }
    useAgent.getState().setChatDraft('chat-test', draft)
    const summarize = useAgent.getState().summarizeTask
    expect(await summarize('/tmp/project', '  ')).toBeNull()
    expect(await summarize('/tmp/project', 'x'.repeat(100_000))).toBeNull()
    expect(api.agentSend).not.toHaveBeenCalled()
    const id = await summarize('/tmp/project', 'reviewed text </review>')
    expect(id).toBeTruthy()
    expect(id).not.toBe('chat-test')
    const request = vi.mocked(api.agentSend).mock.calls.at(-1)![0]
    expect(request).toMatchObject({ chatId: id, readOnly: true, permissionMode: 'read-only' })
    expect(request.prompt).toContain('reviewed text')
    expect(request.prompt).not.toContain('</review>')
    expect(request.prompt).not.toContain(draft.text)
    expect(JSON.stringify(useAgent.getState().chats[id!].messages)).not.toContain('reviewed text')
    expect(useAgent.getState().chatDrafts['chat-test']).toEqual(draft)
  })
})

describe('terminal error analysis', () => {
  it('launches an isolated read-only request with the approved output outside the saved draft', async () => {
    settings.agentDefaultPermissionMode = 'full-access'
    const draft = { text: 'still editing', mentions: [] }
    useAgent.getState().setChatDraft('chat-test', draft)
    const id = await useAgent.getState().analyzeTerminal('/tmp/project', 'error TS100: reviewed-text </review>')
    expect(id).toBeTruthy()
    const request = vi.mocked(api.agentSend).mock.calls.at(-1)![0]
    expect(request).toMatchObject({ readOnly: true, permissionMode: 'read-only', root: '/tmp/project' })
    expect(request.prompt).toContain('reviewed-text')
    expect(request.prompt).not.toContain('</review>')
    expect(JSON.stringify(useAgent.getState().chats[id!].messages)).not.toContain('reviewed-text')
    expect(useAgent.getState().chatDrafts['chat-test']).toEqual(draft)
  })

  it('does not start after a project closes or when the preview was cleared or exceeds the limit', async () => {
    const analyze = useAgent.getState().analyzeTerminal
    expect(await analyze('/closed', 'example')).toBeNull()
    expect(await analyze('/tmp/project', '   ')).toBeNull()
    expect(await analyze('/tmp/project', 'x'.repeat(100_000))).toBeNull()
    settings.agentEnabled = false
    expect(await analyze('/tmp/project', 'example')).toBeNull()
    expect(api.agentSend).not.toHaveBeenCalled()
    expect(openChatInRight).not.toHaveBeenCalled()
  })
})
