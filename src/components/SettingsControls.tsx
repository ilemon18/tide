import { buttonClassName, IconButton } from './Button'
import { useT } from '../i18n'
import { Icon } from './Icon'
import type { ReactNode } from 'react'

export const settingsInput = 'ui-field h-8 w-full'
export const settingsPicker = 'ui-field ui-picker flex h-8 min-w-0 items-center justify-between gap-2 enabled:hover:bg-hover'
export function SettingReset({ label, reset }: { label: string; reset?: () => void }) {
  const t = useT()
  const name = t('settings.resetOne', { label })
  return reset ? <IconButton size="xs" label={name} onClick={reset} className="text-accent">
    <Icon name="rotate-ccw" size={12} />
  </IconButton> : null
}

export function Row({ label, hint, compactLabel, children, reset, leading }: {
  label: ReactNode
  hint?: string
  leading?: boolean
  compactLabel?: boolean
  reset?: () => void
  children: ReactNode
}) {
  return (
    <div data-setting={typeof label === 'string' ? label : undefined} className="settings-row flex flex-wrap justify-between gap-x-5 gap-y-2 border-b border-line/60 px-4 py-3 last:border-b-0">
      {leading && <div className="flex shrink-0 items-start pt-px">{children}</div>}
      <div className={`min-w-0 [overflow-wrap:anywhere] ${leading ? 'flex-1' : compactLabel ? 'flex-none' : ''}`}>
        <div className="flex min-h-5 items-center gap-1 text-sm text-fg">
          {label}
          {reset && typeof label === 'string' && <SettingReset label={label} reset={reset} />}
        </div>
        {hint ? <div className="mt-0.5 text-xs leading-relaxed text-muted">{hint}</div> : null}
      </div>
      {!leading && <div className={`flex min-w-0 max-w-full flex-wrap items-center gap-1.5 ${compactLabel ? 'flex-1' : ''}`}>{children}</div>}
    </div>
  )
}

/** A settings group: title + an outlined card (cards keep a page from stretching into one long row) */
export function Card({ title, children, reset }: { title?: string; children: ReactNode; reset?: () => void }) {
  return (
    <section data-setting={title} className="mb-5">
      {title ? (
        <div className="mb-1.5 flex items-center gap-1 px-1">
          <h3 className="text-xs font-semibold text-fg/90 [overflow-wrap:anywhere]">{title}</h3>
          {reset && <SettingReset label={title} reset={reset} />}
        </div>
      ) : null}
      <div className="settings-card overflow-hidden rounded-[var(--r-popup)] border border-line-soft bg-panel">
        {children}
      </div>
    </section>
  )
}

export function Toggle({
  value,
  onChange,
  disabled,
  ariaLabel,
  role,
}: {
  value: boolean
  onChange: (v: boolean) => void
  disabled?: boolean
  ariaLabel?: string
  role?: 'switch'
}) {
  return (
    <button
      onClick={() => onChange(!value)}
      disabled={disabled}
      type="button"
      role={role}
      aria-label={ariaLabel}
      className={`cursor-pointer relative h-[18px] w-[32px] shrink-0 rounded-full transition-colors disabled:cursor-not-allowed disabled:opacity-40 ${
        value ? 'bg-accent' : 'bg-muted/60'
      }`}
      aria-pressed={role ? undefined : value}
      aria-checked={role ? value : undefined}
    >
      <span
        className={`absolute left-[2px] top-[2px] h-[14px] w-[14px] rounded-full bg-white transition-transform motion-reduce:transition-none ${
          value ? 'translate-x-[14px]' : ''
        }`}
      />
    </button>
  )
}


export const settingsButton = buttonClassName('outline', 'sm')

export function SettingsChoices<T extends string>({ value, options, onChange, disabled, label, className }: {
  value: T; options: { value: T; label: string }[]; onChange: (value: T) => void; disabled?: boolean; label: string; className?: string
}) {
  return <div role="group" aria-label={label} className={`flex gap-1 ${className ?? 'max-w-[300px] flex-wrap justify-end'}`}>
    {options.map(option => <button type="button" key={option.value} aria-pressed={value === option.value} disabled={disabled}
      className={`cursor-pointer rounded-[var(--r-control)] px-2 py-[3px] text-xs disabled:cursor-not-allowed disabled:opacity-40 ${value === option.value ? 'bg-accent/20 text-accent' : 'text-muted enabled:hover:bg-hover hover:text-fg'}`}
      onClick={() => onChange(option.value)}>{option.label}</button>)}
  </div>
}
