// @vitest-environment jsdom
import React from 'react'
import { cleanup, render } from '@testing-library/react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'

const { gitState, uiState, loadBranches, checkoutBranch } = vi.hoisted(() => ({
  loadBranches: vi.fn(),
  checkoutBranch: vi.fn(),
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
    getState: () => ({ closeBranchMenu: uiState.closeBranchMenu }),
  }),
}))
vi.mock('../lib/actions', () => ({ checkoutBranch, createBranch: vi.fn(), fetchRemote: vi.fn() }))
vi.mock('./GitDialogs', () => ({ GitDialogs: () => null }))
vi.mock('./ContextMenu', () => ({ ContextMenu: () => null }))
vi.mock('./Icon', () => ({ Icon: () => null }))
vi.mock('../i18n', () => ({ useT: () => (key: string) => key, t: (key: string) => key, currentLocale: () => 'en' }))

import { BranchMenu } from './BranchMenu'

beforeEach(() => {
  vi.clearAllMocks()
  ;(Element.prototype as unknown as { scrollIntoView: () => void }).scrollIntoView = vi.fn()
  uiState.branchMenu = { root: '/repo' }
  gitState.branchesAt = { '/repo': 123 }
})
afterEach(cleanup)

it('reloads an open branch menu when the cache is invalidated externally', () => {
  const view = render(<BranchMenu />)
  expect(loadBranches).toHaveBeenCalledWith('/repo')
  loadBranches.mockClear()

  gitState.branchesAt = { '/repo': 0 }
  view.rerender(<BranchMenu />)
  expect(loadBranches).toHaveBeenCalledWith('/repo', true)
})
