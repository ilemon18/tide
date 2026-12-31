import { Input } from './Fields'
import { useEffect, useId, useRef, useState } from 'react'
import { useT } from '../i18n'
import {
  PROVIDER_LIMITS,
  normalizeContextWindow,
  normalizeMaxOutputTokens,
  type CustomModel,
  type CustomProviderCli,
} from '../lib/customProviders'
import { api, errorText } from '../lib/ipc'
import { Icon } from './Icon'
import { Button } from './Button'
import { DialogBody, DialogFooter, DialogHeader } from './DialogParts'
import { ModalOverlay } from './overlay/Overlay'

/**
 * Per-model limits, edited in a dialog rather than a row of inputs.
 *
 * The row could only fit an id and a label; a context window and a reply ceiling are long numbers
 * that need a label each to be legible, and the two CLIs honour them differently. A dialog is also
 * where the explanation of that difference belongs — next to the field, not in a tooltip nobody reads.
 */
export function AgentModelDialog({
  providerId,
  cli,
  model,
  onSave,
  onClose,
  onReset,
}: {
  providerId: string
  cli: CustomProviderCli
  model: CustomModel
  onSave: (next: CustomModel) => void
  onClose: () => void
  onReset: () => void
}) {
  const t = useT()
  // Raw text, because a stored value only accepts a complete number: binding the inputs to it would
  // erase "1" and "1000" while the user is still typing.
  const [id, setId] = useState(model.id)
  const [label, setLabel] = useState(model.label ?? '')
  const [windowText, setWindowText] = useState(model.contextWindow ? String(model.contextWindow) : '')
  const [outputText, setOutputText] = useState(model.maxOutputTokens ? String(model.maxOutputTokens) : '')
  const [effortText, setEffortText] = useState(model.efforts === undefined ? '' : model.efforts.length ? model.efforts.join(', ') : '-')
  const [lookupBusy, setLookupBusy] = useState(false)
  const [lookupError, setLookupError] = useState('')
  const idRef = useRef<HTMLInputElement>(null)
  const titleId = useId()
  const lookupSeq = useRef(0)
  const contextHintId = useId()
  const outputHintId = useId()

  useEffect(() => () => { lookupSeq.current += 1 }, [])

  const save = () => {
    const next: CustomModel = { ...model, id: id.trim().slice(0, PROVIDER_LIMITS.modelIdChars) }
    // Assign rather than spread `undefined`: the stored shape is normalized by key presence.
    if (label.trim()) next.label = label.trim().slice(0, PROVIDER_LIMITS.nameChars)
    else delete next.label
    const contextWindow = normalizeContextWindow(windowText)
    const maxOutputTokens = normalizeMaxOutputTokens(outputText)
    if (contextWindow) next.contextWindow = contextWindow
    else delete next.contextWindow
    if (maxOutputTokens) next.maxOutputTokens = maxOutputTokens
    else delete next.maxOutputTokens
    if (!effortText.trim()) next.efforts = undefined
    else next.efforts = effortText.trim() === '-' ? [] : [...new Set(effortText.split(',').map((level) => level.trim()).filter(Boolean))]
    onSave(next)
    onClose()
  }

  const digits = (value: string) => value.replace(/[^\d]/g, '')

  const changeId = (value: string) => {
    lookupSeq.current += 1
    setLookupBusy(false)
    setLookupError('')
    if (value.trim() !== id.trim()) setEffortText('')
    setId(value)
  }

  const lookupWindow = async () => {
    const modelId = id.trim()
    if (!modelId) return
    const ticket = ++lookupSeq.current
    setLookupBusy(true)
    setLookupError('')
    try {
      const result = await api.agentModelWindow(providerId, modelId)
      if (lookupSeq.current !== ticket) return
      const found = result.contextWindow === null
        ? undefined
        : normalizeContextWindow(result.contextWindow)
      if (found) setWindowText(String(found))
      if (result.efforts !== undefined) {
        setEffortText(result.efforts.length ? result.efforts.join(', ') : '-')
      }
      if (found || result.efforts !== undefined) return
      const detail = result.detail.trim()
      setLookupError(detail
        ? t('settings.agent.custom.lookupWindowFailed', { detail })
        : t('settings.agent.custom.lookupWindowMissing'))
    } catch (error) {
      if (lookupSeq.current !== ticket) return
      setLookupError(errorText(error))
    } finally {
      if (lookupSeq.current === ticket) setLookupBusy(false)
    }
  }

  return (
    <ModalOverlay size="form" labelledBy={titleId} initialFocusRef={idRef} dismissOnBackdrop onClose={onClose}>
      <DialogHeader title={t('settings.agent.custom.modelDialog')} titleId={titleId} onClose={onClose} closeLabel={t('tabs.close')} />
      <DialogBody className="flex flex-col gap-3">
        <label className="flex flex-col gap-1">
          <span className="text-xs text-muted">{t('settings.agent.custom.modelId')}</span>
          <Input ref={idRef} value={id} maxLength={PROVIDER_LIMITS.modelIdChars}
            onChange={(event) => changeId(event.target.value)}
            className="px-2.5 font-mono"
          />
        </label>
        <label className="flex flex-col gap-1">
          <span className="text-xs text-muted">{t('settings.agent.custom.modelLabel')}</span>
          <Input value={label} maxLength={PROVIDER_LIMITS.nameChars}
            onChange={(event) => setLabel(event.target.value)}
            className="px-2.5"
          />
        </label>
        <div className="flex flex-col gap-1">
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs text-muted">{t('settings.agent.custom.contextWindow')}</span>
            <Button
              variant="quiet"
              size="sm"
              onClick={() => void lookupWindow()}
              disabled={!id.trim()}
              loading={lookupBusy}
            >
              {t(lookupBusy ? 'settings.agent.custom.lookupWindowBusy' : 'settings.agent.custom.lookupWindow')}
            </Button>
          </div>
          <Input value={windowText} inputMode="numeric"
            aria-label={t('settings.agent.custom.contextWindow')}
            aria-describedby={contextHintId}
            onChange={(event) => {
              setWindowText(digits(event.target.value))
              if (lookupError) setLookupError('')
            }}
            placeholder={t('settings.agent.custom.contextWindowPlaceholder')}
            className="px-2.5 font-mono"
          />
          <span id={contextHintId} className="text-2xs text-muted">
            {t(cli === 'claude'
              ? 'settings.agent.custom.contextWindowHintClaude'
              : 'settings.agent.custom.contextWindowHintCodex')}
          </span>
          {lookupError ? <span role="alert" className="text-2xs text-danger">{lookupError}</span> : null}
        </div>
        <label className="flex flex-col gap-1">
          <span className="text-xs text-muted">{t('settings.agent.custom.editEfforts')}</span>
          <Input value={effortText} onChange={(event) => {
            lookupSeq.current += 1
            setLookupBusy(false)
            setEffortText(event.target.value)
          }} className="px-2.5 font-mono" />
          <span className="text-2xs text-muted">{t('settings.agent.custom.effortsHint')}</span>
        </label>
        {cli === 'claude' ? (
          <label className="flex flex-col gap-1">
            <span className="text-xs text-muted">{t('settings.agent.custom.maxOutput')}</span>
            <Input value={outputText} inputMode="numeric"
              aria-label={t('settings.agent.custom.maxOutput')}
              aria-describedby={outputHintId}
              onChange={(event) => setOutputText(digits(event.target.value))}
              placeholder={t('settings.agent.custom.maxOutputPlaceholder')}
              className="px-2.5 font-mono"
            />
            <span id={outputHintId} className="text-2xs text-muted">{t('settings.agent.custom.maxOutputHint')}</span>
          </label>
        ) : null}
      </DialogBody>
      <DialogFooter leading={<Button variant="quiet" onClick={() => { setEffortText(''); onReset() }}>{t('settings.agent.custom.resetForm')}</Button>}>
        <Button variant="secondary" onClick={onClose}>{t('common.cancel')}</Button>
        <Button variant="primary" onClick={save} disabled={!id.trim()}>{t('common.save')}</Button>
      </DialogFooter>
    </ModalOverlay>
  )
}
