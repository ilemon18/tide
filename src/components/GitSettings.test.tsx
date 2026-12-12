// @vitest-environment jsdom
import React from 'react'
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { useGit, DEFAULT_GIT_PREFERENCES } from '../store/git'

const { api, workspace, ui, tabs, settings } = vi.hoisted(() => ({
  api: {
    gitPreferences: vi.fn(),
    gitSetPreferences: vi.fn(), gitProjectPreferences: vi.fn(), gitSetProjectPreferences: vi.fn(),
    gitIdentity: vi.fn(),
    gitRemotes: vi.fn(),
    gitSetRemote: vi.fn(),
    gitRemoveRemote: vi.fn(),
    gitSetIdentity: vi.fn(),
    gitPrepareConfig: vi.fn(),
    gitBranches: vi.fn(),
  },
  workspace: { roots: [{ id: '/repo', name: 'Repo', isGitRepo: true }], activeRootId: '/repo' },
  ui: { toast: vi.fn(), confirm: vi.fn(), confirmReq: null },
  tabs: { openExternalFile: vi.fn() },
  settings: { gitLocale: 'en' as string, patch: vi.fn() },
}))
vi.mock('../lib/ipc', () => ({ api, errorText: (error: unknown) => String(error) }))
vi.mock('../store/workspace', () => ({
  useWorkspace: Object.assign((select: (state: unknown) => unknown) => select(workspace), {
    getState: () => workspace,
    subscribe: vi.fn(() => () => {}),
  }),
}))
vi.mock('../store/ui', () => ({ useUi: { getState: () => ui } }))
vi.mock('../store/tabs', () => ({ useTabs: { getState: () => tabs } }))
vi.mock('../store/settings', () => ({
  useSettings: Object.assign((select: (state: typeof settings) => unknown) => select(settings), {
    getState: () => settings,
  }),
}))
vi.mock('../lib/actions', () => ({ openRemoteRepository: vi.fn() }))
vi.mock('../lib/gitgt', () => ({ openGitGT: vi.fn() }))
vi.mock('../i18n', () => ({
  GIT_LOCALES: ['en', 'zh-CN', 'ru', 'fr'],
  GIT_LOCALE_LABELS: { en: 'English', 'zh-CN': 'Chinese', ru: 'Russian', fr: 'French' },
  useT: () => (key: string) => key,
  t: (key: string) => key,
}))
vi.mock('./Icon', () => ({ Icon: () => null }))
vi.mock('./GitPreviewSettings', () => ({ GitPreviewSettings: () => null }))
import { GitHeaderIdentity, GitSettings } from './GitSettings'
import { openGitGT } from '../lib/gitgt'

beforeEach(() => {
  vi.clearAllMocks()
  settings.gitLocale = 'en'
  useGit.getState().reset()
  useGit.setState({ preferences: DEFAULT_GIT_PREFERENCES, temporaryIdentity: null, temporaryIdentityRoot: null })
  api.gitPreferences.mockResolvedValue({ ...DEFAULT_GIT_PREFERENCES, mergeLog: false })
  api.gitProjectPreferences.mockResolvedValue({ ...DEFAULT_GIT_PREFERENCES, mergeLog: true })
  api.gitSetProjectPreferences.mockImplementation(async (_root, patch) => ({ ...useGit.getState().projectPreferences['/repo'], ...patch }))
  api.gitSetPreferences.mockImplementation(async (patch) => ({
    ...useGit.getState().preferences,
    ...patch,
  }))
  api.gitIdentity.mockResolvedValue({
    global: { name: 'Global', email: 'global@example.invalid' },
    effective: { name: 'Project', email: 'project@example.invalid' },
    useGlobal: false,
  })
  api.gitRemotes.mockResolvedValue([{ name: 'origin', url: 'git@example.com:team/repo.git' }])
  api.gitBranches.mockResolvedValue({ current: 'main', detached: false, branches: [] })
  ui.confirm.mockResolvedValue(true)
})
afterEach(cleanup)

it('shows the commit identity in the header without the email and opens the identity dialog', async () => {
  await act(async () => {
    useGit.setState({ statuses: { '/repo': { isRepo: true } as never } })
  })
  render(<GitHeaderIdentity />)

  const button = await screen.findByRole('button', { name: 'git.commitIdentity' })
  await waitFor(() => expect(button.textContent).toContain('Project'))
  expect(button.textContent).not.toContain('project@example.invalid')
  expect(button.getAttribute('title')).toBe('Project')

  fireEvent.click(button)
  expect(await screen.findByRole('dialog', { name: 'git.commitIdentity' })).toBeTruthy()
})

it('shows a temporary identity by name and keeps its scope hint in the tooltip', async () => {
  await act(async () => {
    useGit.setState({
      statuses: { '/repo': { isRepo: true } as never },
      temporaryIdentity: { name: 'Temporary', email: 'temporary@example.invalid' },
      temporaryIdentityRoot: '/repo',
    })
  })
  render(<GitHeaderIdentity />)

  const button = await screen.findByRole('button', { name: 'git.commitIdentity' })
  await waitFor(() => expect(button.textContent).toContain('Temporary'))
  expect(button.textContent).not.toContain('temporary@example.invalid')
  expect(button.getAttribute('title')).toContain('git.temporaryIdentityHint')
})

it('reads project settings and writes only the changed project switch', async () => {
  render(<GitSettings root="/repo" onClose={vi.fn()} />)
  const toggle = await screen.findByRole('switch', { name: 'git.settings.mergeLog' })
  await waitFor(() => expect((toggle as HTMLButtonElement).disabled).toBe(false))
  expect(toggle.getAttribute('aria-checked')).toBe('true')
  fireEvent.click(toggle)
  await waitFor(() =>
    expect(api.gitSetProjectPreferences).toHaveBeenCalledExactlyOnceWith('/repo', { mergeLog: false }),
  )
  expect(api.gitSetIdentity).not.toHaveBeenCalled()
  expect(api.gitSetPreferences).not.toHaveBeenCalled()
})
it('saves project use-global identity without an invalid empty override and preserves temporary identity', async () => {
  useGit.setState({ temporaryIdentity: { name: 'Temporary', email: 'temporary@example.invalid' }, temporaryIdentityRoot: '/repo' })
  render(<GitSettings root="/repo" onClose={vi.fn()} />)
  await waitFor(() => expect(api.gitIdentity).toHaveBeenCalled())
  fireEvent.click(screen.getByRole('button', { name: 'git.commitIdentity' }))
  fireEvent.click(screen.getByRole('button', { name: 'git.settings.project' }))
  fireEvent.click(screen.getByRole('switch', { name: 'git.settings.useGlobal' }))
  fireEvent.click(screen.getByRole('button', { name: 'common.save' }))
  await waitFor(() => expect(api.gitSetIdentity).toHaveBeenCalledWith('/repo', true, null))
  expect(useGit.getState().temporaryIdentity?.name).toBe('Temporary')
})
it('keeps direct global and project config-file editors out of Git settings', async () => {
  render(<GitSettings root="/repo" onClose={vi.fn()} />)
  expect(screen.queryByText('git.settings.editGlobal')).toBeNull()
  expect(screen.queryByText('git.settings.editLocal')).toBeNull()
  expect(screen.queryByText('git.settings.editIgnore')).toBeNull()
  expect(screen.queryByRole('button', { name: 'common.edit' })).toBeNull()
  expect(api.gitPrepareConfig).not.toHaveBeenCalled()
})

it('keeps the Git interface language independent and defaults it to English', () => {
  render(<GitSettings root="/repo" onClose={vi.fn()} />)
  const language = screen.getByRole('button', { name: 'git.language.label' })
  expect(language.textContent).toContain('English')
  fireEvent.click(language)
  expect(screen.getByRole('menu')).toBeTruthy()
  expect(screen.getByRole('button', { name: 'French' })).toBeTruthy()
  fireEvent.click(screen.getByRole('button', { name: 'French' }))
  expect(settings.patch).toHaveBeenCalledExactlyOnceWith({ gitLocale: 'fr' })
})

it('shows the GitGT full-client link in the About section', () => {
  render(<GitSettings root="/repo" onClose={vi.fn()} />)
  fireEvent.click(screen.getByRole('button', { name: 'git.settings.about' }))

  expect(screen.getByRole('heading', { name: 'git.about.title' })).toBeTruthy()
  expect(screen.getByText('git.about.description')).toBeTruthy()
  fireEvent.click(screen.getByRole('button', { name: 'git.about.fullVersion' }))
  expect(openGitGT).toHaveBeenCalledOnce()
})

it('keeps an edited identity draft when a background configuration refresh arrives', async () => {
  render(<GitSettings root="/repo" onClose={vi.fn()} />)
  await act(async () => {})
  fireEvent.click(screen.getByRole('button', { name: 'git.commitIdentity' }))
  const name = screen.getByRole('textbox', { name: 'git.identityName' }) as HTMLInputElement
  fireEvent.change(name, { target: { value: 'My draft' } })
  await act(async () => {
    useGit.setState({
      identities: {
        '/repo': {
          ...useGit.getState().identities['/repo'],
          global: { name: 'Reloaded', email: 'global@example.invalid' },
        },
      },
    })
  })
  expect(name.value).toBe('My draft')
})
