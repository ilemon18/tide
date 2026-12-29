import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import type { UpdateInfo, UpdateProgress } from '../lib/update'
import type { Tab } from './tabs'

const mocks = vi.hoisted(() => ({
  check: vi.fn(),
  download: vi.fn(),
  install: vi.fn(),
  onUpdateProgress: vi.fn(),
  toast: vi.fn(),
  confirm: vi.fn(),
  autoUpdate: false,
  saveAll: vi.fn(),
  flushAsync: vi.fn(),
  flushEditorSession: vi.fn(),
  flushAgent: vi.fn(),
  restartBlocker: vi.fn(),
  unlisten: vi.fn(),
  tabs: [] as Tab[],
}))

vi.mock('../lib/agentBridge', () => ({ agentBridge: {
  flushBeforeInstall: mocks.flushAgent, restartBlocker: mocks.restartBlocker,
} }))
vi.mock('../lib/update', () => ({
  updateApi: {
    check: mocks.check,
    download: mocks.download,
    install: mocks.install,
    appVersion: vi.fn(),
    isDebugBuild: vi.fn(),
    startupReport: vi.fn(),
    openPage: vi.fn(),
  },
  onUpdateProgress: mocks.onUpdateProgress,
}))
vi.mock('../lib/ipc', () => ({
  errorCode: () => null,
  errorText: (error: unknown) => String(error),
}))
vi.mock('../store/tabs', () => ({
  useTabs: { getState: () => ({ saveAll: mocks.saveAll, tabs: mocks.tabs }) },
}))
vi.mock('../store/settings', () => ({
  useSettings: { getState: () => ({ flushAsync: mocks.flushAsync, autoUpdate: mocks.autoUpdate }) },
}))
vi.mock('../lib/editorSession', () => ({
  flushEditorSession: mocks.flushEditorSession,
}))
vi.mock('../store/ui', () => ({
  useUi: { getState: () => ({ toast: mocks.toast, confirm: mocks.confirm }) },
}))
vi.mock('../i18n', () => ({
  t: (key: string) => key,
}))

import { useUpdate } from './update'

const availableInfo = {
  available: true,
  hasRelease: true,
  current: '1.0.0',
  latest: '1.1.0',
  name: 'Tide 1.1.0',
  pageUrl: 'https://github.com/ilemon18/tide/releases/tag/v1.1.0',
  publishedAt: '',
  assetName: 'Tide.exe',
  assetSize: 42,
  downloadUrl: 'https://github.com/ilemon18/tide/releases/download/v1.1.0/Tide.exe',
  checksum: 'abc',
  checkedAt: Date.now(),
  stale: false,
} satisfies UpdateInfo

beforeEach(() => {
  vi.useFakeTimers()
  mocks.tabs = []
  useUpdate.setState({
    status: 'idle',
    debugBuild: false,
    manual: false,
    info: null,
    percent: 0,
    error: null,
    diagnostics: null,
    installedTo: '',
    logPath: '',
  })
  mocks.check.mockReset()
  mocks.download.mockReset()
  mocks.install.mockReset().mockResolvedValue({
    mode: 'restart', path: '/tmp/Tide.exe', installedTo: '', previous: '', logPath: 'update.log',
  })
  mocks.unlisten.mockReset()
  mocks.onUpdateProgress.mockReset().mockResolvedValue(mocks.unlisten)
  mocks.toast.mockReset()
  mocks.confirm.mockReset().mockResolvedValue(false)
  mocks.autoUpdate = false
  mocks.saveAll.mockReset().mockResolvedValue(undefined)
  mocks.flushAsync.mockReset().mockResolvedValue(undefined)
  mocks.flushEditorSession.mockReset()
  mocks.flushAgent.mockReset().mockResolvedValue(undefined)
  mocks.restartBlocker.mockReset().mockReturnValue(null)
})

afterEach(() => {
  vi.clearAllTimers()
  vi.useRealTimers()
})

it('forces a fresh check and waits for an explicit download action', async () => {
  mocks.check.mockResolvedValue(availableInfo)

  await useUpdate.getState().check(true, true)

  expect(mocks.check).toHaveBeenCalledWith(true, true)
  expect(useUpdate.getState().status).toBe('available')
  expect(mocks.download).not.toHaveBeenCalled()
  expect(mocks.install).not.toHaveBeenCalled()
})

it('rechecks the latest release before retrying a failed download', async () => {
  const newerInfo = {
    ...availableInfo,
    latest: '1.2.0',
    assetName: 'Tide-1.2.0.exe',
    downloadUrl: 'https://github.com/ilemon18/tide/releases/download/v1.2.0/Tide-1.2.0.exe',
    checksum: 'newer',
  }
  useUpdate.setState({ status: 'error', info: availableInfo, error: 'old download failed' })
  mocks.check.mockResolvedValue(newerInfo)
  mocks.download.mockResolvedValue('/tmp/Tide-1.2.0.exe')

  await useUpdate.getState().retry()

  expect(mocks.check).toHaveBeenCalledWith(true, true)
  expect(mocks.download).toHaveBeenCalledWith(newerInfo.downloadUrl, newerInfo.assetName, newerInfo.checksum)
})

it('does not download when a retry finds no newer release', async () => {
  useUpdate.setState({ status: 'error', info: availableInfo, error: 'old download failed' })
  mocks.check.mockResolvedValue({ ...availableInfo, available: false })

  await useUpdate.getState().retry()

  expect(mocks.check).toHaveBeenCalledWith(true, true)
  expect(mocks.download).not.toHaveBeenCalled()
  expect(useUpdate.getState().status).toBe('uptodate')
})

it('downloads a known update without installing until the user chooses install', async () => {
  useUpdate.setState({ status: 'available', info: availableInfo })
  mocks.download.mockResolvedValue('/tmp/Tide.exe')

  await useUpdate.getState().download()

  expect(mocks.download).toHaveBeenCalledWith(
    availableInfo.downloadUrl,
    availableInfo.assetName,
    availableInfo.checksum,
  )
  expect(mocks.unlisten).toHaveBeenCalledOnce()
  expect(mocks.flushAsync).not.toHaveBeenCalled()
  expect(mocks.flushEditorSession).not.toHaveBeenCalled()
  expect(mocks.saveAll).not.toHaveBeenCalled()
  expect(mocks.install).not.toHaveBeenCalled()
  expect(useUpdate.getState().status).toBe('ready')
  expect(useUpdate.getState().percent).toBe(100)

  await useUpdate.getState().install()
  expect(mocks.flushAsync).toHaveBeenCalledOnce()
  expect(mocks.flushEditorSession).toHaveBeenCalledOnce()
  expect(mocks.flushAgent).toHaveBeenCalledOnce()
  expect(mocks.saveAll).toHaveBeenCalledOnce()
  expect(mocks.install).toHaveBeenCalledWith(availableInfo.latest)
})

it('does not start a download when the checked release has no installer URL', async () => {
  useUpdate.setState({ status: 'available', info: { ...availableInfo, downloadUrl: '' } })

  await useUpdate.getState().download()

  expect(mocks.download).not.toHaveBeenCalled()
  expect(useUpdate.getState().status).toBe('available')
})

it('waits for the settings write chain before installing', async () => {
  useUpdate.setState({ status: 'ready', info: availableInfo })
  let finish!: () => void
  mocks.flushAsync.mockImplementationOnce(() => new Promise<void>(resolve => { finish = resolve }))

  const installing = useUpdate.getState().install()
  expect(mocks.flushAsync).toHaveBeenCalledOnce()
  expect(mocks.install).not.toHaveBeenCalled()

  finish()
  await installing
  expect(mocks.install).toHaveBeenCalledOnce()
})

it('keeps the downloaded installer when local recovery fails and waits for a new install request', async () => {
  useUpdate.setState({ status: 'ready', info: availableInfo })
  mocks.saveAll.mockImplementationOnce(async () => { mocks.restartBlocker.mockReturnValue('work') })
  await useUpdate.getState().install()
  expect(mocks.install).not.toHaveBeenCalled()
  expect(useUpdate.getState()).toMatchObject({ status: 'ready', error: 'update.unsavedAgentWork' })
  expect(mocks.toast).toHaveBeenCalledWith('update.unsavedAgentWork', 'warning',
    expect.objectContaining({ label: 'agent.tasks.center' }))
  mocks.restartBlocker.mockReturnValue(null)
  expect(mocks.install).not.toHaveBeenCalled()
  await useUpdate.getState().install()
  expect(mocks.download).not.toHaveBeenCalled()
  expect(mocks.install).toHaveBeenCalledExactlyOnceWith(availableInfo.latest)
  expect(useUpdate.getState().error).toBeNull()
})

it('keeps the installer ready when the chat list needs a new save without offering a draft retry', async () => {
  useUpdate.setState({ status: 'ready', info: availableInfo })
  mocks.restartBlocker.mockReturnValueOnce('session')
  await useUpdate.getState().install()
  expect(mocks.install).not.toHaveBeenCalled()
  expect(useUpdate.getState()).toMatchObject({ status: 'ready', error: 'update.unsavedAgentTabs' })
  expect(mocks.toast).toHaveBeenCalledWith('update.unsavedAgentTabs', 'warning', undefined)
  await useUpdate.getState().install()
  expect(mocks.download).not.toHaveBeenCalled()
  expect(mocks.install).toHaveBeenCalledExactlyOnceWith(availableInfo.latest)
})

it('keeps the current app when the settings write chain fails', async () => {
  useUpdate.setState({ status: 'ready', info: availableInfo })
  mocks.flushAsync.mockRejectedValueOnce(new Error('settings'))

  await useUpdate.getState().install()

  expect(mocks.install).not.toHaveBeenCalled()
  expect(useUpdate.getState().status).toBe('error')
  expect(useUpdate.getState().error).toBe('Error: settings')
})

it('completes a quiet download without prompting or toasting, then waits for the explicit install', async () => {
  useUpdate.setState({ status: 'available', info: availableInfo })
  mocks.download.mockResolvedValue('/tmp/Tide.exe')

  await useUpdate.getState().download()

  expect(mocks.toast).not.toHaveBeenCalled()
  expect(mocks.confirm).not.toHaveBeenCalled()
  expect(mocks.install).not.toHaveBeenCalled()
  expect(useUpdate.getState().status).toBe('ready')

  await useUpdate.getState().install()
  expect(mocks.install).toHaveBeenCalledWith(availableInfo.latest)
})

it('clears the previous download diagnostics on a successful retry', async () => {
  useUpdate.setState({ status: 'available', info: availableInfo })
  mocks.download.mockRejectedValueOnce(new Error('offline'))

  await useUpdate.getState().download()

  expect(useUpdate.getState().status).toBe('error')
  expect(useUpdate.getState().error).toBe('Error: offline')
  expect(mocks.toast).toHaveBeenCalledWith(useUpdate.getState().diagnostics, 'error')
  expect(useUpdate.getState().diagnostics).toContain('update.downloadFailed\nError: offline')
  expect(mocks.unlisten).toHaveBeenCalledOnce()

  mocks.download.mockResolvedValueOnce('/tmp/Tide.exe')
  await useUpdate.getState().download()
  expect(useUpdate.getState().status).toBe('ready')
  expect(useUpdate.getState().diagnostics).toBeNull()
})

it('reports background check failures without sharing signed URLs or account names', async () => {
  mocks.check.mockRejectedValueOnce(new Error('C:/Users/alice/temp https://github.com/file?token=secret'))
  await useUpdate.getState().check(false)
  expect(useUpdate.getState().status).toBe('error')
  const { diagnostics } = useUpdate.getState()
  expect(diagnostics).toContain('update.checkFailed')
  expect(diagnostics).not.toMatch(/alice|secret/)
  expect(mocks.toast).toHaveBeenCalledWith(diagnostics, 'error')
})

it('keeps the cached release usable and reports the failed refresh', async () => {
  mocks.check.mockResolvedValueOnce({ ...availableInfo, stale: true, checkError: 'HTTP 503' })
  await useUpdate.getState().check(false)
  expect(useUpdate.getState().status).toBe('available')
  expect(mocks.toast).toHaveBeenCalledWith(expect.stringContaining('HTTP 503'), 'error')
})

it('leaves a forced check as an error instead of using an old answer', async () => {
  mocks.check.mockRejectedValue(new Error('offline'))

  await useUpdate.getState().check(true, true)

  expect(useUpdate.getState().status).toBe('error')
  expect(useUpdate.getState().error).toBe('Error: offline')
})

it.each(['subscription', 'download', 'save', 'install'] as const)(
  'exits the busy state after a %s failure', async (stage) => {
    useUpdate.setState({ status: 'available', info: availableInfo })
    const failing = {
      subscription: mocks.onUpdateProgress,
      download: mocks.download,
      save: mocks.saveAll,
      install: mocks.install,
    }[stage]
    failing.mockRejectedValueOnce(new Error(stage))

    await useUpdate.getState().download()
    if (stage === 'save' || stage === 'install') await useUpdate.getState().install()

    expect(useUpdate.getState().status).toBe('error')
    expect(useUpdate.getState().error).toBe('Error: ' + stage)
    expect(mocks.toast).toHaveBeenCalledWith(expect.stringContaining('Error: ' + stage), 'error')
    if (stage !== 'install') expect(mocks.install).not.toHaveBeenCalled()
    if (stage === 'subscription') expect(mocks.download).not.toHaveBeenCalled()
    else expect(mocks.unlisten).toHaveBeenCalledOnce()

    // The same known asset can be retried after the failure.
    await useUpdate.getState().download()
    if (stage === 'save' || stage === 'install') await useUpdate.getState().install()
    expect(useUpdate.getState().status).toBe(
      stage === 'save' || stage === 'install' ? 'installing' : 'ready',
    )
  },
)

it('does not restart when Save As was cancelled or edits remain unsaved', async () => {
  useUpdate.setState({ status: 'available', info: availableInfo })
  mocks.tabs = [{ dirty: true } as Tab]

  await useUpdate.getState().download()
  await useUpdate.getState().install()

  expect(mocks.install).not.toHaveBeenCalled()
  expect(useUpdate.getState().status).toBe('error')
  expect(useUpdate.getState().error).toContain('update.unsavedEdits')
})

it('ignores repeated actions while downloading and installing, and receives progress', async () => {
  useUpdate.setState({ status: 'available', info: availableInfo })
  let finishDownload!: (path: string) => void
  mocks.download.mockImplementation(() => new Promise<string>((resolve) => { finishDownload = resolve }))
  const pending = useUpdate.getState().download()
  await vi.waitFor(() => expect(mocks.download).toHaveBeenCalledOnce())
  const progress = mocks.onUpdateProgress.mock.calls[0][0] as (event: UpdateProgress) => void
  progress({ received: 42, total: 100, percent: 42, done: false })
  expect(useUpdate.getState().percent).toBe(42)
  await useUpdate.getState().download()
  await useUpdate.getState().install()
  expect(mocks.download).toHaveBeenCalledOnce()
  expect(mocks.install).not.toHaveBeenCalled()

  finishDownload('/tmp/Tide.exe')
  await pending
  await useUpdate.getState().install()
  expect(mocks.download).toHaveBeenCalledOnce()
  expect(mocks.install).toHaveBeenCalledOnce()
})

it('keeps manual installation as an explicit file-manager handoff', async () => {
  useUpdate.setState({ status: 'available', info: availableInfo })
  mocks.install.mockResolvedValue({ mode: 'manual', path: '/tmp/Tide.exe', installedTo: '', logPath: '' })
  await useUpdate.getState().download()
  await useUpdate.getState().install()
  expect(useUpdate.getState().status).toBe('available')
  expect(mocks.toast).toHaveBeenCalledWith('update.shownInFileManager')
  expect(mocks.install).toHaveBeenCalledOnce()
})

it('offers installation again when the native helper does not restart', async () => {
  useUpdate.setState({ status: 'available', info: availableInfo })
  await useUpdate.getState().download()
  await useUpdate.getState().install()
  await vi.advanceTimersByTimeAsync(15_000)
  expect(useUpdate.getState().status).toBe('ready')
  expect(useUpdate.getState().error).toBe('update.didNotRestart')
  expect(mocks.toast).toHaveBeenCalledWith(expect.stringContaining('update.didNotRestart'), 'error')
  await useUpdate.getState().install()
  expect(mocks.install).toHaveBeenCalledTimes(2)
  expect(mocks.download).toHaveBeenCalledOnce()
})
