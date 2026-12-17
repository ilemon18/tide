import { forwardRef, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { getCurrentWindow } from '@tauri-apps/api/window'
import { openProjectDirectory, revealInExplorer } from '../lib/actions'
import { registerCommandHandlers } from '../lib/commandRuntime'
import { useShortcutTip } from '../lib/useShortcut'
import { isMac } from '../lib/paths'
import { hasTauriWindow } from '../lib/windowDrag'
import { useT } from '../i18n'
import { Icon } from './Icon'
import { ProjectMenu } from './ProjectMenu'

export const WORKSPACE_SIDEBAR_ID = 'workspace-sidebar'

/** Show or hide the workspace sidebar without removing the activity rail or its window-drag clearance. */
export const SidebarToggle = forwardRef<HTMLButtonElement, {
  expanded: boolean
  controlsId?: string
  onToggle: () => void
  className?: string
}>(function SidebarToggle(
  { expanded, controlsId = WORKSPACE_SIDEBAR_ID, onToggle, className },
  ref,
) {
  const t = useT()
  const key = expanded ? 'sidebar.collapse' : 'sidebar.expand'
  const label = t(key)
  const tip = useShortcutTip('view.sidebar', key)
  return (
    <button
      ref={ref}
      type="button"
      data-tip={tip}
      data-tip-side="bottom"
      aria-label={label}
      aria-expanded={expanded}
      aria-controls={controlsId}
      onClick={onToggle}
      className={`app-region-no-drag tide-sidebar-toggle flex h-6 w-6 shrink-0 items-center justify-center rounded-[var(--r-control)] transition-colors duration-fast ${
        expanded ? 'bg-row-selected text-fg' : 'text-muted hover:bg-hover hover:text-fg'
      } ${className ?? ''}`}
    >
      <Icon name="sidebar-left" size={16} />
    </button>
  )
})

/** Navigation chrome, activity rail, sidebar slot and its resize boundary in one layout contract. */
export function WorkspaceNavigation({
  sidebarVisible,
  sidebarWidth,
  onToggleSidebar,
  projectHeader,
  activityBar,
  sidebar,
  splitter,
}: {
  sidebarVisible: boolean
  sidebarWidth: number
  onToggleSidebar: () => void
  projectHeader: ReactNode
  activityBar: ReactNode
  sidebar: ReactNode
  splitter?: ReactNode
}) {
  const mac = isMac()
  const toggleRef = useRef<HTMLButtonElement>(null)
  const toggle = () => {
    // Native WebKit does not focus buttons on pointer clicks. Move focus before hiding a focused sidebar.
    if (sidebarVisible) toggleRef.current?.focus({ preventScroll: true })
    onToggleSidebar()
  }
  useEffect(() => registerCommandHandlers({
    'view.sidebar': { run: () => {
      if (sidebarVisible && document.getElementById(WORKSPACE_SIDEBAR_ID)?.contains(document.activeElement)) {
        toggleRef.current?.focus({ preventScroll: true })
      }
      onToggleSidebar()
    } },
  }), [sidebarVisible, onToggleSidebar])
  const sidebarToggle = (
    <SidebarToggle ref={toggleRef} expanded={sidebarVisible} onToggle={toggle} />
  )

  return (
    <>
      <div
        data-shell-nav
        data-sidebar-collapsed={sidebarVisible ? 'false' : 'true'}
        style={sidebarVisible ? undefined : { width: 'var(--shell-collapsed-nav-width)' }}
        className="tide-block tide-nav-block flex min-h-0 shrink-0 flex-col overflow-hidden bg-navigation"
      >
        <div className="tide-nav-heading relative shrink-0">
          <WindowDragStrip />
          {mac ? sidebarToggle : null}
          {!mac || sidebarVisible ? (
            <div
              className={`tide-project-bar flex h-[36px] shrink-0 items-center px-2.5 ${
                !mac && !sidebarVisible ? 'justify-center' : 'gap-1'
              }`}
            >
              {!mac ? sidebarToggle : null}
              {sidebarVisible ? projectHeader : null}
            </div>
          ) : null}
        </div>

        <div className="flex min-h-0 min-w-0 flex-1">
          {activityBar}
          <aside
            id={WORKSPACE_SIDEBAR_ID}
            hidden={!sidebarVisible}
            aria-hidden={sidebarVisible ? undefined : true}
            className={`tide-sidebar min-h-0 shrink-0 flex-col overflow-hidden bg-navigation ${
              sidebarVisible ? 'flex' : 'hidden'
            }`}
            style={{ width: sidebarWidth }}
          >
            {sidebar}
          </aside>
        </div>
      </div>

      {sidebarVisible ? (
        splitter
      ) : (
        <div data-shell-gap aria-hidden="true" className="w-[var(--shell-gap)] shrink-0" />
      )}
    </>
  )
}

/** Windows/Linux draw their own caption buttons because the native title bar is disabled. */
export function usesCustomWindowControls(): boolean {
  return !isMac() && hasTauriWindow()
}

/** A small non-interactive band at the top of a card, so window dragging stays inside the block layout. */
export function WindowDragStrip({ className }: { className?: string }) {
  const mac = isMac()
  return (
    <div
      aria-hidden="true"
      data-window-drag-strip
      data-tauri-drag-region={mac ? 'deep' : ''}
      className={`tide-window-drag-strip ${className ?? ''}`}
    />
  )
}

/** Windows/Linux caption buttons, overlaid inside whichever top card currently reaches the right edge. */
export function WindowCaptionControls() {
  const t = useT()
  const [maximized, setMaximized] = useState(false)

  useEffect(() => {
    if (!usesCustomWindowControls()) return
    let disposed = false
    let unlisten: (() => void) | undefined
    let syncTimer: ReturnType<typeof setTimeout> | null = null
    try {
      const win = getCurrentWindow()
      const sync = () => {
        void win
          .isMaximized()
          .then((value) => {
            if (!disposed) setMaximized(value)
          })
          .catch(() => {})
      }
      const scheduleSync = () => {
        if (syncTimer !== null) return
        syncTimer = setTimeout(() => {
          syncTimer = null
          sync()
        }, 120)
      }
      sync()
      void win
        .onResized(scheduleSync)
        .then((stop) => {
          if (disposed) stop()
          else unlisten = stop
        })
        .catch(() => {})
    } catch {
      /* Plain browser preview: there is no native window to control */
    }
    return () => {
      disposed = true
      if (syncTimer !== null) clearTimeout(syncTimer)
      unlisten?.()
    }
  }, [])

  if (!usesCustomWindowControls()) return null

  const control = (action: 'minimize' | 'toggle-maximize' | 'close') => {
    try {
      const win = getCurrentWindow()
      const request =
        action === 'minimize'
          ? win.minimize()
          : action === 'toggle-maximize'
            ? win.toggleMaximize()
            : win.close()
      void request.catch(() => {})
    } catch {
      /* Plain browser preview */
    }
  }

  return (
    <div className="tide-caption-controls app-region-no-drag flex shrink-0 items-stretch">
      <button
        type="button"
        data-tip={t('titlebar.minimizeTip')}
        aria-label={t('titlebar.minimizeTip')}
        onClick={() => control('minimize')}
        className="flex w-[44px] items-center justify-center text-muted transition-colors duration-fast hover:bg-hover hover:text-fg"
      >
        <Icon name="window-minimize" size={12} strokeWidth={1.2} />
      </button>
      <button
        type="button"
        data-tip={maximized ? t('titlebar.restoreTip') : t('titlebar.maximizeTip')}
        aria-label={maximized ? t('titlebar.restoreTip') : t('titlebar.maximizeTip')}
        onClick={() => control('toggle-maximize')}
        className="flex w-[44px] items-center justify-center text-muted transition-colors duration-fast hover:bg-hover hover:text-fg"
      >
        <Icon name={maximized ? 'window-restore' : 'window-maximize'} size={12} strokeWidth={1.2} />
      </button>
      <button
        type="button"
        data-tip={t('titlebar.closeTip')}
        aria-label={t('titlebar.closeTip')}
        onClick={() => control('close')}
        className="flex w-[44px] items-center justify-center text-muted transition-colors duration-fast hover:bg-danger/15 hover:text-danger"
      >
        <Icon name="close" size={13} strokeWidth={1.2} />
      </button>
    </div>
  )
}

/** Project identity and its menu, sized for the navigation header or collapsed rail. */
export function ProjectChrome({
  root,
  className,
}: {
  root: { id: string; name: string }
  className?: string
}) {
  const t = useT()
  const [projectMenu, setProjectMenu] = useState<{ root: string; x: number; y: number } | null>(null)
  const initials = useMemo(() => {
    const words = root.name.split(/[^\p{L}\p{N}]+/u).filter(Boolean)
    const first = Array.from(words[0] ?? '')
    const two = Array.from(words[1] ?? '')
    const raw =
      words.length >= 2 && first[0] && two[0] ? first[0] + two[0] : first.slice(0, 2).join('')
    if (!raw) return '·'
    const wide = Array.from(raw).some((ch) => (ch.codePointAt(0) ?? 0) > 0x2e7f)
    return (wide ? Array.from(raw)[0] : raw).toUpperCase()
  }, [root.name])

  return (
    <>
      <button
        type="button"
        onClick={(event) => {
          event.stopPropagation()
          if (event.detail <= 1) void revealInExplorer(root.id, '', true)
        }}
        onDoubleClick={(event) => {
          event.stopPropagation()
          void openProjectDirectory(root.id)
        }}
        onContextMenu={(event) => {
          event.preventDefault()
          event.stopPropagation()
          setProjectMenu({ root: root.id, x: event.clientX, y: event.clientY })
        }}
        aria-label={t('titlebar.projectAria', { name: root.name })}
        className={`flex h-6 w-6 shrink-0 items-center justify-center rounded-[7px] bg-accent p-0 text-[10px] font-semibold uppercase leading-none tracking-[0.02em] text-accent-fg ${className ?? ''}`}
      >
        {initials}
      </button>
      {projectMenu ? <ProjectMenu {...projectMenu} onClose={() => setProjectMenu(null)} /> : null}
    </>
  )
}
