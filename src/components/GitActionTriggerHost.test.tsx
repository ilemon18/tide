// @vitest-environment jsdom
import React from 'react'
import { afterEach, expect, it, vi } from 'vitest'
import { act, cleanup, render, screen, waitFor } from '@testing-library/react'
import type { GitAction } from '../lib/ipc'

const mocks = vi.hoisted(() => ({
  gitActions: vi.fn(),
  gitActionProjectKey: vi.fn(),
  runGitAction: vi.fn(),
  branchMutation: vi.fn(),
  setGitActionRunning: vi.fn(),
  workspaceRoots: [] as { id: string; isGitRepo: boolean }[],
}))

vi.mock('../lib/ipc', () => ({
  api: {
    gitActions: mocks.gitActions,
    gitActionProjectKey: mocks.gitActionProjectKey,
  },
  errorText: String,
}))
vi.mock('../lib/gitActionTriggers', () => ({
  gitActionOperationEvent: 'tide:git-operation-completed',
  matchingGitActionBranches: () => ['main'],
}))
vi.mock('../i18n', () => ({ useT: () => (key: string) => key }))
vi.mock('../lib/gitActions', () => ({ runGitAction: mocks.runGitAction }))
vi.mock('../lib/gitErrors', () => ({ reportGitError: vi.fn() }))
vi.mock('../store/git', () => ({
  branchMutation: mocks.branchMutation,
  useGit: Object.assign(
    (selector: (state: { busy: null; gitActionRunning: false }) => unknown) =>
      selector({ busy: null, gitActionRunning: false }),
    {
      getState: () => ({
        busy: null,
        isIndexPending: () => false,
        setGitActionRunning: mocks.setGitActionRunning,
      }),
      subscribe: () => () => {},
    },
  ),
}))
vi.mock('../store/ui', () => ({ useUi: { getState: () => ({ toast: vi.fn() }) } }))
vi.mock('../store/workspace', () => ({ useWorkspace: { getState: () => ({ roots: mocks.workspaceRoots }) } }))
vi.mock('./GitActionResultDialog', () => ({ GitActionResultDialog: () => null }))
vi.mock('./GitActionTriggerPopover', () => ({
  GitActionTriggerPopover: ({ onRun, onCancel }: { onRun: () => void; onCancel: () => void }) => (
    <div role="dialog">
      <button type="button" onClick={onCancel}>Cancel</button>
      <button type="button" onClick={onRun}>Run</button>
    </div>
  ),
}))

import { GitActionTriggerHost } from './GitActionTriggerHost'

afterEach(() => {
  cleanup()
  vi.useRealTimers()
  mocks.workspaceRoots = []
})

it('automatically closes an idle trigger prompt when its deadline expires', async () => {
  vi.useFakeTimers()
  vi.setSystemTime(new Date('2026-12-18T00:00:00Z'))
  const projectKey = `project-${'c'.repeat(64)}`
  const action: GitAction = {
    id: 'build',
    name: 'Build',
    command: 'cargo build',
    trigger: {
      enabled: true,
      conditions: ['PUSH'],
      projects: [projectKey],
      branches: ['main'],
      promptTimeoutSeconds: 1,
      autoRun: false,
    },
  }
  mocks.gitActionProjectKey.mockResolvedValue(projectKey)
  mocks.gitActions.mockResolvedValue({ revision: 'r1', actions: [action], showOutput: false })
  render(<GitActionTriggerHost />)

  await act(async () => {
    window.dispatchEvent(new CustomEvent('tide:git-operation-completed', {
      detail: { id: 'push-1', root: '/repo', condition: 'PUSH', branches: ['main'] },
    }))
    await Promise.resolve()
    await Promise.resolve()
  })
  expect(screen.getByRole('dialog')).toBeTruthy()

  await act(async () => {
    await vi.advanceTimersByTimeAsync(1_000)
  })
  expect(screen.queryByRole('dialog')).toBeNull()
})

it('locks Actions while a silent automatic trigger runs', async () => {
  const projectKey = `project-${'d'.repeat(64)}`
  const action: GitAction = {
    id: 'deploy',
    name: 'Deploy',
    command: 'deploy.sh',
    trigger: {
      enabled: true,
      conditions: ['PUSH'],
      projects: [projectKey],
      branches: ['main'],
      promptTimeoutSeconds: 10,
      autoRun: true,
    },
  }
  mocks.workspaceRoots = [{ id: '/repo', isGitRepo: true }]
  mocks.gitActionProjectKey.mockResolvedValue(projectKey)
  mocks.gitActions.mockResolvedValue({ revision: 'r1', actions: [action], showOutput: false })
  let finish: ((result: { success: boolean; exitCode: number; stopped: boolean; timedOut: boolean }) => void) | undefined
  mocks.runGitAction.mockImplementationOnce(() =>
    new Promise<{ success: boolean; exitCode: number; stopped: boolean; timedOut: boolean }>((resolve) => {
      finish = resolve
    }),
  )
  mocks.branchMutation.mockImplementationOnce(async (_root: string, _name: string, run: () => Promise<void>) => {
    await run()
    return true
  })
  render(<GitActionTriggerHost />)

  await act(async () => {
    window.dispatchEvent(new CustomEvent('tide:git-operation-completed', {
      detail: { id: 'push-2', root: '/repo', condition: 'PUSH', branches: ['main'] },
    }))
    await Promise.resolve()
    await Promise.resolve()
  })
  await waitFor(() => expect(mocks.setGitActionRunning).toHaveBeenCalledWith(true))
  expect(mocks.runGitAction).toHaveBeenCalledOnce()
  finish?.({ success: true, exitCode: 0, stopped: false, timedOut: false })
  await waitFor(() => expect(mocks.setGitActionRunning).toHaveBeenCalledWith(false))
})
