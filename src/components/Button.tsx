import { forwardRef, type ButtonHTMLAttributes, type ReactNode } from 'react'
import { Icon } from './Icon'

export type ButtonVariant = 'primary' | 'secondary' | 'quiet' | 'danger' | 'dangerQuiet'
export type ButtonSize = 'sm' | 'md'

const base =
  'inline-flex shrink-0 items-center justify-center gap-1.5 whitespace-nowrap rounded-[var(--r-control)] leading-none transition-colors duration-fast focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent disabled:cursor-not-allowed disabled:opacity-40'

const sizes: Record<ButtonSize, string> = {
  sm: 'h-7 px-2.5 text-xs',
  md: 'h-8 px-3.5 text-sm',
}

const variants: Record<ButtonVariant, string> = {
  primary: 'bg-accent font-semibold text-accent-fg enabled:hover:brightness-105 enabled:active:brightness-95',
  secondary: 'bg-panel-alt text-fg enabled:hover:bg-hover-strong enabled:active:bg-active',
  quiet: 'bg-transparent text-muted enabled:hover:bg-hover enabled:hover:text-fg enabled:active:bg-active',
  danger: 'bg-danger font-semibold text-accent-fg enabled:hover:brightness-105 enabled:active:brightness-95',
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
      disabled={disabled || loading}
      aria-busy={loading || undefined}
      className={buttonClassName(variant, size, className)}
    >
      {loading ? (
        <span className="relative inline-flex items-center justify-center gap-1.5">
          <span className="inline-flex items-center gap-1.5 opacity-0">{icon}{children}</span>
          <span className="absolute inset-0 flex items-center justify-center" aria-hidden="true">
            <Icon name="spinner" size={size === 'sm' ? 12 : 14} className="animate-spin" />
          </span>
        </span>
      ) : <>{icon}{children}</>}
    </button>
  )
})

export const IconButton = forwardRef<HTMLButtonElement, ButtonHTMLAttributes<HTMLButtonElement> & {
  label: string
  size?: 'sm' | 'md'
}>(
  function IconButton({ label, size = 'md', className = '', children, type = 'button', ...props }, ref) {
    const dimensions = size === 'sm' ? 'h-7 w-7' : 'h-8 w-8'
    return (
      <button
        {...props}
        ref={ref}
        type={type}
        aria-label={label}
        title={label}
        className={`inline-flex ${dimensions} shrink-0 items-center justify-center rounded-[var(--r-control)] text-muted transition-colors duration-fast enabled:hover:bg-hover enabled:hover:text-fg focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent disabled:cursor-not-allowed disabled:opacity-40 ${className}`}
      >
        {children}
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
