import { useEffect, useRef, useState } from 'react'
import type { GitRefVisibility } from '../lib/ipc'
import { Icon } from './Icon'

/** A single click toggles all/none; a double click selects the local-only middle state. */
export function RefVisibilityCheckbox({
  value,
  label,
  onChange,
}: {
  value: GitRefVisibility
  label: string
  onChange: (value: GitRefVisibility) => void
}) {
  const [preview, setPreview] = useState<GitRefVisibility | null>(null)
  const timer = useRef<number | null>(null)
  const initial = useRef(value)
  useEffect(() => {
    setPreview(null)
    if (timer.current !== null) window.clearTimeout(timer.current)
    timer.current = null
    return () => { if (timer.current !== null) window.clearTimeout(timer.current) }
  }, [value])
  const shown = preview ?? value
  return (
    <button
      type="button"
      role="checkbox"
      aria-label={label}
      aria-checked={shown === 'local' ? 'mixed' : shown === 'all'}
      data-tip={label}
      className="flex h-7 shrink-0 items-center gap-1.5 whitespace-nowrap text-xs text-muted hover:text-fg"
      onClick={event => {
        if (event.detail > 1) return
        initial.current = value
        const next: GitRefVisibility = value === 'all' ? 'none' : 'all'
        if (event.detail === 0) {
          onChange(next)
          return
        }
        setPreview(next)
        if (timer.current !== null) window.clearTimeout(timer.current)
        timer.current = window.setTimeout(() => {
          timer.current = null
          setPreview(null)
          onChange(next)
        }, 500)
      }}
      onDoubleClick={() => {
        if (timer.current !== null) window.clearTimeout(timer.current)
        timer.current = null
        const next: GitRefVisibility = initial.current === 'local' ? 'none' : 'local'
        setPreview(null)
        onChange(next)
      }}
    >
      <span className={`flex h-4 w-4 items-center justify-center rounded-inline border ${shown === 'none' ? 'border-line bg-bg' : 'border-accent bg-accent text-accent-fg'}`}>
        {shown === 'local' ? <Icon name="minus" size={12} strokeWidth={3} /> : shown === 'all' ? <Icon name="check" size={12} strokeWidth={3} /> : null}
      </span>
      {label}
    </button>
  )
}
