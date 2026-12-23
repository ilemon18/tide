import { createPortal } from 'react-dom'
import { useUi, type ToastKind } from '../store/ui'
import { Icon, type IconName } from './Icon'
import { useT } from '../i18n'

/** Only the icon carries semantic color; the background and border stay neutral so a stack doesn't grab attention. */
const TONES: Record<ToastKind, { icon: IconName; tone: string }> = {
  info: { icon: 'info', tone: 'text-accent' },
  warning: { icon: 'alert-circle', tone: 'text-warning' },
  success: { icon: 'check-circle', tone: 'text-success' },
  error: { icon: 'alert-circle', tone: 'text-danger' },
}

/** At most 3 at once so the top stack doesn't cover content */
const MAX_VISIBLE = 3

export function Toasts() {
  const t = useT()
  const toasts = useUi((s) => s.toasts)
  const dismiss = useUi((s) => s.dismissToast)
  const pause = useUi((s) => s.pauseToast)
  const resume = useUi((s) => s.resumeToast)

  if (toasts.length === 0) return null

  return createPortal(
    <div className="pointer-events-none fixed inset-x-0 top-[38px] z-[var(--z-toast)] flex flex-col items-center gap-2 px-4">
      {toasts.slice(-MAX_VISIBLE).map((toast) => {
        const { icon, tone } = TONES[toast.kind] ?? TONES.info
        return (
          <div
            key={toast.id}
            role={toast.kind === 'error' ? 'alert' : 'status'}
            onClick={() => dismiss(toast.id)}
            onMouseEnter={() => pause(toast.id)}
            onMouseLeave={() => resume(toast.id)}
            className="pointer-events-auto flex w-[min(380px,100%)] cursor-pointer items-start gap-2 rounded-popup border border-line-soft bg-popup px-3 py-2 text-sm text-fg shadow-popup"
          >
            <Icon
              name={icon}
              size={14}
              strokeWidth={1.8}
              className={`mt-[1px] shrink-0 ${tone}`}
            />
            <div className="min-w-0 flex-1 whitespace-pre-wrap break-words [overflow-wrap:anywhere]">
              {toast.text}
            </div>
            {toast.action && (
              <button type="button" className="shrink-0 rounded-[var(--r-row)] px-1 text-accent hover:bg-hover"
                onFocus={() => pause(toast.id)} onBlur={() => resume(toast.id)}
                onClick={event => {
                  event.stopPropagation()
                  dismiss(toast.id)
                  toast.action?.run()
                }}>
                {toast.action.label}
              </button>
            )}
            <button
              type="button"
              aria-label={t('toast.dismissTip')}
              data-tip={t('toast.dismissTip')}
              onClick={(e) => {
                e.stopPropagation()
                dismiss(toast.id)
              }}
              className="mt-[1px] flex h-4 w-4 shrink-0 items-center justify-center rounded-[3px] text-muted/70 transition-colors duration-fast hover:bg-hover hover:text-fg"
            >
              <Icon name="close" size={12} />
            </button>
          </div>
        )
      })}
    </div>,
    document.body,
  )
}
