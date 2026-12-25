import { useWorkspaceLayout } from './lib/workspaceLayout'
import { rememberFile } from './lib/quickOpenSearch'
import { startConfigBackups } from './lib/configBackup'
import { dispatchShortcut } from './lib/shortcutDispatch'
import { registerCommandHandlers } from './lib/commandRuntime'
import { dragTerminalHeight, terminalAvailableHeight } from './lib/terminalLayout'
import { Suspense, lazy, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { getCurrentWebview } from '@tauri-apps/api/webview'
import { getCurrentWindow } from '@tauri-apps/api/window'
import { listen } from '@tauri-apps/api/event'
import { WorkspaceNavigation } from './components/WorkspaceChrome'
import {
  WindowChromeProvider,
  WindowCaptionControls,
  resolveWindowChromeOwners,
  usesCustomWindowControls,
} from './components/WindowChrome'
import { SidebarToggle, useSidebarChrome } from './components/SidebarChrome'
import { ActivityBar } from './components/ActivityBar'
import { FileTree, ExplorerHeader, ProjectBadge } from './components/FileTree'
import { SearchPanel } from './components/SearchPanel'
import { GitBackground } from './components/GitBackground'
import { GitMenuController } from './components/GitMenuController'
import { GitErrorDialog } from './components/GitErrorDialog'
import { GitActionTriggerHost } from './components/GitActionTriggerHost'
import { EditorArea } from './components/EditorArea'
import { StatusBar } from './components/StatusBar'
import { PanelLoading } from './components/PanelState'
import { Splitter } from './components/Splitter'
import { Overlays } from './components/Overlays'
import { ThemeMenu } from './components/ThemeMenu'
import { BranchMenu } from './components/BranchMenu'
import { ConfirmDialog, PromptDialog, UnsavedDialog } from './components/Dialogs'
import { CommitHoverCard } from './components/CommitHoverCard'
import { Toasts } from './components/Toasts'
import { FileDragGhost } from './components/FileDragGhost'
import { TooltipLayer } from './components/Tooltip'
import { ErrorBoundary } from './components/ErrorBoundary'
import { FileIconSprite } from './components/FileIconSprite'
import { DEFAULT_SETTINGS, useSettings } from './store/settings'
import { useTabs } from './store/tabs'
import { IS_PRIMARY_WINDOW, useWorkspace } from './store/workspace'
import { useUi } from './store/ui'
import { useGit } from './store/git'
import { setupPtyEvents, useTerminal } from './store/terminal'
import { setupFsEvents } from './store/watcher'
import { reconcileVerifications } from './store/agentVerification'
import {
  openDroppedPaths,
  openFilePath,
  openFolderDialog,
  openSettings,
  openWorkspace,
} from './lib/actions'
import { agentChatAt, setAgentDropHover } from './lib/agentDrop'
import { api, errorText, type FavoriteFile, type RecentWorkspace, type Settings } from './lib/ipc'
import { activityBarVisibility } from './lib/activityBar'
import { installMemoryLifecycle } from './lib/memory'
import { useMemoryProfile } from './lib/useMemoryProfile'
import {
  armEditorSession,
  flushEditorSession,
  installEditorSession,
  restoreEditorSession,
  restoreExternalTabs,
} from './lib/editorSession'
import { useSearch } from './store/search'
import { flushBeforeInstall, startUpdateWatcher } from './store/update'
import { onUpdateFlush } from './lib/update'
import { useT, onLocaleChange } from './i18n'
import { refreshEditorDomLabels } from './editor/locale'
import { ensureEditorState } from './editor/openState'
import { chatTabId, useAgent } from './store/agent'
import { installAgentEvents } from './lib/agentEvents'
import { flushAgentTabs, installAgentBridge, restoreAgentChats } from './lib/agentSession'
import { forgetGitGraph } from './lib/gitGraphState'
import { noteWindowBlur, recoverAfterFocus } from './lib/focusRecovery'
import { isMac } from './lib/paths'
import { hasTauriWindow } from './lib/windowDrag'

// The terminal is heavy (xterm + webgl): load on demand so the first screen does not carry it
const TerminalPanel = lazy(() => import('./components/TerminalPanel'))
const GitPanel = lazy(() => import('./components/GitPanel').then(({ GitPanel }) => ({ default: GitPanel })))
const StructurePanel = lazy(() => import('./components/StructurePanel').then(({ StructurePanel }) => ({ default: StructurePanel })))
const AgentHistoryPage = lazy(() => import('./components/AgentHistoryPage').then(({ AgentHistoryPage }) => ({ default: AgentHistoryPage })))

const clamp = (v: number, min: number, max: number) => Math.min(max, Math.max(min, v))

export function App() {
  const t = useT()
  const memoryProfile = useMemoryProfile()
  useLayoutEffect(() => {
    const root = document.documentElement
    root.dataset.memoryProfile = memoryProfile
    return () => {
      if (root.dataset.memoryProfile === memoryProfile) delete root.dataset.memoryProfile
    }
  }, [memoryProfile])
  // Subscribe only to fields actually used: a splitter drag changes height every frame, and subscribing to
  // the whole settings object would re-render the entire tree
  const [focusMode, setFocusMode] = useState(false)
  const focusEnabled = useSettings(s => s.focusModeEnabled)
  const notificationsEnabled = useSettings(s => s.notificationCenterEnabled)
  useLayoutEffect(() => {
    if (!focusEnabled) setFocusMode(false)
  }, [focusEnabled])
  useLayoutEffect(() => {
    useUi.getState().setNotificationsEnabled(notificationsEnabled)
  }, [notificationsEnabled])
  const [zoom, setZoom] = useState(false)
  const panelVisibleSetting = useSettings((s) => s.panelVisible)
  const sidebarWidth = useSettings((s) => s.sidebarWidth)
  const sidebarVisible = useSettings((s) => s.sidebarVisible)
  const agentEnabled = useSettings((s) => s.agentEnabled)
  const historyEnabled = useSettings(s => s.agentHistoryEnabled)
  const activityBarWelcomeVisible = useSettings((s) => s.activityBarWelcomeVisible)
  const activityBarGitVisible = useSettings((s) => s.activityBarGitVisible)
  const activityBarStructureVisible = useSettings((s) => s.activityBarStructureVisible)
  const historyOpen = useUi(s => s.historyOpen) && historyEnabled
  useEffect(() => {
    if (!historyEnabled) {
      useAgent.getState().clearHistory()
      useUi.getState().closeHistory()
    }
  }, [historyEnabled])
  const patchSettings = useSettings((s) => s.patch)
  const activeTabId = useTabs((s) => s.activeId)
  const hasTabs = useTabs((s) => s.tabs.length > 0)
  const splitOrientation = useTabs((s) => s.splitOrientation)
  const activePane = useTabs(s => s.activeGroupId)
  const zoomedPane = zoom && splitOrientation ? activePane : null
  useLayoutEffect(() => { if (!splitOrientation) setZoom(false) }, [splitOrientation])
  const terminalVisible = useTerminal((s) => s.visible)
  const panelRequested = panelVisibleSetting && terminalVisible
  const panelVisible = !focusMode && panelRequested
  const terminalFocus = useTerminal(s => s.focusSeq)
  const historyEpoch = useUi(s => s.historyEpoch)
  useLayoutEffect(() => { setFocusMode(false) }, [terminalFocus, historyEpoch])
  const terminalCount = useTerminal((s) => s.tabs.length)
  const activityView = useUi((s) => s.activityView)
  useLayoutEffect(() => { setFocusMode(false) }, [activityView])
  const setActivityView = useUi((s) => s.setActivityView)
  const [searchOpen, setSearchOpen] = useState(false)
  /** Bumped on every ⌘F: an already open find bar takes focus back (and selects) instead of ignoring the key */
  const editorRegionRef = useRef<HTMLDivElement>(null)
  const [editorRegionHeight, setEditorRegionHeight] = useState(0)
  const terminalMaximized = useTerminal(state => state.maximized)
  const normalPanelHeight = useSettings(state => state.panelHeight)
  const [hydrated, setHydrated] = useState(false)
  const layoutRoot = useWorkspace(s => s.activeRootId)
  const [historyWidth, setHistoryWidth] = useWorkspaceLayout(hydrated ? layoutRoot : null)
  useEffect(() => {
    if (!hydrated || !activeTabId) return
    const tab = useTabs.getState().tabs.find(item => item.id === activeTabId)
    if (tab && !tab.external && (tab.kind === 'file' || tab.kind === 'image')) rememberFile(tab.root, tab.rel)
  }, [hydrated, activeTabId])
  // Only the terminal panel consumes this height. Keeping the observer on while no terminal exists made
  // every window-resize frame re-render the whole app for a value nothing read.
  const measureEditorRegion = panelVisible && terminalCount > 0
  useLayoutEffect(() => {
    if (!measureEditorRegion) return
    const region = editorRegionRef.current
    if (!region) return
    const measure = () => {
      const next = region.getBoundingClientRect().height
      setEditorRegionHeight((prev) => (Math.abs(prev - next) < 0.5 ? prev : next))
    }
    const observer = new ResizeObserver(measure)
    observer.observe(region)
    measure()
    return () => observer.disconnect()
  }, [hydrated, measureEditorRegion])
  useEffect(() => {
    if (!panelRequested) useTerminal.getState().setMaximized(false)
  }, [panelRequested])
  const [searchFocus, setSearchFocus] = useState(0)
  /** Same for the sidebar's search view (⌘⇧F / activity-bar search entry): land in the query box, not just on the list */
  const [panelSearchFocus, setPanelSearchFocus] = useState(0)

  useEffect(() => {
    // Release editor documents and caches on blur / hide
    installMemoryLifecycle()
    installEditorSession()
    installAgentEvents()
    installAgentBridge()
    let cancelled = false
    let startupFile: string | null = null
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
        await useWorkspace.getState().initSession()
        if (cancelled) return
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
          const started = await api.startTarget()
          if (cancelled) return
          if (started.roots.length > 0 || started.file) {
            if (started.roots.length > 0) {
              await useWorkspace.getState().openFolders(started.roots)
            }
            startupFile = started.file
            return
          }
        } catch {
          /* No launch args */
        }
        if (!cancelled) await restoreEditorSession()
        if (!cancelled) useTabs.getState().restoreUntitledDrafts()
        if (!cancelled) await restoreExternalTabs()
      } finally {
        // Chat tabs are restored on every startup path (launch args / saved project / blank):
        // they are filtered by the roots that are actually open.
        if (!cancelled) await restoreAgentChats()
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
      unsubscribeVerification()
      unlistenOpenFile?.()
      unlistenOpenWorkspace?.()
      window.removeEventListener('error', onError)
      window.removeEventListener('unhandledrejection', onRejection)
    }
  }, [])

  // After a language switch, CodeMirror's own DOM (fold arrow titles) follows too
  useEffect(() => onLocaleChange(refreshEditorDomLabels), [])

  // A menu-bar task row points at one concrete turn. Scope the listener to this
  // window so only the native-selected owner activates the chat tab.
  useEffect(() => {
    let disposed = false
    let unlisten: (() => void) | null = null
    let windowLabel: string | null = null
    try {
      windowLabel = getCurrentWindow().label
    } catch {
      /* Non-Tauri environment */
    }
    void listen<{ chatId: string; root: string; title: string }>('menu-bar:open-chat', (event) => {
      const payload = event.payload
      const tabs = useTabs.getState()
      const id = chatTabId(payload.chatId)
      if (tabs.tabs.some((tab) => tab.id === id)) tabs.activate(id)
      else tabs.openChatForHistory(payload.chatId, payload.root, payload.title)
    }, windowLabel ? { target: windowLabel } : undefined).then((fn) => {
      if (disposed) fn()
      else unlisten = fn
    }).catch(() => {})
    return () => {
      disposed = true
      unlisten?.()
    }
  }, [])

  // Drag files / folders into the window. This is the only drop signal the DOM ever sees: the native
  // handler consumes the drop before WebKit gets it, so the composer reports its zone with
  // `data-agent-drop` and the position here decides whether the drop attaches or opens a file.
  useEffect(() => {
    let disposed = false
    let unlisten: (() => void) | null = null
    void getCurrentWebview()
      .onDragDropEvent((event) => {
        const { payload } = event
        if (payload.type === 'leave') {
          setAgentDropHover(null)
          return
        }
        const chatId = agentChatAt(payload.position)
        // Left in on purpose: the reported position is the one thing that differs per platform, and a
        // drop that lands in the wrong place is otherwise indistinguishable from one that never fired.
        console.debug('[Tide] native drop', {
          type: payload.type,
          position: payload.position,
          dpr: window.devicePixelRatio,
          chatId,
          paths: 'paths' in payload ? payload.paths : undefined,
        })
        if (payload.type !== 'drop') {
          setAgentDropHover(chatId)
          return
        }
        setAgentDropHover(null)
        void openDroppedPaths(payload.paths, chatId)
      })
      .then((fn) => {
        if (disposed) fn()
        else unlisten = fn
      })
      .catch(() => {})
    return () => {
      disposed = true
      setAgentDropHover(null)
      unlisten?.()
    }
  }, [])

  // Sync recent-workspace add/remove from any window to the others
  useEffect(() => {
    let disposed = false
    let unlisten: (() => void) | null = null
    void listen<RecentWorkspace[]>('session:recent-changed', (event) => {
      useWorkspace.setState({ recent: event.payload })
    })
      .then((fn) => {
        if (disposed) fn()
        else unlisten = fn
      })
      .catch(() => {})
    return () => {
      disposed = true
      unlisten?.()
    }
  }, [])

  useEffect(() => {
    let disposed = false
    let unlisten: (() => void) | null = null
    void listen<FavoriteFile[]>('session:favorite-files-changed', (event) => {
      useWorkspace.setState({ favoriteFiles: event.payload })
    })
      .then((fn) => {
        if (disposed) fn()
        else unlisten = fn
      })
      .catch(() => {})
    return () => { disposed = true; unlisten?.() }
  }, [])

  // Appearance settings (theme / icon set / font size) sync across windows: this one follows immediately
  useEffect(() => {
    let disposed = false
    let unlisten: (() => void) | null = null
    void listen<Settings>('settings:changed', (event) => {
      useSettings.getState().applyExternal(event.payload)
    })
      .then((fn) => {
        if (disposed) fn()
        else unlisten = fn
      })
      .catch(() => {})
    return () => {
      disposed = true
      unlisten?.()
    }
  }, [])

  useEffect(() => {
    if (!IS_PRIMARY_WINDOW) return
    return startConfigBackups()
  }, [])

  // In-app update: release builds report the last install and run one quiet check at startup; debug
  // builds leave Settings → About as the manual entry. Only the main window starts this watcher.
  // `startUpdateWatcher` guards itself once, safe for StrictMode double mounts / HMR reloads.
  useEffect(() => {
    if (!IS_PRIMARY_WINDOW) return
    startUpdateWatcher()
  }, [])

  // Installing a new version ends the whole process: when Rust broadcasts `update:flush`,
  // every window flushes its settings / session / unsaved edits like a normal quit
  useEffect(() => {
    let disposed = false
    let unlisten: (() => void) | null = null
    void onUpdateFlush(() => {
      // Same flush as a normal quit: settings (400ms debounced) + editor session + unsaved edits.
      // A failed settings write must not become an unhandled rejection in secondary windows.
      void flushBeforeInstall().catch(error => console.error('保存更新前数据失败', errorText(error)))
    })
      .then((fn) => {
        if (disposed) fn()
        else unlisten = fn
      })
      .catch(() => {})
    return () => {
      disposed = true
      unlisten?.()
    }
  }, [])

  // Settings may still be in the 400ms debounce: flush on window hide / unload, so "edit then quit" keeps config
  useEffect(() => {
    let disposed = false
    const flush = () => {
      useSettings.getState().flush()
      // Flush the editor session (open files + caret) too
      flushEditorSession()
      // Layout (roots + which folders are open): the next start paints the same tree
      useWorkspace.getState().flushSession()
      // Agent transcripts and open chat tabs
      useAgent.getState().flushChats()
      flushAgentTabs()
    }
    let unlisten: (() => void) | null = null
    void listen('app:hidden', flush)
      .then((fn) => {
        if (disposed) fn()
        else unlisten = fn
      })
      .catch(() => {})
    window.addEventListener('beforeunload', flush)
    return () => {
      disposed = true
      unlisten?.()
      window.removeEventListener('beforeunload', flush)
    }
  }, [])

  // Turning the agent off must not leave a CLI writing into the project behind
  useEffect(() => {
    return useSettings.subscribe((state, previous) => {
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
        for (const tab of useTabs.getState().tabs) if (tab.kind === 'git-graph' && tab.root === id) void useTabs.getState().close(tab.id)
      }
      const added = next.filter((id) => !ids.includes(id))
      ids = next
      for (const id of added) void git.refresh(id, true)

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

  useEffect(() => registerCommandHandlers({
    'view.focus': { run: () => {
      if (useSettings.getState().focusModeEnabled) setFocusMode(value => !value)
    } },
    'view.search': { run: () => {
      setFocusMode(false)
      useUi.getState().setActivityView('search')
      if (!useSettings.getState().sidebarVisible) useSettings.getState().patch({ sidebarVisible: true })
      setPanelSearchFocus(n => n + 1)
    } },
    'editor.find': {
      available: () => {
        if (document.activeElement?.closest('[data-history-drawer]')) return true
        const tabs = useTabs.getState()
        const active = tabs.tabs.find(tab => tab.id === tabs.activeId)
        return Boolean(active && (active.kind === 'file' || active.kind === 'untitled') && !active.preview)
      },
      run: () => {
        if (document.activeElement?.closest('[data-history-drawer]')) useUi.getState().focusHistorySearch()
        else { setSearchOpen(true); setSearchFocus(n => n + 1) }
      },
    },
  }), [])

  useEffect(() => {
    // Capture before CodeMirror/xterm; recording is handled before all app commands.
    const handler = (event: KeyboardEvent) => { dispatchShortcut(event) }
    window.addEventListener('keydown', handler, true)
    return () => window.removeEventListener('keydown', handler, true)
  }, [])

  // Esc closes the in-editor search bar
  useEffect(() => {
    if (!searchOpen) return
    const handler = (e: KeyboardEvent) => {
      const ui = useUi.getState()
      if (
        e.key === 'Escape' &&
        !ui.overlay &&
        !ui.confirmReq &&
        !ui.unsavedReq &&
        !ui.promptReq &&
        !ui.themeMenu &&
        !ui.branchMenu &&
        !ui.gitFailure
      ) {
        setSearchOpen(false)
      }
    }
    window.addEventListener('keydown', handler)
    return () => window.removeEventListener('keydown', handler)
  }, [searchOpen])

  // A new terminal makes sure the panel is visible
  useEffect(() => {
    if (terminalVisible && !panelVisibleSetting) patchSettings({ panelVisible: true })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [terminalVisible])

  // Collapse the search bar on tab switch (it must not show on an unrelated file)
  useEffect(() => {
    setSearchOpen(false)
  }, [activeTabId])

  // Drop results when leaving the search view: hundreds of matches with preview text need not stay in memory.
  // Coming back with a query reruns it, so an empty list is not read as "no matches".
  useEffect(() => {
    if (activityView !== 'search') {
      useSearch.getState().dropResults()
      return
    }
    const search = useSearch.getState()
    if (search.query.trim() && search.results.length === 0 && !search.running) void search.run()
  }, [activityView])

  const hasRoots = useWorkspace((s) => s.roots.length > 0)
  // Visibility changes are deliberate UI changes: if that view is currently showing, fall back once.
  // Using getState keeps command-palette/shortcut access to a hidden view working afterwards.
  useEffect(() => {
    if (!activityBarGitVisible && useUi.getState().activityView === 'git') setActivityView('explorer')
  }, [activityBarGitVisible, setActivityView])
  useEffect(() => {
    if (!activityBarStructureVisible && useUi.getState().activityView === 'structure') {
      setActivityView('explorer')
    }
  }, [activityBarStructureVisible, setActivityView])
  // The navigation card is always rendered together with its sidebar. An empty welcome (no project,
  // no tabs) omits it; any tab, project, or Structure view keeps the full navigation visible.
  const showNavigation = hasRoots || hasTabs || activityView === 'structure'
  const sidebarTitle =
    activityView === 'explorer'
      ? t('sidebar.explorer')
      : activityView === 'search'
        ? t('sidebar.search')
        : activityView === 'git'
          ? t('sidebar.git')
          : t('sidebar.structure')
  // Source Control begins directly with its branch controls; its former header actions live in More.
  const showSidebarHeader = activityView === 'search' || activityView === 'structure'
  const terminalWorkspaceHost = terminalMaximized && panelVisible && terminalCount > 0
  useEffect(() => registerCommandHandlers({
    'view.maxPane': {
      available: () => !!useTabs.getState().splitOrientation && !terminalWorkspaceHost,
      run: () => setZoom(value => !value),
    },
  }), [terminalWorkspaceHost])
  const chrome = resolveWindowChromeOwners({
    showNavigation: showNavigation && !focusMode,
    sidebarVisible,
    terminalHost: terminalWorkspaceHost,
    historyOpen: historyOpen && !focusMode,
    splitOrientation: zoomedPane ? null : splitOrientation,
  })
  const leadingOwner = chrome.leadingOwner === 'primary' && zoomedPane ? zoomedPane : chrome.leadingOwner
  const trailingOwner = chrome.trailingOwner === 'primary' && zoomedPane ? zoomedPane : chrome.trailingOwner
  const sidebarChrome = useSidebarChrome({
    available: showNavigation,
    expanded: sidebarVisible && !focusMode,
    onChange: (visible) => {
      setFocusMode(false)
      patchSettings({ sidebarVisible: visible })
    },
  })

  const mac = isMac()
  const captionNavigation = leadingOwner === 'nav'
  useLayoutEffect(() => {
    if (!mac || !hydrated || !hasTauriWindow()) return
    void api.setCaptionNavigation(captionNavigation).catch(error => console.warn('Window caption alignment failed', error))
  }, [mac, hydrated, captionNavigation])

  // Before the first frame: themed background only, no half-restored layout (see `hydrated`)
  if (!hydrated) return <div className="tide-shell h-full w-full" />

  const customWindowControls = usesCustomWindowControls()
  const windowChrome = {
    leadingOwner,
    trailingOwner,
    leading: showNavigation && !focusMode ? (
      <SidebarToggle
        ref={sidebarChrome.buttonRef}
        expanded={sidebarVisible}
        onToggle={sidebarChrome.toggle}
      />
    ) : null,
    trailing: customWindowControls ? <WindowCaptionControls /> : null,
  }

  return (
    <WindowChromeProvider slots={windowChrome}>
      <div
        data-shell
        data-platform={mac ? 'mac' : 'other'}
        data-sidebar-collapsed={sidebarVisible ? 'false' : 'true'}
        className="tide-shell flex h-full w-full flex-col overflow-hidden text-fg"
      >
        <FileIconSprite />
        <GitBackground /><GitMenuController /><GitErrorDialog /><GitActionTriggerHost />

        <div data-workspace data-focus-mode={focusMode || undefined} className="flex min-h-0 min-w-0 flex-1 p-[var(--shell-inset)]">
          {showNavigation ? (
            <WorkspaceNavigation
              sidebarVisible={sidebarVisible}
              sidebarWidth={sidebarWidth}
              projectBadge={<ProjectBadge />}
              activityView={activityView}
              projectHeader={<ExplorerHeader />}
              activityBar={
                <ActivityBar
                  view={activityView}
                  onChange={(v) => {
                    setActivityView(v)
                    if (!sidebarVisible) patchSettings({ sidebarVisible: true })
                  }}
                  visibility={activityBarVisibility({
                    activityBarWelcomeVisible,
                    activityBarGitVisible,
                    activityBarStructureVisible,
                  })}
                  onOpenSettings={() => openSettings()}
                />
              }
              sidebar={
                <>
                  {showSidebarHeader ? (
                    <header className="flex h-[32px] shrink-0 items-center gap-2 pr-1.5 pl-3">
                      <span className="min-w-0 truncate text-xs font-semibold text-fg/80">
                        {sidebarTitle}
                      </span>
                    </header>
                  ) : null}
                  <div className="flex min-h-0 flex-1 flex-col overflow-hidden">
                    <ErrorBoundary label={sidebarTitle}>
                      <Suspense fallback={<PanelLoading />}>
                        {activityView === 'explorer' ? (
                          <FileTree />
                        ) : activityView === 'search' ? (
                          <SearchPanel focusSeq={panelSearchFocus} />
                        ) : activityView === 'git' ? (
                          <GitPanel />
                        ) : (
                          <StructurePanel />
                        )}
                      </Suspense>
                    </ErrorBoundary>
                  </div>
                </>
              }
              splitter={
                <Splitter
                  direction="v"
                  tone="block"
                  resize={{ label: t('layout.resize', { panel: t('app.project') }), value: sidebarWidth, min: 180, max: 560,
                    reset: () => patchSettings({ sidebarWidth: DEFAULT_SETTINGS.sidebarWidth }) }}
                  onDrag={(dx) =>
                    patchSettings({
                      // Read the store directly: React may not have committed the previous frame's width yet
                      sidebarWidth: clamp(Math.min(useSettings.getState().sidebarWidth, Math.max(180, window.innerWidth * 0.36)) + dx, 180, 560),
                    })
                  }
                  onCommit={() => useSettings.getState().flush()}
                />
              }
            />
          ) : null}

          <div data-editor-region ref={editorRegionRef} className="relative flex min-h-0 min-w-0 flex-1 flex-col">
            <div className={terminalMaximized && panelVisible ? 'hidden' : 'flex min-h-0 flex-1 flex-col'}>
              <ErrorBoundary label={t('app.editor')}>
                <EditorArea zoomedPane={zoomedPane}
                  searchOpen={searchOpen}
                  searchFocus={searchFocus}
                  onCloseSearch={() => setSearchOpen(false)}
                />
              </ErrorBoundary>
            </div>
            {panelVisible && terminalCount > 0 ? (
              <div className={terminalMaximized ? 'absolute inset-x-0 top-0 z-10' : 'shrink-0'}>
                <Splitter
                  direction="h"
                  tone="block"
                  resize={{ label: t('layout.resize', { panel: t('settings.section.terminal.label') }),
                    value: terminalMaximized ? editorRegionHeight : normalPanelHeight, max: Math.max(editorRegionHeight, normalPanelHeight),
                    reset: () => {
                      useTerminal.getState().setMaximized(false)
                      patchSettings({ panelHeight: DEFAULT_SETTINGS.panelHeight })
                    } }}
                  onDrag={(dy) => {
                    const next = dragTerminalHeight(useSettings.getState().panelHeight,
                      useTerminal.getState().maximized, dy, editorRegionRef.current?.getBoundingClientRect().height ?? 0)
                    useTerminal.getState().setMaximized(next.maximized)
                    if (!next.maximized) patchSettings({ panelHeight: next.height })
                  }}
                  onCommit={() => useSettings.getState().flush()}
                />
              </div>
            ) : null}

            {/* Don't unmount the terminal when the panel collapses: the xterm instance (scrollback and glyph
                cache) stays, so reopening shows the same screen. Hidden via display:none; on expand the
                ResizeObserver / active change triggers a fit + full redraw */}
            {terminalCount > 0 ? (
              <div
                data-shell-terminal
                data-terminal-maximized={terminalMaximized && panelVisible ? 'true' : undefined}
                className={panelVisible ? 'tide-block shrink-0 overflow-hidden bg-bg' : 'hidden'}
              >
                <Suspense fallback={<PanelLoading />}>
                  <TerminalPanel suspended={focusMode} height={terminalMaximized ? Math.max(120, editorRegionHeight) : Math.min(normalPanelHeight, terminalAvailableHeight(editorRegionHeight))} />
                </Suspense>
              </div>
            ) : null}
          </div>

          {historyOpen ? (
            <>
              <Splitter
                direction="v"
                tone="block"
                resize={{ label: t('layout.resize', { panel: t('agent.history.title') }), value: historyWidth,
                  min: 300, max: 640, reset: () => setHistoryWidth(380) }}
                onDrag={(dx) => setHistoryWidth(width => clamp(Math.min(width, Math.max(300, window.innerWidth * 0.4)) - dx, 300, 640))}
              />
              <div
                data-shell-history
                style={{ width: historyWidth, minWidth: 300, maxWidth: 'max(300px, 40vw)' }}
                className="tide-block flex min-h-0 shrink-0 overflow-hidden bg-bg"
              >
                <ErrorBoundary label={t('agent.history.title')}>
                  <Suspense fallback={<PanelLoading />}>
                    <AgentHistoryPage />
                  </Suspense>
                </ErrorBoundary>
              </div>
            </>
          ) : null}
        </div>

        <div data-shell-status className="shrink-0 border-t border-line-soft bg-status-bar">
          <StatusBar focusMode={focusMode} onFocusMode={() => setFocusMode(value => !value)}
            zoomed={!!zoomedPane} onZoom={splitOrientation && !terminalWorkspaceHost ? () => setZoom(value => !value) : undefined} />
        </div>

        <Overlays />
        <ThemeMenu />
        <BranchMenu />
        <CommitHoverCard />
        <ConfirmDialog />
        <UnsavedDialog />
        <PromptDialog />
        <Toasts />
        <FileDragGhost />
        <TooltipLayer />
      </div>
    </WindowChromeProvider>
  )
}
