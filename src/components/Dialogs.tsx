import { useEffect, useRef, useState } from 'react'
import { useUi } from '../store/ui'
import { useT } from '../i18n'
import { Icon } from './Icon'
import {
  dialogDangerButton,
  dialogDangerQuietButton,
  dialogFooter,
  dialogGhostButton,
  dialogPrimaryButton,
  dialogSecondaryButton,
  dialogSurface,
} from './DialogControls'

const FOCUSABLE_SELECTOR =
  'button:not([disabled]), [href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])'

function Backdrop({ children, onClose, className = '' }: { children: React.ReactNode; onClose: () => void; className?: string }) {
  const dialogRef = useRef<HTMLDivElement>(null)
  const onCloseRef = useRef(onClose)
  onCloseRef.current = onClose

  useEffect(() => {
    const previousFocus = document.activeElement instanceof HTMLElement ? document.activeElement : null
    const handler = (e: KeyboardEvent) => {
      if (e.isComposing || e.keyCode === 229) return
      if (e.key === 'Escape') {
        e.preventDefault()
        e.stopPropagation()
        onCloseRef.current()
        return
      }
      if (e.key === 'Tab') {
        const container = dialogRef.current
        if (!container) return
        const focusable = Array.from(container.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR))
        if (focusable.length === 0) return
        const first = focusable[0]!
        const last = focusable[focusable.length - 1]!
        const active = document.activeElement
        if (e.shiftKey) {
          if (active === first || !container.contains(active)) {
            e.preventDefault()
            last.focus()
          }
        } else if (active === last || !container.contains(active)) {
          e.preventDefault()
          first.focus()
        }
      }
    }
    window.addEventListener('keydown', handler, true)
    return () => {
      window.removeEventListener('keydown', handler, true)
      if (previousFocus && previousFocus.isConnected) previousFocus.focus()
    }
  }, [])

  return (
    <div
      className="fixed inset-0 z-[var(--z-dialog)] flex items-center justify-center bg-black/35"
      onMouseDown={onClose}
    >
      <div
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        data-shortcut-dialog
        className={`${dialogSurface} w-[380px] max-w-[calc(100vw-32px)] ${className}`}
        onMouseDown={(e) => e.stopPropagation()}
      >
        {children}
      </div>
    </div>
  )
}

export function ConfirmDialog() {
  const t = useT()
  const req = useUi((s) => s.confirmReq)
  const answer = useUi((s) => s.answerConfirm)
  const confirmRef = useRef<HTMLButtonElement>(null)
  const cancelRef = useRef<HTMLButtonElement>(null)

  useEffect(() => {
    if (req) confirmRef.current?.focus()
  }, [req])

  useEffect(() => {
    if (!req?.confirmOnEnter) return
    const handler = (event: KeyboardEvent) => {
      if (event.key !== 'Enter' || event.repeat || event.isComposing) return
      event.preventDefault()
      answer(event.target !== cancelRef.current)
    }
    window.addEventListener('keydown', handler)
    return () => window.removeEventListener('keydown', handler)
  }, [req, answer])

  if (!req) return null

  return (
    <Backdrop onClose={() => answer(false)} className="flex max-h-[calc(100vh-32px)] flex-col overflow-hidden">
      <div className="min-h-0 max-h-[min(65vh,640px)] overflow-y-auto overscroll-contain px-4 pb-3 pt-4 [overflow-wrap:anywhere]">
        <h2 className="text-md font-semibold text-fg">{req.title}</h2>
        <p className="mt-2 whitespace-pre-wrap text-sm leading-relaxed text-muted">{req.message}</p>
      </div>
      <div className={dialogFooter}>
        <button
          type="button"
          ref={cancelRef}
          onClick={() => answer(false)}
          className={dialogSecondaryButton}
        >
          {t('common.cancel')}
        </button>
        <button
          type="button"
          ref={confirmRef}
          onClick={() => answer(true)}
          className={req.danger ? dialogDangerButton : dialogPrimaryButton}
        >
          {req.confirmText ?? t('dialog.confirm')}
        </button>
      </div>
    </Backdrop>
  )
}

/** Cursor-style unsaved choice: saving is a real action, not just a confirmation. */
export function UnsavedDialog() {
  const t = useT()
  const req = useUi((s) => s.unsavedReq)
  const answer = useUi((s) => s.answerUnsaved)
  const saveRef = useRef<HTMLButtonElement>(null)

  useEffect(() => {
    if (req) saveRef.current?.focus()
  }, [req])

  if (!req) return null

  return (
    <Backdrop onClose={() => answer('cancel')}>
      <div className="px-6 pb-5 pt-6 text-center">
        <div className="mx-auto mb-4 flex h-11 w-11 items-center justify-center rounded-full bg-warning/12 text-warning ring-1 ring-inset ring-warning/15">
          <Icon name="warning" size={22} />
        </div>
        <h2 className="text-[15px] font-semibold text-fg">{req.title}</h2>
        <p className="mx-auto mt-2 max-w-[300px] text-center text-sm leading-5 text-muted">{req.message}</p>
      </div>
      <div className="flex items-center gap-2 border-t border-line-soft bg-panel-alt/35 px-5 py-3.5">
        <button
          type="button"
          onClick={() => answer('cancel')}
          className={`${dialogGhostButton} mr-auto`}
        >
          {t('common.cancel')}
        </button>
        <button
          type="button"
          onClick={() => answer('discard')}
          className={dialogDangerQuietButton}
        >
          {t('dialog.unsaved.dontSave')}
        </button>
        <button
          type="button"
          ref={saveRef}
          onClick={() => answer('save')}
          className={`${dialogPrimaryButton} min-w-[72px] px-4`}
        >
          {t('dialog.unsaved.save')}
        </button>
      </div>
    </Backdrop>
  )
}

export function PromptDialog() {
  const t = useT()
  const req = useUi((s) => s.promptReq)
  const answer = useUi((s) => s.answerPrompt)
  const [value, setValue] = useState('')
  const inputRef = useRef<HTMLInputElement>(null)

  useEffect(() => {
    if (!req) return
    setValue(req.value ?? '')
    const id = requestAnimationFrame(() => {
      inputRef.current?.focus()
      inputRef.current?.select()
    })
    return () => cancelAnimationFrame(id)
  }, [req])

  if (!req) return null

  const submit = () => {
    const trimmed = value.trim()
    if (!trimmed) return
    answer(trimmed)
  }

  return (
    <Backdrop onClose={() => answer(null)}>
      <div className="px-4 pb-3 pt-4">
        <h2 className="text-md font-semibold text-fg">{req.title}</h2>
        {req.message ? <p className="mt-1 text-xs text-muted">{req.message}</p> : null}
        <input
          ref={inputRef}
          value={value}
          onChange={(e) => setValue(e.target.value)}
          placeholder={req.placeholder}
          onKeyDown={(e) => {
            e.stopPropagation()
            if (e.nativeEvent.isComposing || e.keyCode === 229) return
            if (e.key === 'Enter') submit()
            if (e.key === 'Escape') answer(null)
          }}
          spellCheck={false}
          className="mt-3 w-full rounded border border-line bg-bg px-2 py-1.5 text-sm outline-none focus:border-accent"
        />
      </div>
      <div className={dialogFooter}>
        <button
          type="button"
          onClick={() => answer(null)}
          className={dialogSecondaryButton}
        >
          {t('common.cancel')}
        </button>
        <button
          type="button"
          onClick={submit}
          disabled={!value.trim()}
          className={dialogPrimaryButton}
        >
          {req.confirmText ?? t('dialog.confirm')}
        </button>
      </div>
    </Backdrop>
  )
}
