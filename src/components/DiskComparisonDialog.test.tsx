// @vitest-environment jsdom
import React from 'react'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { compareDiskText } from '../lib/diskComparison'
import DiskComparisonDialog from './DiskComparisonDialog'

const { read, apply, close, settings } = vi.hoisted(() => ({
  read: vi.fn(), apply: vi.fn(), close: vi.fn(), settings: { autoSave: false },
}))
vi.mock('../store/tabs', () => ({
  loadDiskComparison: read,
  useTabs: (select: (state: unknown) => unknown) => select({ tabs: [{ id: 'file', diskChanged: true }] }),
}))
vi.mock('../store/settings', () => ({ useSettings: (select: (state: unknown) => unknown) => select(settings) }))
vi.mock('../lib/ipc', () => ({ errorText: String }))
vi.mock('../i18n', () => {
  const t = (key: string) => key
  return { useT: () => t }
})
vi.mock('./Icon', () => ({ Icon: () => null }))

const dialog = () => render(<DiskComparisonDialog id="file" onClose={close} />)
const button = (name: string) => screen.getByRole('button', { name: 'diskCompare.' + name })
beforeEach(() => {
  vi.resetAllMocks()
  settings.autoSave = false
  apply.mockResolvedValue(true)
  read.mockResolvedValue({ name: 'file.ts', file: true, apply,
    comparison: compareDiskText('mine\nsame\nold', 'other\nsame\nnew') })
})
afterEach(cleanup)

it('requires a choice per block and previews the exact result before applying', async () => {
  dialog()
  await screen.findByText('file.ts')
  expect(button('apply').hasAttribute('disabled')).toBe(true)
  fireEvent.click(button('both'))
  fireEvent.click(button('next'))
  fireEvent.click(button('take'))
  expect(screen.getByText('diskCompare.manual')).toBeTruthy()
  fireEvent.click(button('preview'))
  expect((screen.getByRole('textbox') as HTMLTextAreaElement).value).toBe('mine\nother\nsame\nnew')
  expect(apply).not.toHaveBeenCalled()
  fireEvent.click(button('apply'))
  await waitFor(() => expect(close).toHaveBeenCalledOnce())
  expect(apply).toHaveBeenCalledExactlyOnceWith('mine\nother\nsame\nnew')
})

it('warns before resuming auto-save or dropping edits, and cancel applies neither choice', async () => {
  settings.autoSave = true
  dialog()
  await screen.findByText('file.ts')
  fireEvent.click(button('allLocal'))
  expect(screen.getByText('diskCompare.auto')).toBeTruthy()
  fireEvent.click(button('allDisk'))
  expect(screen.getByText('diskCompare.discard')).toBeTruthy()
  fireEvent.click(screen.getByRole('button', { name: 'common.cancel' }))
  expect(close).toHaveBeenCalledOnce()
  expect(apply).not.toHaveBeenCalled()
})

it('discards old decisions on retry after a stale result', async () => {
  apply.mockResolvedValue(false)
  dialog()
  const height = () => screen.getByRole('dialog').dataset.height
  expect(height()).toBe('workspace')
  await screen.findByText('file.ts')
  expect(height()).toBe('workspace')
  fireEvent.click(button('allLocal'))
  fireEvent.click(button('apply'))
  expect((await screen.findByRole('alert')).textContent).toBe('diskCompare.stale')
  expect(height()).toBe('workspace')
  expect(close).not.toHaveBeenCalled()
  fireEvent.click(screen.getByText('common.retry'))
  await screen.findByText('file.ts')
  expect(read).toHaveBeenCalledTimes(2)
  expect(button('apply').hasAttribute('disabled')).toBe(true)
})

it('offers a retry after a read error and no action that replaces the buffer', async () => {
  read.mockRejectedValueOnce(new Error('unavailable'))
  dialog()
  expect((await screen.findByRole('alert')).textContent).toContain('unavailable')
  expect(screen.queryByText('diskCompare.apply')).toBeNull()
  fireEvent.click(screen.getByText('common.retry'))
  await screen.findByText('file.ts')
  expect(apply).not.toHaveBeenCalled()
})
