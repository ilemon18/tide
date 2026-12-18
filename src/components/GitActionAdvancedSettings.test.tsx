// @vitest-environment jsdom
import React, { useState } from 'react'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import type { GitAction } from '../lib/ipc'

vi.mock('../i18n', () => ({ useT: () => (key: string) => key }))
vi.mock('./Icon', () => ({ Icon: () => null }))
vi.mock('./SettingsControls', () => ({
  settingsInput: 'settings-input',
  settingsPicker: 'settings-picker',
  Toggle: ({
    value,
    onChange,
    disabled,
    ariaLabel,
  }: {
    value: boolean
    onChange: (value: boolean) => void
    disabled?: boolean
    ariaLabel: string
  }) => (
    <button
      type="button"
      role="switch"
      aria-label={ariaLabel}
      aria-checked={value}
      disabled={disabled}
      onClick={() => onChange(!value)}
    />
  ),
}))

import { GitActionAdvancedSettings } from './GitActionAdvancedSettings'

afterEach(cleanup)

it('keeps configured trigger targets editable while disabled and locks automatic execution', () => {
  const initial: GitAction = {
    id: 'build',
    name: 'Build',
    command: 'echo build',
    showOutput: false,
    trigger: {
      enabled: false,
      conditions: ['PUSH'],
      projects: ['project-key'],
      branches: ['main'],
      promptTimeoutSeconds: 10,
      autoRun: true,
    },
  }

  function Harness() {
    const [action, setAction] = useState(initial)
    return (
      <GitActionAdvancedSettings
        action={action}
        globalShowOutput
        projects={[{ root: '/repo', id: 'project-key', label: 'repo' }]}
        disabled={false}
        triggerConflict={false}
        onActionChange={setAction}
      />
    )
  }

  render(<Harness />)

  expect(screen.getByRole('button', { name: 'git.actions.trigger.conditions' })).toBeDefined()
  const projects = screen.getByRole('button', { name: 'git.actions.trigger.projects' })
  expect(projects).toBeDefined()
  fireEvent.click(projects)
  const projectSearch = screen.getByRole('textbox', { name: 'git.actions.trigger.projects' })
  fireEvent.change(projectSearch, { target: { value: 'repo' } })
  expect(screen.getByRole('button', { name: 'repo' })).toBeDefined()
  fireEvent.click(screen.getByRole('button', { name: 'repo' }))
  fireEvent.keyDown(projectSearch, { key: 'Escape' })
  expect(screen.getByRole('button', { name: 'git.actions.trigger.projects' }).textContent).toContain(
    'git.actions.trigger.selectProjects',
  )
  expect(screen.queryByText('git.actions.trigger.requiresTrigger')).toBeNull()
  expect(screen.getByRole('textbox', { name: 'git.actions.trigger.branches' })).toHaveProperty(
    'value',
    'main',
  )
  expect(screen.getByRole('switch', { name: 'git.actions.trigger.auto' })).toHaveProperty(
    'disabled',
    true,
  )
  expect(screen.getByText('git.actions.trigger.outputHidden')).toBeDefined()
  fireEvent.click(screen.getByRole('switch', { name: 'git.actions.showOutput' }))
  expect(screen.getByText('git.actions.trigger.inheritedOutput')).toBeDefined()

  fireEvent.click(screen.getByRole('switch', { name: 'git.actions.trigger.use' }))
  expect(screen.getByRole('switch', { name: 'git.actions.trigger.auto' })).toHaveProperty(
    'disabled',
    false,
  )
  expect(screen.queryByText('git.actions.trigger.autoHint')).toBeNull()
})

it('does not choose a project automatically when enabling a trigger', () => {
  function Harness() {
    const [action, setAction] = useState<GitAction>({
      id: 'build',
      name: 'Build',
      command: 'echo build',
    })
    return (
      <GitActionAdvancedSettings
        action={action}
        globalShowOutput
        projects={[{ root: '/repo', id: 'project-key', label: 'repo' }]}
        disabled={false}
        triggerConflict={false}
        onActionChange={setAction}
      />
    )
  }

  render(<Harness />)
  fireEvent.click(screen.getByRole('switch', { name: 'git.actions.trigger.use' }))

  expect(screen.getByRole('button', { name: 'git.actions.trigger.projects' }).textContent).toContain(
    'git.actions.trigger.selectProjects',
  )
})
