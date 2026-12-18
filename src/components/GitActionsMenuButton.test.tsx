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
  setGitActionRunning: vi.fn(),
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
  useGit: Object.assign(
    (selector: (state: { busy: null; gitActionRunning: false }) => unknown) =>
      selector({ busy: null, gitActionRunning: false }),
    {
      getState: () => ({
        busy: null,
        gitActionRunning: false,
        setGitActionRunning: mocks.setGitActionRunning,
      }),
    },
  ),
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
    return { success: true, exitCode: 0, stopped: false, timedOut: false }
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

it.each([true, false])('locks the Actions icon until a run completes (output visible: %s)', async (showOutput) => {
  let finish: ((result: { success: boolean; exitCode: number; stopped: boolean; timedOut: boolean }) => void) | undefined
  mocks.gitActions.mockResolvedValue({ ...config, showOutput })
  mocks.runGitAction.mockImplementationOnce((_root: string, _executionId: string, _actionId: string, onOutput: (data: string) => void) => {
    if (showOutput) onOutput('working')
    return new Promise<{ success: boolean; exitCode: number; stopped: boolean; timedOut: boolean }>((resolve) => { finish = resolve })
  })
  render(<GitActionsMenuButton root="/repo" />)
  fireEvent.click(screen.getByRole('button', { name: 'git.actions.title' }))
  fireEvent.click(await screen.findByRole('button', { name: 'Release' }))
  await waitFor(() => expect(mocks.runGitAction).toHaveBeenCalledOnce())
  expect(mocks.confirm).toHaveBeenCalledOnce()
  const actionsButton = screen.getByRole('button', { name: 'git.actions.title' })
  expect(actionsButton.getAttribute('aria-busy')).toBe('true')
  expect((actionsButton as HTMLButtonElement).disabled).toBe(true)
  expect(mocks.setGitActionRunning).toHaveBeenCalledWith(true)
  if (showOutput) expect(screen.getByRole('status').textContent).toBe('running')
  fireEvent.click(actionsButton)
  expect(mocks.gitActions).toHaveBeenCalledOnce()

  finish?.({ success: true, exitCode: 0, stopped: false, timedOut: false })
  await waitFor(() => expect(actionsButton.getAttribute('aria-busy')).toBe('false'))
  expect(mocks.setGitActionRunning).toHaveBeenCalledWith(false)
  if (showOutput) expect(screen.getByRole('status').textContent).toBe('success')
})

it('shows a timeout failure and releases the Actions lock', async () => {
  mocks.runGitAction.mockResolvedValueOnce({
    success: false,
    exitCode: null,
    stopped: false,
    timedOut: true,
  })
  render(<GitActionsMenuButton root="/repo" />)
  fireEvent.click(screen.getByRole('button', { name: 'git.actions.title' }))
  fireEvent.click(await screen.findByRole('button', { name: 'Release' }))

  await waitFor(() => expect(screen.getByRole('status').textContent).toBe('timed-out'))
  expect(mocks.toast).toHaveBeenCalledWith('git.actions.resultTimedOut', 'error')
  await waitFor(() => expect(mocks.setGitActionRunning).toHaveBeenCalledWith(false))
})
