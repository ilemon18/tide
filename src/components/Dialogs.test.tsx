// @vitest-environment jsdom
import React from 'react'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'

const { ui } = vi.hoisted(() => ({
  ui: {
    confirmReq: null as null | {
      title: string
      message: string
      confirmText?: string
      danger?: boolean
      confirmOnEnter?: boolean
      compareTabId?: string
      resolve: (ok: boolean) => void
    },
    answerConfirm: vi.fn(),
    compareDisk: vi.fn(),
    unsavedReq: null as null | {
      title: string
      message: string
      resolve: (choice: 'save' | 'discard' | 'cancel') => void
    },
    answerUnsaved: vi.fn(),
    promptReq: null as null | {
      title: string
      message?: string
      resolve: (value: string | null) => void
    },
    answerPrompt: vi.fn(),
  },
}))

vi.mock('../store/ui', () => ({ useUi: (selector: (state: typeof ui) => unknown) => selector(ui) }))
vi.mock('../i18n', () => ({ useT: () => (key: string) => key }))
import { ConfirmDialog, PromptDialog, UnsavedDialog } from './Dialogs'

beforeEach(() => {
  vi.clearAllMocks()
  ui.confirmReq = {
    title: 'agent.history.deleteTitle',
    message: 'Delete this chat?',
    confirmOnEnter: true,
    resolve: vi.fn(),
  }
  ui.unsavedReq = null
  ui.promptReq = null
})
afterEach(cleanup)

it('renders an alert dialog with an accessible description', () => {
  render(<ConfirmDialog />)
  const dialog = screen.getByRole('alertdialog')
  expect(dialog.getAttribute('aria-labelledby')).toBeTruthy()
  const description = dialog.getAttribute('aria-describedby')
  expect(description).toBeTruthy()
  expect(document.getElementById(description!)?.textContent).toBe('Delete this chat?')
})

it('confirms on Enter when confirmOnEnter is enabled for a non-destructive dialog', () => {
  render(<ConfirmDialog />)
  const confirm = screen.getByRole('button', { name: 'dialog.confirm' })
  expect(document.activeElement).toBe(confirm)
  fireEvent.keyDown(confirm, { key: 'Enter' })
  expect(ui.answerConfirm).toHaveBeenCalledExactlyOnceWith(true)
})

it('cancels on Enter when the cancel button has focus', () => {
  render(<ConfirmDialog />)
  const cancel = screen.getByRole('button', { name: 'common.cancel' })
  cancel.focus()
  fireEvent.keyDown(cancel, { key: 'Enter' })
  expect(ui.answerConfirm).toHaveBeenCalledExactlyOnceWith(false)
})

it('focuses Cancel and ignores the Enter shortcut for destructive confirmations', () => {
  ui.confirmReq!.danger = true
  render(<ConfirmDialog />)
  const cancel = screen.getByRole('button', { name: 'common.cancel' })
  expect(document.activeElement).toBe(cancel)
  fireEvent.keyDown(screen.getByRole('button', { name: 'dialog.confirm' }), { key: 'Enter' })
  expect(ui.answerConfirm).not.toHaveBeenCalled()
})

it('cancels the overwrite before opening a comparison for its tab', () => {
  ui.confirmReq = { title: 'changed', message: 'changed', danger: true, compareTabId: 'one', resolve: vi.fn() }
  render(<ConfirmDialog />)
  expect(document.activeElement).toBe(screen.getByText('common.cancel'))
  fireEvent.click(screen.getByText('diskCompare.title'))
  expect(ui.answerConfirm).toHaveBeenCalledExactlyOnceWith(false)
  expect(ui.compareDisk).toHaveBeenCalledExactlyOnceWith('one')
})

it('keeps Escape as cancel through the shared overlay stack', () => {
  render(<ConfirmDialog />)
  fireEvent.keyDown(window, { key: 'Escape' })
  expect(ui.answerConfirm).toHaveBeenCalledExactlyOnceWith(false)
})

it('keeps long confirmation text in the scrollable body while actions stay mounted', () => {
  ui.confirmReq!.message = Array.from({ length: 300 }, (_, index) => `script line ${index}`).join('\n')
  render(<ConfirmDialog />)
  const dialog = screen.getByRole('alertdialog')
  const message = screen.getByText(/script line 0/, { exact: false })
  const body = message.closest('.overlay-dialog-body')
  expect(body).toBeTruthy()
  expect(screen.getByRole('button', { name: 'common.cancel' })).toBeTruthy()
  expect(screen.getByRole('button', { name: 'dialog.confirm' })).toBeTruthy()
  expect(dialog.contains(body!)).toBe(true)
})

it('leaves other confirmation dialogs on their default keyboard behavior', () => {
  ui.confirmReq!.confirmOnEnter = undefined
  render(<ConfirmDialog />)
  fireEvent.keyDown(screen.getByRole('button', { name: 'dialog.confirm' }), { key: 'Enter' })
  expect(ui.answerConfirm).not.toHaveBeenCalled()
})

it.each([
  ['common.cancel', 'cancel'],
  ['dialog.unsaved.dontSave', 'discard'],
  ['dialog.unsaved.save', 'save'],
])('resolves unsaved drafts with %s', (name, decision) => {
  ui.unsavedReq = {
    title: 'dialog.unsaved.title',
    message: 'actions.slice.ts has unsaved changes',
    resolve: vi.fn(),
  }
  render(<UnsavedDialog />)
  fireEvent.click(screen.getByRole('button', { name }))
  expect(ui.answerUnsaved).toHaveBeenCalledExactlyOnceWith(decision)
})

it('uses the shared form dialog and focuses the prompt field', () => {
  ui.promptReq = {
    title: 'Branch name',
    message: 'Choose a name',
    resolve: vi.fn(),
  }
  render(<PromptDialog />)
  const dialog = screen.getByRole('dialog')
  expect(dialog.dataset.size).toBe('form')
  expect(document.activeElement).toBe(screen.getByRole('textbox'))
})
