// @vitest-environment jsdom
import React from 'react'
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'

const { gitState, uiState, loadBranches, checkoutBranch, confirm, openGitGraph, patchSettings, menuItems } = vi.hoisted(() => ({
  loadBranches: vi.fn(),
  checkoutBranch: vi.fn(),
  confirm: vi.fn(),
  openGitGraph: vi.fn(),
  patchSettings: vi.fn(),
  menuItems: [] as Array<{ type?: string; label?: string; disabled?: boolean; onClick?: () => void }>,
  uiState: { branchMenu: { root: '/repo' } as { root: string; localOnly?: boolean } | null, closeBranchMenu: vi.fn() },
  gitState: {
    branches: {
      '/repo': {
        current: 'main',
        detached: false,
        branches: [{ name: 'main', kind: 'local', current: true, upstream: '', sha: 'a', time: 1, subject: 'Initial' }],
      },
    } as Record<string, unknown>,
    branchesLoading: {} as Record<string, boolean>,
    branchesAt: { '/repo': 123 } as Record<string, number>,
    busy: null as string | null,
  },
}))

vi.mock('../store/git', () => ({
  useGit: Object.assign((select: (state: typeof gitState) => unknown) => select(gitState), {
    getState: () => ({ loadBranches }),
  }),
}))
vi.mock('../store/ui', () => ({
  useUi: Object.assign((select: (state: typeof uiState) => unknown) => select(uiState), {
    getState: () => ({ closeBranchMenu: uiState.closeBranchMenu, confirm }),
  }),
}))
vi.mock('../store/settings', () => ({ useSettings: Object.assign(() => undefined, { getState: () => ({ patch: patchSettings }) }) }))
vi.mock('../store/tabs', () => ({ useTabs: { getState: () => ({ openGitGraph }) } }))
vi.mock('../lib/actions', () => ({ checkoutBranch, createBranch: vi.fn(), fetchRemote: vi.fn() }))
vi.mock('./GitDialogs', () => ({ GitDialogs: () => null }))
vi.mock('./ContextMenu', () => ({
  ContextMenu: (props: { items: typeof menuItems }) => {
    menuItems.splice(0, menuItems.length, ...props.items)
    return null
  },
}))
vi.mock('./Icon', () => ({ Icon: () => null }))
vi.mock('../i18n', () => ({ useT: () => (key: string) => key, t: (key: string) => key, currentLocale: () => 'en' }))

import { BranchMenu } from './BranchMenu'

beforeEach(() => {
  vi.clearAllMocks()
  menuItems.length = 0
  confirm.mockResolvedValue(true)
  ;(Element.prototype as unknown as { scrollIntoView: () => void }).scrollIntoView = vi.fn()
  uiState.branchMenu = { root: '/repo' }
  gitState.branchesAt = { '/repo': 123 }
  gitState.branches['/repo'] = {
    current: 'main', detached: false,
    branches: [{ name: 'main', kind: 'local', current: true, upstream: '', sha: 'a', time: 1, subject: 'Initial' }],
  }
})
afterEach(() => { cleanup(); vi.clearAllTimers(); vi.useRealTimers() })

/** The hover/focus graph action is a sibling of the row button. */
const graphButton = (name: string) => {
  const button = screen.getByText(name).closest('div')?.querySelector<HTMLButtonElement>('button[aria-label="git.graph.viewCommit"]')
  if (!button) throw new Error(`missing graph button for ${name}`)
  return button
}

it('reloads an open branch menu when the cache is invalidated externally', () => {
  const view = render(<BranchMenu />)
  expect(loadBranches).toHaveBeenCalledWith('/repo', false)
  loadBranches.mockClear()

  gitState.branchesAt = { '/repo': 0 }
  view.rerender(<BranchMenu />)
  expect(loadBranches).toHaveBeenCalledWith('/repo', true)
})

it('single-clicks a remote branch after confirmation and checks it out once', async () => {
  const sha = 'a'.repeat(40)
  gitState.branches['/repo'] = {
    current: 'main', detached: false,
    branches: [{ name: 'origin/topic', kind: 'remote', current: false, upstream: '', sha, time: 1, subject: 'Topic' }],
  }
  render(<BranchMenu />)
  fireEvent.click(screen.getByText('origin/topic').closest('button')!)

  await waitFor(() => expect(checkoutBranch).toHaveBeenCalledWith('/repo', 'origin/topic', 'remote'))
  expect(confirm).toHaveBeenCalledWith({ title: 'git.checkoutBranch', message: 'origin/topic' })
  expect(checkoutBranch).toHaveBeenCalledOnce()
  expect(uiState.closeBranchMenu).toHaveBeenCalled()
  expect(openGitGraph).not.toHaveBeenCalled()
})

it('keeps the picker open when a remote checkout confirmation is cancelled', async () => {
  const sha = 'a'.repeat(40)
  confirm.mockResolvedValue(false)
  gitState.branches['/repo'] = {
    current: 'main', detached: false,
    branches: [{ name: 'origin/topic', kind: 'remote', current: false, upstream: '', sha, time: 1, subject: 'Topic' }],
  }
  render(<BranchMenu />)
  fireEvent.click(screen.getByText('origin/topic').closest('button')!)

  await waitFor(() => expect(confirm).toHaveBeenCalledOnce())
  expect(checkoutBranch).not.toHaveBeenCalled()
  expect(uiState.closeBranchMenu).not.toHaveBeenCalled()
})

it('opens a local branch commit from its row graph action without checking it out', () => {
  const sha = 'b'.repeat(40)
  gitState.branches['/repo'] = {
    current: 'main', detached: false,
    branches: [{ name: 'feature', kind: 'local', current: false, upstream: '', sha, time: 2, subject: 'Feature' }],
  }
  const jumped = vi.fn()
  window.addEventListener('git:graph-jump', jumped)
  render(<BranchMenu />)
  fireEvent.click(graphButton('feature'))

  expect(openGitGraph).toHaveBeenCalledWith('/repo')
  expect(jumped).toHaveBeenCalledWith(expect.objectContaining({ detail: { root: '/repo', sha, ref: { name: 'feature', kind: 'local' } } }))
  expect(checkoutBranch).not.toHaveBeenCalled()
  expect(uiState.closeBranchMenu).not.toHaveBeenCalled()
  window.removeEventListener('git:graph-jump', jumped)
})

it('passes remote ref identity without changing graph visibility when a remote row opens Git Graph', () => {
  const sha = 'b'.repeat(40)
  gitState.branches['/repo'] = {
    current: 'main', detached: false,
    branches: [{ name: 'origin/topic', kind: 'remote', current: false, upstream: '', sha, time: 1, subject: 'Topic' }],
  }
  const jumped = vi.fn()
  window.addEventListener('git:graph-jump', jumped)
  render(<BranchMenu />)
  fireEvent.click(graphButton('origin/topic'))

  expect(openGitGraph).toHaveBeenCalledWith('/repo')
  expect(jumped).toHaveBeenCalledWith(expect.objectContaining({ detail: { root: '/repo', sha, ref: { name: 'origin/topic', kind: 'remote' } } }))
  expect(patchSettings).not.toHaveBeenCalled()
  expect(checkoutBranch).not.toHaveBeenCalled()
  expect(uiState.closeBranchMenu).not.toHaveBeenCalled()
  window.removeEventListener('git:graph-jump', jumped)
})

it('locates the selected branch on ArrowRight without switching or closing the picker', () => {
  branchFixture()
  const sha = 'b'
  const jumped = vi.fn()
  window.addEventListener('git:graph-jump', jumped)
  render(<BranchMenu />)

  fireEvent.keyDown(window, { key: 'ArrowDown' })
  fireEvent.keyDown(window, { key: 'ArrowDown' })
  expect(screen.getByText('feature').closest('button')?.dataset.active).toBe('true')
  fireEvent.keyDown(window, { key: 'ArrowRight' })

  expect(openGitGraph).toHaveBeenCalledWith('/repo')
  expect(jumped).toHaveBeenCalledWith(expect.objectContaining({ detail: { root: '/repo', sha, ref: { name: 'feature', kind: 'local' } } }))
  expect(checkoutBranch).not.toHaveBeenCalled()
  expect(uiState.closeBranchMenu).not.toHaveBeenCalled()
  window.removeEventListener('git:graph-jump', jumped)
})

it('locates a matching branch on ArrowRight before the search debounce settles', () => {
  vi.useFakeTimers()
  branchFixture()
  const sha = 'b'
  const jumped = vi.fn()
  window.addEventListener('git:graph-jump', jumped)
  render(<BranchMenu />)
  fireEvent.change(searchBox(), { target: { value: 'feature' } })
  fireEvent.keyDown(window, { key: 'ArrowRight' })

  expect(openGitGraph).toHaveBeenCalledWith('/repo')
  expect(jumped).toHaveBeenCalledWith(expect.objectContaining({ detail: { root: '/repo', sha, ref: { name: 'feature', kind: 'local' } } }))
  expect(checkoutBranch).not.toHaveBeenCalled()
  expect(uiState.closeBranchMenu).not.toHaveBeenCalled()
  window.removeEventListener('git:graph-jump', jumped)
  vi.useRealTimers()
})

it('single-clicks a local branch to check it out and close the picker', () => {
  const sha = 'c'.repeat(40)
  gitState.branches['/repo'] = {
    current: 'main', detached: false,
    branches: [{ name: 'feature', kind: 'local', current: false, upstream: '', sha, time: 2, subject: 'Feature' }],
  }
  render(<BranchMenu />)
  fireEvent.click(screen.getByText('feature').closest('button')!)

  expect(checkoutBranch).toHaveBeenCalledWith('/repo', 'feature', 'local')
  expect(checkoutBranch).toHaveBeenCalledOnce()
  expect(confirm).not.toHaveBeenCalled()
  expect(uiState.closeBranchMenu).toHaveBeenCalled()
  expect(openGitGraph).not.toHaveBeenCalled()
})

it('closes on the current branch without checking it out again', () => {
  render(<BranchMenu />)
  fireEvent.click(screen.getByText('main').closest('button')!)

  expect(uiState.closeBranchMenu).toHaveBeenCalled()
  expect(checkoutBranch).not.toHaveBeenCalled()
})

it('checks out only once when a double-click sends a second row click', () => {
  gitState.branches['/repo'] = {
    current: 'main', detached: false,
    branches: [{ name: 'feature', kind: 'local', current: false, upstream: '', sha: 'd'.repeat(40), time: 2, subject: 'Feature' }],
  }
  render(<BranchMenu />)
  const row = screen.getByText('feature').closest('button')!
  fireEvent.click(row, { detail: 1 })
  fireEvent.click(row, { detail: 2 })
  fireEvent.doubleClick(row)

  expect(checkoutBranch).toHaveBeenCalledWith('/repo', 'feature', 'local')
  expect(checkoutBranch).toHaveBeenCalledOnce()
  expect(openGitGraph).not.toHaveBeenCalled()
})

it('does not repeat a remote checkout when the row is double-clicked', async () => {
  const sha = 'c'.repeat(40)
  gitState.branches['/repo'] = {
    current: 'main', detached: false,
    branches: [{ name: 'origin/topic', kind: 'remote', current: false, upstream: '', sha, time: 1, subject: 'Topic' }],
  }
  render(<BranchMenu />)
  const row = screen.getByText('origin/topic').closest('button')!
  fireEvent.click(row, { detail: 1 })
  fireEvent.click(row, { detail: 2 })
  fireEvent.doubleClick(row)

  await waitFor(() => expect(checkoutBranch).toHaveBeenCalledWith('/repo', 'origin/topic', 'remote'))
  expect(confirm).toHaveBeenCalledOnce()
  expect(checkoutBranch).toHaveBeenCalledOnce()
  expect(openGitGraph).not.toHaveBeenCalled()
})

it('pins a create-branch row above the list that opens the create dialog', () => {
  render(<BranchMenu />)

  const createRow = screen.getByText('branch.newBranch').closest('button')!
  expect(createRow.dataset.active).toBe('true')
  fireEvent.click(createRow)
  // The dialog state is not directly observable through the mocked GitDialogs; the row must stay
  // interactive instead of checking out, and the picker stays open either way.
  expect(checkoutBranch).not.toHaveBeenCalled()
  expect(uiState.closeBranchMenu).not.toHaveBeenCalled()
})

it('checks out a keyboard-selected branch and closes the picker', () => {
  gitState.branches['/repo'] = {
    current: 'main', detached: false,
    branches: [
      { name: 'main', kind: 'local', current: true, upstream: '', sha: 'a', time: 1, subject: 'Initial' },
      { name: 'feature', kind: 'local', current: false, upstream: '', sha: 'b', time: 2, subject: 'Feature' },
    ],
  }
  render(<BranchMenu />)

  // The pinned create row owns index 0; the current branch (main) is index 1, feature is index 2
  fireEvent.keyDown(window, { key: 'ArrowDown' })
  fireEvent.keyDown(window, { key: 'ArrowDown' })
  const featureRow = screen.getByText('feature').closest('button')!
  expect(featureRow.dataset.active).toBe('true')
  fireEvent.keyDown(window, { key: 'Enter' })

  expect(checkoutBranch).toHaveBeenCalledWith('/repo', 'feature', 'local')
  expect(uiState.closeBranchMenu).toHaveBeenCalled()
  expect(openGitGraph).not.toHaveBeenCalled()
})

it('opens a stale branch menu with a single forced load instead of loading twice', () => {
  gitState.branchesAt = { '/repo': 0 }
  render(<BranchMenu />)
  expect(loadBranches).toHaveBeenCalledOnce()
  expect(loadBranches).toHaveBeenCalledWith('/repo', true)
})

const branchFixture = () => {
  gitState.branches['/repo'] = {
    current: 'main', detached: false,
    branches: [
      { name: 'main', kind: 'local', current: true, upstream: '', sha: 'a', time: 1, subject: 'Initial' },
      { name: 'feature', kind: 'local', current: false, upstream: '', sha: 'b', time: 2, subject: 'Feature' },
      { name: 'origin/topic', kind: 'remote', current: false, upstream: '', sha: 'c', time: 3, subject: 'Topic' },
    ],
  }
}

const searchBox = () => screen.getByPlaceholderText('branch.searchPlaceholder') as HTMLInputElement

it('keeps branch search text literal instead of using platform text assistance', () => {
  render(<BranchMenu />)
  const input = searchBox()
  expect(input.getAttribute('spellcheck')).toBe('false')
  expect(input.getAttribute('autocorrect')).toBe('off')
  expect(input.getAttribute('autocapitalize')).toBe('none')
  expect(input.getAttribute('autocomplete')).toBe('off')
})

it('keeps the old list until the debounced input settles', () => {
  vi.useFakeTimers()
  branchFixture()
  render(<BranchMenu />)
  fireEvent.change(searchBox(), { target: { value: 'feature' } })
  // Pending input is not the list on screen yet, so nothing is filtered.
  expect(screen.queryByText('origin/topic')).not.toBeNull()
  act(() => { vi.advanceTimersByTime(120) })
  expect(screen.queryByText('origin/topic')).toBeNull()
  expect(screen.getByText('feature')).toBeTruthy()
  vi.useRealTimers()
})

it('skips filtering while an IME candidate is composing and settles on composition end', () => {
  vi.useFakeTimers()
  branchFixture()
  render(<BranchMenu />)
  const input = searchBox()
  fireEvent.compositionStart(input)
  fireEvent.change(input, { target: { value: 'fei' } })
  act(() => { vi.advanceTimersByTime(500) })
  expect(screen.queryByText('branch.noMatch')).toBeNull()
  expect(screen.queryByText('origin/topic')).not.toBeNull()

  fireEvent.change(input, { target: { value: 'feature' } })
  fireEvent.compositionEnd(input)
  expect(screen.queryByText('origin/topic')).toBeNull()
  expect(screen.getByText('feature')).toBeTruthy()
  vi.useRealTimers()
})

it('ignores branch shortcuts while an IME composition is active', () => {
  vi.useFakeTimers()
  branchFixture()
  render(<BranchMenu />)
  const input = searchBox()
  fireEvent.compositionStart(input)
  fireEvent.change(input, { target: { value: 'feature' } })

  const createRow = screen.getByText('branch.newBranch').closest('button')!
  fireEvent.keyDown(window, { key: 'ArrowDown' })
  expect(createRow.dataset.active).toBe('true')
  fireEvent.keyDown(window, { key: 'Enter' })
  expect(openGitGraph).not.toHaveBeenCalled()
  expect(checkoutBranch).not.toHaveBeenCalled()
  fireEvent.keyDown(window, { key: 'Escape' })
  expect(uiState.closeBranchMenu).not.toHaveBeenCalled()

  fireEvent.compositionEnd(input)
  fireEvent.keyDown(window, { key: 'Enter' })
  expect(checkoutBranch).toHaveBeenCalledWith('/repo', 'feature', 'local')
  expect(uiState.closeBranchMenu).toHaveBeenCalled()
  expect(openGitGraph).not.toHaveBeenCalled()
  vi.useRealTimers()
})

it('keeps the typed case while matching branches case-insensitively', () => {
  vi.useFakeTimers()
  gitState.branches['/repo'] = {
    current: 'main', detached: false,
    branches: [
      { name: 'main', kind: 'local', current: true, upstream: '', sha: 'a', time: 1, subject: 'Initial' },
      { name: 'masa', kind: 'local', current: false, upstream: '', sha: 'b', time: 2, subject: 'Masa' },
    ],
  }
  render(<BranchMenu />)
  const input = searchBox()
  fireEvent.change(input, { target: { value: 'Masa' } })
  act(() => { vi.advanceTimersByTime(120) })
  expect(input.value).toBe('Masa')
  expect(screen.getByText('masa')).toBeTruthy()
  vi.useRealTimers()
})

it('checks out an exact local branch on Enter before the debounced results appear', () => {
  branchFixture()
  render(<BranchMenu />)
  fireEvent.change(searchBox(), { target: { value: 'feature' } })
  fireEvent.keyDown(window, { key: 'Enter' })

  expect(checkoutBranch).toHaveBeenCalledWith('/repo', 'feature', 'local')
  expect(uiState.closeBranchMenu).toHaveBeenCalled()
  expect(openGitGraph).not.toHaveBeenCalled()
})

it('only settles pending input on Enter when no branch has that exact name', () => {
  vi.useFakeTimers()
  branchFixture()
  render(<BranchMenu />)
  fireEvent.change(searchBox(), { target: { value: 'feat' } })
  fireEvent.keyDown(window, { key: 'Enter' })
  expect(checkoutBranch).not.toHaveBeenCalled()
  expect(screen.queryByText('main')).toBeNull()
  expect(screen.getByText('feature')).toBeTruthy()
  vi.useRealTimers()
})
