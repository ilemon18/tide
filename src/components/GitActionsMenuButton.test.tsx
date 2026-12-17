// @vitest-environment jsdom
import React from 'react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'

const mocks = vi.hoisted(() => ({
  gitActions: vi.fn(),
  confirm: vi.fn(),
  toast: vi.fn(),
  runGitAction: vi.fn(),
  branchMutation: vi.fn(),
}))

vi.mock('../lib/ipc', () => ({
  api: { gitActions: mocks.gitActions },
  errorText: (error: unknown) => String(error),
}))
vi.mock('../i18n', () => ({
  useT: () => (key: string, values?: Record<string, string>) =>
    key === 'git.actions.runConfirm' ? `${key} ${values?.command ?? ''}` : key,
}))
vi.mock('../store/git', () => ({
  useGit: (selector: (state: { busy: null }) => unknown) => selector({ busy: null }),
  branchMutation: mocks.branchMutation,
}))
vi.mock('../store/ui', () => ({
  useUi: { getState: () => ({ confirm: mocks.confirm, toast: mocks.toast }) },
}))
vi.mock('../lib/gitActions', () => ({ runGitAction: mocks.runGitAction }))
vi.mock('../lib/gitErrors', () => ({ reportGitError: vi.fn() }))
vi.mock('./GitActionsDialog', () => ({
  GitActionsDialog: ({ onClose }: { onClose: () => void }) =>
    React.createElement('button', { onClick: onClose }, 'Actions editor'),
}))
vi.mock('./GitActionResultDialog', () => ({
  GitActionResultDialog: ({ execution }: { execution: { status: string } }) =>
    React.createElement('div', { role: 'status' }, execution.status),
}))

import { GitActionsMenuButton } from './GitActionsMenuButton'

const config = {
  revision: 'revision',
  actions: [{ id: 'release', name: 'Release', command: 'npm run release' }],
  showOutput: true,
}

beforeEach(() => {
  vi.clearAllMocks()
  mocks.gitActions.mockResolvedValue(config)
  mocks.confirm.mockResolvedValue(true)
  mocks.branchMutation.mockImplementation(async (_root: string, _name: string, run: () => Promise<void>) => {
    await run()
    return true
  })
  mocks.runGitAction.mockImplementation(async (
    _root: string,
    _executionId: string,
    _actionId: string,
    onOutput: (data: string) => void,
  ) => {
    onOutput('finished')
    return { success: true, exitCode: 0, stopped: false }
  })
})
afterEach(cleanup)

it('opens a scripts menu and puts Edit actions at the bottom', async () => {
  render(<GitActionsMenuButton root="/repo" />)
  fireEvent.click(screen.getByRole('button', { name: 'git.actions.title' }))
  const menu = await screen.findByRole('menu')
  const buttons = Array.from(menu.querySelectorAll('button')).map((button) => button.textContent)
  expect(buttons).toEqual(['Release', 'git.actions.edit'])
  fireEvent.click(screen.getByRole('button', { name: 'git.actions.edit' }))
  expect(await screen.findByText('Actions editor')).toBeTruthy()
  expect(mocks.runGitAction).not.toHaveBeenCalled()
})

it('runs a selected script after confirmation and shows an active running state', async () => {
  let finish: ((result: { success: boolean; exitCode: number; stopped: boolean }) => void) | undefined
  mocks.runGitAction.mockImplementationOnce((_root: string, _executionId: string, _actionId: string, onOutput: (data: string) => void) => {
    onOutput('working')
    return new Promise<{ success: boolean; exitCode: number; stopped: boolean }>((resolve) => { finish = resolve })
  })
  render(<GitActionsMenuButton root="/repo" />)
  fireEvent.click(screen.getByRole('button', { name: 'git.actions.title' }))
  fireEvent.click(await screen.findByRole('button', { name: 'Release' }))
  await waitFor(() => expect(mocks.runGitAction).toHaveBeenCalledOnce())
  expect(mocks.confirm).toHaveBeenCalledOnce()
  expect(screen.getByRole('button', { name: 'git.actions.title' }).getAttribute('aria-busy')).toBe('true')
  expect(screen.getByRole('status').textContent).toBe('running')
  finish?.({ success: true, exitCode: 0, stopped: false })
  await waitFor(() => expect(screen.getByRole('status').textContent).toBe('success'))
})
