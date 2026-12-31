import { useEffect, useState } from 'react'
import { listen } from '@tauri-apps/api/event'
import { ensureEditorState } from '../editor/openState'
import { reconcileVerifications } from '../store/agentVerification'
import { useTabs } from '../store/tabs'
import { setupPtyEvents } from '../store/terminal'
import { setupFsEvents } from '../store/watcher'
import { IS_PRIMARY_WINDOW, useWorkspace } from '../store/workspace'
import { openFilePath, openWorkspace } from './actions'
import { installAgentEvents } from './agentEvents'
import { installAgentBridge } from './agentSession'
import { armEditorSession, installEditorSession } from './editorSession'
import { installProjectSession, restoreProjectSession } from './editorSessionLifecycle'
import { api } from './ipc'
import { installMemoryLifecycle } from './memory'

/** Only explicit blank windows can read recents before settings and listeners are ready. */
export function startWelcomeSession(search: string) {
  const params = new URLSearchParams(search)
  if (IS_PRIMARY_WINDOW || !params.has('welcome') || params.has('open')) return
  return useWorkspace.getState().initSession()
}

export type WelcomeSession = ReturnType<typeof startWelcomeSession>

/** Reveal the shell after restore or the fallback timeout. Session writes still wait for restore. */
export function useAppStartup(welcomeSession?: WelcomeSession) {
  const [hydrated, setHydrated] = useState(false)

  useEffect(() => {
    // Release editor documents and caches on blur / hide
    installMemoryLifecycle()
    installEditorSession()
    installAgentEvents()
    installAgentBridge()
    let stopReport: (() => void) | undefined
    let cancelled = false
    let startupFile: string | null = null
    let restoreExternal = false
    let startupFinished = false
    let drainingOpenFiles = false
    let openFilesQueued = false
    let unlistenOpenFile: (() => void) | null = null
    let drainingWorkspaces = false
    let workspacesQueued = false
    let unlistenOpenWorkspace: (() => void) | null = null
    const drainOpenFiles = async () => {
      if (cancelled) return
      if (!startupFinished || drainingOpenFiles) {
        openFilesQueued = true
        return
      }
      drainingOpenFiles = true
      try {
        do {
          openFilesQueued = false
          const paths = await api.takePendingOpenFiles()
          for (const path of paths) await openFilePath(path)
        } while (openFilesQueued && !cancelled)
      } catch (error) {
        console.error('[Tide] pending file open failed', error)
      } finally {
        drainingOpenFiles = false
        if (openFilesQueued && startupFinished && !cancelled) void drainOpenFiles()
      }
    }
    void listen('app:open-file', () => {
      openFilesQueued = true
      void drainOpenFiles()
    })
      .then((unlisten) => {
        if (cancelled) unlisten()
        else {
          unlistenOpenFile = unlisten
          void drainOpenFiles()
        }
      })
      .catch((error) => console.error('[Tide] file-open listener failed', error))
    // A folder drop / Open With that arrived before startup finished was queued for this window.
    // initSession usually consumes it; this covers a window that was already blank or a late event.
    const openStartupWorkspace = async (path: string) => {
      if (useWorkspace.getState().roots.length === 0) await openWorkspace(path)
      else await api.newWindow(path)
    }
    const drainOpenWorkspaces = async () => {
      if (cancelled) return
      if (!startupFinished || drainingWorkspaces) {
        workspacesQueued = true
        return
      }
      drainingWorkspaces = true
      try {
        do {
          workspacesQueued = false
          const paths = await api.takePendingOpenWorkspaces()
          for (const path of paths) await openStartupWorkspace(path)
        } while (workspacesQueued && !cancelled)
      } catch (error) {
        console.error('[Tide] pending workspace open failed', error)
      } finally {
        drainingWorkspaces = false
        if (workspacesQueued && startupFinished && !cancelled) void drainOpenWorkspaces()
      }
    }
    void listen('app:open-workspace', () => {
      workspacesQueued = true
      void drainOpenWorkspaces()
    })
      .then((unlisten) => {
        if (cancelled) unlisten()
        else {
          unlistenOpenWorkspace = unlisten
          void drainOpenWorkspaces()
        }
      })
      .catch((error) => console.error('[Tide] workspace-open listener failed', error))
    void (async () => {
      try {
        const launch = IS_PRIMARY_WINDOW ? api.startTarget().catch(() => null) : undefined
        await (welcomeSession ?? useWorkspace.getState().initSession(launch))
        if (cancelled) return
        // Recents and favorites are ready. Keep draining native opens before arming writes.
        if (welcomeSession) setHydrated(true)
        const params = new URLSearchParams(window.location.search)
        // A new window can pass ?open= with the project to open. The backend already reserved it for this
        // window, so the placeholder check here recognizes "our own" and opens it as usual.
        const target = params.get('open')
        if (target) {
          await openWorkspace(target)
          return
        }
        if (!IS_PRIMARY_WINDOW) return
        // Command line / Finder launch args take priority over restoring the last session
        try {
          const started = await launch
          if (cancelled) return
          if (started && (started.roots.length > 0 || started.file)) {
            if (started.roots.length > 0) {
              await useWorkspace.getState().openFolders(started.roots)
            }
            startupFile = started.file
            return
          }
        } catch {
          /* No launch args */
        }
        restoreExternal = true
      } finally {
        if (cancelled) return
        const restored = await restoreProjectSession(true, restoreExternal)
        if (cancelled) return
        installProjectSession()
        // The slow-start fallback may already have let the user replace the initial grant.
        if (!restored) await restoreProjectSession(true)
        if (cancelled) return
        const variantRoot = useWorkspace.getState().roots.find(r => /[\\/]tide-[a-f0-9]{32}$/.test(r.id))
        if (!cancelled && variantRoot) {
          const { reportVariant } = await import('./variantReport')
          if (!cancelled) stopReport = reportVariant(variantRoot.id)
          const prompt = await api.variantDraft(variantRoot.id).catch(() => null)
          if (prompt && !cancelled) {
            const { useAgent } = await import('../store/agent')
            if (!cancelled && useWorkspace.getState().roots.some(r => r.id === variantRoot.id)) {
              const id = useAgent.getState().newChat(variantRoot.id)
              if (id) useAgent.getState().setChatDraft(id, {text:prompt})
            }
          }
        }
        if (!cancelled) {
          startupFinished = true
          // A queued workspace opens first so a launch or queued file can land inside it.
          await drainOpenWorkspaces()
          // File-manager opens take focus over restored chats and the previous editor session.
          if (startupFile) await openFilePath(startupFile)
          await drainOpenFiles()
        }
        // Warm the active file's state before the first frame: the gate below opens on an editor that already
        // has its text (and its language pack), instead of an empty pane that fills in a frame later
        const snapshot = useTabs.getState()
        const activeTab = snapshot.tabs.find((tab) => tab.id === snapshot.activeId)
        if (activeTab) await ensureEditorState(activeTab, snapshot.activeGroupId).catch(() => null)
        // Startup (including restore) is done: only from here on may open files be written back to the session
        armEditorSession()
        setHydrated(true)
      }
    })()
    // Safety net: a stalled restore must not leave the window blank
    const revealTimer = setTimeout(() => setHydrated(true), 1500)
    void setupPtyEvents()
    void setupFsEvents()
    const unsubscribeVerification = useTabs.subscribe((state, previous) => {
      if (state.tabs !== previous.tabs) reconcileVerifications(state.tabs)
    })

    // Global safety net: an uncaught error only toasts, never blanks the UI
    const onError = (event: ErrorEvent) => {
      console.error('[Tide] uncaught', event.error ?? event.message)
    }
    const onRejection = (event: PromiseRejectionEvent) => {
      console.error('[Tide] unhandled rejection', event.reason)
    }
    window.addEventListener('error', onError)
    window.addEventListener('unhandledrejection', onRejection)
    return () => {
      cancelled = true
      clearTimeout(revealTimer)
      stopReport?.()
      unsubscribeVerification()
      unlistenOpenFile?.()
      unlistenOpenWorkspace?.()
      window.removeEventListener('error', onError)
      window.removeEventListener('unhandledrejection', onRejection)
    }
  }, [welcomeSession])

  return hydrated
}
