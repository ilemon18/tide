// @vitest-environment jsdom
import React from 'react'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
const { api, t } = vi.hoisted(() => ({
  api: { gitAuthentication: vi.fn(), gitCancelRead: vi.fn(), gitTestCredential: vi.fn(), gitSaveCredential: vi.fn() },
  t: (key: string) => key,
}))
vi.mock('../lib/ipc', () => ({ api, errorCode: () => '', errorText: String }))
vi.mock('../i18n', () => ({ useT: () => t }))
vi.mock('../store/git', () => ({ useGit: Object.assign((select: (state: unknown) => unknown) => select({ busy: null }), { getState: () => ({ setBusy: vi.fn() }) }), waitForIndexQueue: vi.fn() }))
vi.mock('../store/tabs', () => ({ useTabs: { getState: () => ({ openExternalFile: vi.fn() }) } }))
vi.mock('../store/ui', () => ({ useUi: { getState: () => ({ confirm: vi.fn(), showGitFailure: vi.fn() }) } }))
import { GitEnvironmentSettings } from './GitEnvironmentSettings'
beforeEach(() => {
  vi.clearAllMocks()
  api.gitCancelRead.mockResolvedValue(undefined)
  api.gitAuthentication.mockResolvedValue({ helpers: ['manager'], globalHelpers: ['manager'], accounts: [{ url: 'https://example.invalid/repo', host: 'example.invalid', username: 'user', stored: true, status: 'saved' }] })
  api.gitTestCredential.mockResolvedValue(undefined)
})
afterEach(cleanup)
it('distinguishes a saved credential from an empty input and reveals only the new draft', async () => {
  render(<GitEnvironmentSettings root="/repo" section="authentication" />)
  const password = await screen.findByLabelText('git.settings.password') as HTMLInputElement
  expect(password.value).toBe('')
  expect(password.placeholder).toBe('git.auth.replacePassword')
  expect(screen.getByText('git.auth.saved')).toBeTruthy()
  expect((screen.getByRole('button', { name: 'git.auth.showPassword' }) as HTMLButtonElement).disabled).toBe(true)
  fireEvent.change(password, { target: { value: 'new-test-secret' } })
  expect(screen.getByText('git.auth.draft')).toBeTruthy()
  expect(screen.queryByText('git.auth.saved')).toBeNull()
  fireEvent.click(screen.getByRole('button', { name: 'git.auth.showPassword' }))
  expect(password.type).toBe('text')
  fireEvent.click(screen.getByRole('button', { name: 'git.auth.hidePassword' }))
  expect(password.type).toBe('password')
})
it('tests connectivity without saving or clearing the entered secret', async () => {
  render(<GitEnvironmentSettings root="/repo" section="authentication" />)
  const password = await screen.findByLabelText('git.settings.password') as HTMLInputElement
  fireEvent.change(password, { target: { value: 'new-test-secret' } })
  fireEvent.click(screen.getByRole('button', { name: 'git.auth.test' }))
  await waitFor(() => expect(api.gitTestCredential).toHaveBeenCalledWith(null, expect.any(String), { url: 'https://example.invalid/repo', username: 'user', password: 'new-test-secret', remove: false }))
  expect(api.gitSaveCredential).not.toHaveBeenCalled()
  expect(password.value).toBe('new-test-secret')
  expect(screen.getByText('git.auth.testSuccess')).toBeTruthy()
})

it('does not show another username’s saved secret when the username changes', async () => {
  render(<GitEnvironmentSettings root="/repo" section="authentication" />)
  await screen.findByLabelText('git.settings.password')
  fireEvent.change(screen.getByLabelText('git.settings.username'), { target: { value: 'another-user' } })
  expect(screen.queryByText('git.auth.saved')).toBeNull()
  expect(screen.getByText('git.auth.missing')).toBeTruthy()
  expect((screen.getByLabelText('git.settings.password') as HTMLInputElement).placeholder).toBe('')
})
