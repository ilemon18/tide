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
      resolve: (ok: boolean) => void
    },
    answerConfirm: vi.fn(),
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

it('renders an alert dialog with the shared borderless surface and accessible description', () => {
  render(<ConfirmDialog />)
  const dialog = screen.getByRole('alertdialog')
  expect(dialog.className).toContain('overlay-dialog')
  expect(dialog.dataset.size).toBe('confirm')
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
  expect(body?.className).toContain('overlay-dialog-body')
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

it('offers Cancel on the left and Don’t Save + Save on the right for unsaved drafts', () => {
  ui.unsavedReq = {
    title: 'dialog.unsaved.title',
    message: 'actions.slice.ts has unsaved changes',
    resolve: vi.fn(),
  }
  render(<UnsavedDialog />)
  const cancel = screen.getByRole('button', { name: 'common.cancel' })
  const dontSave = screen.getByRole('button', { name: 'dialog.unsaved.dontSave' })
  const save = screen.getByRole('button', { name: 'dialog.unsaved.save' })
  expect(cancel.parentElement?.className).toContain('overlay-dialog-leading')
  expect(save.parentElement).toBe(dontSave.parentElement)
  expect(save.parentElement?.className).toContain('overlay-dialog-actions')
  expect(Array.from(save.parentElement?.children ?? []).map(button => button.textContent)).toEqual([
    'dialog.unsaved.dontSave',
    'dialog.unsaved.save',
  ])
  expect(save.className).toContain('bg-accent')
  expect(dontSave.className).toContain('text-danger')
  expect(dontSave.className).not.toContain('border')
  fireEvent.click(save)
  expect(ui.answerUnsaved).toHaveBeenCalledExactlyOnceWith('save')
})

it('uses the danger variant for destructive confirmations', () => {
  ui.confirmReq!.danger = true
  render(<ConfirmDialog />)
  expect(screen.getByRole('button', { name: 'dialog.confirm' }).className).toContain('bg-danger')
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
