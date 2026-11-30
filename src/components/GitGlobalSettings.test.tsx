// @vitest-environment jsdom
import React from 'react'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
const { api, confirm, t } = vi.hoisted(() => ({
  api: { gitGlobalConfiguration: vi.fn(), gitSetGlobalOption: vi.fn(), gitEditGlobalEntry: vi.fn(), gitCancelRead: vi.fn() },
  confirm: vi.fn(), t: (key: string) => key,
}))
vi.mock('../lib/ipc', () => ({ api, errorCode: () => '', errorText: String }))
vi.mock('../i18n', () => ({ useT: () => t }))
vi.mock('../store/ui', () => ({ useUi: { getState: () => ({ confirm }) } }))
vi.mock('../store/git', () => ({ useGit: Object.assign((select: (state: unknown) => unknown) => select({ busy: null }), { getState: () => ({ setBusy: vi.fn() }) }), waitForIndexQueue: vi.fn() }))
import { GitGlobalSettings } from './GitGlobalSettings'
beforeEach(() => {
  vi.clearAllMocks(); confirm.mockResolvedValue(false)
  api.gitGlobalConfiguration.mockResolvedValue({ options: {}, aliases: [], rewrites: [], helpers: [], systemLongpaths: '' })
  api.gitSetGlobalOption.mockResolvedValue(undefined); api.gitEditGlobalEntry.mockResolvedValue(undefined); api.gitCancelRead.mockResolvedValue(undefined)
})
afterEach(cleanup)
it('confirms consequential settings and writes only the explicitly changed Git key', async () => {
  render(<GitGlobalSettings root={null} />)
  await waitFor(() => expect(api.gitGlobalConfiguration).toHaveBeenCalled())
  fireEvent.click(screen.getByRole('button', { name: 'git.config.advanced' }))
  fireEvent.click(await screen.findByRole('button', { name: 'git.config.sslVerify' }))
  fireEvent.click(screen.getByRole('button', { name: 'git.settings.off' }))
  await waitFor(() => expect(confirm).toHaveBeenCalledWith(expect.objectContaining({ message: 'git.config.sslWarning', danger: true })))
  expect(api.gitSetGlobalOption).not.toHaveBeenCalled()
  confirm.mockResolvedValue(true)
  fireEvent.click(screen.getByRole('button', { name: 'git.config.sslVerify' }))
  fireEvent.click(screen.getByRole('button', { name: 'git.settings.off' }))
  await waitFor(() => expect(api.gitSetGlobalOption).toHaveBeenCalledExactlyOnceWith('http.sslVerify', 'false', 'global'))
})
it('saves aliases without applying unrelated global defaults', async () => {
  render(<GitGlobalSettings root={null} />)
  fireEvent.click(screen.getByRole('button', { name: 'git.config.aliases' }))
  const alias = await screen.findByRole('textbox', { name: 'git.config.aliasName' })
  fireEvent.change(alias, { target: { value: 'cm' } })
  fireEvent.change(screen.getByRole('textbox', { name: 'git.config.aliasCommand' }), { target: { value: 'commit' } })
  fireEvent.click(screen.getByRole('button', { name: 'common.save' }))
  await waitFor(() => expect(api.gitEditGlobalEntry).toHaveBeenCalledExactlyOnceWith('alias.cm', 'commit'))
  expect(api.gitSetGlobalOption).not.toHaveBeenCalled()
})
