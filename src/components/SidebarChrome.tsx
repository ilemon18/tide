import { forwardRef, useCallback, useEffect, useLayoutEffect, useRef } from 'react'
import { registerCommandHandlers } from '../lib/commandRuntime'
import { useShortcutTip } from '../lib/useShortcut'
import { useT } from '../i18n'
import { Icon } from './Icon'

export const WORKSPACE_SIDEBAR_ID = 'workspace-sidebar'

/** Show or hide the workspace navigation card while keeping a persistent caption-row toggle. */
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
      className={`app-region-no-drag tide-sidebar-toggle flex h-6 w-6 shrink-0 items-center justify-center rounded-[var(--r-control)] text-muted transition-colors duration-fast hover:text-fg ${className ?? ''}`}
    >
      <Icon name="sidebar-left" size={16} />
    </button>
  )
})

/**
 * Keep sidebar focus and the global command attached to one logical control even when its caption-row owner
 * changes between the navigation card and the primary editor row.
 */
export function useSidebarChrome({
  available,
  expanded,
  onChange,
}: {
  available: boolean
  expanded: boolean
  onChange: (expanded: boolean) => void
}) {
  const buttonRef = useRef<HTMLButtonElement>(null)
  const restoreFocus = useRef(false)
  const onChangeRef = useRef(onChange)
  onChangeRef.current = onChange
  const toggle = useCallback(() => {
    const sidebarHasFocus = expanded &&
      Boolean(document.getElementById(WORKSPACE_SIDEBAR_ID)?.contains(document.activeElement))
    if (sidebarHasFocus || document.activeElement === buttonRef.current) {
      restoreFocus.current = true
    }
    onChangeRef.current(!expanded)
  }, [expanded])

  useEffect(() => {
    if (!available) return
    return registerCommandHandlers({ 'view.sidebar': { run: toggle } })
  }, [available, toggle])

  useLayoutEffect(() => {
    if (!restoreFocus.current) return
    restoreFocus.current = false
    buttonRef.current?.focus({ preventScroll: true })
  }, [expanded, available])

  return { buttonRef, toggle }
}
