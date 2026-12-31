import { create } from 'zustand'
import { version } from '../../package.json'
import { errorCode, errorText } from '../lib/ipc'
import { onUpdateProgress, updateApi, type UpdateInfo, type UpdateReport } from '../lib/update'
import { useTabs } from './tabs'
import { useSettings } from './settings'
import { agentBridge } from '../lib/agentBridge'
import { runRuntimeCommand } from '../lib/commandRuntime'
import { flushEditorSession } from '../lib/editorSession'
import { useUi } from './ui'
import { t } from '../i18n'
import { formatVersion } from '../lib/version'

/**
 * In-app update state (GitHub Releases).
 *
 * Release builds may check and download in the background when the user enables automatic updates.
 * Debug builds skip that path and keep Settings → About as the manual entry. Downloading never installs
 * on its own: automatic and manual downloads both stop at the ready state, and the user's click on the
 * shared install action is the explicit consent to restart.
 *
 * Each status maps to exactly one button label (mapping in `lib/updateView.ts`):
 *
 *   idle/uptodate → check for updates   available → download update
 *   downloading   → downloading 42%    ready     → install update
 *   installing    → installing…         error     → retry
 */
export type UpdateStatus =
  | 'idle'
  | 'checking'
  | 'available'
  | 'downloading'
  | 'ready'
  | 'installing'
  | 'uptodate'
  | 'error'

type UpdateStore = {
  status: UpdateStatus
  /** null until the build-mode command answers; true hides the title-bar update entry */
  debugBuild: boolean | null
  /** Whether this check was user-triggered or ran automatically at startup */
  manual: boolean
  info: UpdateInfo | null
  /** Download progress 0-100; stays at 100 when done */
  percent: number
  error: string | null
  diagnostics: string | null
  /** Where install put the app (only set when it differs from the running location) */
  installedTo: string
  /** Internal update log path returned by the native installer; no longer exposed in Settings. */
  logPath: string
  /** Check for updates; a forced manual check bypasses the local cache and cached fallback. */
  check: (manual?: boolean, force?: boolean) => Promise<void>
  /** Retry a failed step from a fresh check so a newly published release is downloaded instead. */
  retry: () => Promise<void>
  /** Download and verify through Rust; installation stays a separate explicit action. */
  download: () => Promise<void>
  install: () => Promise<void>
  /** Opens the release page in the browser (the step after a release without an installer) */
  openPage: () => Promise<void>
}

// Keep the toast, notification history and About copy identical, even after a retry.
function reportFailure(
  stage: 'update.checkFailed' | 'update.downloadFailed' | 'update.installFailed' | 'update.macReopen',
  message: string,
  source?: UpdateInfo | UpdateReport | null,
  cause?: unknown,
) {
  const target = source && ('attempted' in source ? source.attempted : source.latest)
  const platform = typeof navigator === 'undefined' ? '' : navigator.platform
  const diagnostics = [
    t(stage),
    message,
    [`Tide ${formatVersion(source?.current || version)}`, target && target !== source?.current && '→ ' + formatVersion(target), platform].filter(Boolean).join(' '),
    source && 'assetName' in source && source.assetName,
    errorCode(cause),
    ...(source && 'attempted' in source ? source.installerEvents ?? [] : []),
    new Date().toISOString(),
  ].filter(Boolean).join('\n')
    .replace(/(https?:\/\/[^\s?#]+)[?#]\S*/gi, '$1')
    .replace(/([\\/](?:Users|home)[\\/])[^\\/\r\n]+/gi, '$1…')
    .slice(0, 4096)
  useUpdate.setState({ diagnostics })
  useUi.getState().toast(diagnostics, 'error')
}

let progressSubscription: (() => void) | null = null
let started = false
let installTimer: ReturnType<typeof setTimeout> | null = null
let autoSettingsUnsubscribe: (() => void) | null = null

function automaticUpdateAllowed(settings: { loaded: boolean; autoUpdate: boolean }) {
  return settings.loaded && settings.autoUpdate
}

async function watchProgress() {
  if (progressSubscription) return
  progressSubscription = await onUpdateProgress((progress) => {
    useUpdate.setState({ percent: progress.percent })
  })
}

function unwatchProgress() {
  progressSubscription?.()
  progressSubscription = null
}

function clearInstallTimer() {
  if (installTimer) clearTimeout(installTimer)
  installTimer = null
}

/**
 * Flush this window's work to disk before install: settings / session (400ms debounced) and unsaved edits.
 * Other windows do the same via the Rust `update:flush` broadcast (see `useWindowEvents.ts`).
 *
 * `flushAsync` waits for the settings IPC chain, including immediate writes such as Go Live.
 * A failed write rejects the install so the updater cannot replace the app with an older snapshot.
 */
export async function flushBeforeInstall() {
  await useSettings.getState().flushAsync()
  await Promise.all([flushEditorSession(), agentBridge.flushBeforeInstall()])
  await useTabs.getState().saveAll()
}

export const useUpdate = create<UpdateStore>((set, get) => ({
  status: 'idle',
  debugBuild: null,
  manual: false,
  info: null,
  percent: 0,
  error: null,
  diagnostics: null,
  installedTo: '',
  logPath: '',

  check: async (manual = false, force = false) => {
    const state = get()
    if (!manual && state.debugBuild === true) return
    if (
      state.status === 'checking' ||
      state.status === 'downloading' ||
      state.status === 'ready' ||
      state.status === 'installing'
    ) {
      return
    }
    // A downloaded package beats a fresh check
    if (!manual && state.status === 'available') return

    set({ status: 'checking', manual, error: null, diagnostics: null })
    const toast = useUi.getState().toast
    try {
      const info = await updateApi.check(manual, force)
      set({ info })
      // The fresh check failed and the answer came from the cache: say that instead of presenting
      // an older result as today's
      if (info.stale) {
        const reason = info.checkError ? errorText(info.checkError) + '\n' : ''
        reportFailure('update.checkFailed', reason + t('update.stale'), info, info.checkError)
      }
      if (info.available) {
        set({ status: 'available' })
        // The button already offers the update: a toast with the same action is a second copy
        if (manual && !info.stale) toast(t('update.available', { version: formatVersion(info.latest) }))
      } else {
        set({ status: 'uptodate' })
        if (manual && !info.stale) {
          toast(t('settings.about.upToDate', { version: formatVersion(info.current) }))
        }
      }
    } catch (err) {
      const message = errorText(err)
      set({ status: 'error', error: message, info: null })
      reportFailure('update.checkFailed', message, null, err)
    }
  },

  retry: async () => {
    // A retry is not a second attempt at the stale asset: ask for the latest release first, then
    // download exactly what that answer returned. If the check fails, its error state stays visible.
    await get().check(true, true)
    if (get().status === 'available') await get().download()
  },

  download: async () => {
    const { info, status } = get()
    // Needs a package for the current platform; the UI only offers this when available, this blocks a double click
    if (!info?.available || !info.downloadUrl || (status !== 'available' && status !== 'error')) return
    set({ status: 'downloading', percent: 0, error: null, diagnostics: info.stale && status === 'available' ? get().diagnostics : null })
    try {
      await watchProgress()
      await updateApi.download(info.downloadUrl, info.assetName, info.checksum)
      clearInstallTimer()
      // The file is on disk now, nothing left to watch
      unwatchProgress()
      set({ status: 'ready', percent: 100 })
    } catch (err) {
      const message = errorText(err)
      set({ status: 'error', error: message })
      reportFailure('update.downloadFailed', message, info, err)
      unwatchProgress()
    }
  },

  install: async () => {
    const { status, info } = get()
    if (status !== 'ready') return
    set({ status: 'installing', error: null, diagnostics: null })
    try {
      // The app exits right after this: the last edit must not be lost
      await flushBeforeInstall()
      // Save As can be cancelled and individual saves may fail without rejecting saveAll.
      if (useTabs.getState().tabs.some((tab) => tab.dirty)) {
        throw new Error(t('update.unsavedEdits'))
      }
      const blocker = agentBridge.restartBlocker()
      if (blocker) {
        // Keep the verified download. Saving a draft later never opts the user into a restart.
        const message = blocker === 'session' ? t('update.unsavedAgentTabs') : t('update.unsavedAgentWork')
        set({ status: 'ready', error: message })
        useUi.getState().toast(message, 'warning', blocker === 'work' ? {
          label: t('agent.tasks.center'), run: () => { void runRuntimeCommand('agent.tasks') },
        } : undefined)
        return
      }
      const outcome = await updateApi.install(info?.latest ?? '')
      set({ installedTo: outcome.installedTo, logPath: outcome.logPath })
      if (outcome.mode === 'manual') {
        set({ status: 'available' })
        useUi.getState().toast(t('update.shownInFileManager', { path: outcome.path }))
        return
      }
      const moved = Boolean(outcome.previous && outcome.installedTo !== outcome.previous)
      useUi
        .getState()
        .toast(
          moved
            ? t('update.installingInto', { path: outcome.installedTo })
            : t('update.restarting'),
        )
      // The helper ends the app within a second. If it does not, the install never started and
      // the button must not stay stuck on "installing".
      clearInstallTimer()
      installTimer = setTimeout(() => {
        installTimer = null
        if (useUpdate.getState().status !== 'installing') return
        const message = t('update.didNotRestart')
        useUpdate.setState({ status: 'ready', error: message })
        reportFailure('update.installFailed', message, info)
      }, 15_000)
    } catch (err) {
      clearInstallTimer()
      const message = errorText(err)
      set({ status: 'error', error: message })
      reportFailure('update.installFailed', message, info, err)
      unwatchProgress()
    }
  },

  openPage: async () => {
    const url = get().info?.pageUrl
    if (!url) return
    try {
      await updateApi.openPage(url)
    } catch (err) {
      useUi.getState().toast(errorText(err), 'error')
    }
  },

}))

function macInstallerReason(event: string) {
  switch (event) {
    case 'mac-exit-timeout': return t('update.macExitTimeout')
    case 'mac-mount-point': return t('update.macMountPoint')
    case 'mac-mount': return t('update.macMount')
    case 'mac-bundle': return t('update.macBundle')
    case 'mac-copy': return t('update.macCopy')
    case 'mac-version': return t('update.macVersion')
    case 'mac-backup': return t('update.macBackup')
    case 'mac-replace': return t('update.macReplace')
    case 'mac-rollback': return t('update.macRollback')
    case 'mac-reopen': return t('update.macReopen')
    default: return null
  }
}

/**
 * Report the outcome of the install attempt from the previous launch.
 *
 * "Restart to update" used to sound trustworthy by itself: the helper can fail after the app exits and nothing
 * says so. The version marker makes it visible — the one case nobody could explain, "it restarted but is
 * still the old version".
 */
async function reportStartup(): Promise<boolean> {
  let report: UpdateReport | null = null
  try {
    report = await updateApi.startupReport()
  } catch {
    return false
  }
  if (!report) return false
  const toast = useUi.getState().toast
  useUpdate.setState({ logPath: report.logPath })
  const events = report.installerEvents ?? []
  if (report.ok && !events.includes('mac-reopen')) {
    toast(t('update.updated', { version: formatVersion(report.current) }))
    return false
  }
  if (report.ok) {
    // A manual launch reached the new version. Do not offer to retry a successful install.
    useUpdate.setState({ status: 'uptodate', info: null, error: null })
    reportFailure('update.macReopen', t('update.updated', { version: formatVersion(report.current) }), report)
    return true
  }
  const summary = t('update.notEffective', {
    version: formatVersion(report.attempted),
    current: formatVersion(report.current),
  })
  const message = [summary, ...events.map(macInstallerReason)].filter(Boolean).join('\n')
  useUpdate.setState({ status: 'error', info: null, error: message })
  reportFailure('update.installFailed', message, report)
  return true
}

async function runAutomaticUpdate() {
  if (!automaticUpdateAllowed(useSettings.getState())) return
  await useUpdate.getState().check(false)
  const state = useUpdate.getState()
  if (
    automaticUpdateAllowed(useSettings.getState()) &&
    state.status === 'available' &&
    state.info?.downloadUrl
  ) {
    await useUpdate.getState().download()
  }
}

function watchAutomaticUpdateSetting(startupFailure: boolean) {
  autoSettingsUnsubscribe?.()
  let wasEnabled = automaticUpdateAllowed(useSettings.getState())
  let awaitingSettings = !useSettings.getState().loaded
  autoSettingsUnsubscribe = useSettings.subscribe((state) => {
    const hydrating = awaitingSettings && state.loaded
    if (hydrating) awaitingSettings = false
    const enabled = automaticUpdateAllowed(state)
    if (!enabled || wasEnabled) {
      wasEnabled = enabled
      return
    }
    wasEnabled = true
    if (hydrating && startupFailure && useUpdate.getState().diagnostics) return
    void runAutomaticUpdate()
  })
}

/**
 * Startup work: report the last install, then check for updates.
 * Called once by the app shell; safe across React StrictMode remounts and HMR reloads.
 */
export function startUpdateWatcher() {
  if (started) return
  started = true
  void (async () => {
    let debugBuild = false
    try {
      debugBuild = await updateApi.isDebugBuild()
    } catch {
      // A failed probe must not disable updates in a packaged release build.
    }
    useUpdate.setState({ debugBuild })

    // Debug builds keep Settings → About as the only update entry: no install report and no
    // startup network/cache read. Manual checks and their download/install flow remain available.
    if (debugBuild) return

    const startupFailure = await reportStartup()
    // Install the listener after the startup report so a settings toggle during the report cannot
    // start a quiet check that buries it. The baseline still lets hydration itself trigger once.
    watchAutomaticUpdateSetting(startupFailure)
    // A "last install failed" report is the most important thing on screen:
    // a quiet check would replace it with "new version available" and bury it
    if (startupFailure) return
    if (automaticUpdateAllowed(useSettings.getState())) await runAutomaticUpdate()
  })()
}
