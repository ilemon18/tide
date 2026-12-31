import type { ReactNode } from 'react'
import { Icon } from './Icon'
import { IconButton } from './Button'

export function DialogHeader({
  title,
  titleId,
  leading,
  icon,
  actions,
  onClose,
  closeLabel,
  closeDisabled,
  closeRef,
}: {
  title: ReactNode
  titleId?: string
  /** Interactive navigation belongs outside the decorative icon. */
  leading?: ReactNode
  icon?: ReactNode
  actions?: ReactNode
  onClose?: () => void
  closeLabel?: string
  closeDisabled?: boolean
  closeRef?: React.Ref<HTMLButtonElement>
}) {
  return (
    <div className="overlay-dialog-header">
      {leading}
      {icon ? <span className="shrink-0" aria-hidden="true">{icon}</span> : null}
      <h2 id={titleId} className="overlay-dialog-title" data-tip={typeof title === 'string' ? title : undefined}>{title}</h2>
      {actions ? <div className="overlay-dialog-header-actions">{actions}</div> : null}
      {onClose ? (
        <IconButton
          ref={closeRef}
          label={closeLabel ?? 'Close'}
          size="sm"
          data-dialog-close=""
          disabled={closeDisabled}
          onClick={onClose}
        >
          <Icon name="close" />
        </IconButton>
      ) : null}
    </div>
  )
}

export function DialogBody({
  children,
  className = '',
  padded = true,
}: {
  children: ReactNode
  className?: string
  padded?: boolean
}) {
  return (
    <div
      className={`overlay-dialog-body ${className}`.trim()}
      data-padded={padded ? 'true' : 'false'}
    >
      {children}
    </div>
  )
}

export function DialogFooter({
  children,
  leading,
  className = '',
}: {
  children?: ReactNode
  leading?: ReactNode
  className?: string
}) {
  return (
    <div className={`overlay-dialog-footer ${className}`.trim()}>
      {leading ? <div className="overlay-dialog-leading">{leading}</div> : null}
      <div className="overlay-dialog-actions">{children}</div>
    </div>
  )
}
