// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { COMMIT_MESSAGE_LIMITS as limits } from '../lib/commitMessages'

const { history, pick, close } = await vi.hoisted(() => ({
  history: vi.fn(),
  pick: vi.fn(),
  close: vi.fn(),
}))
vi.mock('../lib/ipc', () => ({ api: { gitCommitHistory: history }, errorText: (error: Error) => error.message }))
vi.mock('../i18n', () => ({ useT: () => (key: string) => key }))
vi.mock('./Icon', () => ({ Icon: () => null }))
import { GitCommitHistory } from './GitCommitHistory'

beforeEach(() => {
  vi.clearAllMocks()
  history.mockResolvedValue({ messages: ['recent', 'recent', 'second\n\nbody'], limit: limits.recent })
})
afterEach(cleanup)
const popup = () => <GitCommitHistory root="/repo" x={400} y={40} onPick={pick} onClose={close} />

it('shows deduplicated recent project commits and fills the selected message', async () => {
  const { rerender } = render(popup())
  const recent = await screen.findByRole('region', { name: 'git.recentCommitMessages' })
  expect(await within(recent).findAllByRole('button')).toHaveLength(2)
  expect(within(recent).getByRole('button', { name: 'second' }).title).toBe('second\n\nbody')
  rerender(popup())
  fireEvent.mouseEnter(within(recent).getByRole('button', { name: 'second' }))
  await act(async () => {})
  fireEvent.click(within(recent).getByRole('button', { name: 'second' }))
  expect(pick).toHaveBeenCalledExactlyOnceWith('second\n\nbody')
  expect(history).toHaveBeenCalledExactlyOnceWith('/repo')
})

it('filters recent messages without offering custom message controls', async () => {
  render(popup())
  await screen.findByRole('button', { name: 'recent' })
  fireEvent.change(screen.getByRole('textbox', { name: 'git.searchCommitHistory' }), { target: { value: 'second' } })
  expect(screen.queryByRole('button', { name: 'recent' })).toBeNull()
  fireEvent.click(screen.getByRole('button', { name: 'second' }))
  expect(pick).toHaveBeenCalledWith('second\n\nbody')
  expect(screen.queryByRole('button', { name: 'git.addCommitTemplate' })).toBeNull()
  expect(screen.queryByRole('textbox', { name: 'git.commitTemplateMessage' })).toBeNull()
})
