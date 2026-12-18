// @vitest-environment jsdom
import React from 'react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import type { GitAction, GitActions } from '../lib/ipc'

const mocks = vi.hoisted(() => ({
  gitActions: vi.fn(),
  gitSaveActions: vi.fn(),
  gitActionProjectKey: vi.fn(),
  onRun: vi.fn(),
  onSaved: vi.fn(),
  workspaceRoots: [] as never[],
  translate: (key: string, values?: Record<string, string | number>) => {
    let result = key
    for (const [name, value] of Object.entries(values ?? {}))
      result = result.replace(`{${name}}`, String(value))
    return result
  },
}))

vi.mock('../lib/ipc', () => ({
  api: {
    gitActions: mocks.gitActions,
    gitSaveActions: mocks.gitSaveActions,
    gitActionProjectKey: mocks.gitActionProjectKey,
  },
  errorText: String,
}))
vi.mock('../i18n', () => ({ useT: () => mocks.translate }))
vi.mock('../store/git', () => ({
  useGit: (selector: (state: { busy: null }) => unknown) => selector({ busy: null }),
}))
vi.mock('../store/workspace', () => ({
  useWorkspace: (selector: (state: { roots: never[] }) => unknown) =>
    selector({ roots: mocks.workspaceRoots }),
}))
vi.mock('../store/ui', () => ({ useUi: { getState: () => ({}) } }))
vi.mock('../lib/gitActions', () => ({
  gitActionTitleClass: () => '',
  validateGitActions: () => true,
}))
vi.mock('../lib/gitErrors', () => ({ reportGitError: vi.fn() }))
vi.mock('./dialogBackdrop', () => ({ blockEscapeDismissal: vi.fn() }))
vi.mock('./Icon', () => ({ Icon: () => null }))
vi.mock('./Picker', () => ({ Picker: () => null }))
vi.mock('./SettingsControls', () => ({
  settingsButton: 'settings-button',
  settingsInput: 'settings-input',
  settingsPicker: 'settings-picker',
  Toggle: () => null,
}))
vi.mock('./GitActionEnvironmentDialog', () => ({ GitActionEnvironmentDialog: () => null }))
vi.mock('./GitActionAdvancedSettings', () => ({ GitActionAdvancedSettings: () => null }))

import { GitActionsDialog } from './GitActionsDialog'

const initial: GitActions = {
  revision: 'r1',
  actions: [{ id: 'build', name: 'Build', command: 'echo build' }],
  showOutput: true,
}

beforeEach(() => {
  vi.clearAllMocks()
  mocks.gitActions.mockResolvedValue(initial)
  mocks.gitActionProjectKey.mockResolvedValue(`path-${'a'.repeat(64)}`)
  mocks.gitSaveActions.mockImplementation(
    async (actions: GitAction[], showOutput: boolean) => ({
      revision: 'r2',
      actions,
      showOutput,
    }),
  )
  mocks.onRun.mockImplementation(
    async (
      _action: GitAction,
      _config: GitActions,
      saveChanges?: () => Promise<GitActions | null>,
    ) => {
      if (saveChanges) await saveChanges()
    },
  )
})

afterEach(cleanup)

it('offers Run task in the editor and saves pending edits only when that run is accepted', async () => {
  render(
    <GitActionsDialog
      root="/repo"
      onClose={() => {}}
      onSaved={mocks.onSaved}
      onRun={mocks.onRun}
    />,
  )

  const runButton = await screen.findByRole('button', { name: 'git.actions.run' })
  fireEvent.change(screen.getByRole('textbox', { name: 'git.actions.name' }), {
    target: { value: 'Publish' },
  })
  expect(runButton.textContent).toBe('git.actions.run')
  expect(runButton.getAttribute('title')).toBe('common.save → git.actions.run')

  fireEvent.click(runButton)
  await waitFor(() => expect(mocks.onRun).toHaveBeenCalledOnce())
  expect(mocks.onRun.mock.calls[0][0]).toMatchObject({ id: 'build', name: 'Publish' })
  expect(mocks.onRun.mock.calls[0][1].actions[0]).toMatchObject({ id: 'build', name: 'Publish' })
  expect(typeof mocks.onRun.mock.calls[0][2]).toBe('function')
  await waitFor(() => expect(mocks.gitSaveActions).toHaveBeenCalledOnce())
  expect(mocks.gitSaveActions.mock.calls[0]).toEqual([
    [{ id: 'build', name: 'Publish', command: 'echo build' }],
    true,
    'r1',
  ])
  expect(mocks.onSaved).toHaveBeenCalledWith(expect.objectContaining({ revision: 'r2' }))
})
