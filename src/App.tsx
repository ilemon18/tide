import { useViewer } from './dev/viewerState'
import { useWorkspaceLayout } from './lib/workspaceLayout'
import { rememberFile } from './lib/quickOpenSearch'
import { doubleShift } from './lib/doubleShift'
import { dispatchShortcut, openEverywhere } from './lib/shortcutDispatch'
import { registerCommandHandlers } from './lib/commandRuntime'
import { type ComponentProps, type ReactNode, Suspense, lazy, useEffect, useLayoutEffect, useState } from 'react'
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
import { TerminalDock } from './components/TerminalDock'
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
import { useWorkspace } from './store/workspace'
import { useUi } from './store/ui'
import { useTerminal } from './store/terminal'
import { useSearch } from './store/search'
import { useAgent } from './store/agent'
import { openSettings } from './lib/actions'
import { api } from './lib/ipc'
import { activityBarVisibility } from './lib/activityBar'
import { useMemoryProfile } from './lib/useMemoryProfile'
import { useAppStartup, type WelcomeSession } from './lib/useAppStartup'
import { useWindowEvents } from './lib/useWindowEvents'
import { useWorkspaceLifecycle } from './lib/useWorkspaceLifecycle'
import { useT } from './i18n'
import { isMac, isWindows } from './lib/paths'
import { hasTauriWindow } from './lib/windowDrag'

const ViewerDialog = lazy(() => import('./dev/Viewer'))
function FileViewer() {
  const viewer = useViewer(s => s.current)
  return viewer ? <Suspense fallback={null}><ViewerDialog viewer={viewer} /></Suspense> : null
}

const GitPanel = lazy(() => import('./components/GitPanel').then(({ GitPanel }) => ({ default: GitPanel })))
const StructurePanel = lazy(() => import('./components/StructurePanel').then(({ StructurePanel }) => ({ default: StructurePanel })))
const AgentHistoryPage = lazy(() => import('./components/AgentHistoryPage').then(({ AgentHistoryPage }) => ({ default: AgentHistoryPage })))

const clamp = (v: number, min: number, max: number) => Math.min(max, Math.max(min, v))

// Keep width subscriptions local so dragging a gutter doesn't rebuild the window.
function ResizableNavigation(props: Omit<ComponentProps<typeof WorkspaceNavigation>, 'sidebarWidth' | 'splitter'>) {
  const t = useT()
  const sidebarWidth = useSettings(s => s.sidebarWidth)
  const patchSettings = useSettings(s => s.patch)
  return (
    <WorkspaceNavigation {...props} sidebarWidth={sidebarWidth}
      splitter={
        <Splitter
          direction="v"
          tone="block"
          resize={{ label: t('layout.resize', { panel: t('app.project') }), value: sidebarWidth, min: 180, max: 560,
            reset: () => patchSettings({ sidebarWidth: DEFAULT_SETTINGS.sidebarWidth }) }}
          onDrag={(dx) => {
            const current = useSettings.getState().sidebarWidth
            const width = clamp(Math.min(current, Math.max(180, window.innerWidth * 0.36)) + dx, 180, 560)
            if (width !== current) patchSettings({ sidebarWidth: width })
          }}
          onCommit={() => useSettings.getState().flush()}
        />
      }
    />
  )
}

function WorkspaceHistory({ open, children }: { open: boolean; children: ReactNode }) {
  const t = useT()
  const root = useWorkspace(s => s.activeRootId)
  // Project layout restoration and persistence stay mounted even with history closed.
  const [historyWidth, setHistoryWidth] = useWorkspaceLayout(root)
  if (!open) return null
  return (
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
        {children}
      </div>
    </>
  )
}

// A tab change updates recents and closes Find without invalidating the entire shell.
function ActiveTabEffects({ setSearchOpen }: { setSearchOpen: (open: boolean) => void }) {
  const activeId = useTabs(s => s.activeId)
  useEffect(() => {
    setSearchOpen(false)
    if (!activeId) return
    const tab = useTabs.getState().tabs.find(item => item.id === activeId)
    if (tab && !tab.external && (tab.kind === 'file' || tab.kind === 'image')) rememberFile(tab.root, tab.rel)
  }, [activeId, setSearchOpen])
  return null
}

export function App({ welcomeSession }: { welcomeSession?: WelcomeSession }) {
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
  const notificationsEnabled = useSettings(s => s.notificationCenterEnabled)
  useLayoutEffect(() => {
    useUi.getState().setNotificationsEnabled(notificationsEnabled)
  }, [notificationsEnabled])
  const [zoom, setZoom] = useState(false)
  const panelVisibleSetting = useSettings((s) => s.panelVisible)
  const sidebarVisible = useSettings((s) => s.sidebarVisible)
  const agentEnabled = useSettings((s) => s.agentEnabled)
  const historyEnabled = useSettings(s => s.agentHistoryEnabled)
  const activityBarWelcomeVisible = useSettings((s) => s.activityBarWelcomeVisible)
  const gitEnabled = useSettings(s => s.gitEnabled !== false)
  const activityBarGitVisible = useSettings(s => s.activityBarGitVisible) && gitEnabled
  const activityBarStructureVisible = useSettings((s) => s.activityBarStructureVisible)
  const historyOpen = useUi(s => s.historyOpen) && historyEnabled
  useEffect(() => {
    if (!historyEnabled) {
      useAgent.getState().clearHistory()
      useUi.getState().closeHistory()
    }
  }, [historyEnabled])
  const patchSettings = useSettings((s) => s.patch)
  const hasTabs = useTabs((s) => s.tabs.length > 0)
  const splitOrientation = useTabs((s) => s.splitOrientation)
  const zoomedPane = useTabs(s => zoom && s.splitOrientation ? s.activeGroupId : null)
  useLayoutEffect(() => { if (!splitOrientation) setZoom(false) }, [splitOrientation])
  const terminalVisible = useTerminal((s) => s.visible)
  const panelVisible = panelVisibleSetting && terminalVisible
  const terminalCount = useTerminal((s) => s.tabs.length)
  const activityView = useUi(s => !gitEnabled && s.activityView === 'git' ? 'explorer' : s.activityView)
  const setActivityView = useUi((s) => s.setActivityView)
  const [searchOpen, setSearchOpen] = useState(false)
  const terminalMaximized = useTerminal(state => state.maximized)
  useEffect(() => {
    if (!panelVisible) useTerminal.getState().setMaximized(false)
  }, [panelVisible])
  // Repeated ⌘F returns focus to the open find bar.
  const [searchFocus, setSearchFocus] = useState(0)
  /** Same for the sidebar's search view (⌘⇧F / activity-bar search entry): land in the query box, not just on the list */
  const [panelSearchFocus, setPanelSearchFocus] = useState(0)

  const hydrated = useAppStartup(welcomeSession)
  useWindowEvents()
  useWorkspaceLifecycle(hydrated, agentEnabled)

  useEffect(() => registerCommandHandlers({
    'view.search': { run: () => {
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
    const stopDoubleShift = doubleShift(openEverywhere)
    return () => {
      stopDoubleShift()
      window.removeEventListener('keydown', handler, true)
    }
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
  const mac = isMac()
  const windows = !mac && isWindows()
  const chrome = resolveWindowChromeOwners({
    windows,
    showNavigation,
    sidebarVisible,
    terminalHost: terminalWorkspaceHost,
    historyOpen,
    splitOrientation: zoomedPane ? null : splitOrientation,
  })
  const leadingOwner = chrome.leadingOwner === 'primary' && zoomedPane ? zoomedPane : chrome.leadingOwner
  const trailingOwner = chrome.trailingOwner === 'primary' && zoomedPane ? zoomedPane : chrome.trailingOwner
  const sidebarChrome = useSidebarChrome({
    available: showNavigation,
    expanded: sidebarVisible,
    onChange: (visible) => {
      patchSettings({ sidebarVisible: visible })
    },
  })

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
    leading: showNavigation ? (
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
        data-platform={mac ? 'mac' : windows ? 'windows' : 'other'}
        data-sidebar-collapsed={sidebarVisible ? 'false' : 'true'}
        className="tide-shell flex h-full w-full flex-col overflow-hidden text-fg"
      >
        <ActiveTabEffects setSearchOpen={setSearchOpen} />
        <FileIconSprite />
        {gitEnabled && <GitBackground />}<GitMenuController /><GitErrorDialog /><GitActionTriggerHost />

        <div className="flex min-h-0 min-w-0 flex-1 p-[var(--shell-inset)]">
          {showNavigation ? (
            <ResizableNavigation
              windows={windows}
              sidebarVisible={sidebarVisible}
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
            />
          ) : null}

          <div className="relative flex min-h-0 min-w-0 flex-1 flex-col">
            <div className={terminalMaximized && panelVisible ? 'hidden' : 'flex min-h-0 flex-1 flex-col'}>
              <ErrorBoundary label={t('app.editor')}>
                <EditorArea zoomedPane={zoomedPane}
                  searchOpen={searchOpen}
                  searchFocus={searchFocus}
                  onCloseSearch={() => setSearchOpen(false)}
                />
              </ErrorBoundary>
            </div>
            {terminalCount > 0 && (
              <TerminalDock panelVisible={panelVisible} terminalMaximized={terminalMaximized} />
            )}
          </div>

          <WorkspaceHistory open={historyOpen}>
            <ErrorBoundary label={t('agent.history.title')}>
              <Suspense fallback={<PanelLoading />}>
                <AgentHistoryPage />
              </Suspense>
            </ErrorBoundary>
          </WorkspaceHistory>
        </div>

        <div data-shell-status className="shrink-0 border-t border-line-soft bg-status-bar">
          <StatusBar
            zoomed={!!zoomedPane} onZoom={splitOrientation && !terminalWorkspaceHost ? () => setZoom(value => !value) : undefined} />
        </div>

        <Overlays />
        <FileViewer />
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
