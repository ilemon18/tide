import { type ReactNode, useMemo, useRef, useState } from 'react'
import { ContextMenu, type MenuItem } from './ContextMenu'
import { Icon } from './Icon'

export type PickerOption = { id: string; label: string; description?: string; contextItems?: MenuItem[] }

export type PickerProps = {
  label: string
  value: string
  options: PickerOption[]
  onPick: (id: string) => void
  disabled?: boolean
  hideLabel?: boolean
  tip?: string
  /** Optional leading icon alongside the current value and dropdown arrow. */
  icon?: ReactNode
  /** Replace the chip contents with a compact icon trigger. */
  trigger?: ReactNode
  /** Accessible name; also used as the tooltip for an icon-only trigger. */
  buttonLabel?: string
  className?: string
  valueClassName?: string
  minMenuWidth?: number
  maxMenuWidth?: number
}

/** One compact footer chip; the agent, model and complexity menus share it. */
export function Picker({
  label,
  value,
  options,
  onPick,
  disabled,
  hideLabel,
  tip,
  icon,
  trigger,
  buttonLabel,
  className,
  valueClassName,
  minMenuWidth = 190,
  maxMenuWidth = Number.POSITIVE_INFINITY,
}: PickerProps) {
  const buttonRef = useRef<HTMLButtonElement>(null)
  const [menu, setMenu] = useState<{ x: number; y: number; width: number; context?: MenuItem[] } | null>(null)
  const current = useMemo(() => options.find((option) => option.id === value), [options, value])
  // Large branch pickers stay mounted while the graph scrolls. Only an open menu needs actions.
  const items: MenuItem[] = !menu || menu.context ? [] : options.map((option) => ({
    label: option.label,
    description: option.description,
    checked: option.id === value,
    disabled: option.id === value,
    onClick: () => { if (option.id !== value) onPick(option.id) },
    onContextMenu: option.contextItems ? position => setMenu({ ...position, width: 190, context: option.contextItems }) : undefined,
  }))
  const accessibleLabel = buttonLabel ?? (label || current?.label || value)

  return (
    <>
      <button
        ref={buttonRef}
        type="button"
        disabled={disabled}
        data-tip={trigger ? accessibleLabel : tip}
        aria-label={accessibleLabel}
        aria-haspopup="menu"
        aria-expanded={Boolean(menu)}
        onClick={() => {
          if (menu) { setMenu(null); return }
          const rect = buttonRef.current?.getBoundingClientRect()
          if (rect) setMenu({ x: rect.left, y: rect.bottom + 4, width: Math.min(maxMenuWidth, Math.max(minMenuWidth, rect.width)) })
        }}
        className={className ?? (
          trigger
            ? 'flex h-6 w-6 shrink-0 items-center justify-center rounded-[var(--r-control)] text-muted transition-colors duration-fast hover:bg-hover hover:text-fg disabled:cursor-not-allowed disabled:opacity-40'
            : `flex h-6 min-w-0 ${icon ? '' : 'max-w-[190px]'} items-center gap-1 rounded-[var(--r-control)] px-1.5 text-xs text-muted transition-colors duration-fast hover:bg-hover hover:text-fg disabled:cursor-not-allowed disabled:opacity-40`
        )}
      >
        {trigger ?? (
          <>
            {icon ? <span aria-hidden="true" className="flex shrink-0 items-center">{icon}</span> : null}
            {label && !hideLabel ? (
              <span className="shrink-0 text-muted/70">{label}</span>
            ) : null}
            <span className={`min-w-0 truncate ${valueClassName ?? 'text-fg/80'}`}>{current?.label ?? value}</span>
            <Icon name="chevron-down" size={10} className="shrink-0 text-muted/70" />
          </>
        )}
      </button>
      {menu ? (
        <ContextMenu
          x={menu.x}
          y={menu.y}
          items={menu.context ?? items}
          maxHeight={300}
          minWidth={menu.width}
          anchor={buttonRef.current}
          onClose={() => { setMenu(null); buttonRef.current?.focus() }}
        />
      ) : null}
    </>
  )
}

