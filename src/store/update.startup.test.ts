import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import type { UpdateInfo, UpdateReport } from '../lib/update'

const mocks = vi.hoisted(() => {
  type Settings = Record<string, unknown> & { loaded: boolean; autoUpdate: boolean }
  type Listener = (state: Settings, previous: Settings) => void
  let settings: Settings = { loaded: true, autoUpdate: false }
  const listeners = new Set<Listener>()
  return {
    check: vi.fn(),
    download: vi.fn(),
    install: vi.fn(),
    isDebugBuild: vi.fn(),
    startupReport: vi.fn(),
    openPage: vi.fn(),
    onUpdateProgress: vi.fn(),
    toast: vi.fn(),
    confirm: vi.fn(),
    unlisten: vi.fn(),
    flushEditorSession: vi.fn(),
    saveAll: vi.fn(),
    getSettings: () => settings,
    setSettings: (patch: Record<string, unknown>) => {
      const previous = settings
      settings = { ...settings, ...patch }
      for (const listener of [...listeners]) listener(settings, previous)
    },
    resetSettings: (next: Partial<Settings> = {}) => {
      settings = { loaded: true, autoUpdate: false, ...next }
      listeners.clear()
    },
    subscribeSettings: vi.fn((listener: Listener) => {
      listeners.add(listener)
      return () => listeners.delete(listener)
    }),
  }
})

vi.mock('../lib/update', () => ({
  updateApi: {
    check: mocks.check,
    download: mocks.download,
    install: mocks.install,
    appVersion: vi.fn(),
    isDebugBuild: mocks.isDebugBuild,
    startupReport: mocks.startupReport,
    openPage: mocks.openPage,
  },
  onUpdateProgress: mocks.onUpdateProgress,
}))
vi.mock('../lib/ipc', () => ({
  errorText: (error: unknown) => String(error),
}))
vi.mock('../store/tabs', () => ({
  useTabs: { getState: () => ({ saveAll: mocks.saveAll, tabs: [] }) },
}))
vi.mock('../store/settings', () => ({
  useSettings: {
    getState: mocks.getSettings,
    subscribe: mocks.subscribeSettings,
  },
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

const failedReport = {
  attempted: '1.1.0',
  current: '1.0.0',
  ok: false,
  installedTo: '/Applications/Tide.app',
  previous: '/Applications/Tide.app',
  logPath: 'update.log',
} satisfies UpdateReport

beforeEach(() => {
  vi.resetModules()
  mocks.check.mockReset()
  mocks.download.mockReset()
  mocks.install.mockReset()
  mocks.isDebugBuild.mockReset().mockResolvedValue(false)
  mocks.startupReport.mockReset().mockResolvedValue(null)
  mocks.openPage.mockReset()
  mocks.onUpdateProgress.mockReset().mockResolvedValue(mocks.unlisten)
  mocks.toast.mockReset()
  mocks.confirm.mockReset().mockResolvedValue(false)
  mocks.unlisten.mockReset()
  mocks.flushEditorSession.mockReset()
  mocks.saveAll.mockReset()
  mocks.resetSettings()
  mocks.subscribeSettings.mockClear()
})

afterEach(() => {
  vi.restoreAllMocks()
})

async function loadWatcher(settings: { loaded: boolean; autoUpdate: boolean }) {
  mocks.resetSettings(settings)
  const { useUpdate, startUpdateWatcher } = await import('./update')
  return { useUpdate, startUpdateWatcher }
}

it('checks once after launch and quietly downloads when automatic updates are enabled', async () => {
  const { useUpdate, startUpdateWatcher } = await loadWatcher({ loaded: true, autoUpdate: true })
  mocks.check.mockResolvedValue(availableInfo)
  mocks.download.mockResolvedValue('/tmp/Tide.exe')

  startUpdateWatcher()

  await vi.waitFor(() => expect(useUpdate.getState().status).toBe('ready'))
  expect(mocks.startupReport).toHaveBeenCalledOnce()
  expect(mocks.check).toHaveBeenCalledExactlyOnceWith(false, false)
  expect(mocks.download).toHaveBeenCalledExactlyOnceWith(
    availableInfo.downloadUrl,
    availableInfo.assetName,
    availableInfo.checksum,
  )
  expect(mocks.toast).not.toHaveBeenCalled()
  expect(mocks.confirm).not.toHaveBeenCalled()
  expect(mocks.install).not.toHaveBeenCalled()
})

it('keeps an automatic download failure recoverable without showing a toast', async () => {
  const { useUpdate, startUpdateWatcher } = await loadWatcher({ loaded: true, autoUpdate: true })
  mocks.check.mockResolvedValue(availableInfo)
  mocks.download.mockRejectedValueOnce(new Error('offline'))

  startUpdateWatcher()

  await vi.waitFor(() => expect(useUpdate.getState().status).toBe('error'))
  expect(useUpdate.getState().error).toBe('Error: offline')
  expect(mocks.toast).not.toHaveBeenCalled()
  expect(mocks.install).not.toHaveBeenCalled()
})

it('reports startup but does not check when automatic updates are off', async () => {
  const { startUpdateWatcher } = await loadWatcher({ loaded: true, autoUpdate: false })

  startUpdateWatcher()

  await vi.waitFor(() => expect(mocks.subscribeSettings).toHaveBeenCalledOnce())
  expect(mocks.startupReport).toHaveBeenCalledOnce()
  expect(mocks.check).not.toHaveBeenCalled()
  expect(mocks.download).not.toHaveBeenCalled()
})

it('runs once when the setting is enabled after launch and ignores unrelated changes', async () => {
  const { useUpdate, startUpdateWatcher } = await loadWatcher({
    loaded: true,
    autoUpdate: false,
  })
  mocks.check.mockResolvedValue(availableInfo)
  mocks.download.mockResolvedValue('/tmp/Tide.exe')

  startUpdateWatcher()
  await vi.waitFor(() => expect(mocks.subscribeSettings).toHaveBeenCalledOnce())
  mocks.setSettings({ lightweightMode: true })
  expect(mocks.check).not.toHaveBeenCalled()

  mocks.setSettings({ autoUpdate: true })
  await vi.waitFor(() => expect(useUpdate.getState().status).toBe('ready'))
  expect(mocks.check).toHaveBeenCalledOnce()
  expect(mocks.download).toHaveBeenCalledOnce()

  mocks.setSettings({ autoUpdate: false })
  mocks.setSettings({ lightweightMode: false })
  mocks.setSettings({ autoUpdate: true })
  await Promise.resolve()
  expect(mocks.check).toHaveBeenCalledOnce()
  expect(mocks.download).toHaveBeenCalledOnce()
})

it('waits for settings hydration before checking', async () => {
  const { useUpdate, startUpdateWatcher } = await loadWatcher({
    loaded: false,
    autoUpdate: true,
  })
  mocks.check.mockResolvedValue(availableInfo)
  mocks.download.mockResolvedValue('/tmp/Tide.exe')

  startUpdateWatcher()
  await vi.waitFor(() => expect(mocks.subscribeSettings).toHaveBeenCalledOnce())
  expect(mocks.check).not.toHaveBeenCalled()

  mocks.setSettings({ loaded: true })
  await vi.waitFor(() => expect(useUpdate.getState().status).toBe('ready'))
  expect(mocks.check).toHaveBeenCalledExactlyOnceWith(false, false)
  expect(mocks.download).toHaveBeenCalledOnce()
})

it('keeps a failed previous install visible instead of starting a quiet check', async () => {
  const { useUpdate, startUpdateWatcher } = await loadWatcher({
    loaded: true,
    autoUpdate: true,
  })
  mocks.startupReport.mockResolvedValue(failedReport)

  startUpdateWatcher()

  await vi.waitFor(() => expect(mocks.subscribeSettings).toHaveBeenCalledOnce())
  expect(useUpdate.getState().status).toBe('error')
  expect(useUpdate.getState().error).toBe('update.notEffective')
  expect(mocks.toast).toHaveBeenCalledWith('update.notEffective', 'error')
  expect(mocks.check).not.toHaveBeenCalled()
  expect(mocks.download).not.toHaveBeenCalled()
})

it('keeps debug builds on the manual update path', async () => {
  const { useUpdate, startUpdateWatcher } = await loadWatcher({
    loaded: true,
    autoUpdate: true,
  })
  mocks.isDebugBuild.mockResolvedValue(true)

  startUpdateWatcher()

  await vi.waitFor(() => expect(useUpdate.getState().debugBuild).toBe(true))
  mocks.setSettings({ autoUpdate: false })
  mocks.setSettings({ autoUpdate: true })
  await Promise.resolve()
  expect(mocks.subscribeSettings).not.toHaveBeenCalled()
  expect(mocks.startupReport).not.toHaveBeenCalled()
  expect(mocks.check).not.toHaveBeenCalled()
  expect(mocks.download).not.toHaveBeenCalled()
})

it('dedupes manual actions while an automatic download is in flight', async () => {
  const { useUpdate, startUpdateWatcher } = await loadWatcher({ loaded: true, autoUpdate: true })
  let finishCheck!: (info: UpdateInfo) => void
  let finishDownload!: (path: string) => void
  mocks.check.mockImplementationOnce(
    () => new Promise<UpdateInfo>((resolve) => { finishCheck = resolve }),
  )
  mocks.download.mockImplementationOnce(
    () => new Promise<string>((resolve) => { finishDownload = resolve }),
  )

  startUpdateWatcher()
  await vi.waitFor(() => expect(mocks.check).toHaveBeenCalledOnce())
  await useUpdate.getState().check(true, true)
  expect(mocks.check).toHaveBeenCalledOnce()

  finishCheck(availableInfo)
  await vi.waitFor(() => expect(mocks.download).toHaveBeenCalledOnce())
  await useUpdate.getState().download({ quiet: true })
  await useUpdate.getState().install()
  expect(mocks.download).toHaveBeenCalledOnce()
  expect(mocks.install).not.toHaveBeenCalled()

  finishDownload('/tmp/Tide.exe')
  await vi.waitFor(() => expect(useUpdate.getState().status).toBe('ready'))
  expect(mocks.download).toHaveBeenCalledOnce()
  expect(mocks.install).not.toHaveBeenCalled()
})
