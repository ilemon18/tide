import { useViewer, showViewer } from '../dev/viewerState'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { EditorState } from '@codemirror/state'
import { setVoiceDraft, useVoiceDrafts } from '../lib/agentVoiceDraft'
import { registerDiffDraft } from '../lib/diffDraftRegistry'
import type { Tab, TabGroup, TabGroupId, SplitOrientation } from './tabs'

vi.mock('@tauri-apps/plugin-dialog', () => ({ save: vi.fn() }))
vi.mock('../lib/ipc', () => ({
  api: {
    grantFile: vi.fn(),
    revealInFinder: vi.fn(),
    readFile: vi.fn(),
    statFile: vi.fn(),
    writeFile: vi.fn(),
    createEntry: vi.fn(),
  },
  errorCode: (error: { code?: string }) => error?.code ?? null,
  errorText: String,
}))
vi.mock('../i18n', () => ({
  t: (key: string, params?: unknown) => key === 'agent.close.unsent' ? JSON.stringify(params) : key,
  tp: (key: string) => key,
}))
vi.mock('../editor/stateCache', () => ({
  cacheEditorState: vi.fn(), enforceEditorBudget: vi.fn(), clearEditorStates: vi.fn(), createFileState: vi.fn(),
  dropEditorState: vi.fn(), getEditorState: vi.fn(), markCleanDoc: vi.fn(),
  reconfigureTheme: vi.fn(), rekeyEditorState: vi.fn(), setEditorRel: vi.fn(), setWordWrap: vi.fn(),
}))
vi.mock('../editor/viewRef', () => ({ getEditorView: () => null }))
vi.mock('../editor/mirror', () => ({ createMirrorState: vi.fn(), forwardDocChange: vi.fn(), getLinkedView: vi.fn(() => null) }))
vi.mock('../editor/scrollMemory', () => ({
  captureScrollSpot: vi.fn(() => ({ top: 0, left: 0 })),
  restoreScrollSpot: vi.fn(),
  dropScrollRatio: vi.fn(), forgetScrollForTab: vi.fn(), handOffScrollRatio: vi.fn(), rekeyScroll: vi.fn(),
}))
vi.mock('../editor/conflicts', () => ({ conflictField: {}, looksLikeConflict: () => false }))
vi.mock('../lib/formatting', () => ({ formatWithSelectedTool: vi.fn() }))
const { testSettings, useWorkspaceCalls, confirmUnsaved, confirm, toast, onTabClosed, isChatRunning, unsentWork } = vi.hoisted(() => ({
  testSettings: {
    autoSave: false,
    formatTool: 'auto',
    formatMode: 'manual',
    trimTrailingWhitespace: false,
    insertFinalNewline: false,
  },
  useWorkspaceCalls: { setActiveRoot: vi.fn(), requestTreeReveal: vi.fn(), roots: [] as { id: string; isGitRepo: boolean }[] },
  confirmUnsaved: vi.fn(),
  confirm: vi.fn(),
  toast: vi.fn(),
  onTabClosed: vi.fn(),
  isChatRunning: vi.fn<(id: string) => boolean>(() => false),
  unsentWork: vi.fn<(id: string) => { draft?: object; queue?: readonly object[] } | undefined>(),
}))
vi.mock('./settings', () => ({ useSettings: { getState: () => testSettings } }))
vi.mock('./workspace', () => ({
  useWorkspace: {
    getState: () => ({
      setActiveRoot: useWorkspaceCalls.setActiveRoot,
      requestTreeReveal: useWorkspaceCalls.requestTreeReveal,
      roots: useWorkspaceCalls.roots,
      refreshDir: vi.fn().mockResolvedValue(undefined),
    }),
  },
  activeRoot: () => null,
}))
vi.mock('./git', () => ({ useGit: { getState: () => ({ statuses: {}, scheduleRefresh: vi.fn() }) } }))
vi.mock('./blame', () => ({ useBlame: { getState: () => ({ invalidate: vi.fn(), scheduleFetch: vi.fn() }) } }))
vi.mock('./fileIndex', () => ({ useFileIndex: { getState: () => ({ invalidate: vi.fn() }) } }))
vi.mock('./ui', () => ({ useUi: { getState: () => ({ confirmUnsaved, confirm, toast }) } }))
vi.mock('../lib/agentBridge', () => ({ agentBridge: { onTabClosed, isChatRunning, unsentWork } }))

import { save as saveDialog } from '@tauri-apps/plugin-dialog'
import { cacheEditorState, createFileState, dropEditorState, enforceEditorBudget, getEditorState, markCleanDoc } from '../editor/stateCache'
import { signals } from '../editor/signals'
import { getLinkedView } from '../editor/mirror'
import { captureScrollSpot } from '../editor/scrollMemory'
import { budget } from '../lib/memoryBudget'
import { tabTitle, tabTooltip } from '../lib/tabTitle'
import { api } from '../lib/ipc'
import { formatWithSelectedTool } from '../lib/formatting'
import { diffTabId, fileTabId, loadDiskComparison, recoveryDocument, useTabs } from './tabs'

const tab = (id: string, kind: Tab['kind'] = 'file'): Tab => ({
  id, kind, root: '/repo', rel: kind === 'file' ? `${id}.ts` : '', name: id,
  dirty: false, readOnly: false, pinned: false, temporary: false, tier: 'full', mtime: 0,
})
const file = tab('file')
const chat = tab('chat:one', 'chat')

function split(left: Tab[] = [file], right: Tab[] = [chat], orientation: SplitOrientation = 'row') {
  const groups: TabGroup[] = [
    { id: 'primary', order: left.map(tab => tab.id), activeId: left.at(-1)?.id ?? null },
    { id: 'secondary', order: right.map(tab => tab.id), activeId: right.at(-1)?.id ?? null },
  ]
  useTabs.setState({
    tabs: [...new Map([...left, ...right].map(tab => [tab.id, tab])).values()],
    groups, activeGroupId: 'secondary', activeId: groups[1].activeId,
    splitOrientation: orientation, splitRatio: 0.6, closedTabs: [], cursors: {}, diffEpoch: {}, diffReveal: {},
  })
}
function expectSinglePane(order: string[], activeId = order.at(-1) ?? null) {
  expect(useTabs.getState()).toMatchObject({
    splitOrientation: null, activeGroupId: 'primary', activeId,
    groups: [{ id: 'primary', order, activeId }],
  })
  expect(useTabs.getState().groups).toHaveLength(1)
}

beforeEach(() => {
  vi.clearAllMocks()
  vi.mocked(api.statFile).mockReset()
  vi.mocked(api.readFile).mockReset()
  vi.mocked(api.writeFile).mockReset()
  vi.mocked(getEditorState).mockReset()
  vi.mocked(createFileState).mockReset()
  Object.assign(testSettings, {
    autoSave: false,
    formatTool: 'auto',
    formatMode: 'manual',
    trimTrailingWhitespace: false,
    insertFinalNewline: false,
  })
  useWorkspaceCalls.roots = []
  isChatRunning.mockReset().mockReturnValue(false)
  unsentWork.mockReset()
  confirmUnsaved.mockResolvedValue('discard')
  confirm.mockResolvedValue(true)
  useTabs.setState({ navigation: { back: [], forward: [] }, reveal: null, opening: false })
  split()
})

describe('recent project file', () => {
  it('activates the most recently opened file and skips comparison tabs', () => {
    const earlier = tab('file:earlier')
    const recent = tab('file:recent')
    const blameComparison = tab('diff:/repo::w:source.ts', 'diff')
    split([earlier, recent, blameComparison], [chat])

    expect(useTabs.getState().openRecentFile('/repo')).toBe(true)
    expect(useTabs.getState().activeId).toBe(recent.id)
  })

  it('does nothing when the project has no ordinary file tab', () => {
    split([tab('diff:/repo::w:source.ts', 'diff')], [chat])
    const activeId = useTabs.getState().activeId

    expect(useTabs.getState().openRecentFile('/repo')).toBe(false)
    expect(useTabs.getState().activeId).toBe(activeId)
  })
})

it('keeps Git settings separate by repository and from application settings', () => {
  useWorkspaceCalls.roots = ['/repo', '/other'].map(id => ({ id, isGitRepo: true }))
  const tabs = useTabs.getState()
  tabs.openGitSettings('/repo')
  expect(useTabs.getState().activeGroupId).toBe('primary')
  const first = useTabs.getState().activeId
  tabs.openSettings()
  tabs.openGitSettings('/other')
  tabs.openGitSettings('/repo')
  expect(useTabs.getState().activeId).toBe(first)
  const pages = useTabs.getState().tabs.filter(tab => tab.kind === 'settings')
  expect(pages.map(tab => tab.root).sort()).toEqual(['', '/other', '/repo'])
  expect(tabTitle(pages.find(tab => !tab.root)!)).toBe('app.settings')
  const repo = pages.find(tab => tab.id === first)!
  expect(tabTitle(repo)).toBe('git.settings.title')
  expect(tabTooltip(repo)).toContain('/repo')
  expect(useWorkspaceCalls.requestTreeReveal).not.toHaveBeenCalled()
})

describe('Git graph page', () => {
  it('opens in the code pane while the focused Agent stays visible', () => {
    const graph = tab('git-graph:/repo', 'git-graph')
    useWorkspaceCalls.roots = [{ id: '/repo', isGitRepo: true }]
    split([file], [chat])

    useTabs.getState().openGitGraph('/repo')

    expect(useTabs.getState()).toMatchObject({
      activeGroupId: 'primary', splitOrientation: 'row',
      groups: [{ order: [file.id, graph.id], activeId: graph.id }, { order: [chat.id], activeId: chat.id }],
    })
    expect(useTabs.getState().tabs.find(item => item.id === graph.id)).toMatchObject({ kind: 'git-graph', root: '/repo' })
  })

  it('reactivates an existing graph in its own pane without disturbing the other chat', () => {
    const graph = tab('git-graph:/repo', 'git-graph')
    split([chat], [graph, file])
    useTabs.getState().activate(chat.id)

    useTabs.getState().activate(graph.id)

    expect(useTabs.getState()).toMatchObject({
      activeGroupId: 'secondary', splitOrientation: 'row',
      groups: [{ order: [chat.id], activeId: chat.id }, { order: [graph.id, file.id], activeId: graph.id }],
    })
  })

  it('does not split or move the graph into another pane', async () => {
    const graph = tab('git-graph:/repo', 'git-graph')
    useTabs.setState({
      tabs: [graph, file],
      groups: [{ id: 'primary', order: [graph.id, file.id], activeId: graph.id }],
      activeGroupId: 'primary', activeId: graph.id, splitOrientation: null,
    })

    await useTabs.getState().split('row', false)
    expect(useTabs.getState().splitOrientation).toBeNull()
    expect(useTabs.getState().groups).toHaveLength(1)

    split([graph], [file])
    useTabs.getState().moveTabToGroup(graph.id, 'secondary')
    expect(useTabs.getState().groups.map(group => group.order)).toEqual([[graph.id], [file.id]])
  })
})

describe('return from Git Graph', () => {
  const graphId = 'git-graph:/repo'
  beforeEach(() => { useWorkspaceCalls.roots = [{ id: '/repo', isGitRepo: true }] })

  it.each(['row', 'column'] as const)('keeps the %s split, ratios and markdown preview during graph use and close', async orientation => {
    split([file, tab('doc')], [chat], orientation)
    const groups = useTabs.getState().groups.map(group => group.id === 'primary'
      ? { ...group, markdownPreview: { doc: 0.4 } } : group)
    useTabs.setState({ groups, splitRatio: 0.72 })
    useTabs.getState().openGitGraph('/repo')
    useTabs.getState().openGitGraph('/repo')
    expect(useTabs.getState()).toMatchObject({
      groups: [{ order: [file.id, 'doc', graphId], activeId: graphId }, groups[1]],
      splitRatio: 0.72, splitOrientation: orientation,
    })
    useTabs.getState().activate(chat.id)
    expect(useTabs.getState().groups[0].activeId).toBe(graphId)
    await useTabs.getState().closeIn(graphId, 'primary')
    expect(useTabs.getState()).toMatchObject({
      groups, activeId: chat.id, activeGroupId: 'secondary', splitOrientation: orientation,
      splitRatio: 0.72, navigation: { back: [], forward: [] },
    })
    expect(onTabClosed).not.toHaveBeenCalled()
  })

  it('keeps a single graph on the strip through back, forward and Explorer', async () => {
    const tabs = useTabs.getState()
    tabs.activate(file.id)
    tabs.openGitGraph('/repo')
    await tabs.navigate('back')
    expect(useTabs.getState().groups.map(group => group.order)).toEqual([[file.id, graphId], [chat.id]])
    expect(useTabs.getState().activeId).toBe(file.id)
    await tabs.navigate('forward')
    expect(useTabs.getState().splitOrientation).toBe('row')
    expect(useTabs.getState().groups.map(group => group.activeId)).toEqual([graphId, chat.id])
    expect(useTabs.getState().activeId).toBe(graphId)
    expect(tabs.openRecentFile('/repo')).toBe(true)
    expect(useTabs.getState()).toMatchObject({ activeId: file.id, activeGroupId: 'primary', splitOrientation: 'row' })
    expect(useTabs.getState().tabs.filter(item => item.id === graphId)).toHaveLength(1)
  })

  it('keeps both owners and focused pane of a file mirrored in a split', async () => {
    split([file], [file])
    const tabs = useTabs.getState()
    tabs.openGitGraph('/repo')
    expect(dropEditorState).not.toHaveBeenCalled()
    await tabs.navigate('back')
    expect(useTabs.getState().groups.map(group => group.activeId)).toEqual([file.id, file.id])
    expect(useTabs.getState().activeGroupId).toBe('secondary')
    expect(useTabs.getState().reveal).toBeNull()
  })

  it('respects an explicit target and never resurrects a closed tab', async () => {
    const other = tab('other')
    split([file, other], [chat])
    useTabs.getState().openGitGraph('/repo')
    await useTabs.getState().close(other.id)
    useTabs.getState().activate(file.id)
    expect(useTabs.getState().groups.map(group => group.order)).toEqual([[file.id, graphId], [chat.id]])
    expect(useTabs.getState().activeGroupId).toBe('primary')
    expect(useTabs.getState().activeId).toBe(file.id)
  })

  it('restores renamed tabs, collapses an empty pane and preserves dirty buffers', async () => {
    split([{ ...file, dirty: true }], [chat])
    const tabs = useTabs.getState()
    tabs.openGitGraph('/repo')
    tabs.onRenamed('/repo', file.rel, 'moved.ts')
    await tabs.close(chat.id)
    await tabs.closeTabs([graphId])
    const moved = fileTabId('/repo', 'moved.ts')
    expectSinglePane([moved])
    expect(useTabs.getState().tabs[0]).toMatchObject({ id: moved, dirty: true })
  })

  it('keeps the graph beside a focused chat after the last file closes', async () => {
    const tabs = useTabs.getState()
    tabs.activate(file.id)
    tabs.openGitGraph('/repo')
    tabs.activate(chat.id)
    await tabs.close(file.id)
    expect(useTabs.getState()).toMatchObject({
      splitOrientation: 'row', activeGroupId: 'secondary', activeId: chat.id,
      groups: [{ order: [graphId], activeId: graphId }, { order: [chat.id], activeId: chat.id }],
    })
  })

  it('keeps Explorer in the graph pane when its previous tab was closed', async () => {
    const other = tab('other')
    split([file], [other])
    const tabs = useTabs.getState()
    tabs.openGitGraph('/repo')
    await tabs.close(other.id)
    expect(tabs.openRecentFile('/repo')).toBe(false)
    expect(useTabs.getState()).toMatchObject({
      activeGroupId: 'secondary', activeId: graphId,
      groups: [{ activeId: file.id }, { activeId: graphId }],
    })
  })

  it('keeps the split and history when closing the workspace is cancelled', async () => {
    split([{ ...file, dirty: true }], [chat])
    const tabs = useTabs.getState()
    tabs.activate(file.id)
    tabs.openGitGraph('/repo')
    confirmUnsaved.mockResolvedValueOnce('cancel')
    await tabs.closeEverything()
    expect(useTabs.getState().activeId).toBe(graphId)
    await tabs.navigate('back')
    expect(useTabs.getState()).toMatchObject({ activeId: file.id, splitOrientation: 'row' })
  })

  it('keeps the chat and places a newly opened diff in the code pane', async () => {
    useTabs.getState().openGitGraph('/repo')
    await useTabs.getState().openDiff('/repo', 'sample.ts', false)
    const diff = diffTabId('/repo', 'sample.ts', false)
    expect(useTabs.getState().groups.map(group => group.activeId)).toEqual([diff, chat.id])
    expect(useTabs.getState().activeGroupId).toBe('primary')
  })
})

describe('navigation history', () => {
  const a = { ...file, id: fileTabId('/repo', 'src/a.ts'), rel: 'src/a.ts' }
  const b = { ...file, id: fileTabId('/repo', 'src/b.ts'), rel: 'src/b.ts' }
  beforeEach(() => {
    useWorkspaceCalls.roots = [{ id: '/repo', isGitRepo: true }]
    split([b, a], [chat])
    useTabs.setState({ activeGroupId: 'primary', activeId: a.id })
  })

  it('restores chats in the background without changing the editor or navigation', () => {
    const tabs = useTabs.getState()
    tabs.openChat('restored', '/repo', 'Saved', true)
    tabs.openChat('restored', '/repo', 'Saved', true)
    const state = useTabs.getState()
    expect(state.activeId).toBe(a.id)
    expect(state.groups[0].order).toEqual([b.id, a.id, 'chat:restored'])
    expect(state.groups[0].activeId).toBe(a.id)
    expect(state.navigation).toBe(tabs.navigation)
  })

  it('suspends both history directions across focused chats and resumes in the same editor', async () => {
    const tabs = useTabs.getState()
    tabs.jumpToLine(8)
    tabs.activate(b.id)
    await tabs.navigate('back')
    const history = useTabs.getState().navigation
    expect(tabs.canNavigate('back')).toBe(true)
    expect(tabs.canNavigate('forward')).toBe(true)
    tabs.setActiveGroup('secondary')
    tabs.openChat('two', '/repo', 'Two')
    for (const direction of ['back', 'forward'] as const) {
      expect(tabs.canNavigate(direction)).toBe(false)
      await tabs.navigate(direction)
      expect(useTabs.getState().activeId).toBe('chat:two')
    }
    tabs.activate(a.id)
    expect(useTabs.getState().navigation).toEqual(history)
    await tabs.navigate('forward')
    expect(useTabs.getState().activeId).toBe(b.id)
  })

  it('keeps same-file jumps when closing a chat returns to the editor', async () => {
    const tabs = useTabs.getState()
    tabs.jumpToLine(8)
    tabs.activate(chat.id)
    await tabs.close(chat.id)
    expect(useTabs.getState().activeId).toBe(a.id)
    await tabs.navigate('back')
    expect(useTabs.getState().reveal).toMatchObject({ tabId: a.id, line: 1 })
  })

  it('returns directly to the departing file when another file opens from chat', async () => {
    const tabs = useTabs.getState()
    tabs.markCursor(a.id, 9, 3)
    tabs.activate(chat.id)
    tabs.activate(b.id)
    await tabs.navigate('back')
    expect(useTabs.getState().reveal).toMatchObject({ tabId: a.id, line: 9, col: 3 })
    expect(tabs.canNavigate('back')).toBe(false)
  })

  it('records jumps and tab changes once, not each cursor movement, and branches after back', async () => {
    const tabs = useTabs.getState()
    tabs.markCursor(a.id, 10, 3)
    tabs.markCursor(a.id, 12, 4)
    expect(tabs.canNavigate('back')).toBe(false)
    await tabs.openAt('/repo', b.rel, 20, 6)
    tabs.jumpToLine(60, 2)
    tabs.jumpToLine(60, 2)
    expect(useTabs.getState().navigation.back).toHaveLength(2)
    await tabs.navigate('back')
    expect(useTabs.getState().reveal).toMatchObject({ tabId: b.id, line: 20, col: 6, caret: true })
    await tabs.navigate('back')
    expect(useTabs.getState().reveal).toMatchObject({ tabId: a.id, line: 12, col: 4 })
    expect(tabs.canNavigate('back')).toBe(false)
    await tabs.navigate('forward')
    expect(useTabs.getState().reveal).toMatchObject({ tabId: b.id, line: 20, col: 6 })
    tabs.jumpToLine(28, 1)
    expect(tabs.canNavigate('forward')).toBe(false)
  })

  it('captures the live caret and viewport of the departing pane', async () => {
    const tabs = useTabs.getState()
    const spot = { top: 720, left: 25, line: 36, offset: 4 }
    vi.mocked(getLinkedView).mockReturnValueOnce({
      state: { selection: { main: { head: 104 } }, doc: { lineAt: () => ({ from: 100, number: 42 }) } },
    } as unknown as NonNullable<ReturnType<typeof getLinkedView>>)
    vi.mocked(captureScrollSpot).mockReturnValueOnce(spot)
    tabs.activate(b.id)
    expect(getLinkedView).toHaveBeenCalledWith(a.id, 'primary')
    await tabs.navigate('back')
    expect(useTabs.getState().reveal).toMatchObject({ tabId: a.id, line: 42, col: 5, spot, caret: true })
  })

  it('limits history and discards the oldest locations first', () => {
    const tabs = useTabs.getState()
    const limit = budget.navigationEntries()
    for (let line = 2; line <= limit + 2; line++) tabs.jumpToLine(line)
    const history = useTabs.getState().navigation.back
    expect(history).toHaveLength(limit)
    expect(history[0].cursor?.line).toBe(2)
  })

  it('reopens a replaced preview in its original pane, with a caret rather than a selection', async () => {
    split([{ ...a, temporary: true }], [chat])
    useTabs.setState({ activeId: a.id, activeGroupId: 'primary' })
    const tabs = useTabs.getState()
    tabs.markCursor(a.id, 8, 3)
    vi.mocked(api.readFile).mockResolvedValue({ content: 'sample', binary: false, size: 6, mtime: 1 })
    await tabs.openFile('/repo', b.rel)
    expect(useTabs.getState().tabs.some(item => item.id === a.id)).toBe(false)
    await tabs.navigate('back')
    expect(useTabs.getState().groups.map(group => group.activeId)).toEqual([a.id, chat.id])
    expect(useTabs.getState().reveal).toMatchObject({ tabId: a.id, line: 8, col: 3, caret: true })
    expect(useTabs.getState().closedTabs).toEqual([])
    await tabs.navigate('forward')
    expect(useTabs.getState().activeId).toBe(b.id)
  })

  it.each(['missing', 'binary'])('keeps earlier history reachable after a preview becomes %s', async reason => {
    split([file, { ...a, temporary: true }], [chat])
    const tabs = useTabs.getState()
    tabs.activate(file.id)
    tabs.activate(a.id)
    const payload = { content: 'b', binary: false, size: 1, mtime: 1 }
    vi.mocked(api.readFile).mockResolvedValueOnce(payload)
    await tabs.openFile('/repo', b.rel)
    if (reason === 'missing') vi.mocked(api.readFile).mockRejectedValueOnce(new Error('missing'))
    else vi.mocked(api.readFile).mockResolvedValueOnce({ ...payload, binary: true })
    await tabs.navigate('back')
    expect(api.revealInFinder).not.toHaveBeenCalled()
    expect(useTabs.getState().activeId).toBe(b.id)
    expect(tabs.canNavigate('forward')).toBe(false)
    await tabs.navigate('back')
    expect(useTabs.getState().activeId).toBe(file.id)
    expect(tabs.canNavigate('back')).toBe(false)
  })

  it('does not steal focus from a newer tab when a preview read arrives late', async () => {
    split([{ ...a, temporary: true }], [chat])
    useTabs.setState({ activeId: a.id, activeGroupId: 'primary' })
    const payload = { content: 'a', binary: false, size: 1, mtime: 1 }
    vi.mocked(api.readFile).mockResolvedValueOnce(payload)
    const tabs = useTabs.getState()
    await tabs.openFile('/repo', b.rel)
    let finish!: (value: typeof payload) => void
    vi.mocked(api.readFile).mockReturnValueOnce(new Promise(resolve => { finish = resolve }))
    const pending = tabs.navigate('back')
    tabs.activate(chat.id)
    finish(payload)
    await pending
    expect(useTabs.getState().activeId).toBe(chat.id)
    expect(useTabs.getState().tabs.some(item => item.id === a.id)).toBe(false)
    expect(tabs.canNavigate('forward')).toBe(false)
  })

  it('releases Back immediately when a tab click supersedes a slow ordinary preview', async () => {
    const tabs = useTabs.getState()
    vi.mocked(api.readFile).mockResolvedValueOnce({ content: 'old', binary: false, size: 3, mtime: 1 })
    const pending = tabs.openFile('/repo', 'slow.ts')
    tabs.activate(b.id)
    expect(tabs.canNavigate('back')).toBe(true)
    await pending
    expect(useTabs.getState().activeId).toBe(b.id)
    expect(createFileState).not.toHaveBeenCalled()
    expect(useWorkspaceCalls.requestTreeReveal).toHaveBeenCalledOnce()
    await tabs.navigate('back')
    expect(useTabs.getState().activeId).toBe(a.id)
  })

  it('keeps independent preview requests in both panes', async () => {
    vi.mocked(api.readFile).mockResolvedValue({ content: 'test', binary: false, size: 4, mtime: 1 })
    const tabs = useTabs.getState()
    await Promise.all([
      tabs.openFile('/repo', 'left.ts', { groupId: 'primary' }),
      tabs.openFile('/repo', 'right.ts', { groupId: 'secondary' }),
    ])
    expect(useTabs.getState().groups.map(group => group.activeId)).toEqual([
      fileTabId('/repo', 'left.ts'), fileTabId('/repo', 'right.ts'),
    ])
    expect(useTabs.getState().opening).toBe(false)
  })

  it('follows directory renames, skips deletions and clears history on project change', async () => {
    const tabs = useTabs.getState()
    tabs.activate(b.id)
    tabs.onRenamed('/repo', 'src', 'lib')
    await tabs.navigate('back')
    expect(useTabs.getState().activeId).toBe(fileTabId('/repo', 'lib/a.ts'))
    tabs.onDeleted('/repo', 'lib/b.ts')
    expect(tabs.canNavigate('forward')).toBe(false)
    tabs.activate(chat.id)
    await tabs.closeEverything({ force: true })
    expect(useTabs.getState().navigation).toEqual({ back: [], forward: [] })
  })
})

describe('collapse empty panes', () => {
  it('selects the next surviving neighbour after a batch close and falls back left at the end', async () => {
    split(['a', 'b', 'c', 'd', 'e'].map(id => tab(id)), [chat])
    const tabs = useTabs.getState()
    tabs.activate('b')
    await tabs.closeTabs(['b', 'c'])
    expect(useTabs.getState().activeId).toBe('d')
    await tabs.closeActive()
    expect(useTabs.getState().activeId).toBe('e')
    await tabs.closeActive()
    expect(useTabs.getState().activeId).toBe('a')
  })

  it('keeps the other view after a repeated close request from the original pane', async () => {
    split([file, tab('next'), tab('last')], [file])
    const tabs = useTabs.getState()
    tabs.activate(file.id, 'primary')
    await tabs.closeIn(file.id, 'primary')
    await tabs.closeIn(file.id, 'primary')
    expect(useTabs.getState().groups.map(group => group.activeId)).toEqual(['next', file.id])
    expect(useTabs.getState().closedTabs).toEqual([])
  })

  it.each(['row', 'column'] as const)('expands a remaining Agent after closing the last primary tab in a %s split', async orientation => {
    split([file], [chat], orientation)
    await useTabs.getState().closeIn(file.id, 'primary')
    expectSinglePane([chat.id])
    expect(useTabs.getState().tabs).toEqual([chat])
    expect(onTabClosed).not.toHaveBeenCalled()
  })

  it('expands the primary after closing the final secondary Agent', async () => {
    await useTabs.getState().closeIn(chat.id, 'secondary')
    expectSinglePane([file.id])
    expect(onTabClosed).toHaveBeenCalledExactlyOnceWith('one')
  })

  it('keeps a split while both panes still have any tab kind', async () => {
    const settings = tab('settings', 'settings')
    split([file, settings], [chat])
    await useTabs.getState().closeIn(file.id, 'primary')
    expect(useTabs.getState().splitOrientation).toBe('row')
    expect(useTabs.getState().groups.map(group => group.order)).toEqual([[settings.id], [chat.id]])
  })

  it.each(['primary', 'secondary'] as const)('removes a shared file only from %s and retains its unsaved buffer', async groupId => {
    const dirty = { ...file, dirty: true }
    split([dirty], [dirty])
    await useTabs.getState().closeIn(file.id, groupId)
    expectSinglePane([file.id])
    expect(useTabs.getState().tabs).toEqual([dirty])
    expect(confirmUnsaved).not.toHaveBeenCalled()
    expect(dropEditorState).not.toHaveBeenCalledWith(file.id)
    expect(useTabs.getState().closedTabs).toEqual([])
  })

  it.each(['primary', 'secondary'] as const)('collapses after closing all tabs in %s', async groupId => {
    split([file, tab('image', 'image')], [chat, tab('welcome', 'welcome')])
    useTabs.setState({ activeGroupId: groupId })
    await useTabs.getState().closeAll()
    expectSinglePane(groupId === 'primary' ? [chat.id, 'welcome'] : [file.id, 'image'])
  })

  it('collapses a pane after a batch close by id', async () => {
    await useTabs.getState().closeTabs([file.id])
    expectSinglePane([chat.id])
  })

  it('returns to one empty primary after closing every tab', async () => {
    await useTabs.getState().closeTabs([file.id, chat.id])
    expectSinglePane([])
    expect(useTabs.getState().tabs).toEqual([])
  })

  it.each(['primary', 'secondary'] as const)('collapses after dragging the last tab away from %s', source => {
    const target: TabGroupId = source === 'primary' ? 'secondary' : 'primary'
    const moved = source === 'primary' ? file.id : chat.id
    useTabs.getState().moveTabToGroup(moved, target)
    expectSinglePane(source === 'primary' ? [chat.id, file.id] : [file.id, chat.id], moved)
    expect(useTabs.getState().tabs).toHaveLength(2)
    expect(onTabClosed).not.toHaveBeenCalled()
  })

  it('preserves the surviving pane selection and Markdown preview when promoted to primary', async () => {
    const markdown = { ...tab('notes'), rel: 'notes.md' }
    split([file], [chat, markdown])
    const groups = useTabs.getState().groups.map(group => group.id === 'secondary'
      ? { ...group, activeId: chat.id, markdownPreview: { [markdown.id]: 0.4 } } : group)
    useTabs.setState({ groups })
    await useTabs.getState().closeIn(file.id, 'primary')
    expectSinglePane([chat.id, markdown.id], chat.id)
    expect(useTabs.getState().groups[0].markdownPreview).toEqual({ [markdown.id]: 0.4 })
  })

  it.each(['single', 'all'] as const)('leaves the layout intact when an unsaved %s close is cancelled', async method => {
    split([{ ...file, dirty: true }], [chat])
    useTabs.setState({ activeGroupId: 'primary', activeId: file.id })
    const before = useTabs.getState()
    confirmUnsaved.mockResolvedValue('cancel')
    if (method === 'single') await useTabs.getState().closeIn(file.id, 'primary')
    else await useTabs.getState().closeAll()
    expect(confirmUnsaved).toHaveBeenCalledOnce()
    expect(useTabs.getState().groups).toBe(before.groups)
    expect(useTabs.getState().tabs).toBe(before.tabs)
    expect(useTabs.getState().splitOrientation).toBe('row')
    expect(dropEditorState).not.toHaveBeenCalled()
  })
})

describe('unsent Agent close protection', () => {
  it('keeps the last tab on cancel and discards only after consent', async () => {
    setVoiceDraft(chat.id, { key: 'temporary' })
    unsentWork.mockReturnValue({ draft: { text: 'private text' } })
    confirm.mockResolvedValueOnce(false)
    const before = useTabs.getState()
    await before.closeActive()
    expect(confirm).toHaveBeenCalledExactlyOnceWith({
      title: 'agent.close.title', message: JSON.stringify({ chats: 1, drafts: 1, queued: 0 }),
      confirmText: 'agent.close.discard', danger: true,
    })
    expect(useTabs.getState().groups).toBe(before.groups)
    expect(onTabClosed).not.toHaveBeenCalled()
    expect(dropEditorState).not.toHaveBeenCalled()
    expect(useVoiceDrafts.getState().has(chat.id)).toBe(true)
    await useTabs.getState().close(chat.id)
    expect(useVoiceDrafts.getState().has(chat.id)).toBe(false)
    expect(onTabClosed).toHaveBeenCalledExactlyOnceWith('one')
    expect(useTabs.getState().tabs).toEqual([file])
  })

  it('counts drafts and queue entries once and preserves the batch if either dialog is canceled', async () => {
    const draft = { text: 'private draft' }
    const queue = [{ text: 'private item' }, { action: 'reset-chat' }]
    unsentWork.mockImplementation(id => id === 'one' ? { draft } : { queue })
    split([file], [chat, tab('chat:two', 'chat'), { ...tab('unsaved'), dirty: true }])
    const before = useTabs.getState()
    confirm.mockResolvedValueOnce(false)
    await before.closeAll()
    expect(confirm).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({
      message: JSON.stringify({ chats: 2, drafts: 1, queued: 2 }),
    }))
    expect(confirmUnsaved).not.toHaveBeenCalled()
    confirmUnsaved.mockResolvedValueOnce('cancel')
    await before.closeAll()
    expect(confirmUnsaved).toHaveBeenCalledOnce()
    expect(useTabs.getState().tabs).toBe(before.tabs)
    expect(onTabClosed).not.toHaveBeenCalled()
    expect(dropEditorState).not.toHaveBeenCalled()
  })

  it('skips drafted and queued chats in Close Unmodified while closing clean files', async () => {
    const second = tab('chat:two', 'chat')
    unsentWork.mockImplementation(id => id === 'one' ? { draft: {} } : { queue: [{}] })
    split([file], [chat, second, tab('clean')])
    await useTabs.getState().closeUnmodified()
    expect(useTabs.getState().tabs).toEqual([file, chat, second])
    expect(confirm).not.toHaveBeenCalled()
    expect(onTabClosed).not.toHaveBeenCalled()
  })

  it('closes just one view of a shared chat without discarding its work', async () => {
    split([file, chat], [chat])
    unsentWork.mockReturnValue({ queue: [{}] })
    await useTabs.getState().closeAll()
    expectSinglePane([file.id, chat.id])
    expect(onTabClosed).not.toHaveBeenCalled()
    expect(confirm).not.toHaveBeenCalled()
  })

  it.each(['draft', 'queue'] as const)('rejects consent if the %s changes without a count change', async kind => {
    const work = () => kind === 'draft' ? { draft: {} } : { queue: [{}] }
    unsentWork.mockReturnValue(work())
    confirm.mockImplementationOnce(async () => {
      unsentWork.mockReturnValue(work())
      return true
    })
    await useTabs.getState().closeActive()
    expect(useTabs.getState().tabs).toEqual([file, chat])
    expect(onTabClosed).not.toHaveBeenCalled()
    expect(toast).toHaveBeenCalledWith('agent.close.changed', 'warning')
  })

  it('keeps a chat moved to a different pane during confirmation', async () => {
    unsentWork.mockReturnValue({ draft: {} })
    confirm.mockImplementationOnce(async () => {
      split([chat], [file])
      return true
    })
    await useTabs.getState().closeActive()
    expect(useTabs.getState().groups[0].order).toEqual([chat.id])
    expect(onTabClosed).not.toHaveBeenCalled()
    expect(toast).toHaveBeenCalledWith('agent.close.changed', 'warning')
  })

  it.each(['draft', 'run'] as const)('preserves new %s activity during file confirmation', async kind => {
    split([file], [chat, { ...tab('unsaved'), dirty: true }])
    const before = useTabs.getState()
    confirmUnsaved.mockImplementationOnce(async () => {
      if (kind === 'draft') unsentWork.mockReturnValue({ draft: {} })
      else isChatRunning.mockReturnValue(true)
      return 'discard'
    })
    await before.closeAll()
    expect(useTabs.getState().tabs).toBe(before.tabs)
    expect(onTabClosed).not.toHaveBeenCalled()
    expect(dropEditorState).not.toHaveBeenCalled()
    expect(toast).toHaveBeenCalledWith('agent.close.changed', 'warning')
  })
})

describe('running Agent close protection', () => {
  it('blocks single and bulk closes until the chat turn stops', async () => {
    isChatRunning.mockImplementation((id: string) => id === 'one')
    const before = useTabs.getState()
    await useTabs.getState().closeIn(chat.id, 'secondary')
    await useTabs.getState().closeAll()
    await useTabs.getState().closeOthers(chat.id)
    expect(useTabs.getState().tabs).toEqual(before.tabs)
    expect(useTabs.getState().groups).toEqual(before.groups)
    expect(onTabClosed).not.toHaveBeenCalled()

    isChatRunning.mockImplementation(() => false)
    await useTabs.getState().closeIn(chat.id, 'secondary')
    expect(onTabClosed).toHaveBeenCalledExactlyOnceWith('one')
  })

  it('allows force cleanup to close a running chat during workspace teardown', async () => {
    isChatRunning.mockImplementation((id: string) => id === 'one')
    await useTabs.getState().closeTabs([chat.id], { force: true })
    expect(useTabs.getState().tabs).toEqual([file])
    expect(onTabClosed).toHaveBeenCalledExactlyOnceWith('one')
  })
})


describe('replace a blank Agent tab with a history reference', () => {
  it.each(['row', 'column'] as const)('preserves the %s split, tab position and pin without closing a pane', orientation => {
    const blank = { ...tab('chat:empty', 'chat'), pinned: true }
    const other = tab('chat:other', 'chat')
    split([file], [blank, other], orientation)
    const ratio = useTabs.getState().splitRatio
    expect(useTabs.getState().replaceChatTab('empty', 'saved', '/repo', 'Saved conversation')).toBe(true)
    expect(useTabs.getState()).toMatchObject({
      splitOrientation: orientation, splitRatio: ratio, activeGroupId: 'secondary', activeId: 'chat:saved',
    })
    expect(useTabs.getState().groups[1]).toMatchObject({ order: ['chat:saved', 'chat:other'], activeId: 'chat:saved' })
    expect(useTabs.getState().tabs.find(tab => tab.id === 'chat:saved')).toMatchObject({ name: 'Saved conversation', pinned: true, root: '/repo' })
    expect(useTabs.getState().closedTabs).toEqual([])
    expect(onTabClosed).not.toHaveBeenCalled()
  })

  it('rejects root mismatches, a running source and duplicate target references', () => {
    split([file], [tab('chat:empty', 'chat')])
    expect(useTabs.getState().replaceChatTab('empty', 'saved', '/other', 'Saved')).toBe(false)
    isChatRunning.mockReturnValue(true)
    expect(useTabs.getState().replaceChatTab('empty', 'saved', '/repo', 'Saved')).toBe(false)
    isChatRunning.mockReturnValue(false)
    split([file], [tab('chat:empty', 'chat'), tab('chat:saved', 'chat')])
    expect(useTabs.getState().replaceChatTab('empty', 'saved', '/repo', 'Saved')).toBe(false)
    expect(useTabs.getState().groups[1].order).toEqual(['chat:empty', 'chat:saved'])
  })
})

describe('restore a history chat without disturbing an existing split', () => {
  it.each(['row', 'column'] as const)('joins a chat-bearing primary pane and keeps the %s split', orientation => {
    split([chat], [file], orientation)
    const ratio = useTabs.getState().splitRatio
    useTabs.getState().openChatForHistory('saved', '/repo', 'Saved conversation')
    expect(useTabs.getState()).toMatchObject({
      splitOrientation: orientation, splitRatio: ratio, activeGroupId: 'primary', activeId: 'chat:saved',
    })
    expect(useTabs.getState().groups[0]).toMatchObject({ order: ['chat:one', 'chat:saved'], activeId: 'chat:saved' })
    expect(useTabs.getState().groups[1]).toMatchObject({ order: ['file'], activeId: 'file' })
  })

  it('prefers the left chat pane when both sides already host chats', () => {
    split([chat], [tab('chat:other', 'chat')])
    useTabs.getState().openChatForHistory('saved', '/repo', 'Saved conversation')
    expect(useTabs.getState().groups[0].order).toEqual(['chat:one', 'chat:saved'])
    expect(useTabs.getState().groups[1].order).toEqual(['chat:other'])
    expect(useTabs.getState().activeGroupId).toBe('primary')
  })

  it('uses the left pane when a split has no chat yet', () => {
    split([file], [tab('file:other')])
    useTabs.getState().openChatForHistory('saved', '/repo', 'Saved conversation')
    expect(useTabs.getState().groups[0].order).toEqual(['file', 'chat:saved'])
    expect(useTabs.getState().groups[1].order).toEqual(['file:other'])
    expect(useTabs.getState().activeGroupId).toBe('primary')
  })

  it('keeps the familiar right-side split when no split exists', () => {
    useTabs.setState({
      tabs: [file], groups: [{ id: 'primary', order: [file.id], activeId: file.id }],
      activeId: file.id, activeGroupId: 'primary', splitOrientation: null, splitRatio: 0.5,
    })
    useTabs.getState().openChatForHistory('saved', '/repo', 'Saved conversation')
    expect(useTabs.getState()).toMatchObject({
      splitOrientation: 'row', activeGroupId: 'secondary', activeId: 'chat:saved',
    })
    expect(useTabs.getState().groups[1]).toMatchObject({ order: ['chat:saved'], activeId: 'chat:saved' })
  })

  it('activates an already open history chat without adding a duplicate tab', () => {
    split([file], [chat])
    useTabs.getState().openChatForHistory('one', '/repo', 'Conversation')
    expect(useTabs.getState().tabs).toHaveLength(2)
    expect(useTabs.getState().activeId).toBe('chat:one')
    expect(useTabs.getState().tabs.find(tab => tab.id === 'chat:one')?.name).toBe('Conversation')
  })
})

describe('unsupported files', () => {
  it('opens oversized logs in a bounded viewer only for explicit opens', async () => {
    const failure = { code: 'fs.tooLarge' }
    vi.mocked(api.readFile).mockRejectedValueOnce(failure).mockRejectedValueOnce(failure)
    await useTabs.getState().openFile('/repo', 'app.log', { quiet: true })
    expect(useViewer.getState().current).toBeNull()
    await useTabs.getState().openFile('/repo', 'app.log')
    expect(useViewer.getState().current).toEqual({ kind: 'log', root: '/repo', rel: 'app.log' })
    showViewer(null)
    expect(api.revealInFinder).not.toHaveBeenCalled()
  })

  const binary = { content: '', binary: true, size: 4, mtime: 7 }

  it.each(['binary', 'oversized'])('reveals a %s workspace file without opening a tab', async kind => {
    if (kind === 'binary') vi.mocked(api.readFile).mockResolvedValueOnce(binary)
    else vi.mocked(api.readFile).mockRejectedValueOnce({ code: 'fs.tooLarge' })
    await useTabs.getState().openFile('/repo', 'build/archive.zip')
    expect(api.revealInFinder).toHaveBeenCalledExactlyOnceWith('/repo', 'build/archive.zip')
    expect(createFileState).not.toHaveBeenCalled()
    expect(toast).not.toHaveBeenCalled()
  })

  it('reveals only the granted external file and stays silent on restore', async () => {
    const path = '/tmp/archive.zip'
    vi.mocked(api.grantFile).mockResolvedValue({ path, exists: true, size: 4, mtime: 7 })
    vi.mocked(api.readFile).mockResolvedValue(binary)
    await useTabs.getState().openExternalFile(path, { quiet: true })
    expect(api.revealInFinder).not.toHaveBeenCalled()
    await useTabs.getState().openExternalFile(path)
    expect(api.revealInFinder).toHaveBeenCalledExactlyOnceWith(path, '')
    expect(toast).not.toHaveBeenCalled()
  })

  it('reports a failed reveal once', async () => {
    vi.mocked(api.readFile).mockResolvedValueOnce(binary)
    vi.mocked(api.revealInFinder).mockRejectedValueOnce(new Error('reveal failed'))
    await useTabs.getState().openFile('/repo', 'archive.zip')
    expect(toast).toHaveBeenCalledExactlyOnceWith('Error: reveal failed', 'error')
  })
})

describe('external files', () => {
  it('grants exactly one file and keeps it out of the project tree', async () => {
    vi.mocked(api.grantFile).mockResolvedValue({
      path: '/tmp/tide-external-notes.md',
      size: 4,
      mtime: 7,
      exists: true,
    })
    vi.mocked(api.readFile).mockResolvedValue({
      content: '# hi',
      size: 4,
      mtime: 7,
      binary: false,
    })
    await useTabs.getState().openExternalFile('/tmp/tide-external-notes.md')
    const opened = useTabs.getState().tabs.find((item) => item.external)
    expect(opened).toMatchObject({
      root: '/tmp/tide-external-notes.md',
      rel: '',
      name: 'tide-external-notes.md',
      kind: 'file',
      temporary: false,
    })
    expect(useWorkspaceCalls.setActiveRoot).not.toHaveBeenCalled()
    expect(useWorkspaceCalls.requestTreeReveal).not.toHaveBeenCalled()
  })

  it('reads a granted restore file ahead but waits for the previous tab before activation', async () => {
    const path = '/tmp/next.md'
    vi.mocked(api.grantFile).mockResolvedValue({ path, size: 2, mtime: 7, exists: true })
    vi.mocked(api.readFile).mockResolvedValue({ content: 'hi', size: 2, mtime: 7, binary: false })
    let finish!: () => void
    const restoreAfter = new Promise<void>(resolve => { finish = resolve })
    const opening = useTabs.getState().openExternalFile(path, { quiet: true, restoreAfter })
    await Promise.resolve()
    expect(api.readFile).toHaveBeenCalledWith(path, '')
    expect(createFileState).not.toHaveBeenCalled()
    finish()
    await opening
    expect(api.readFile).toHaveBeenCalledOnce()
    expect(useTabs.getState().activeId).toBe(fileTabId(path, ''))
  })

  it('reuses free untitled numbers without reusing editor IDs or renaming restored drafts', async () => {
    const { openUntitled, close } = useTabs.getState()
    const restored = openUntitled({ seq: 2, text: 'draft' })
    const first = openUntitled()
    const third = openUntitled()
    const find = (id: string) => useTabs.getState().tabs.find(tab => tab.id === id)!
    expect(tabTitle(find(first))).toBe('tab.untitledBase')
    expect(tabTitle(find(restored))).toBe('tab.untitledName')
    expect(find(third).seq).toBe(3)
    await close(first)
    const replacement = openUntitled()
    expect(replacement).not.toBe(first)
    expect(find(replacement).seq).toBe(1)
    expect(find(restored).seq).toBe(2)
  })

  it('keeps edits made while Save As writes the previous snapshot', async () => {
    const id = useTabs.getState().openUntitled({ text: 'before' })
    vi.mocked(saveDialog).mockResolvedValue('/tmp/notes.txt')
    vi.mocked(api.grantFile).mockResolvedValue({ path: '/tmp/notes.txt', size: 0, mtime: 0, exists: false })
    vi.mocked(api.writeFile).mockImplementationOnce(async () => {
      vi.mocked(getEditorState).mockReturnValue(editorDoc('after'))
      return { size: 6, mtime: 1 }
    })
    expect(await useTabs.getState().saveAs(id)).toBe(false)
    expect(useTabs.getState().tabs.find(tab => tab.id === id)?.dirty).toBe(true)
    expect(recoveryDocument(id)?.toString()).toBe('after')
  })

  it('saves an Untitled buffer outside the project and reopens it as an external tab', async () => {
    vi.mocked(saveDialog).mockResolvedValue('/tmp/tide-untitled.txt')
    vi.mocked(api.grantFile).mockResolvedValue({
      path: '/tmp/tide-untitled.txt',
      size: 0,
      mtime: 0,
      exists: false,
    })
    vi.mocked(api.writeFile).mockResolvedValue({ size: 2, mtime: 1 })
    vi.mocked(api.readFile).mockResolvedValue({
      content: 'x\n',
      size: 2,
      mtime: 1,
      binary: false,
    })
    const id = useTabs.getState().openUntitled()
    expect(await useTabs.getState().saveAs(id)).toBe(true)
    expect(api.grantFile).toHaveBeenCalledWith('/tmp/tide-untitled.txt')
    expect(api.writeFile).toHaveBeenCalledWith('/tmp/tide-untitled.txt', '', '')
    expect(useTabs.getState().tabs.some((item) => item.external && item.root === '/tmp/tide-untitled.txt')).toBe(true)
  })
})


describe('manual formatting', () => {
  const stateWith = (text: string) => {
    const lines = text.split('\n')
    const doc = {
      toString: () => text,
      length: text.length,
      lines: lines.length,
      lineAt(pos: number) {
        let from = 0
        for (let i = 0; i < lines.length; i += 1) {
          const to = from + lines[i].length
          if (pos <= to || i === lines.length - 1) return { from, to, number: i + 1 }
          from = to + 1
        }
        return { from: 0, to: 0, number: 1 }
      },
    }
    const cursor = { anchor: 0, head: 0 }
    return {
      doc,
      selection: { ranges: [cursor], mainIndex: 0, main: cursor },
      update: () => ({ state: null }),
    } as never
  }
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(new Date('2030-01-01T00:00:00Z'))
  })

  it('shows an unchanged toast instead of rewriting identical output', async () => {
    useTabs.setState({ activeId: file.id, formatting: false })
    const state = stateWith('const x = 1')
    vi.mocked(getEditorState).mockReturnValue(state)
    vi.mocked(formatWithSelectedTool).mockResolvedValue({
      text: 'const x = 1', changed: false, error: null, source: 'system',
    })
    await expect(useTabs.getState().formatActive()).resolves.toBe(false)
    expect(toast).toHaveBeenCalledWith('toast.formatUnchanged', 'info')
  })

  it('does not replace text typed while the formatter was running', async () => {
    useTabs.setState({ activeId: file.id, formatting: false })
    vi.mocked(getEditorState)
      .mockReturnValueOnce(stateWith('const x=1'))
      .mockReturnValueOnce(stateWith('const x=1 // typed'))
    vi.mocked(formatWithSelectedTool).mockResolvedValue({
      text: 'const x = 1', changed: true, error: null, source: 'system',
    })
    await expect(useTabs.getState().formatActive()).resolves.toBe(false)
    expect(toast).toHaveBeenCalledWith('toast.formatChanged', 'info')
    expect(api.writeFile).not.toHaveBeenCalled()
  })

  it('formats the tab named by the editor context menu, not whichever tab is globally active', async () => {
    const other = tab('other')
    useTabs.setState({
      tabs: [file, other],
      groups: [{ id: 'primary', order: [file.id, other.id], activeId: other.id }],
      activeId: other.id,
      formatting: false,
    })
    vi.mocked(getEditorState).mockReturnValue(stateWith('const x=1'))
    vi.mocked(formatWithSelectedTool).mockResolvedValue({
      text: 'const x = 1', changed: true, error: null, source: 'system',
    })
    await expect(useTabs.getState().formatActive(file.id)).resolves.toBe(true)
    expect(formatWithSelectedTool).toHaveBeenCalledWith('/repo', 'file.ts', 'const x=1')
  })

  it('drops the split mirror and bumps stateEpoch when formatting a shared tab', async () => {
    split([file], [file])
    const beforeEpoch = useTabs.getState().stateEpoch
    const nowSpy = vi.spyOn(Date, 'now').mockReturnValue(Date.now() + 1000)
    try {
      vi.mocked(getEditorState).mockReturnValue(stateWith('const x=1'))
      vi.mocked(formatWithSelectedTool).mockResolvedValue({
        text: 'const x = 1', changed: true, error: null, source: 'system',
      })
      await expect(useTabs.getState().formatActive(file.id)).resolves.toBe(true)
      expect(dropEditorState).toHaveBeenCalledWith(`${file.id}@secondary`)
      expect(useTabs.getState().stateEpoch).toBe(beforeEpoch + 1)
    } finally {
      nowSpy.mockRestore()
    }
  })
})

describe('openFile reveal control', () => {
  it('opens dependency imports without revealing the hidden node_modules branch', async () => {
    const dependency: Tab = {
      ...tab('dependency'),
      id: fileTabId('/repo', 'node_modules/pkg/index.js'),
      root: '/repo',
      rel: 'node_modules/pkg/index.js',
      name: 'index.js',
    }
    split([dependency], [chat])

    signals.onOpenImport('/repo', dependency.rel)

    await vi.waitFor(() => expect(useTabs.getState().activeId).toBe(dependency.id))
    expect(useWorkspaceCalls.requestTreeReveal).not.toHaveBeenCalled()
  })
})

describe('diff reveal requests', () => {
  it('bumps the reveal nonce for new and already open diffs and clears it on close', async () => {
    split([file], [chat])
    const id = diffTabId('/repo', 'staged.ts', true)

    await useTabs.getState().openDiff('/repo', 'staged.ts', true)
    expect(useTabs.getState().diffReveal[id]).toBe(1)

    await useTabs.getState().openDiff('/repo', 'staged.ts', true)
    expect(useTabs.getState().diffReveal[id]).toBe(2)
    expect(useTabs.getState().tabs.filter((candidate) => candidate.id === id)).toHaveLength(1)

    await useTabs.getState().close(id, true)
    expect(useTabs.getState().diffReveal[id]).toBeUndefined()
  })
})

describe('tab store regressions', () => {
  it('moves the active tab to the opposite group when already split with move=true', async () => {
    const other = tab('other')
    split([file], [chat, other])
    await useTabs.getState().split('column', true)
    expect(useTabs.getState().splitOrientation).toBe('column')
    expect(useTabs.getState().groups.find((g) => g.id === 'primary')?.order).toContain(other.id)
    expect(useTabs.getState().groups.find((g) => g.id === 'secondary')?.order).not.toContain(other.id)
  })

  it('keeps the active tab when closing an inactive shared tab in a group', async () => {
    const other = tab('other')
    split([file, other], [file])
    await useTabs.getState().closeIn(file.id, 'primary')
    expect(useTabs.getState().groups.find((g) => g.id === 'primary')?.activeId).toBe(other.id)
  })

  it('updates activeGroupId when opening an untitled tab in a specific group', () => {
    split([file], [chat])
    const id = useTabs.getState().openUntitled({ groupId: 'primary' })
    expect(useTabs.getState().activeId).toBe(id)
    expect(useTabs.getState().activeGroupId).toBe('primary')
  })

  it('preserves scroll by not emitting a reveal when activating an external tab', () => {
    const external: Tab = { ...tab('ext'), root: '/tmp/ext.ts', rel: '', name: 'ext.ts', external: true }
    useTabs.setState({
      tabs: [file, external],
      groups: [{ id: 'primary', order: [file.id, external.id], activeId: file.id }],
      activeGroupId: 'primary',
      activeId: file.id,
      splitOrientation: null,
      cursors: { [external.id]: { line: 12, col: 4 } },
      reveal: null,
    })
    useTabs.getState().activate(external.id)
    expect(useTabs.getState().activeId).toBe(external.id)
    expect(useTabs.getState().reveal).toBeNull()
  })

  it('prevents moving unpinned tabs before pinned tabs or pinned tabs after unpinned tabs', () => {
    const p1 = { ...tab('p1'), pinned: true }
    const p2 = { ...tab('p2'), pinned: true }
    const u1 = tab('u1')
    const u2 = tab('u2')
    useTabs.setState({
      tabs: [p1, p2, u1, u2],
      groups: [{ id: 'primary', order: ['p1', 'p2', 'u1', 'u2'], activeId: 'u1' }],
      activeGroupId: 'primary',
      activeId: 'u1',
      splitOrientation: null,
    })
    useTabs.getState().moveTab('primary', 2, 0)
    expect(useTabs.getState().groups[0].order).toEqual(['p1', 'p2', 'u1', 'u2'])
    useTabs.getState().moveTab('primary', 1, 3)
    expect(useTabs.getState().groups[0].order).toEqual(['p1', 'p2', 'u1', 'u2'])
    useTabs.getState().moveTab('primary', 3, 0)
    expect(useTabs.getState().groups[0].order).toEqual(['p1', 'p2', 'u2', 'u1'])
    useTabs.getState().moveTab('primary', 0, 3)
    expect(useTabs.getState().groups[0].order).toEqual(['p2', 'p1', 'u2', 'u1'])
  })

  it('allows jumpToLine on untitled tabs', () => {
    vi.mocked(getEditorState).mockReturnValue(null)
    const id = useTabs.getState().openUntitled()
    useTabs.setState({ reveal: null })
    useTabs.getState().jumpToLine(5, 3)
    expect(useTabs.getState().reveal).toMatchObject({ tabId: id, line: 5, col: 3, caret: true })
  })

  it('bumps diffEpoch for file and git-graph tabs during full refreshFromDisk', async () => {
    vi.mocked(api.statFile).mockResolvedValue({ size: 0, mtime: 0 })
    const graph = tab('git-graph:/repo', 'git-graph')
    useTabs.setState({
      tabs: [file],
      groups: [{ id: 'primary', order: [file.id], activeId: file.id }],
      activeGroupId: 'primary',
      activeId: file.id,
      splitOrientation: null,
      diffEpoch: {},
    })
    await useTabs.getState().refreshFromDisk('/repo')
    expect(useTabs.getState().diffEpoch['/repo']).toBe(1)

    useTabs.setState({
      tabs: [graph],
      groups: [{ id: 'primary', order: [graph.id], activeId: graph.id }],
      activeId: graph.id,
    })
    await useTabs.getState().refreshFromDisk('/repo')
    expect(useTabs.getState().diffEpoch['/repo']).toBe(2)
  })

  it('notifies signals.onSaved after saveAs writes inside a workspace root', async () => {
    useWorkspaceCalls.roots = [{ id: '/repo', isGitRepo: true }]
    vi.mocked(saveDialog).mockResolvedValue('/repo/src/new-file.ts')
    vi.mocked(api.createEntry).mockResolvedValue(undefined as never)
    vi.mocked(api.writeFile).mockResolvedValue({ size: 0, mtime: 1 })
    vi.mocked(api.readFile).mockResolvedValue({ content: '', size: 0, mtime: 1, binary: false })
    const onSaved = vi.spyOn(signals, 'onSaved')
    const id = useTabs.getState().openUntitled()
    expect(await useTabs.getState().saveAs(id)).toBe(true)
    expect(onSaved).toHaveBeenCalledWith('/repo', 'src/new-file.ts')
    onSaved.mockRestore()
  })
})


function editorDoc(text: string) {
  return { doc: { toString: () => text, length: text.length } } as never
}

it('marks a dirty tab when disk changed and keeps quiet auto-save from overwriting it', async () => {
  const dirty: Tab = { ...tab('dirty'), rel: 'dirty.ts', dirty: true, mtime: 10, size: 3 }
  useTabs.setState({ tabs: [dirty], groups: [{ id: 'primary', order: ['dirty'], activeId: 'dirty' }], activeId: 'dirty', activeGroupId: 'primary' })
  vi.mocked(api.statFile).mockResolvedValue({ mtime: 11, size: 4 })
  vi.mocked(api.writeFile).mockResolvedValue({ size: 4, mtime: 12 })
  vi.mocked(getEditorState).mockReturnValue(editorDoc('new'))

  expect(await useTabs.getState().checkDiskChanged('dirty')).toBe(true)
  expect(useTabs.getState().tabs[0].diskChanged).toBe(true)
  expect(await useTabs.getState().save('dirty', { quiet: true })).toBe(false)
  expect(api.writeFile).not.toHaveBeenCalled()
})

it('confirms before a manual save overwrites an externally changed file', async () => {
  const dirty: Tab = { ...tab('dirty'), rel: 'dirty.ts', dirty: true, mtime: 10, size: 3 }
  useTabs.setState({ tabs: [dirty], groups: [{ id: 'primary', order: ['dirty'], activeId: 'dirty' }], activeId: 'dirty', activeGroupId: 'primary' })
  vi.mocked(api.statFile).mockResolvedValue({ mtime: 11, size: 4 })
  vi.mocked(api.writeFile).mockResolvedValue({ size: 5, mtime: 20 })
  vi.mocked(getEditorState).mockReturnValue(editorDoc('new'))

  expect(await useTabs.getState().save('dirty')).toBe(true)
  expect(confirm).toHaveBeenCalledWith(expect.objectContaining({ danger: true }))
  expect(api.writeFile).toHaveBeenCalledWith('/repo', 'dirty.ts', 'new')
  expect(useTabs.getState().tabs[0]).toMatchObject({ mtime: 20, size: 5, diskChanged: false })
})

describe('external change comparison', () => {
  const id = fileTabId('/repo', 'draft.ts')
  const dirty: Tab = { ...tab(id), rel: 'draft.ts', mtime: 5, size: 3, dirty: true, diskChanged: true }
  const disk = { content: 'disk\r\n', size: 6, mtime: 10, binary: false }
  beforeEach(() => {
    split([dirty], [])
    vi.mocked(api.statFile).mockResolvedValue({ size: disk.size, mtime: disk.mtime })
    vi.mocked(api.readFile).mockResolvedValue(disk)
    vi.mocked(getEditorState).mockReturnValue(EditorState.create({ doc: 'mine\n' }))
  })
  async function compare() {
    const result = await loadDiskComparison(id)
    if ('error' in result) throw new Error(result.error)
    return result
  }

  it('prevents formatting from mutating a draft before a user can compare it', async () => {
    Object.assign(testSettings, { formatMode: 'onSave', insertFinalNewline: true })
    split([{ ...dirty, diskChanged: false }], [])
    confirm.mockResolvedValueOnce(false)
    expect(await useTabs.getState().save(id)).toBe(false)
    expect(confirm).toHaveBeenCalledWith(expect.objectContaining({ compareTabId: id }))
    expect(formatWithSelectedTool).not.toHaveBeenCalled()
    expect(api.writeFile).not.toHaveBeenCalled()
  })

  it('installs the reviewed disk baseline and leaves a mixed result dirty and unwritten', async () => {
    const snapshot = await compare()
    expect(snapshot.comparison.disk).toEqual(['disk\n'])
    expect(await snapshot.apply('mine\ndisk\n')).toBe(true)
    expect(vi.mocked(cacheEditorState).mock.calls.at(-1)?.[1].doc.toString()).toBe('mine\ndisk\n')
    expect(vi.mocked(markCleanDoc).mock.calls.at(-1)?.[1].toString()).toBe('disk\n')
    expect(useTabs.getState().tabs[0]).toMatchObject({ dirty: true, diskChanged: false, eol: 'crlf', mtime: 10 })
    expect(api.writeFile).not.toHaveBeenCalled()
    expect(await snapshot.apply('mine\n')).toBe(false)
  })

  it('accepts the disk version without writing and clears both flags', async () => {
    expect(await (await compare()).apply('disk\n')).toBe(true)
    expect(useTabs.getState().tabs[0]).toMatchObject({ dirty: false, diskChanged: false, size: 6 })
    expect(api.writeFile).not.toHaveBeenCalled()
  })

  it('compares an externally granted file using its exact path, without opening its directory', async () => {
    const root = '/elsewhere/single.ts'
    const external = { ...dirty, id: fileTabId(root, ''), root, rel: '', external: true, diskChanged: false }
    split([external], [])
    expect(await useTabs.getState().checkDiskChanged(external.id)).toBe(true)
    const snapshot = await loadDiskComparison(external.id)
    expect(snapshot).toHaveProperty('comparison')
    expect(api.statFile).toHaveBeenCalledWith(root, '')
    expect(api.readFile).toHaveBeenCalledExactlyOnceWith(root, '')
    expect(api.writeFile).not.toHaveBeenCalled()
  })

  it('resumes enabled auto-save only after accepting the reviewed baseline', async () => {
    vi.useFakeTimers()
    try {
      testSettings.autoSave = true
      vi.mocked(api.writeFile).mockResolvedValue({ size: 6, mtime: 20 })
      const snapshot = await compare()
      await vi.advanceTimersByTimeAsync(2000)
      expect(api.writeFile).not.toHaveBeenCalled()
      expect(await snapshot.apply('mine\n')).toBe(true)
      expect(api.writeFile).not.toHaveBeenCalled()
      await vi.advanceTimersByTimeAsync(2000)
      expect(api.writeFile).toHaveBeenCalledExactlyOnceWith('/repo', 'draft.ts', 'mine\r\n', true)
      expect(useTabs.getState().tabs[0].dirty).toBe(false)
    } finally {
      vi.useRealTimers()
    }
  })

  it('rejects disk drift even when size and timestamp match, and rejects changed or closed buffers', async () => {
    const snapshot = await compare()
    vi.mocked(api.readFile).mockResolvedValueOnce({ ...disk, content: 'next\r\n' })
    expect(await snapshot.apply('mixed')).toBe(false)
    const pending = snapshot.apply('mixed')
    vi.mocked(getEditorState).mockReturnValue(EditorState.create({ doc: 'later' }))
    expect(await pending).toBe(false)
    expect(useTabs.getState().tabs[0].diskChanged).toBe(true)
    const latest = await compare()
    split([], [])
    expect(await latest.apply('mixed')).toBe(false)
    expect(markCleanDoc).not.toHaveBeenCalled()
    expect(api.writeFile).not.toHaveBeenCalled()
  })

  it('does not replace a remounted diff draft with the result for its former owner', async () => {
    split([{ ...dirty, kind: 'diff', staged: false }], [])
    const draft = { read: () => 'mine', apply: vi.fn() }
    const release = registerDiffDraft(id, vi.fn(), draft)
    const snapshot = await compare()
    const remove = registerDiffDraft(id, vi.fn(), { ...draft })
    release()
    try {
      expect(await snapshot.apply('merged')).toBe(false)
      expect(draft.apply).not.toHaveBeenCalled()
    } finally {
      remove()
    }
  })

  it('refuses binary or oversized snapshots without clearing the conflict marker', async () => {
    vi.mocked(api.readFile).mockResolvedValueOnce({ ...disk, binary: true })
    expect(await loadDiskComparison(id)).toEqual({ error: 'diff.binary' })
    vi.mocked(api.statFile).mockResolvedValueOnce({ size: budget.largeFileBytes() + 1, mtime: 11 })
    expect(await loadDiskComparison(id)).toEqual({ error: 'diskCompare.large' })
    expect(api.readFile).toHaveBeenCalledOnce()
    expect(useTabs.getState().tabs[0].diskChanged).toBe(true)
  })
})

it('saves the buffer verbatim when asked to skip all formatting', async () => {
  const content = 'const value = 1;  '
  const dirty: Tab = { ...tab('dirty'), rel: 'dirty.ts', dirty: true, mtime: 10, size: content.length }
  useTabs.setState({ tabs: [dirty], groups: [{ id: 'primary', order: ['dirty'], activeId: 'dirty' }], activeId: 'dirty', activeGroupId: 'primary' })
  Object.assign(testSettings, { formatMode: 'onSave', trimTrailingWhitespace: true, insertFinalNewline: true })
  vi.mocked(api.statFile).mockResolvedValue({ mtime: 10, size: content.length })
  vi.mocked(api.writeFile).mockResolvedValue({ size: content.length, mtime: 11 })
  const serialize = vi.fn(() => content)
  vi.mocked(getEditorState).mockReturnValue({ doc: { toString: serialize, length: content.length } } as never)

  expect(await useTabs.getState().save('dirty', { skipFormatting: true })).toBe(true)
  expect(enforceEditorBudget).toHaveBeenCalledOnce()
  expect(serialize).toHaveBeenCalledOnce()

  expect(formatWithSelectedTool).not.toHaveBeenCalled()
  expect(api.writeFile).toHaveBeenCalledWith('/repo', 'dirty.ts', content)
})

it('keeps the saved disk metadata while typing continues during the write', async () => {
  const dirty: Tab = { ...tab('dirty'), rel: 'dirty.ts', dirty: true, mtime: 10, size: 3 }
  useTabs.setState({ tabs: [dirty], groups: [{ id: 'primary', order: ['dirty'], activeId: 'dirty' }], activeId: 'dirty', activeGroupId: 'primary' })
  vi.mocked(api.statFile).mockResolvedValue({ mtime: 10, size: 3 })
  vi.mocked(getEditorState).mockReturnValue(editorDoc('one'))
  vi.mocked(api.writeFile).mockImplementationOnce(async () => {
    vi.mocked(getEditorState).mockReturnValue(editorDoc('two'))
    return { size: 4, mtime: 30 }
  })

  expect(await useTabs.getState().save('dirty')).toBe(true)
  expect(enforceEditorBudget).not.toHaveBeenCalled()
  expect(useTabs.getState().tabs[0]).toMatchObject({ dirty: true, mtime: 30, size: 4 })
})

it('clears the external-change marker when reloading from disk', async () => {
  const id = fileTabId('/repo', 'dirty.ts')
  const dirty: Tab = { ...tab(id), id, rel: 'dirty.ts', dirty: true, diskChanged: true, mtime: 10, size: 3 }
  useTabs.setState({ tabs: [dirty], groups: [{ id: 'primary', order: [id], activeId: id }], activeId: id, activeGroupId: 'primary' })
  vi.mocked(api.readFile).mockResolvedValue({ content: 'disk', size: 4, mtime: 20, binary: false })
  vi.mocked(createFileState).mockResolvedValue({} as never)

  await useTabs.getState().reload('/repo', 'dirty.ts')
  expect(useTabs.getState().tabs[0]).toMatchObject({ dirty: false, diskChanged: false, mtime: 20, size: 4 })
})

it.each(['before', 'during'])('protects edits made %s the reload after search replacement', async when => {
  const id = fileTabId('/repo', 'source.ts')
  split([{ ...tab(id), rel: 'source.ts', mtime: 10 }], [chat])
  const edit = () => {
    vi.mocked(getEditorState).mockReturnValue(editorDoc('mine'))
    useTabs.getState().markDirty(id)
  }
  vi.mocked(api.readFile).mockResolvedValueOnce({ content: 'disk', size: 4, mtime: 20, binary: false })
  if (when === 'before') edit()
  const reading = useTabs.getState().reload('/repo', 'source.ts', { silent: true })
  if (when === 'during') edit()
  await reading
  expect(useTabs.getState().tabs[0]).toMatchObject({ dirty: true, diskChanged: true, mtime: 10 })
  expect(recoveryDocument(id)?.toString()).toBe('mine')
  expect(createFileState).not.toHaveBeenCalled()
  expect(dropEditorState).not.toHaveBeenCalled()
  expect(await useTabs.getState().save(id, { quiet: true })).toBe(false)
})

it('retains edits made while a confirmed disk reload loads the language', async () => {
  const id = fileTabId('/repo', 'source.ts')
  split([{ ...tab(id), rel: 'source.ts', dirty: true, diskChanged: true, mtime: 10 }], [chat])
  vi.mocked(getEditorState).mockReturnValue(editorDoc('before'))
  vi.mocked(api.readFile).mockResolvedValueOnce({ content: 'disk', size: 4, mtime: 20, binary: false })
  vi.mocked(createFileState).mockImplementationOnce(async (_opts, replaceIf) => {
    expect(replaceIf()).toBe(true)
    vi.mocked(getEditorState).mockReturnValue(editorDoc('after'))
    expect(replaceIf()).toBe(false)
    return null
  })
  await useTabs.getState().reload('/repo', 'source.ts')
  expect(useTabs.getState().tabs[0]).toMatchObject({ dirty: true, diskChanged: true, mtime: 10 })
  expect(recoveryDocument(id)?.toString()).toBe('after')
  expect(dropEditorState).not.toHaveBeenCalled()
  expect(toast).toHaveBeenCalledWith('diskCompare.stale', 'warning')
})

it('reloads a tab with its remembered cursor so a background state does not snap to line 1', async () => {
  const id = fileTabId('/repo', 'cursor.ts')
  const file: Tab = { ...tab(id), id, rel: 'cursor.ts', dirty: false, mtime: 10, size: 3 }
  useTabs.setState({
    tabs: [file], groups: [{ id: 'primary', order: [id], activeId: id }], activeId: id, activeGroupId: 'primary',
    cursors: { [id]: { line: 40, col: 7 } },
  })
  vi.mocked(api.readFile).mockResolvedValue({ content: 'disk', size: 4, mtime: 20, binary: false })
  vi.mocked(createFileState).mockResolvedValue({} as never)

  await useTabs.getState().reload('/repo', 'cursor.ts')
  expect(createFileState).toHaveBeenCalledWith(expect.objectContaining({ cursor: { line: 40, col: 7 } }), expect.any(Function))
})

it('keeps the current position on a manual reload instead of jumping to line 1', async () => {
  const id = fileTabId('/repo', 'manual.ts')
  const file: Tab = { ...tab(id), id, rel: 'manual.ts', dirty: false, mtime: 10, size: 3 }
  useTabs.setState({
    tabs: [file], groups: [{ id: 'primary', order: [id], activeId: id }], activeId: id, activeGroupId: 'primary',
    reveal: null,
  })
  vi.mocked(api.readFile).mockResolvedValue({ content: 'disk', size: 4, mtime: 20, binary: false })
  vi.mocked(createFileState).mockResolvedValue({} as never)

  await useTabs.getState().reload('/repo', 'manual.ts')
  expect(useTabs.getState().reveal).toBeNull()
})

it('checks dirty files in bounded batches, prioritizes visible tabs and reports once', async () => {
  const dirty = Array.from({ length: 9 }, (_, i) => ({
    ...tab(String(i)), rel: `src/${i}.ts`, dirty: true, mtime: 10, size: 3,
  }))
  split(dirty, [])
  vi.mocked(api.statFile).mockResolvedValue({ mtime: 11, size: 4 })
  const refresh = useTabs.getState().refreshFromDisk('/repo', { paths: ['src'] })
  expect(api.statFile).toHaveBeenCalledTimes(6)
  expect(api.statFile).toHaveBeenNthCalledWith(1, '/repo', 'src/8.ts')
  await refresh
  expect(useTabs.getState().tabs.every(item => item.diskChanged)).toBe(true)
  expect(toast).toHaveBeenCalledExactlyOnceWith('toast.diskChanged', 'error')
})

it('matches related paths on segment boundaries and only exact files on forced refresh', async () => {
  const files = ['src/a', 'src/a/b', 'src/ab', 'src/c'].map(rel => ({ ...tab(rel), rel }))
  split(files, [])
  vi.mocked(api.statFile).mockResolvedValue({ mtime: 10, size: 3 })
  await useTabs.getState().refreshFromDisk('/repo', { paths: ['src/a/b/file'] })
  expect(vi.mocked(api.statFile).mock.calls.map(call => call[1]).sort()).toEqual(['src/a', 'src/a/b'])
  vi.mocked(api.statFile).mockClear()
  await useTabs.getState().refreshFromDisk('/repo', { paths: ['src/a'], force: true })
  expect(api.statFile).toHaveBeenCalledExactlyOnceWith('/repo', 'src/a')
})

it('stats only touched diffs absent from all Git status groups', async () => {
  const paths = ['a', 'b', 'c', 'd', 'e']
  split([...paths, 'untouched'].map(rel => ({ ...tab(rel, 'diff'), rel })), [])
  vi.mocked(api.statFile).mockResolvedValue({ mtime: 10, size: 3 })
  await useTabs.getState().syncDiffTabs('/repo', {
    isRepo: true, branch: 'main', head: '', ahead: 0, behind: 0,
    operation: null, pendingMessage: '', error: null,
    staged: [{ path: 'a', status: 'A' }], changes: [{ path: 'b', status: 'M' }],
    untracked: [{ path: 'c', status: '?' }], conflicts: [{ path: 'd', status: 'UU' }],
  }, paths)
  expect(api.statFile).toHaveBeenCalledExactlyOnceWith('/repo', 'e')
})

describe('restart and recovery', () => {
  it('keeps the active file outside the restore budget, its caret and per-tab preferences without reading text', async () => {
    split([], [])
    const count = budget.restoredTabs()
    const saved = Array.from({ length: count + 3 }, (_, index) => ({
      rel: `src/file-${index}.ts`, line: index + 1, col: 5, pinned: index === 0, wordWrap: index === 0,
    }))
    const active = saved.at(-1)!
    vi.mocked(api.statFile).mockResolvedValue({ size: 400, mtime: 3 })
    let ready!: () => void
    const tree = new Promise<void>(resolve => { ready = resolve })
    const restoring = useTabs.getState().restoreOpenTabs('/repo', saved, active.rel, tree)
    expect(api.statFile).toHaveBeenCalled()
    expect(useTabs.getState().tabs).toHaveLength(0)
    ready()
    await restoring
    const state = useTabs.getState()
    const id = fileTabId('/repo', active.rel)
    expect(state.activeId).toBe(id)
    expect(state.tabs).toHaveLength(count)
    expect(state.tabs[0]).toMatchObject({ pinned: true, wordWrap: true })
    expect(state.tabs.at(-1)).toMatchObject({ id, wordWrap: false })
    expect(state.cursors[id]).toEqual({ line: active.line, col: 5 })
    expect(api.statFile).toHaveBeenCalledTimes(count)
    expect(api.readFile).not.toHaveBeenCalled()
  })

  it.each(['', 'unsaved text'])('opens a separate copy with no write target for %j', async text => {
    const recoveredFrom = { root: '/repo', rel: 'src/original.ts' }
    const id = useTabs.getState().openUntitled({ text, recoveredFrom })
    expect(useTabs.getState().tabs.find(tab => tab.id === id)).toMatchObject({
      kind: 'untitled', root: '', rel: '', dirty: true, recoveredFrom,
    })
    expect(recoveryDocument(id)?.toString()).toBe(text)
    vi.mocked(saveDialog).mockResolvedValueOnce(null)
    expect(await useTabs.getState().save(id)).toBe(false)
    expect(api.writeFile).not.toHaveBeenCalled()
    await useTabs.getState().close(id, true)
    expect(recoveryDocument(id)).toBeUndefined()
  })
})

it.each(['edit', 'reopen', 'newer refresh'])('ignores a late disk payload after %s', async reason => {
  split([file], [])
  const state = EditorState.create({ doc: 'before' })
  vi.mocked(getEditorState).mockReturnValue(state)
  vi.mocked(api.statFile).mockResolvedValue({ size: 4, mtime: 8 })
  vi.mocked(api.readFile).mockImplementationOnce(async () => {
    if (reason === 'edit') {
      vi.mocked(getEditorState).mockReturnValue(EditorState.create({ doc: 'mine' }))
      useTabs.getState().markDirty(file.id)
    } else if (reason === 'reopen') {
      split([{ ...file }], [])
    } else {
      vi.mocked(api.statFile).mockResolvedValueOnce({ size: 4, mtime: 9 })
      vi.mocked(api.readFile).mockResolvedValueOnce({ binary: true, content: '', size: 4, mtime: 9 })
      await useTabs.getState().refreshFromDisk('/repo')
    }
    return { content: 'late', size: 4, mtime: 8, binary: false }
  })
  await useTabs.getState().refreshFromDisk('/repo')
  expect(api.readFile).toHaveBeenCalled()
  expect(createFileState).not.toHaveBeenCalled()
  expect(dropEditorState).not.toHaveBeenCalled()
  expect(useTabs.getState().tabs[0]).toMatchObject({ mtime: 0, dirty: reason === 'edit' })
})

it('publishes changed background tabs together without reading their contents', async () => {
  const tabs = Array.from({ length: 12 }, (_, i) => tab('item-' + i))
  split([...tabs, chat], [])
  vi.mocked(api.statFile).mockResolvedValue({ size: 4, mtime: 8 })
  const changes = vi.fn()
  const stop = useTabs.subscribe((next, previous) => {
    if (next.tabs !== previous.tabs) changes()
  })
  try {
    await useTabs.getState().refreshFromDisk('/repo')
    expect(changes).toHaveBeenCalledOnce()
    expect(useTabs.getState().tabs.filter(item => item.mtime === 8)).toHaveLength(tabs.length)
    expect(api.readFile).not.toHaveBeenCalled()
  } finally {
    stop()
  }
})
