import { afterEach, describe, expect, it, vi } from 'vitest'
import { listen } from '@tauri-apps/api/event'
import { api } from './ipc'
import { runGitAction, runQuietGitAction } from './gitActions'
import { branchMutation } from '../store/git'
import { reportGitError } from './gitErrors'

const events = vi.hoisted(() => ({
  onExit: null as ((event: { payload: { id: string; code: number | null; success: boolean; output?: string } }) => void) | null,
  confirm: vi.fn(async () => true),
}))

vi.mock('@tauri-apps/api/event', () => ({
  listen: vi.fn(async (_name: string, handler: typeof events.onExit) => {
    events.onExit = handler
    return vi.fn()
  }),
}))
vi.mock('../store/git', () => ({ branchMutation: vi.fn(), useGit: { getState: () => ({ busy: null }) } }))
vi.mock('../store/ui', () => ({ useUi: { getState: () => ({ confirm: events.confirm }) } }))
vi.mock('./gitErrors', () => ({ reportGitError: vi.fn() }))
vi.mock('./ipc', async () => {
  const actual = await vi.importActual<typeof import('./ipc')>('./ipc')
  return { ...actual, api: { ...actual.api, gitActionRun: vi.fn(), gitStatus: vi.fn() } }
})

afterEach(() => { vi.clearAllMocks(); events.onExit = null; events.confirm.mockResolvedValue(true) })

describe('quiet Git Actions execution', () => {
  it('uses the Git action lifecycle without emitting output events', async () => {
    vi.mocked(api.gitActionRun).mockImplementation(async (_root, id) => {
      events.onExit?.({ payload: { id, code: 0, success: true, output: '' } })
    })

    await expect(runQuietGitAction('/repo', 'git status')).resolves.toMatchObject({ code: 0, success: true })
    expect(api.gitActionRun).toHaveBeenCalledWith('/repo', expect.stringMatching(/^git-action-/), 'git status')
    expect(listen).toHaveBeenCalledWith('git-action:exit', expect.any(Function))
  })

  it('asks once, runs quietly after confirmation and reports only failures', async () => {
    vi.mocked(api.gitStatus).mockResolvedValue({ isRepo: true } as Awaited<ReturnType<typeof api.gitStatus>>)
    vi.mocked(api.gitActionRun).mockImplementation(async (_root, id) => {
      events.onExit?.({ payload: { id, code: 0, success: true } })
    })
    vi.mocked(branchMutation).mockImplementation(async (_root, _action, run) => { await run(); return true })

    await runGitAction('/repo', { id: 'sync', name: 'Sync', command: 'git fetch' })
    expect(events.confirm).toHaveBeenCalledOnce()
    expect(api.gitActionRun).toHaveBeenCalledOnce()
    expect(reportGitError).not.toHaveBeenCalled()
  })

  it('shows a Git error only when a confirmed command exits unsuccessfully', async () => {
    vi.mocked(api.gitStatus).mockResolvedValue({ isRepo: true } as Awaited<ReturnType<typeof api.gitStatus>>)
    vi.mocked(api.gitActionRun).mockImplementation(async (_root, id) => {
      events.onExit?.({ payload: { id, code: 1, success: false, output: 'fetch failed' } })
    })
    vi.mocked(branchMutation).mockImplementation(async (root, action, run) => {
      try { await run(); return true } catch (error) { reportGitError(error, root, action); return false }
    })

    await runGitAction('/repo', { id: 'sync', name: 'Sync', command: 'git fetch' })
    expect(events.confirm).toHaveBeenCalledOnce()
    expect(reportGitError).toHaveBeenCalledOnce()
  })

  it('does not start an action when confirmation is declined', async () => {
    events.confirm.mockResolvedValue(false)

    await runGitAction('/repo', { id: 'sync', name: 'Sync', command: 'git fetch' })
    expect(events.confirm).toHaveBeenCalledOnce()
    expect(api.gitActionRun).not.toHaveBeenCalled()
  })

  it('returns bounded native failure details for the Git error dialog', async () => {
    vi.mocked(api.gitActionRun).mockImplementation(async (_root, id) => {
      events.onExit?.({ payload: { id, code: 2, success: false, output: 'command failed' } })
    })

    await expect(runQuietGitAction('/repo', 'git invalid')).resolves.toMatchObject({ code: 2, success: false, output: 'command failed' })
  })
})
