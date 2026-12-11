import { useShortcut, useShortcutTip } from '../lib/useShortcut'
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { getCurrentWindow } from '@tauri-apps/api/window'
import { IS_PRIMARY_WINDOW, useWorkspace } from '../store/workspace'
import { useTabs } from '../store/tabs'
import { useSettings } from '../store/settings'
import { useAgent } from '../store/agent'
import { Icon } from './Icon'
import { UpdateBadge } from './UpdateBadge'
import { ProjectMenu } from './ProjectMenu'
import { BreadcrumbMenu } from './BreadcrumbMenu'
import { TitleBreadcrumbs } from './TitleBreadcrumbs'
import { newWindow, revealInExplorer, openProjectDirectory } from '../lib/actions'
import { isMac } from '../lib/paths'
import { useT } from '../i18n'

function hasTauriWindow(): boolean {
  return typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window
}

/** Windows / Linux custom caption buttons: the native decorations are disabled in Rust. */
function WindowControls() {
  const t = useT()
  const [maximized, setMaximized] = useState(false)

  useEffect(() => {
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
      // Windows reports resize continuously while the frame is dragged; one state read per burst is
      // enough and keeps the caption buttons off the IPC path during live resize.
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
    <div className="app-region-no-drag ml-1 flex h-full shrink-0 items-stretch">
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

/**
 * Project badge: first two letters/digits of the name (for CJK, the first two chars),
 * uppercased into a solid accent square with a 2px radius. Clicking reveals the project root;
 * full name in an aria-label.
 */
function ProjectBadge({ name, root, onContextMenu }: { name: string; root: string; onContextMenu: (event: React.MouseEvent) => void }) {
  const t = useT()
  const initials = useMemo(() => {
    // Same rule as avatars: multiple words take one initial each (my-app → MA),
    // a single word takes its first two chars (flash → FL)
    const words = name.split(/[^\p{L}\p{N}]+/u).filter(Boolean)
    const first = Array.from(words[0] ?? '')
    const two = Array.from(words[1] ?? '')
    const raw =
      words.length >= 2 && first[0] && two[0] ? first[0] + two[0] : first.slice(0, 2).join('')
    if (!raw) return '·'
    // The badge is square: two full-width chars (CJK/kana/Hangul) don't fit, keep only the first
    const wide = Array.from(raw).some((ch) => (ch.codePointAt(0) ?? 0) > 0x2e7f)
    return (wide ? Array.from(raw)[0] : raw).toUpperCase()
  }, [name])

  return (
    <button
      type="button"
      onClick={event => { if (event.detail <= 1) void revealInExplorer(root, '', true) }}
      onDoubleClick={() => void openProjectDirectory(root)}
      onContextMenu={onContextMenu}
      aria-label={t('titlebar.projectAria', { name })}
      className="flex h-[22px] w-[22px] shrink-0 items-center justify-center rounded-[2px] bg-accent p-0 text-[10px] font-semibold uppercase leading-none tracking-[0.02em] text-accent-fg"
    >
      {initials}
    </button>
  )
}

/** Keep the trail readable even when the macOS sidebar pushes the badge far to the right. */
export const TITLE_BREADCRUMBS_MIN_WIDTH = 200
export const TITLE_BAR_MIN_CONTENT_WIDTH = TITLE_BREADCRUMBS_MIN_WIDTH + 36
export const TITLE_BAR_SAFETY_MARGIN = 8

/** Custom title bar: traffic-light inset on macOS, caption buttons on Windows/Linux */
export function TitleBar() {
  const t = useT()
  const [menu, setMenu] = useState<{ root: string; rel: string; x: number; y: number } | null>(null)
  const [projectMenu, setProjectMenu] = useState<{ root: string; x: number; y: number } | null>(null)
  const mac = isMac()
  const barRef = useRef<HTMLDivElement>(null)
  const actionsRef = useRef<HTMLDivElement>(null)
  const [projectInset, setProjectInset] = useState(84)
  const sidebarVisible = useSettings(s => s.sidebarVisible)
  const roots = useWorkspace((s) => s.roots)
  const activeRootId = useWorkspace(s => s.activeRootId)
  const activeId = useTabs((s) => s.activeId)
  const tabs = useTabs((s) => s.tabs)
  const agentEnabled = useSettings((s) => s.agentEnabled)
  const agentKeys = useShortcut('agent.ask')
  const agentTip = agentKeys ? t('titlebar.agentTip', { shortcut: agentKeys }) : t('commands.agent.ask')
  const windowTip = useShortcutTip('app.newWindow', 'titlebar.newWindowTip')

  const active = tabs.find((t) => t.id === activeId)
  // Breadcrumbs follow the active tab's project so they can't disagree with activeRoot
  const root = roots.find((r) => r.id === active?.root) ?? roots.find(root => root.id === activeRootId) ?? roots[0]

  useLayoutEffect(() => {
    const bar = barRef.current
    if (!mac || !bar) return
    let observed: HTMLElement | null = null
    const measure = () => {
      const label = document.querySelector<HTMLElement>('[data-explorer-project-label]')
      if (label !== observed) {
        if (observed) observer?.unobserve(observed)
        observed = label
        if (observed) observer?.observe(observed)
      }
      const barRect = bar.getBoundingClientRect()
      const labelRect = label?.getBoundingClientRect()
      const actionsWidth = actionsRef.current?.getBoundingClientRect().width ?? 0
      const scale = bar.offsetWidth ? barRect.width / bar.offsetWidth : barRect.width > 0 ? 1 : 0
      const measured = labelRect?.width && scale > 0 ? (labelRect.left - barRect.left) / scale : 84
      // Breadcrumb readability wins over strict sidebar alignment: never let the badge push the trail
      // below its minimum width plus the action cluster and safety margin.
      const maxInset = Math.max(
        72,
        barRect.width - actionsWidth - TITLE_BAR_MIN_CONTENT_WIDTH - TITLE_BAR_SAFETY_MARGIN,
      )
      const inset = Math.min(Math.max(measured, 72), maxInset)
      setProjectInset(previous => Math.abs(previous - inset) < 0.5 ? previous : inset)
    }
    const observer = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(measure)
    observer?.observe(bar)
    if (actionsRef.current) observer?.observe(actionsRef.current)
    measure()
    window.addEventListener('resize', measure)
    return () => { observer?.disconnect(); window.removeEventListener('resize', measure) }
  }, [mac, sidebarVisible, root?.name])

  const crumbs = useMemo(() => {
    // Welcome/settings tabs have no file path, so only the project badge is shown
    if (
      !active ||
      active.kind === 'welcome' ||
      active.kind === 'settings' ||
      active.kind === 'chat' ||
      !root || !active.rel || active.external
    )
      return []
    const parts = active.rel.split('/')
    return parts.map((part, index) => ({
      label: part,
      rel: parts.slice(0, index + 1).join('/'),
      isDir: index < parts.length - 1,
    }))
  }, [active?.kind, active?.external, active?.rel, active?.root, root?.id, root?.name])

  useEffect(() => setMenu(null), [activeId, root?.id])

  return (
    <div
      ref={barRef}
      data-tauri-drag-region={mac ? 'deep' : ''}
      style={mac ? { paddingLeft: projectInset } : undefined}
      className={`tide-chrome flex h-[35px] shrink-0 select-none items-center gap-2 border-b border-line-soft bg-title-bar ${
        mac ? 'pr-2' : 'pl-2 pr-0'
      }`}
    >
      <div data-tauri-drag-region={mac ? undefined : ''} className="flex min-w-0 flex-1 items-center gap-1.5 overflow-hidden">
        {root ? (
          <ProjectBadge name={root.name} root={root.id} onContextMenu={event => { event.preventDefault(); setMenu(null); setProjectMenu({ root: root.id, x: event.clientX, y: event.clientY }) }} />
        ) : (
          <span data-tauri-drag-region={mac ? undefined : ''} className="truncate text-sm font-medium text-fg/90">
            Tide
          </span>
        )}
        {root ? (
          <div className="min-w-[200px] flex-1 overflow-hidden">
            <TitleBreadcrumbs
              crumbs={crumbs}
              root={root.id}
              menu={menu}
              onOpenMenu={next => {
                setProjectMenu(null)
                setMenu(next)
              }}
              onReveal={revealInExplorer}
            />
          </div>
        ) : null}
      </div>

      <div ref={actionsRef} data-titlebar-actions data-tauri-drag-region={mac ? 'false' : undefined} className={`app-region-no-drag flex shrink-0 items-center gap-1 ${mac ? '' : 'pr-1'}`}>
        <UpdateBadge primary={IS_PRIMARY_WINDOW} />
        {agentEnabled ? (
          <button
            type="button"
            data-tip={agentTip}
            aria-label={agentTip}
            onClick={() => useAgent.getState().newChat()}
            className="flex h-6 w-6 items-center justify-center rounded-[var(--r-control)] text-muted transition-colors duration-fast hover:bg-hover hover:text-fg"
          >
            <Icon name="agent" size={15} />
          </button>
        ) : null}
        <button
          type="button"
          data-tip={t('titlebar.welcomeTip')}
          aria-label={t('titlebar.welcomeTip')}
          onClick={() => { useTabs.getState().openWelcome() }}
          className="flex h-6 w-6 items-center justify-center rounded-[var(--r-control)] text-muted transition-colors duration-fast hover:bg-hover hover:text-fg"
        >
          <Icon name="home" size={15} />
        </button>
        <button
          type="button"
          data-tip={windowTip}
          aria-label={windowTip}
          onClick={() => void newWindow()}
          className="flex h-6 w-6 items-center justify-center rounded-[var(--r-control)] text-muted transition-colors duration-fast hover:bg-hover hover:text-fg"
        >
          <Icon name="window" size={15} />
        </button>
      </div>
      {!mac && hasTauriWindow() ? <WindowControls /> : null}
      {projectMenu ? <ProjectMenu {...projectMenu} onClose={() => setProjectMenu(null)} /> : null}
      {menu ? <BreadcrumbMenu key={`${menu.root}:${menu.rel}`} {...menu} onClose={() => setMenu(null)} /> : null}
    </div>
  )
}
