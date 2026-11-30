import { beforeEach, expect, it, vi } from 'vitest'
const { show } = vi.hoisted(() => ({ show: vi.fn() }))
vi.mock('../store/ui', () => ({ useUi: { getState: () => ({ showGitFailure: show }) } }))
vi.mock('./ipc', () => ({ errorText: (error: { params?: { message?: string } }) => error.params?.message ?? String(error) }))
import { reportGitError } from './gitErrors'
import { budget } from './memoryBudget'
beforeEach(() => show.mockClear())
it('redacts credentials in output, URLs and command metadata before they reach UI/clipboard', () => {
  reportGitError({ params: { message: 'https://user:secret@host/repo?token=value password=private Authorization: Bearer bearer', command: 'git https://user:secret@host/repo', exitCode: '128' } }, '/repo')
  const failure = show.mock.calls[0][0]
  expect(failure.message).not.toMatch(/secret|value|private|bearer$/)
  expect(failure.command).not.toContain('secret')
  expect(failure.exitCode).toBe('128')
})
it('retains only one bounded error payload', () => {
  reportGitError({ params: { message: 'x'.repeat(budget.gitErrorChars() + 100) } })
  expect(show.mock.calls[0][0].message).toHaveLength(budget.gitErrorChars())
  expect(show.mock.calls[0][0].truncated).toBe(true)
})
