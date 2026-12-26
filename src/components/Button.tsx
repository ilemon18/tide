import { forwardRef, type ButtonHTMLAttributes, type ReactNode } from 'react'
import { Icon } from './Icon'

export type ButtonVariant = 'primary' | 'secondary' | 'outline' | 'quiet' | 'danger' | 'dangerQuiet'
export type ButtonSize = 'xs' | 'compact' | 'sm' | 'md'

const base =
  'inline-flex shrink-0 items-center justify-center gap-1.5 whitespace-nowrap rounded-[var(--r-control)] leading-none transition-colors duration-fast focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent disabled:cursor-not-allowed disabled:opacity-40'

const sizes: Record<ButtonSize, string> = {
  xs: 'h-5 px-1.5 text-2xs',
  compact: 'h-6 px-2 text-xs',
  sm: 'h-7 px-2.5 text-xs',
  md: 'h-8 px-3.5 text-sm',
}

const variants: Record<ButtonVariant, string> = {
  primary: 'ui-filled bg-accent font-semibold text-accent-fg enabled:hover:brightness-105 enabled:active:brightness-95',
  secondary: 'ui-filled bg-panel-alt text-fg enabled:hover:bg-hover-strong enabled:active:bg-active',
  outline: 'border border-line bg-transparent text-fg enabled:hover:bg-hover enabled:active:bg-active',
  quiet: 'bg-transparent text-muted enabled:hover:bg-hover enabled:hover:text-fg enabled:active:bg-active',
  danger: 'ui-filled bg-danger font-semibold text-accent-fg enabled:hover:brightness-105 enabled:active:brightness-95',
  dangerQuiet: 'bg-transparent text-danger enabled:hover:bg-danger/10 enabled:active:bg-danger/15',
}

export function buttonClassName(variant: ButtonVariant = 'secondary', size: ButtonSize = 'md', className = ''): string {
  return `${base} ${sizes[size]} ${variants[variant]} ${className}`.trim()
}

export type ButtonProps = ButtonHTMLAttributes<HTMLButtonElement> & {
  variant?: ButtonVariant
  size?: ButtonSize
  loading?: boolean
  icon?: ReactNode
}

export const Button = forwardRef<HTMLButtonElement, ButtonProps>(function Button(
  { variant = 'secondary', size = 'md', loading = false, icon, children, className = '', disabled, type = 'button', ...props },
  ref,
) {
  return (
    <button
      {...props}
      ref={ref}
      type={type}
      data-ui="button"
      data-variant={variant}
      data-size={size}
      disabled={disabled || loading}
      aria-busy={loading || undefined}
      className={buttonClassName(variant, size, className)}
    >
      {loading ? (
        <span className="relative inline-flex items-center justify-center gap-1.5">
          <span className="inline-flex items-center gap-1.5 opacity-0">{icon}{children}</span>
          <span className="absolute inset-0 flex items-center justify-center" aria-hidden="true">
            <Icon name="spinner" size={size === 'md' ? 14 : 12} className="animate-spin" />
          </span>
        </span>
      ) : <>{icon}{children}</>}
    </button>
  )
})

export const IconButton = forwardRef<HTMLButtonElement, ButtonHTMLAttributes<HTMLButtonElement> & {
  label: string
  size?: ButtonSize
  danger?: boolean
  loading?: boolean
  'data-tip'?: string
}>(
  function IconButton(
    { label, danger, loading, disabled, title, 'data-tip': tip, size = 'md', className = '', children, type = 'button', ...props },
    ref,
  ) {
    return (
      <button
        {...props}
        ref={ref}
        type={type}
        aria-label={label}
        data-tip={tip ?? title ?? label}
        data-ui="icon-button"
        data-size={size}
        data-danger={danger ? '' : undefined}
        disabled={disabled || loading}
        aria-busy={loading || undefined}
        className={`ui-icon-button ${className}`}
      >
        {loading ? <Icon name="spinner" size={size === 'xs' ? 12 : 14} className="motion-safe:animate-spin" /> : children}
      </button>
    )
  },
)

/** Class aliases for dense rows where composing the full Button element would obscure the inline layout. */
export const buttonPrimaryClass = buttonClassName('primary')
export const buttonSecondaryClass = buttonClassName('secondary')
export const buttonQuietClass = buttonClassName('quiet')
export const buttonDangerClass = buttonClassName('danger')
export const buttonDangerQuietClass = buttonClassName('dangerQuiet')
