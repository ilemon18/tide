import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { Tab, TabGroup, TabGroupId, SplitOrientation } from './tabs'

vi.mock('@tauri-apps/plugin-dialog', () => ({ save: vi.fn() }))
vi.mock('../lib/ipc', () => ({
  api: {
    grantFile: vi.fn(),
    readFile: vi.fn(),
    statFile: vi.fn(),
    writeFile: vi.fn(),
    createEntry: vi.fn(),
  },
  errorText: String,
}))
vi.mock('../i18n', () => ({ t: (key: string) => key, tp: (key: string) => key }))
vi.mock('../editor/stateCache', () => ({
  cacheEditorState: vi.fn(), clearEditorStates: vi.fn(), createFileState: vi.fn(),
  dropEditorState: vi.fn(), getEditorState: vi.fn(), markCleanDoc: vi.fn(),
  reconfigureTheme: vi.fn(), rekeyEditorState: vi.fn(), setEditorRel: vi.fn(), setWordWrap: vi.fn(),
}))
vi.mock('../editor/viewRef', () => ({ getEditorView: () => null }))
vi.mock('../editor/mirror', () => ({ createMirrorState: vi.fn(), forwardDocChange: vi.fn() }))
vi.mock('../editor/scrollMemory', () => ({
  dropScrollRatio: vi.fn(), forgetScrollForTab: vi.fn(), handOffScrollRatio: vi.fn(), rekeyScroll: vi.fn(),
}))
vi.mock('../editor/conflicts', () => ({ conflictField: {}, looksLikeConflict: () => false }))
vi.mock('../lib/formatting', () => ({ formatWithSelectedTool: vi.fn() }))
vi.mock('./settings', () => ({ useSettings: { getState: () => ({ autoSave: false, formatTool: 'auto', formatMode: 'manual' }) } }))
const { useWorkspaceCalls, confirmUnsaved, toast, onTabClosed, isChatRunning } = vi.hoisted(() => ({
  useWorkspaceCalls: { setActiveRoot: vi.fn(), requestTreeReveal: vi.fn(), roots: [] as { id: string; isGitRepo: boolean }[] },
  confirmUnsaved: vi.fn(),
  toast: vi.fn(),
  onTabClosed: vi.fn(),
  isChatRunning: vi.fn<(id: string) => boolean>(() => false),
}))
vi.mock('./workspace', () => ({
  useWorkspace: {
    getState: () => ({
      setActiveRoot: useWorkspaceCalls.setActiveRoot,
      requestTreeReveal: useWorkspaceCalls.requestTreeReveal,
      roots: useWorkspaceCalls.roots,
      refreshDir: vi.fn(),
    }),
  },
  activeRoot: () => null,
}))
vi.mock('./git', () => ({ useGit: { getState: () => ({}) } }))
vi.mock('./blame', () => ({ useBlame: { getState: () => ({ invalidate: vi.fn(), scheduleFetch: vi.fn() }) } }))
vi.mock('./fileIndex', () => ({ useFileIndex: { getState: () => ({}) } }))
vi.mock('./ui', () => ({ useUi: { getState: () => ({ confirmUnsaved, toast }) } }))
vi.mock('../lib/agentBridge', () => ({ agentBridge: { onTabClosed, isChatRunning } }))

import { save as saveDialog } from '@tauri-apps/plugin-dialog'
import { dropEditorState, getEditorState } from '../editor/stateCache'
import { api } from '../lib/ipc'
import { formatWithSelectedTool } from '../lib/formatting'
import { useTabs } from './tabs'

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
    splitOrientation: orientation, splitRatio: 0.6, closedTabs: [], cursors: {}, diffEpoch: {},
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
  useWorkspaceCalls.roots = []
  isChatRunning.mockReset().mockReturnValue(false)
  confirmUnsaved.mockResolvedValue('discard')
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

describe('Git graph page', () => {
  it('opens as a standalone page and collapses an existing editor split', () => {
    const graph = tab('git-graph:/repo', 'git-graph')
    useWorkspaceCalls.roots = [{ id: '/repo', isGitRepo: true }]
    split([file], [chat])

    useTabs.getState().openGitGraph('/repo')

    expectSinglePane([file.id, chat.id, graph.id], graph.id)
    expect(useTabs.getState().tabs.find(item => item.id === graph.id)).toMatchObject({ kind: 'git-graph', root: '/repo' })
  })

  it('collapses a split when an existing graph tab becomes active', () => {
    const graph = tab('git-graph:/repo', 'git-graph')
    split([file, graph], [chat])

    useTabs.getState().activate(graph.id)

    expectSinglePane([file.id, graph.id, chat.id], graph.id)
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

describe('collapse empty panes', () => {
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
  const stateWith = (text: string) => ({ doc: { toString: () => text, length: text.length }, update: () => ({ state: null }) }) as never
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
})
