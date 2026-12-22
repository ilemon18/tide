import { useEffect, useId, useRef, useState } from 'react'
import { useUi } from '../store/ui'
import { useT } from '../i18n'
import { Icon } from './Icon'
import { Button } from './Button'
import { DialogBody, DialogFooter, DialogHeader } from './DialogParts'
import { AlertOverlay, ModalOverlay } from './overlay/Overlay'

export function ConfirmDialog() {
  const t = useT()
  const req = useUi((s) => s.confirmReq)
  const answer = useUi((s) => s.answerConfirm)
  const confirmRef = useRef<HTMLButtonElement>(null)
  const cancelRef = useRef<HTMLButtonElement>(null)
  const titleId = useId()
  const messageId = useId()

  useEffect(() => {
    if (!req || !req.confirmOnEnter || req.danger) return
    const handler = (event: KeyboardEvent) => {
      if (event.key !== 'Enter' || event.repeat || event.isComposing) return
      event.preventDefault()
      answer(event.target !== cancelRef.current)
    }
    window.addEventListener('keydown', handler)
    return () => window.removeEventListener('keydown', handler)
  }, [req, answer])

  return (
    <AlertOverlay
      open={Boolean(req)}
      size="confirm"
      labelledBy={titleId}
      describedBy={req?.message ? messageId : undefined}
      initialFocusRef={req?.danger ? cancelRef : confirmRef}
      dismissOnBackdrop
      onClose={() => answer(false)}
    >
      {req ? (
        <>
          <DialogHeader title={req.title} titleId={titleId} />
          <DialogBody className="[overflow-wrap:anywhere]">
            <p id={messageId} className="whitespace-pre-wrap text-sm leading-relaxed text-muted">{req.message}</p>
          </DialogBody>
          <DialogFooter>
            <Button ref={cancelRef} variant="secondary" data-dialog-cancel="" onClick={() => answer(false)}>
              {t('common.cancel')}
            </Button>
            <Button
              ref={confirmRef}
              variant={req.danger ? 'danger' : 'primary'}
              onClick={() => answer(true)}
            >
              {req.confirmText ?? t('dialog.confirm')}
            </Button>
          </DialogFooter>
        </>
      ) : null}
    </AlertOverlay>
  )
}

/** Cursor-style unsaved choice: saving is a real action, not just a confirmation. */
export function UnsavedDialog() {
  const t = useT()
  const req = useUi((s) => s.unsavedReq)
  const answer = useUi((s) => s.answerUnsaved)
  const saveRef = useRef<HTMLButtonElement>(null)
  const titleId = useId()
  const messageId = useId()

  return (
    <AlertOverlay
      open={Boolean(req)}
      size="confirm"
      labelledBy={titleId}
      describedBy={req?.message ? messageId : undefined}
      initialFocusRef={saveRef}
      dismissOnBackdrop
      onClose={() => answer('cancel')}
    >
      {req ? (
        <>
          <DialogHeader
            title={req.title}
            titleId={titleId}
            icon={<Icon name="warning" size={18} className="text-warning" />}
          />
          <DialogBody>
            <p id={messageId} className="text-sm leading-relaxed text-muted">{req.message}</p>
          </DialogBody>
          <DialogFooter
            leading={
              <Button variant="quiet" onClick={() => answer('cancel')}>
                {t('common.cancel')}
              </Button>
            }
          >
            <Button variant="dangerQuiet" onClick={() => answer('discard')}>
              {t('dialog.unsaved.dontSave')}
            </Button>
            <Button ref={saveRef} variant="primary" onClick={() => answer('save')}>
              {t('dialog.unsaved.save')}
            </Button>
          </DialogFooter>
        </>
      ) : null}
    </AlertOverlay>
  )
}

export function PromptDialog() {
  const t = useT()
  const req = useUi((s) => s.promptReq)
  const answer = useUi((s) => s.answerPrompt)
  const [value, setValue] = useState('')
  const inputRef = useRef<HTMLInputElement>(null)
  const titleId = useId()
  const messageId = useId()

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
    <ModalOverlay
      size="form"
      labelledBy={titleId}
      describedBy={req.message ? messageId : undefined}
      initialFocusRef={inputRef}
      dismissOnBackdrop
      onClose={() => answer(null)}
    >
      <DialogHeader
        title={req.title}
        titleId={titleId}
        closeLabel={t('common.close')}
        onClose={() => answer(null)}
      />
      <DialogBody>
        {req.message ? <p id={messageId} className="text-sm leading-relaxed text-muted">{req.message}</p> : null}
        <input
          ref={inputRef}
          value={value}
          onChange={(event) => setValue(event.target.value)}
          placeholder={req.placeholder}
          onKeyDown={(event) => {
            if (event.nativeEvent.isComposing || event.keyCode === 229) return
            if (event.key === 'Enter') {
              event.preventDefault()
              submit()
            }
          }}
          spellCheck={false}
          className="overlay-input mt-3"
        />
      </DialogBody>
      <DialogFooter>
        <Button variant="secondary" onClick={() => answer(null)}>
          {t('common.cancel')}
        </Button>
        <Button variant="primary" disabled={!value.trim()} onClick={submit}>
          {req.confirmText ?? t('dialog.confirm')}
        </Button>
      </DialogFooter>
    </ModalOverlay>
  )
}
