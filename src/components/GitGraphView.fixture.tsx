import { cleanup, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, vi } from 'vitest'

const { api, t, viewState, patch, copy, gitState, confirm, branchMutation } = vi.hoisted(() => ({ gitState: { busy: null as string | null, statuses: {} as Record<string, unknown>, branches: {} as Record<string, unknown>, identities: {} as Record<string, unknown>, revisions: {} as Record<string, number>, historyRevisions: {} as Record<string, number>, loadBranches: vi.fn(), loadIdentity: vi.fn() }, api: { gitGraphPage: vi.fn(), gitCancelRead: vi.fn(), gitGraphDetail: vi.fn(), gitGraphFiles: vi.fn(), gitGraphDiff: vi.fn(), gitDiffFull: vi.fn(), gitRebaseMessage: vi.fn(), gitReturnPreview: vi.fn(), gitResetReturn: vi.fn() }, t: (key: string) => key, viewState: { sidebarVisible: true, activityView: 'explorer', activeRootId: '/repo', gitGraphScope: 'all', gitGraphAscending: false, gitGraphRemote: true, gitGraphTags: true, gitGraphRemoteMode: 'all', gitGraphTagMode: 'all' }, patch: vi.fn(), copy: vi.fn(), confirm: vi.fn(), branchMutation: vi.fn() }))
vi.mock('../lib/ipc', () => ({ api, errorCode: () => '', errorText: String }))
vi.mock('../i18n', () => ({ useT: () => t, currentLocale: () => 'en' }))
vi.mock('../store/settings', () => ({ useSettings: Object.assign((select: (state: unknown) => unknown) => select(viewState), { getState: () => ({ ...viewState, patch }) }) }))
vi.mock('../store/git', () => ({ useGit: (select: (state: unknown) => unknown) => select(gitState), branchMutation }))
vi.mock('../store/tabs', () => ({ useTabs: (select: (state: unknown) => unknown) => select({ diffEpoch: {} }) }))
vi.mock('../store/workspace', () => ({ useWorkspace: Object.assign((select: (state: unknown) => unknown) => select({ ...viewState, roots: [{ id: '/repo', isGitRepo: true }] }), { getState: () => ({ ...viewState, roots: [{ id: '/repo', isGitRepo: true }], setActiveRoot: (id: string) => { viewState.activeRootId = id } }) }) }))
vi.mock('../lib/memory', () => ({ onMemoryReclaim: () => () => {} }))
vi.mock('@tauri-apps/api/event', () => ({ listen: async () => () => {} }))
vi.mock('../lib/clipboard', () => ({ copyText: copy }))
vi.mock('../lib/gitgt', () => ({ openGitGT: vi.fn() }))
vi.mock('../store/ui', () => ({ useUi: Object.assign((select: (state: unknown) => unknown) => select(viewState), { getState: () => ({ ...viewState, confirm, setActivityView: (view: string) => { viewState.activityView = view } }) }) }))
vi.mock('./GitHistoryDialogs', () => ({ GitHistoryDialogs: () => null }))
vi.mock('./GitRepositoryDialog', () => ({ GitRepositoryDialog: () => null }))
vi.mock('./GitDialogs', () => ({ GitDialogs: () => null }))
vi.mock('./GitAvatar', () => ({ GitAvatar: vi.fn(() => null) }))
vi.mock('./GitSettings', () => ({ GitSettings: () => null }))
vi.mock('./FileIcon', () => ({ FileIcon: () => null }))
vi.mock('./GitPatchPreview', () => ({ GitPatchPreview: ({ patch }: { patch: string }) => patch }))
vi.mock('./GitBlameView', () => ({ GitBlameView: () => null }))
import { GitAvatar } from './GitAvatar'
import { GitGraphView } from './GitGraphView'
import { openGitGT } from '../lib/gitgt'
import { gitGraphNavigation, jumpToGitCommit } from '../lib/gitGraphState'

function findRow(text: string) {
  return waitFor(() => {
    // Avoid building a full accessibility report on every retry while history loads.
    const row = screen.queryAllByRole('row').find(item => item.textContent?.includes(text))
    if (!row) throw new Error(`Missing history row: ${text}`)
    return row
  })
}

beforeEach(() => {
  vi.clearAllMocks()
  for (const fn of Object.values(api)) fn.mockReset()
  vi.spyOn(document, 'hasFocus').mockReturnValue(true); gitGraphNavigation.clear(); Object.assign(viewState, { sidebarVisible: true, activityView: 'explorer', activeRootId: '/repo', gitGraphScope: 'all', gitGraphAscending: false, gitGraphRemote: true, gitGraphTags: true, gitGraphRemoteMode: 'all', gitGraphTagMode: 'all' }); patch.mockImplementation((values: Partial<typeof viewState>) => { Object.assign(viewState, values) })
  vi.stubGlobal('ResizeObserver', class { observe() {} disconnect() {} })
  api.gitGraphPage.mockResolvedValue({ commits: [], refs: [], branches: ['dev', 'main'], branch: 'main', head: '', snapshot: 'snapshot', offset: 0, hasMore: false, total: null })
  api.gitCancelRead.mockResolvedValue(undefined)
  api.gitGraphDetail.mockResolvedValue({ sha: 'a'.repeat(40), parents: [], subject: 'Commit', author: 'User', email: '', time: 0, body: '', authorTime: 0 })
  api.gitGraphFiles.mockResolvedValue({ files: [], hasMore: false })
  api.gitGraphDiff.mockResolvedValue({ patch: '', binary: false })
  api.gitDiffFull.mockResolvedValue({ patch: '', binary: false, truncated: false })
  api.gitRebaseMessage.mockResolvedValue('Commit\n\nFull body')
  api.gitReturnPreview.mockResolvedValue({ branch: 'main', head: 'a'.repeat(40), target: 'a'.repeat(40), fingerprint: 'fingerprint' })
  api.gitResetReturn.mockResolvedValue('')
  confirm.mockResolvedValue(true)
  branchMutation.mockImplementation(async (_root: string, _action: string, run: () => Promise<unknown>) => { await run(); return true })
  gitState.busy = null
  gitState.statuses = {}
  gitState.branches = {}
  gitState.identities = {}
  gitState.revisions = {}
  gitState.historyRevisions = {}
})
afterEach(() => { cleanup(); vi.unstubAllGlobals() })

export { api, viewState, patch, copy, gitState, confirm, GitAvatar, GitGraphView, openGitGT, gitGraphNavigation, jumpToGitCommit, findRow }
