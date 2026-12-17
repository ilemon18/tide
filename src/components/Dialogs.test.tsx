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
  },
}))

vi.mock('../store/ui', () => ({ useUi: (selector: (state: typeof ui) => unknown) => selector(ui) }))
vi.mock('../i18n', () => ({ useT: () => (key: string) => key }))
import { ConfirmDialog, UnsavedDialog } from './Dialogs'

beforeEach(() => {
  vi.clearAllMocks()
  ui.confirmReq = {
    title: 'agent.history.deleteTitle',
    message: 'Delete this chat?',
    confirmOnEnter: true,
    resolve: vi.fn(),
  }
})
afterEach(cleanup)

it('paints the shared modal surface with the opaque theme popup background', () => {
  render(<ConfirmDialog />)
  expect(screen.getByRole('dialog').className.split(/\s+/)).toContain('bg-popup')
})

it('confirms on Enter when confirmOnEnter is enabled', () => {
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

it('keeps Escape as cancel', () => {
  render(<ConfirmDialog />)
  fireEvent.keyDown(window, { key: 'Escape' })
  expect(ui.answerConfirm).toHaveBeenCalledExactlyOnceWith(false)
})

it('limits long confirmation text to a scrollable body and keeps the actions visible', () => {
  ui.confirmReq!.message = Array.from({ length: 300 }, (_, index) => `script line ${index}`).join('\n')
  render(<ConfirmDialog />)
  const dialog = screen.getByRole('dialog')
  const message = dialog.querySelector<HTMLElement>(':scope > div')!
  expect(dialog.className).toContain('max-h-[calc(100vh-32px)]')
  expect(message.className).toContain('max-h-[min(65vh,640px)]')
  expect(message.className).toContain('overflow-y-auto')
  expect(message.className).toContain('[overflow-wrap:anywhere]')
  expect(screen.getByRole('button', { name: 'common.cancel' })).toBeTruthy()
  expect(screen.getByRole('button', { name: 'dialog.confirm' })).toBeTruthy()
})

it('leaves other confirmation dialogs on their default keyboard behavior', () => {
  ui.confirmReq!.confirmOnEnter = undefined
  render(<ConfirmDialog />)
  fireEvent.keyDown(screen.getByRole('button', { name: 'dialog.confirm' }), { key: 'Enter' })
  expect(ui.answerConfirm).not.toHaveBeenCalled()
})

it('offers Save, Don\'t Save and Cancel in one horizontal row for unsaved drafts', () => {
  ui.unsavedReq = {
    title: 'dialog.unsaved.title',
    message: 'actions.slice.ts has unsaved changes',
    resolve: vi.fn(),
  }
  render(<UnsavedDialog />)
  const cancel = screen.getByRole('button', { name: 'common.cancel' })
  const dontSave = screen.getByRole('button', { name: 'dialog.unsaved.dontSave' })
  const save = screen.getByRole('button', { name: 'dialog.unsaved.save' })
  const footer = save.parentElement
  expect(footer).toBe(cancel.parentElement)
  expect(footer).toBe(dontSave.parentElement)
  expect(footer?.className).toContain('items-center')
  expect(footer?.className).not.toContain('flex-col')
  expect(Array.from(footer?.children ?? []).map((button) => button.textContent)).toEqual([
    'common.cancel',
    'dialog.unsaved.dontSave',
    'dialog.unsaved.save',
  ])
  expect(cancel.className).toContain('mr-auto')
  expect(save.className).toContain('bg-accent')
  expect(save.className).toContain('font-semibold')
  expect(dontSave.className).toContain('text-danger')
  expect(dontSave.className).toContain('border-transparent')
  fireEvent.click(save)
  expect(ui.answerUnsaved).toHaveBeenCalledExactlyOnceWith('save')
})

it('uses danger styling for destructive confirmations', () => {
  ui.confirmReq!.danger = true
  render(<ConfirmDialog />)
  expect(screen.getByRole('button', { name: 'dialog.confirm' }).className).toContain('bg-danger')
})
