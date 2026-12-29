import { useEffect } from 'react'
import { listen } from '@tauri-apps/api/event'
import { getCurrentWindow } from '@tauri-apps/api/window'
import { releaseAgentHistory, useAgent } from '../store/agent'
import { useGit } from '../store/git'
import { useSearch } from '../store/search'
import { useSettings } from '../store/settings'
import { useTabs } from '../store/tabs'
import { useUi } from '../store/ui'
import { useWorkspace } from '../store/workspace'
import { noteWindowBlur, recoverAfterFocus } from './focusRecovery'
import { forgetGitGraph } from './gitGraphState'

export function useWorkspaceLifecycle(hydrated: boolean, agentEnabled: boolean) {
  // Turning the agent off must not leave a CLI writing into the project behind
  useEffect(() => {
    return useSettings.subscribe((state, previous) => {
      if (previous.gitEnabled === false && state.gitEnabled) void useGit.getState().refresh(undefined, true)
      if (!previous.agentEnabled || state.agentEnabled) return
      const running = useAgent.getState().running
      for (const chatId of Object.keys(running)) void useAgent.getState().stop(chatId)
    })
  }, [])

  // Detect local agent CLIs after the first paint: a new chat then starts with a usable agent
  // instead of showing an empty picker for a couple of seconds
  useEffect(() => {
    if (!hydrated || !agentEnabled) return
    const timer = setTimeout(() => void useAgent.getState().loadProviders(), 1200)
    return () => clearTimeout(timer)
  }, [hydrated, agentEnabled])

  // Keep git caches in sync on project switch / close: the old project's state is dropped at once and the
  // new one probed immediately, so the Source Control badge does not keep the previous project's count.
  // (openWorkspace resets on switch; this covers close, startup restore, remove and other entries)
  useEffect(() => {
    let ids = useWorkspace.getState().roots.map((r) => r.id)
    return useWorkspace.subscribe((state) => {
      const next = state.roots.map((r) => r.id)
      if (next.length === ids.length && next.every((id, i) => id === ids[i])) return
      const git = useGit.getState()
      for (const id of ids) if (!next.includes(id)) {
        git.forget(id); forgetGitGraph(id)
        releaseAgentHistory(id)
        for (const tab of useTabs.getState().tabs) if (tab.kind === 'git-graph' && tab.root === id) void useTabs.getState().close(tab.id)
      }
      const added = next.filter((id) => !ids.includes(id))
      ids = next
      if (useSettings.getState().gitEnabled !== false) for (const id of added) void git.refresh(id, true)

      // The branch menu is bound to a workspace: after a switch its root is unregistered
      const branchMenu = useUi.getState().branchMenu
      if (branchMenu && !next.includes(branchMenu.root)) useUi.getState().closeBranchMenu()

      // Search results belong to the previous project too: otherwise the list still shows old paths and a
      // click looks for a missing file in the new project.
      const search = useSearch.getState()
      search.dropResults()
      if (useUi.getState().activityView === 'search' && search.query.trim()) {
        void useSearch.getState().run()
      }
    })
  }, [])

  // Incremental git refresh on focus / visibility recovery, plus a bounded recovery of open files and
  // the tree after the window was in the background long enough that watcher events may have been missed.
  useEffect(() => {
    let disposed = false
    let unlistenShown: (() => void) | null = null
    let unlistenFocus: (() => void) | null = null
    const reconcileGit = () => {
      // Focus is a recovery path for missed watcher events; it must ignore the idle-poll opt-out.
      recoverAfterFocus()
    }
    // Inactive-window look lives in CSS (html[data-window-focus]): the chrome's text recedes while
    // surfaces stay, mirroring macOS's key/inactive window distinction. Plain DOM write, no re-render.
    const paintWindowFocus = (focused: boolean) => {
      document.documentElement.dataset.windowFocus = focused ? 'active' : 'inactive'
    }
    const onFocus = () => {
      paintWindowFocus(true)
      // The last focused project window owns what startup reopens, including secondary windows after
      // the original main window was closed. Blank windows must not erase the saved project.
      if (useWorkspace.getState().activeRootId) useWorkspace.getState().flushSession()
      reconcileGit()
    }
    const onVisibilityChange = () => {
      if (document.visibilityState === 'visible') reconcileGit()
      else noteWindowBlur()
    }
    const onBlur = () => {
      paintWindowFocus(false)
      noteWindowBlur()
    }
    window.addEventListener('focus', onFocus)
    document.addEventListener('visibilitychange', onVisibilityChange)
    void listen('app:shown', reconcileGit)
      .then((fn) => {
        if (disposed) fn()
        else unlistenShown = fn
      })
      .catch(() => {})
    try {
      void getCurrentWindow()
        .onFocusChanged(({ payload: focused }) => {
          paintWindowFocus(focused)
          if (focused) reconcileGit()
          else noteWindowBlur()
        })
        .then((fn) => {
          if (disposed) fn()
          else unlistenFocus = fn
        })
        .catch(() => {})
    } catch {
      /* Non-Tauri environment */
    }
    return () => {
      disposed = true
      window.removeEventListener('focus', onFocus)
      window.removeEventListener('blur', onBlur)
      document.removeEventListener('visibilitychange', onVisibilityChange)
      unlistenShown?.()
      unlistenFocus?.()
    }
  }, [])
}
