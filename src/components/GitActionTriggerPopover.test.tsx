// @vitest-environment jsdom
import React from 'react'
import { afterEach, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import type { GitActionTriggerPrompt } from '../lib/gitActionTriggers'

vi.mock('../i18n', () => ({ useT: () => (key: string) => key }))
vi.mock('./Icon', () => ({ Icon: () => null }))
vi.mock('./SettingsControls', () => ({ settingsButton: 'settings-button' }))

import { GitActionTriggerPopover } from './GitActionTriggerPopover'

afterEach(cleanup)

const prompt: GitActionTriggerPrompt = {
  id: 'push:build',
  root: '/repo',
  action: {
    id: 'build',
    name: 'Build',
    command: 'cargo build',
    trigger: {
      enabled: true,
      conditions: ['PUSH'],
      projects: ['project-' + 'a'.repeat(64)],
      branches: ['main'],
      promptTimeoutSeconds: 10,
      autoRun: false,
    },
  },
  condition: 'PUSH',
  branches: ['main'],
  showOutput: false,
  deadline: Date.now() + 10_000,
}

it('stays open after an outside click or Escape', () => {
  const onRun = vi.fn()
  const onCancel = vi.fn()
  render(<GitActionTriggerPopover prompt={prompt} anchor={null} onRun={onRun} onCancel={onCancel} />)

  fireEvent.click(document.body)
  fireEvent.keyDown(document, { key: 'Escape' })

  expect(screen.getByRole('dialog')).toBeTruthy()
  expect(onRun).not.toHaveBeenCalled()
  expect(onCancel).not.toHaveBeenCalled()
})

it('closes only through its Run and Cancel buttons', () => {
  const onRun = vi.fn()
  const onCancel = vi.fn()
  render(<GitActionTriggerPopover prompt={prompt} anchor={null} onRun={onRun} onCancel={onCancel} />)

  fireEvent.click(screen.getByRole('button', { name: 'git.actions.trigger.cancel' }))
  fireEvent.click(screen.getByRole('button', { name: 'git.actions.trigger.run' }))

  expect(onCancel).toHaveBeenCalledOnce()
  expect(onRun).toHaveBeenCalledOnce()
})
