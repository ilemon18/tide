// @vitest-environment jsdom
import React from 'react'
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import type { Tab } from '../store/tabs'
import { foldEffect, unfoldEffect } from '@codemirror/language'
import { EditorView } from '@codemirror/view'
import { paletteForId } from '../theme/palettes'
import { setEditorLook } from '../editor/stateCache'
import { getDiffDraft } from '../lib/diffDraftRegistry'

const { gitDiffFull, readFile, writeFile, tabState, switchDiffToFile, setState, openFile, openAt, refresh, toast, confirm, confirmUnsaved, checkDiskChanged } = vi.hoisted(() => ({
  gitDiffFull: vi.fn(),
  readFile: vi.fn(),
  writeFile: vi.fn(),
  tabState: { diffEpoch: {} as Record<string, number>, diffReveal: {} as Record<string, number>, tabs: [] as Tab[] },
  switchDiffToFile: vi.fn(),
  setState: vi.fn(),
  openFile: vi.fn(),
  openAt: vi.fn().mockResolvedValue(undefined),
  refresh: vi.fn().mockResolvedValue(undefined),
  toast: vi.fn(),
  confirm: vi.fn().mockResolvedValue(false),
  confirmUnsaved: vi.fn().mockResolvedValue('cancel'),
  checkDiskChanged: vi.fn().mockResolvedValue(false),
}))
vi.mock('../lib/ipc', () => ({ api: { gitDiffFull, readFile, writeFile }, errorText: String }))
vi.mock('../store/tabs', () => ({
  useTabs: Object.assign((select: (state: typeof tabState) => unknown) => select(tabState), {
    getState: () => ({ switchDiffToFile, openFile, openAt, setState, checkDiskChanged, tabs: tabState.tabs }),
    setState,
  }),
}))
vi.mock('../store/git', () => ({
  useGit: Object.assign((select: (state: unknown) => unknown) => select({ statuses: {} }), {
    getState: () => ({ refresh }),
  }),
}))
vi.mock('../store/ui', () => ({ useUi: { getState: () => ({ toast, confirm, confirmUnsaved }) } }))
const look = vi.hoisted(() => ({ palette: { syntax: {} } }))
vi.mock('../store/settings', () => ({
  useSettings: Object.assign((select: (state: unknown) => unknown) => select(look), {
    getState: () => ({ tabSize: 2, indentGuides: true }),
  }),
}))
vi.mock('../i18n', () => ({ useT: () => (key: string) => key, t: (key: string) => key }))
vi.mock('./Icon', () => ({ Icon: () => null }))
vi.mock('./FileIcon', () => ({ FileIcon: () => null }))
vi.mock('./diffHighlight', () => ({ HIGHLIGHT_MAX_LINES: 4000, highlightSide: async () => null }))
// Keep the worktree editor's language load synchronous so the pane mounts within one microtask flush.
vi.mock('../editor/languages', () => ({ loadLanguage: async () => null }))
import { DiffView, firstChangeLine, worktreeAlignment, worktreeDiffLines, type Row } from './DiffView'

const tab: Tab = {
  id: 'diff:one', root: '/repo', rel: 'one.ts', name: 'one.ts', kind: 'diff', staged: true,
  dirty: false, readOnly: true, tier: 'full', pinned: false, temporary: false, mtime: 0,
}
const result = (text = 'new') => ({
  patch: ['@@ -1,23 +1,23 @@', ...Array.from({ length: 20 }, (_, i) => ` context ${i}`),
    '-old', `+${text}`, ' tail', ' end', ''].join('\n'),
  binary: false,
  truncated: false,
})

let frames: Map<number, FrameRequestCallback>
let contentHeight: number
beforeEach(() => {
  vi.useFakeTimers()
  gitDiffFull.mockReset().mockResolvedValue(result())
  readFile.mockReset().mockResolvedValue({ content: 'old\nnew\n', size: 8, mtime: 1, binary: false })
  writeFile.mockReset().mockResolvedValue({ size: 8, mtime: 2 })
  switchDiffToFile.mockReset()
  openAt.mockReset().mockResolvedValue(undefined)
  setState.mockReset()
  refresh.mockReset().mockResolvedValue(undefined)
  toast.mockReset()
  confirmUnsaved.mockReset().mockResolvedValue('cancel')
  checkDiskChanged.mockReset().mockResolvedValue(false)
  tabState.diffEpoch = {}
  tabState.diffReveal = {}
  tabState.tabs = []
  contentHeight = 2000
  frames = new Map()
  let id = 0
  vi.stubGlobal('requestAnimationFrame', (callback: FrameRequestCallback) => {
    frames.set(++id, callback)
    return id
  })
  vi.stubGlobal('cancelAnimationFrame', (id: number) => { frames.delete(id) })
  vi.stubGlobal('ResizeObserver', class { observe() {} disconnect() {} })
  vi.stubGlobal('PointerEvent', MouseEvent)
  // jsdom has no text measurement; CodeMirror's measure pass needs a rect list to read line heights from.
  const emptyRect = { x: 0, y: 0, left: 0, right: 0, top: 0, bottom: 0, width: 0, height: 0, toJSON: () => ({}) }
  Object.defineProperty(Range.prototype, 'getClientRects', {
    configurable: true,
    value: () => Object.assign([emptyRect], { item: (index: number) => emptyRect }),
  })
  Object.defineProperty(Range.prototype, 'getBoundingClientRect', { configurable: true, value: () => emptyRect })
  vi.spyOn(HTMLElement.prototype, 'scrollHeight', 'get').mockImplementation(function (this: HTMLElement) {
    // CodeMirror's scroller is a real scroll container too; without a height it cannot receive offsets.
    return this.classList.contains('diff-selectable') || this.classList.contains('cm-scroller') ? contentHeight : 0
  })
  vi.spyOn(HTMLElement.prototype, 'clientHeight', 'get').mockReturnValue(200)
  vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (this: HTMLElement) {
    const pane = this.closest<HTMLElement>('.diff-selectable')
    // Rows and the scroll content move with scrollTop, like a real scroller; the pane itself stays put.
    const base = -(pane?.scrollTop ?? 0)
    const kind = this.dataset.diffRow
    if (kind) {
      let offset = 0
      for (const sibling of Array.from(this.parentElement?.children ?? [])) {
        if (sibling === this) break
        offset += (sibling as HTMLElement).dataset.diffRow === 'line' ? 20 : 24
      }
      const height = kind === 'line' ? 20 : 24
      return {
        x: 0, y: 0, left: 0, right: 500, width: 500,
        top: base + offset, bottom: base + offset + height, height,
        toJSON: () => ({}),
      }
    }
    const content = this.parentElement?.classList.contains('diff-selectable')
    return {
      x: 0, y: 0, left: 0, right: 500, width: 500, bottom: 200,
      top: content ? base : 0,
      height: 200,
      toJSON: () => ({}),
    }
  })
})
afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
  vi.useRealTimers()
})

function paint() {
  act(() => {
    for (const id of [...frames.keys()]) {
      const callback = frames.get(id)
      frames.delete(id)
      callback?.(0)
    }
  })
}

function expectTops(panes: () => HTMLElement[], top: number) {
  const found = panes()
  expect(found.length).toBeGreaterThan(0)
  for (const pane of found) expect(pane.scrollTop).toBeCloseTo(top)
}

async function open(current: Tab = tab) {
  const view = render(<DiffView tab={current} />)
  await act(async () => {})
  paint()
  const panes = () => [...view.container.querySelectorAll<HTMLDivElement>('.diff-selectable')]
  return { ...view, panes }
}

function move(pane: HTMLElement, top: number) {
  pane.scrollTop = top
  fireEvent.scroll(pane)
}

it('renders a bounded window for a large diff', async () => {
  const context = Array.from({ length: 2000 }, (_, index) => ` context ${index + 1}`)
  gitDiffFull.mockResolvedValueOnce({
    patch: ['@@ -1,2001 +1,2001 @@', ...context, '-old', '+new', ''].join('\n'),
    binary: false,
    truncated: false,
  })
  const { panes } = await open()
  expect(panes()).toHaveLength(2)
  for (const pane of panes()) {
    expect(pane.querySelectorAll('[data-diff-row="line"]').length).toBeLessThan(120)
    const total = pane.querySelector<HTMLElement>('[data-diff-virtual-total]')
    expect(total).not.toBeNull()
  }
  move(panes()[0], 20_000)
  paint()
  expect(panes()[0].scrollTop).toBe(20_000)
  expect(panes()[1].scrollTop).toBe(20_000)
  const first = panes()[0].querySelector<HTMLElement>('.diff-line-no')
  expect(Number(first?.textContent)).toBeGreaterThan(800)
})

it('swaps the virtual window before paint when a fast scroll jumps past the old slice', async () => {
  const context = Array.from({ length: 2000 }, (_, index) => ` context ${index + 1}`)
  gitDiffFull.mockResolvedValueOnce({
    patch: ['@@ -1,2001 +1,2001 @@', ...context, '-old', '+new', ''].join('\n'),
    binary: false,
    truncated: false,
  })
  const { panes } = await open()
  // No paint(): the window must already cover the new offset when the scroll event returns.
  move(panes()[0], 20_000)
  const first = panes()[0].querySelector<HTMLElement>('.diff-line-no')
  expect(Number(first?.textContent)).toBeGreaterThan(800)
})

it('opens at the first change with three context rows and follows the final fast-scroll position', async () => {
  const { panes } = await open()
  expect(gitDiffFull).toHaveBeenCalledWith('/repo', 'one.ts', true)
  expectTops(panes, 392.9)
  move(panes()[0], 900)
  move(panes()[0], 1200)
  move(panes()[0], 700)
  paint()
  expect(panes().map((pane) => pane.scrollTop)).toEqual([700, 700])
})

it('keeps the first-change anchor when the worktree editor mounts and measures itself', async () => {
  const unstaged: Tab = { ...tab, id: 'diff:worktree', staged: false }
  const { panes } = await open(unstaged)
  await act(async () => {})
  const content = screen.getByRole('textbox', { name: 'diff.editWorktree' })
  const view = EditorView.findFromDOM(content)!
  expect(panes().length).toBe(1)
  // The editable layout has no extra fold bar and uses the same 22px line box on both sides.
  const anchor = 17 * 22
  expect(panes()[0].scrollTop).toBe(anchor)

  // A browser fires a scroll event when CodeMirror anchors its scroller on the first measure. The new pane
  // follows the patch anchor instead of dragging it to the top.
  move(view.scrollDOM, 0)
  expect(panes()[0].scrollTop).toBe(anchor)
  expect(view.scrollDOM.scrollTop).toBe(anchor)
})

it('keeps the next line directly below a deep replacement and mirrors worktree folds', async () => {
  const before = Array.from({ length: 1345 }, (_, i) => `before ${i}`)
  const after = Array.from({ length: 20 }, (_, i) => `after ${i}`)
  const content = [...before, 'new', ...after].join('\n')
  contentHeight = 1366 * 22
  gitDiffFull.mockResolvedValueOnce({
    ...result(),
    patch: ['@@ -1,1366 +1,1366 @@', ...before.map(s => ' ' + s), '-old', '+new', ...after.map(s => ' ' + s), ''].join('\n'),
  })
  readFile.mockResolvedValueOnce({ content, size: content.length, mtime: 1, binary: false })
  const { panes } = await open({ ...tab, staged: false })
  const view = EditorView.findFromDOM(screen.getByRole('textbox', { name: 'diff.editWorktree' }))!
  fireEvent.scroll(view.scrollDOM)
  expect(panes()[0].scrollTop).toBe(1342 * 22)
  expect(view.scrollDOM.scrollTop).toBe(1342 * 22)
  const revealNext = (line: number) => {
    move(panes()[0], 1346 * 22)
    fireEvent.click(screen.getByRole('button', { name: 'diff.openFile' }))
    expect(openAt).toHaveBeenLastCalledWith('/repo', 'one.ts', line, 1, undefined, expect.anything())
  }
  revealNext(1347)
  const range = { from: view.state.doc.line(1346).to, to: view.state.doc.line(1349).to }
  act(() => view.dispatch({ effects: foldEffect.of(range) }))
  revealNext(1350)
  act(() => view.dispatch({ effects: unfoldEffect.of(range) }))
  revealNext(1347)
  expect(view.state.doc.toString()).toBe(content)
})

it('asks the worktree editor to measure in the same scroll event when the patch pane drives it', async () => {
  const unstaged: Tab = { ...tab, id: 'diff:worktree', staged: false }
  const { panes } = await open(unstaged)
  await act(async () => {})
  const content = screen.getByRole('textbox', { name: 'diff.editWorktree' })
  const view = EditorView.findFromDOM(content)!
  const measure = vi.spyOn(view, 'requestMeasure')
  // jsdom fires no scroll event for a programmatic scrollTop write; the editor must be asked to refresh
  // its viewport during this event instead of waiting for a scroll echo in the next frame.
  move(panes()[0], 500)
  expect(measure).toHaveBeenCalled()
})

it('overview click and drag override pending synchronization', async () => {
  const { panes } = await open()
  const ruler = screen.getAllByTitle('diff.overviewTitle')[1]
  ruler.setPointerCapture = vi.fn()
  move(panes()[0], 900)
  fireEvent.pointerDown(ruler, { clientY: 100, buttons: 1 })
  fireEvent.pointerMove(ruler, { clientY: 120, buttons: 1 })
  fireEvent.pointerMove(ruler, { clientY: 150, buttons: 1 })
  expect(panes().map(pane => pane.scrollTop)).toEqual([900, 900])
  paint()
  expect(panes().map((pane) => pane.scrollTop)).toEqual([1400, 1400])
  fireEvent.pointerMove(ruler, { clientY: 50, buttons: 1 })
  fireEvent.pointerCancel(ruler)
  paint()
  expect(panes().map(pane => pane.scrollTop)).toEqual([1400, 1400])
})

it('captures the newest reading position when refresh is applied and discards movement queued for the old layout', async () => {
  vi.spyOn(HTMLElement.prototype, 'scrollHeight', 'get').mockImplementation(function (this: HTMLElement) {
    return this.classList.contains('diff-selectable') ? (document.body.textContent?.includes('updated') ? 4000 : 2000) : 0
  })
  const { panes, rerender } = await open()
  move(panes()[0], 600)
  paint()
  let finish!: (value: ReturnType<typeof result>) => void
  gitDiffFull.mockReturnValueOnce(new Promise((resolve) => { finish = resolve }))
  tabState.diffEpoch[tab.id] = 1
  rerender(<DiffView tab={tab} />)
  move(panes()[1], 900)
  await act(async () => { finish(result('updated')) })
  paint()
  expect(panes().map((pane) => pane.scrollTop)).toEqual([1800, 1800])
})

it('cancels pending scroll and restoration callbacks on tab switch and unmount', async () => {
  const { panes, rerender, unmount } = await open()
  move(panes()[0], 1000)
  // Leave the unchanged-refresh restoration frame pending as well.
  tabState.diffEpoch[tab.id] = 1
  rerender(<DiffView tab={tab} />)
  await act(async () => {})
  rerender(<DiffView tab={{ ...tab, id: 'diff:two', rel: 'two.ts' }} />)
  await act(async () => {})
  paint()
  expectTops(panes, 392.9)
  move(panes()[1], 800)
  unmount()
  expect(frames.size).toBe(0)
})

it('re-anchors to the first change when an already open diff is requested again', async () => {
  const { panes, rerender } = await open()
  move(panes()[0], 900)
  paint()
  tabState.diffReveal[tab.id] = 1
  rerender(<DiffView tab={tab} />)
  await act(async () => {})
  paint()
  expectTops(panes, 392.9)
})

it('keeps the open anchor when its own programmatic echo arrives before settle', async () => {
  const { panes, rerender } = await open()
  tabState.diffReveal[tab.id] = 1
  rerender(<DiffView tab={tab} />)
  // The position matches the anchor's own write, so it is an echo rather than user input.
  fireEvent.scroll(panes()[0], { target: { scrollTop: panes()[0].scrollTop } })
  paint()
  expectTops(panes, 392.9)
})

it('lets a real scroll before the anchor settles win', async () => {
  const { panes, rerender } = await open()
  tabState.diffReveal[tab.id] = 1
  rerender(<DiffView tab={tab} />)
  move(panes()[0], 800)
  paint()
  expect(panes().map((pane) => pane.scrollTop)).toEqual([800, 800])
})

it('keeps an overview jump made during a background refresh', async () => {
  const { panes, rerender } = await open()
  let finish!: (value: ReturnType<typeof result>) => void
  gitDiffFull.mockReturnValueOnce(new Promise(resolve => { finish = resolve }))
  tabState.diffEpoch[tab.id] = 1
  rerender(<DiffView tab={tab} />)
  const ruler = screen.getAllByTitle('diff.overviewTitle')[1]
  ruler.setPointerCapture = vi.fn()
  fireEvent.pointerDown(ruler, { clientY: 100, buttons: 1 })
  await act(async () => { finish(result('updated')) })
  paint()
  expect(panes().map(pane => pane.scrollTop)).toEqual([900, 900])
})

it('hands the latest reading ratio to a normal file when an in-flight diff becomes empty', async () => {
  const { panes, rerender } = await open()
  let finish!: (value: ReturnType<typeof result>) => void
  gitDiffFull.mockReturnValueOnce(new Promise(resolve => { finish = resolve }))
  tabState.diffEpoch[tab.id] = 1
  rerender(<DiffView tab={tab} />)
  move(panes()[1], 900)
  await act(async () => { finish({ patch: '', binary: false, truncated: false }) })
  expect(switchDiffToFile).toHaveBeenCalledWith(tab.id, 0.5)
})

it('shows the external-change badge in the diff header', async () => {
  await open({ ...tab, diskChanged: true })
  expect(screen.getByText('diff.diskChanged')).toBeTruthy()
})

it('keeps a staged diff read-only', async () => {
  await open()
  expect(screen.queryByRole('textbox', { name: 'diff.editWorktree' })).toBeNull()
  expect(readFile).not.toHaveBeenCalled()
})

it('updates the mounted worktree theme without losing unsaved edits', async () => {
  const unstaged: Tab = { ...tab, id: 'diff:worktree', staged: false }
  const { rerender } = await open(unstaged)
  const editor = () => EditorView.findFromDOM(screen.getByRole('textbox', { name: 'diff.editWorktree' }))!
  const view = editor()
  const original = look.palette
  try {
    act(() => view.dispatch({ changes: { from: 0, insert: 'draft' } }))
    expect(view.state.facet(EditorView.darkTheme)).toBe(true)
    const light = paletteForId('tide')
    look.palette = light
    setEditorLook(light, 13)
    rerender(<DiffView tab={unstaged} />)
    expect(editor()).toBe(view)
    expect(view.state.facet(EditorView.darkTheme)).toBe(false)
    expect(view.state.doc.toString()).toBe('draftold\nnew\n')
  } finally {
    look.palette = original
    setEditorLook(paletteForId('dark-modern'), 13)
  }
})

it('shows the unstaged worktree as an editable pane immediately and saves it', async () => {
  const unstaged: Tab = { ...tab, id: 'diff:worktree', staged: false }
  await open(unstaged)
  await act(async () => {})
  expect(gitDiffFull).toHaveBeenCalledWith('/repo', 'one.ts', false)
  expect(readFile).toHaveBeenCalledWith('/repo', 'one.ts')
  const content = screen.getByRole('textbox', { name: 'diff.editWorktree' })
  const view = EditorView.findFromDOM(content)!
  expect(view.state.doc.toString()).toBe('old\nnew\n')
  act(() => { view.dispatch({ changes: { from: view.state.doc.length, insert: 'extra\n' } }) })
  expect(screen.getByText('diff.unsaved')).toBeTruthy()
  fireEvent.click(screen.getByRole('button', { name: 'diff.saveWorktree' }))
  await act(async () => {})
  expect(writeFile).toHaveBeenCalledWith('/repo', 'one.ts', 'old\nnew\nextra\n')
  expect(refresh).toHaveBeenCalledWith('/repo')
  expect(toast).toHaveBeenCalledWith('diff.saved', 'success')
})

it('applies a reviewed merge to the inline draft and preserves the disk EOL on explicit save', async () => {
  const unstaged: Tab = { ...tab, id: 'diff:worktree', staged: false }
  await open(unstaged)
  await act(async () => {})
  const draft = getDiffDraft(unstaged.id)!
  expect(draft.read()).toBe('old\nnew\n')
  act(() => draft.apply('mine\ntheirs\n', 'theirs\r\n'))
  expect(draft.read()).toBe('mine\ntheirs\n')
  expect(writeFile).not.toHaveBeenCalled()
  fireEvent.click(screen.getByRole('button', { name: 'diff.saveWorktree' }))
  await act(async () => {})
  expect(writeFile).toHaveBeenCalledWith('/repo', 'one.ts', 'mine\r\ntheirs\r\n')
})

it('confirms before an inline diff save overwrites an externally changed file', async () => {
  const unstaged: Tab = { ...tab, id: 'diff:worktree', staged: false }
  await open(unstaged)
  await act(async () => {})
  const content = screen.getByRole('textbox', { name: 'diff.editWorktree' })
  const view = EditorView.findFromDOM(content)!
  act(() => { view.dispatch({ changes: { from: view.state.doc.length, insert: 'extra\n' } }) })
  checkDiskChanged.mockResolvedValue(true)
  confirm.mockResolvedValueOnce(false)
  fireEvent.click(screen.getByRole('button', { name: 'diff.saveWorktree' }))
  await act(async () => {})
  expect(confirm).toHaveBeenCalledWith(expect.objectContaining({ compareTabId: unstaged.id }))
  expect(writeFile).not.toHaveBeenCalled()

  confirm.mockResolvedValueOnce(true)
  fireEvent.click(screen.getByRole('button', { name: 'diff.saveWorktree' }))
  await act(async () => {})
  expect(writeFile).toHaveBeenCalledWith('/repo', 'one.ts', 'old\nnew\nextra\n')
})

it('syncs the CodeMirror worktree pane with the patch pane in both directions', async () => {
  const unstaged: Tab = { ...tab, id: 'diff:worktree', staged: false }
  const { panes } = await open(unstaged)
  await act(async () => {})
  const content = screen.getByRole('textbox', { name: 'diff.editWorktree' })
  const view = EditorView.findFromDOM(content)!
  expect(panes().length).toBe(1)
  // jsdom fires no scroll event when CodeMirror anchors its scroller during the first measure; a browser does,
  // so deliver it before comparing the panes. The wheel gesture then releases the follower for normal sync.
  move(view.scrollDOM, view.scrollDOM.scrollTop)
  expect(panes()[0].scrollTop).toBe(view.scrollDOM.scrollTop)
  fireEvent.wheel(view.scrollDOM)

  move(view.scrollDOM, 640)
  expect(panes()[0].scrollTop).toBe(640)

  move(panes()[0], 900)
  expect(view.scrollDOM.scrollTop).toBe(900)
})

it('keeps both panes synced after switching split to unified and back', async () => {
  const { panes } = await open()
  // Settle the open anchor so the switch does not re-run it.
  paint()
  paint()
  const pickView = (label: string) => {
    fireEvent.click(screen.getByRole('button', { name: 'diff.view' }))
    fireEvent.click(screen.getByText(label))
  }

  move(panes()[0], 400)
  expect(panes()[1].scrollTop).toBe(400)

  pickView('diff.unified')
  await act(async () => {})
  pickView('diff.split')
  await act(async () => {})
  expect(panes().length).toBe(2)

  move(panes()[1], 600)
  expect(panes()[0].scrollTop).toBe(600)
  move(panes()[0], 250)
  expect(panes()[1].scrollTop).toBe(250)
})

it('opens the worktree file at the current unified viewport line', async () => {
  const { panes } = await open()
  fireEvent.click(screen.getByRole('button', { name: 'diff.view' }))
  fireEvent.click(screen.getByText('diff.unified'))
  await act(async () => {})
  // Unified rows are 23px at the mocked font size; the hunk header is row 0, so line 10 starts at 230px.
  move(panes()[0], 230)
  paint()
  fireEvent.click(screen.getByRole('button', { name: 'diff.openFile' }))
  await act(async () => {})
  expect(openAt).toHaveBeenCalledExactlyOnceWith('/repo', 'one.ts', 10, 1, undefined, {
    caret: true,
    temporary: false,
  })
})

it('keeps the CodeMirror pane synced after an in-place refresh', async () => {
  const unstaged: Tab = { ...tab, id: 'diff:worktree', staged: false }
  const { panes, rerender } = await open(unstaged)
  await act(async () => {})
  const content = screen.getByRole('textbox', { name: 'diff.editWorktree' })
  const view = EditorView.findFromDOM(content)!
  fireEvent.wheel(view.scrollDOM)
  move(view.scrollDOM, 500)
  expect(panes()[0].scrollTop).toBe(500)

  gitDiffFull.mockResolvedValueOnce(result('updated'))
  tabState.diffEpoch[unstaged.id] = 1
  rerender(<DiffView tab={unstaged} />)
  await act(async () => {})
  paint()

  move(panes()[0], 800)
  expect(view.scrollDOM.scrollTop).toBe(800)
  move(view.scrollDOM, 300)
  expect(panes()[0].scrollTop).toBe(300)
})

it('keeps the worktree pane read-only while an unsaved file tab owns the same path', async () => {
  tabState.tabs = [{ ...tab, id: 'file:one', kind: 'file', staged: undefined, dirty: true }]
  await open({ ...tab, id: 'diff:dirty', staged: false })
  expect(screen.getByText('diff.editDirtyHint')).toBeTruthy()
  expect(screen.queryByRole('textbox', { name: 'diff.editWorktree' })).toBeNull()
})

it('anchors below a skipped-run marker without counting it as context', async () => {
  gitDiffFull.mockResolvedValueOnce({
    patch: [
      '@@ -1,4 +1,4 @@',
      ' c1', ' c2', ' c3', ' c4',
      '@@ -30,4 +30,4 @@',
      ' d1', ' d2', ' d3',
      '-old', '+new', '',
    ].join('\n'),
    binary: false,
    truncated: false,
  })
  const { panes } = await open()
  // c1-c4 at 21.7px each, gap 24px, then d1 at 110.8px; the gap is not one of the three context rows.
  expectTops(panes, 110.8)
})

it('opens the worktree file at the visible line instead of line 1', async () => {
  await open()
  fireEvent.click(screen.getByRole('button', { name: 'diff.openFile' }))
  await act(async () => {})
  // The fixture starts with a fold bar and 20 context rows; the first-change anchor leaves line 18 at
  // the viewport top, not the changed line 21.
  expect(openAt).toHaveBeenCalledExactlyOnceWith('/repo', 'one.ts', 18, 1, undefined, {
    caret: true,
    temporary: false,
  })
  expect(openFile).not.toHaveBeenCalled()
})

it('opens the worktree file at the current diff viewport after scrolling', async () => {
  contentHeight = 6000
  const context = Array.from({ length: 200 }, (_, index) => ` context ${index + 1}`)
  gitDiffFull.mockResolvedValueOnce({
    patch: ['@@ -1,202 +1,202 @@', ...context, '-old', '+new', ''].join('\n'),
    binary: false,
    truncated: false,
  })
  const { panes } = await open()
  // The fold bar is 24px, then line 1 starts at 24px. Scrolling to line 91 leaves it at the viewport top.
  move(panes()[0], 24 + 90 * 21.7)
  paint()
  fireEvent.click(screen.getByRole('button', { name: 'diff.openFile' }))
  await act(async () => {})
  expect(openAt).toHaveBeenCalledExactlyOnceWith('/repo', 'one.ts', 91, 1, undefined, {
    caret: true,
    temporary: false,
  })
})

it('maps the first changed row and the worktree tint lines', () => {
  const rows: Row[] = [
    { kind: 'context', left: { no: 1, text: 'a' }, right: { no: 1, text: 'a' } },
    { kind: 'change', left: { no: 2, text: 'old' }, right: { no: 2, text: 'new' } },
    { kind: 'change', left: null, right: { no: 3, text: 'added' } },
    { kind: 'context', left: { no: 4, text: 'z' }, right: { no: 4, text: 'z' } },
  ]
  expect(firstChangeLine(rows)).toBe(2)
  expect(worktreeDiffLines(rows)).toEqual([
    { line: 2, kind: 'mod', from: 0, to: 3 },
    { line: 3, kind: 'add' },
  ])

  // A pure deletion has no row of its own on the "after" side: reveal the next surviving line.
  const deletion: Row[] = [
    { kind: 'context', left: { no: 1, text: 'a' }, right: { no: 1, text: 'a' } },
    { kind: 'change', left: { no: 2, text: 'gone' }, right: null },
    { kind: 'context', left: { no: 3, text: 'b' }, right: { no: 2, text: 'b' } },
  ]
  expect(firstChangeLine(deletion)).toBe(2)
  expect(worktreeDiffLines(deletion)).toEqual([])
  expect(worktreeAlignment(rows, 20, []).spacers).toEqual([])
  expect(worktreeAlignment(deletion, 20, []).spacers).toEqual([{ kind: 'spacer', line: 2, height: 20 }])

  // A deletion at the end of the file falls back to the line above.
  expect(firstChangeLine([
    { kind: 'context', left: { no: 7, text: 'a' }, right: { no: 7, text: 'a' } },
    { kind: 'change', left: { no: 8, text: 'gone' }, right: null },
  ])).toBe(7)
  expect(firstChangeLine([])).toBe(1)
})

it('groups deleted rows before the next worktree line and skips only those inside a fold', () => {
  const rows: Row[] = [
    { kind: 'context', left: { no: 1, text: 'a' }, right: { no: 1, text: 'a' } },
    { kind: 'change', left: { no: 2, text: 'gone' }, right: null },
    { kind: 'context', left: { no: 3, text: '' }, right: { no: 2, text: '' } },
    { kind: 'change', left: { no: 4, text: 'x' }, right: null },
    { kind: 'change', left: { no: 5, text: 'y' }, right: null },
    { kind: 'context', left: { no: 6, text: 'b' }, right: { no: 3, text: 'b' } },
  ]
  const { hidden, spacers } = worktreeAlignment(rows, 22, [{ from: 1, to: 2 }])
  expect(hidden).toEqual(new Set([rows[1], rows[2]]))
  expect(spacers).toEqual([{ kind: 'spacer', line: 3, height: 44 }])
})
