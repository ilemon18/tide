import { useT } from '../i18n'
import { Icon } from './Icon'
import type { ReactNode } from 'react'

export const settingsInput = 'h-8 w-full rounded-[var(--r-control)] border border-line bg-bg px-2 text-sm text-fg outline-none focus:border-accent disabled:cursor-not-allowed disabled:opacity-40'
export const settingsTextarea = 'min-h-[140px] w-full resize-y rounded-[var(--r-control)] border border-line bg-bg px-2 py-2 text-sm text-fg outline-none focus:border-accent disabled:cursor-not-allowed disabled:opacity-40'
export const settingsPicker = 'flex h-8 min-w-0 items-center justify-between gap-2 rounded-[var(--r-control)] border border-line bg-bg px-2 text-sm text-fg outline-none enabled:hover:bg-hover focus-visible:border-accent disabled:cursor-not-allowed disabled:opacity-40'
export function SettingReset({ label, reset }: { label: string; reset?: () => void }) {
  const t = useT()
  const name = t('settings.resetOne', { label })
  return reset ? <button type="button" aria-label={name} data-tip={name} onClick={reset}
    className="inline-flex h-5 w-5 shrink-0 items-center justify-center rounded-[var(--r-row)] align-middle text-accent hover:bg-accent/10">
    <Icon name="rotate-ccw" size={12} />
  </button> : null
}

export function Row({ label, hint, compactLabel, children, reset }: {
  label: ReactNode
  hint?: string
  compactLabel?: boolean
  reset?: () => void
  children: ReactNode
}) {
  return (
    <div data-setting={typeof label === 'string' ? label : undefined} className="settings-row flex flex-wrap justify-between gap-x-5 gap-y-2 border-b border-line/60 px-4 py-3 last:border-b-0">
      <div className={`min-w-0 [overflow-wrap:anywhere] ${compactLabel ? 'flex-none' : ''}`}>
        <div className="flex min-h-5 items-center gap-1 text-sm text-fg">
          {label}
          {reset && typeof label === 'string' && <SettingReset label={label} reset={reset} />}
        </div>
        {hint ? <div className="mt-0.5 text-xs leading-relaxed text-muted">{hint}</div> : null}
      </div>
      <div className={`flex min-w-0 max-w-full flex-wrap items-center gap-1.5 ${compactLabel ? 'flex-1' : ''}`}>{children}</div>
    </div>
  )
}

/** A settings group: title + an outlined card (cards keep a page from stretching into one long row) */
export function Card({ title, children, reset }: { title?: string; children: ReactNode; reset?: () => void }) {
  return (
    <section data-setting={title} className="mb-5">
      {title ? (
        <div className="mb-1.5 flex items-center gap-1 px-1">
          <h3 className="text-xs font-semibold text-fg/90">{title}</h3>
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
      className={`cursor-pointer relative h-[18px] w-[32px] rounded-full transition-colors disabled:cursor-not-allowed disabled:opacity-40 ${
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


export const settingsButton = 'flex h-7 items-center justify-center rounded-[var(--r-control)] border border-line px-3 text-sm leading-none enabled:hover:bg-hover disabled:cursor-not-allowed disabled:opacity-40'

export function SettingsChoices<T extends string>({ value, options, onChange, disabled, label, className }: {
  value: T; options: { value: T; label: string }[]; onChange: (value: T) => void; disabled?: boolean; label: string; className?: string
}) {
  return <div role="group" aria-label={label} className={`flex gap-1 ${className ?? 'max-w-[300px] flex-wrap justify-end'}`}>
    {options.map(option => <button type="button" key={option.value} aria-pressed={value === option.value} disabled={disabled}
      className={`cursor-pointer rounded-[var(--r-control)] px-2 py-[3px] text-xs disabled:cursor-not-allowed disabled:opacity-40 ${value === option.value ? 'bg-accent/20 text-accent' : 'text-muted enabled:hover:bg-hover hover:text-fg'}`}
      onClick={() => onChange(option.value)}>{option.label}</button>)}
  </div>
}
