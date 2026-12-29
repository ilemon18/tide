import {
  createContext,
  useContext,
  useEffect,
  useState,
  type ComponentPropsWithoutRef,
  type ReactNode,
} from 'react'
import { getCurrentWindow } from '@tauri-apps/api/window'
import { isMac } from '../lib/paths'
import { hasTauriWindow } from '../lib/windowDrag'
import { useT } from '../i18n'
import { Icon } from './Icon'

export type WindowChromeOwner = 'nav' | 'primary' | 'secondary' | 'terminal' | 'history'

/** Resolve the single visible caption-row owner at each window edge. */
export function resolveWindowChromeOwners({
  windows,
  showNavigation,
  sidebarVisible,
  terminalHost,
  historyOpen,
  splitOrientation,
}: {
  windows: boolean
  showNavigation: boolean
  sidebarVisible: boolean
  terminalHost: boolean
  historyOpen: boolean
  splitOrientation: 'row' | 'column' | null
}): { leadingOwner: WindowChromeOwner; trailingOwner: WindowChromeOwner } {
  const leadingOwner: WindowChromeOwner = !windows && showNavigation && sidebarVisible
    ? 'nav'
    : terminalHost
      ? 'terminal'
      : 'primary'
  const trailingOwner: WindowChromeOwner = historyOpen
    ? 'history'
    : terminalHost
      ? 'terminal'
      : splitOrientation === 'row'
        ? 'secondary'
        : 'primary'
  return { leadingOwner, trailingOwner }
}

type WindowChromeSlots = {
  leadingOwner: WindowChromeOwner | null
  trailingOwner: WindowChromeOwner | null
  leading?: ReactNode
  trailing?: ReactNode
}

const EMPTY_WINDOW_CHROME: WindowChromeSlots = {
  leadingOwner: null,
  trailingOwner: null,
}

const WindowChromeContext = createContext<WindowChromeSlots>(EMPTY_WINDOW_CHROME)

/** Supply the single visible leading and trailing window-chrome slots for the current shell layout. */
export function WindowChromeProvider({
  slots,
  children,
}: {
  slots: WindowChromeSlots
  children: ReactNode
}) {
  return <WindowChromeContext.Provider value={slots}>{children}</WindowChromeContext.Provider>
}

/**
 * The shared 40px caption row. Leading/trailing window chrome stays in normal layout flow, so native controls,
 * custom caption buttons and editor actions can never occupy the same space.
 */
export function WindowCaptionRow({
  owner,
  contentClassName,
  className,
  children,
  ...props
}: ComponentPropsWithoutRef<'div'> & {
  owner: WindowChromeOwner
  /** Class for the flexible content region between leading and trailing window chrome. */
  contentClassName?: string
}) {
  const slots = useContext(WindowChromeContext)
  const leading = slots.leadingOwner === owner ? slots.leading : null
  const trailing = slots.trailingOwner === owner ? slots.trailing : null
  return (
    <div
      {...props}
      data-window-caption-row=""
      className={`tide-window-caption-row ${className ?? ''}`}
    >
      {slots.leadingOwner === owner ? (
        <div className="tide-caption-leading">
          {owner === 'nav' && isMac() && (
            <WindowDragArea className="tide-project-rail mr-auto w-[var(--shell-rail-width)] flex-none self-stretch bg-activity-bar" />
          )}
          {leading}
        </div>
      ) : null}
      <div className={`tide-caption-row-content ${contentClassName ?? ''}`}>{children}</div>
      {trailing ? <div className="tide-caption-trailing">{trailing}</div> : null}
    </div>
  )
}

/** A flexible, non-interactive part of a caption row that starts a native window drag. */
export function WindowDragArea({ className }: { className?: string }) {
  const mac = isMac()
  return (
    <div
      aria-hidden="true"
      data-window-drag-area
      data-tauri-drag-region={mac ? 'deep' : ''}
      className={`tide-window-drag-area ${className ?? ''}`}
    />
  )
}

/** Windows/Linux draw their own caption buttons because the native title bar is disabled. */
export function usesCustomWindowControls(): boolean {
  return !isMac() && hasTauriWindow()
}

/** Windows/Linux caption buttons, kept in the trailing slot of the active top-right caption row. */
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
        className="tide-caption-control text-muted transition-colors duration-fast hover:bg-hover hover:text-fg"
      >
        <Icon name="window-minimize" size={12} strokeWidth={1.2} />
      </button>
      <button
        type="button"
        data-tip={maximized ? t('titlebar.restoreTip') : t('titlebar.maximizeTip')}
        aria-label={maximized ? t('titlebar.restoreTip') : t('titlebar.maximizeTip')}
        onClick={() => control('toggle-maximize')}
        className="tide-caption-control text-muted transition-colors duration-fast hover:bg-hover hover:text-fg"
      >
        <Icon name={maximized ? 'window-restore' : 'window-maximize'} size={12} strokeWidth={1.2} />
      </button>
      <button
        type="button"
        data-tip={t('titlebar.closeTip')}
        aria-label={t('titlebar.closeTip')}
        onClick={() => control('close')}
        className="tide-caption-control tide-caption-close text-muted transition-colors duration-fast hover:bg-danger/15 hover:text-danger"
      >
        <Icon name="close" size={13} strokeWidth={1.2} />
      </button>
    </div>
  )
}
