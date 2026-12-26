import { useEffect, useState } from 'react'
import { writeClipboardText } from '../lib/clipboard'
import { createPortal } from 'react-dom'
import { useUi, type ToastKind } from '../store/ui'
import { Icon } from './Icon'
import { StatusIcon, type StatusTone } from './StatusIcon'
import { useT } from '../i18n'

/** The status glyph carries the color; the background and border stay neutral so a stack doesn't grab attention. */
const TONES: Record<ToastKind, StatusTone> = {
  info: 'info',
  warning: 'warning',
  success: 'success',
  error: 'error',
}

const MAX_VISIBLE = 3

function CopyNotice({ text }: { text: string }) {
  const t = useT()
  const [ok, setOk] = useState<boolean>()
  useEffect(() => {
    if (ok === undefined) return
    const timer = setTimeout(() => setOk(undefined), 1800)
    return () => clearTimeout(timer)
  }, [ok])
  const label = ok === undefined ? t('agent.copy.text') : ok ? t('agent.copied') : t('copy.clipboardUnavailable')
  return (
    <button type="button" className="toolbar-icon" aria-label={label} data-tip={label}
      onClick={async () => setOk(await writeClipboardText(text))}>
      <Icon name={ok === undefined ? 'copy' : ok ? 'check' : 'warning'} size={13} />
    </button>
  )
}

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
        const selectable = toast.kind === 'error' || toast.kind === 'warning'
        const tone = TONES[toast.kind] ?? TONES.info
        return (
          <div
            key={toast.id}
            role={toast.kind === 'error' ? 'alert' : 'status'}
            onClick={selectable ? undefined : () => dismiss(toast.id)}
            data-selectable={selectable}
            onMouseEnter={() => pause(toast.id)}
            onMouseLeave={event => {
              if (!event.currentTarget.contains(document.activeElement)) resume(toast.id)
            }}
            onFocus={() => pause(toast.id)}
            onBlur={event => {
              if (!event.currentTarget.contains(event.relatedTarget) && !event.currentTarget.matches(':hover')) resume(toast.id)
            }}
            className="pointer-events-auto flex w-[min(380px,100%)] cursor-pointer data-[selectable=true]:cursor-default items-start gap-2 rounded-popup border border-line-soft bg-popup px-3 py-2 text-sm text-fg shadow-popup"
          >
            <StatusIcon tone={tone} size={16} className="mt-[1px]" />
            <div className="flex min-w-0 flex-1 flex-col items-end gap-1">
              <div className="toast-body max-h-[18dvh] w-full overflow-y-auto overscroll-contain whitespace-pre-wrap break-words [overflow-wrap:anywhere]">
                {toast.text}
              </div>
              {toast.action && (
                <button type="button" className="h-6 shrink-0 rounded-[var(--r-row)] px-2 text-accent transition-colors duration-fast hover:bg-hover"
                  onClick={event => {
                    event.stopPropagation()
                    dismiss(toast.id)
                    toast.action?.run()
                  }}>
                  {toast.action.label}
                </button>
              )}
            </div>
            {selectable && <CopyNotice text={toast.text} />}
            <button
              type="button"
              aria-label={t('toast.dismissTip')}
              data-tip={t('toast.dismissTip')}
              onClick={(e) => {
                e.stopPropagation()
                dismiss(toast.id)
              }}
              className="-mr-1 -mt-0.5 flex h-6 w-6 shrink-0 items-center justify-center rounded-[var(--r-row)] text-muted/70 transition-colors duration-fast hover:bg-hover hover:text-fg"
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
