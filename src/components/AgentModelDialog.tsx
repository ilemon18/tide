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
import {
  dialogFooterBetween,
  dialogGhostButton,
  dialogHeader,
  dialogIconButton,
  dialogPrimaryButton,
  dialogSecondaryButton,
  dialogSurface,
  dialogTitle,
} from './DialogControls'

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
  const [lookupBusy, setLookupBusy] = useState(false)
  const [lookupError, setLookupError] = useState('')
  const idRef = useRef<HTMLInputElement>(null)
  const lookupSeq = useRef(0)
  const contextHintId = useId()
  const outputHintId = useId()

  useEffect(() => {
    idRef.current?.focus()
    return () => { lookupSeq.current += 1 }
  }, [])

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return
      event.preventDefault()
      event.stopPropagation()
      onClose()
    }
    window.addEventListener('keydown', onKey, true)
    return () => window.removeEventListener('keydown', onKey, true)
  }, [onClose])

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
    onSave(next)
    onClose()
  }

  const digits = (value: string) => value.replace(/[^\d]/g, '')

  const changeId = (value: string) => {
    lookupSeq.current += 1
    setLookupBusy(false)
    setLookupError('')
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
      if (found) {
        setWindowText(String(found))
        return
      }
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
    <div className="fixed inset-0 z-[var(--z-dialog)] flex items-center justify-center bg-black/35 p-5"
      onMouseDown={(event) => { if (event.target === event.currentTarget) onClose() }}>
      <div role="dialog" aria-modal="true" aria-label={t('settings.agent.custom.modelDialog')}
        className={`${dialogSurface} flex w-[520px] max-w-full flex-col`}>
        <div className={`${dialogHeader} justify-between`}>
          <span className={dialogTitle}>{t('settings.agent.custom.modelDialog')}</span>
          <button type="button" aria-label={t('tabs.close')} onClick={onClose}
            className={dialogIconButton}>
            <Icon name="close" size={14} />
          </button>
        </div>

        <div className="flex flex-col gap-3 px-4 py-3">
          <label className="flex flex-col gap-1">
            <span className="text-xs text-muted">{t('settings.agent.custom.modelId')}</span>
            <input ref={idRef} value={id} maxLength={PROVIDER_LIMITS.modelIdChars}
              onChange={(event) => changeId(event.target.value)}
              className="rounded-[var(--r-control)] border border-line bg-bg px-2 py-1.5 font-mono text-xs text-fg outline-none focus:border-accent"
            />
          </label>
          <label className="flex flex-col gap-1">
            <span className="text-xs text-muted">{t('settings.agent.custom.modelLabel')}</span>
            <input value={label} maxLength={PROVIDER_LIMITS.nameChars}
              onChange={(event) => setLabel(event.target.value)}
              className="rounded-[var(--r-control)] border border-line bg-bg px-2 py-1.5 text-xs text-fg outline-none focus:border-accent"
            />
          </label>
          <div className="flex flex-col gap-1">
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs text-muted">{t('settings.agent.custom.contextWindow')}</span>
              <button
                type="button"
                onClick={() => void lookupWindow()}
                disabled={!id.trim() || lookupBusy}
                className="flex shrink-0 items-center gap-1 rounded-[var(--r-control)] border border-line-soft px-2 py-0.5 text-2xs text-fg/80 transition-colors duration-fast hover:bg-hover disabled:cursor-not-allowed disabled:opacity-70 disabled:hover:bg-transparent"
              >
                {lookupBusy ? (
                  <>
                    <Icon name="spinner" size={11} className="animate-spin" />
                    {t('settings.agent.custom.lookupWindowBusy')}
                  </>
                ) : (
                  t('settings.agent.custom.lookupWindow')
                )}
              </button>
            </div>
            {/* An explicit name keeps the hint out of the accessible name. */}
            <input value={windowText} inputMode="numeric"
              aria-label={t('settings.agent.custom.contextWindow')}
              aria-describedby={contextHintId}
              onChange={(event) => {
                setWindowText(digits(event.target.value))
                if (lookupError) setLookupError('')
              }}
              placeholder={t('settings.agent.custom.contextWindowPlaceholder')}
              className="rounded-[var(--r-control)] border border-line bg-bg px-2 py-1.5 font-mono text-xs text-fg outline-none focus:border-accent"
            />
            {/* The two CLIs honour this differently, so say which one this row is on. */}
            <span id={contextHintId} className="text-2xs text-muted">
              {t(cli === 'claude'
                ? 'settings.agent.custom.contextWindowHintClaude'
                : 'settings.agent.custom.contextWindowHintCodex')}
            </span>
            {lookupError ? <span role="alert" className="text-2xs text-danger">{lookupError}</span> : null}
          </div>
          {/* Codex has no reply ceiling setting at all, so offering the field would do nothing. */}
          {cli === 'claude' ? (
            <label className="flex flex-col gap-1">
              <span className="text-xs text-muted">{t('settings.agent.custom.maxOutput')}</span>
              <input value={outputText} inputMode="numeric"
                aria-label={t('settings.agent.custom.maxOutput')}
                aria-describedby={outputHintId}
                onChange={(event) => setOutputText(digits(event.target.value))}
                placeholder={t('settings.agent.custom.maxOutputPlaceholder')}
                className="rounded-[var(--r-control)] border border-line bg-bg px-2 py-1.5 font-mono text-xs text-fg outline-none focus:border-accent"
              />
              <span id={outputHintId} className="text-2xs text-muted">{t('settings.agent.custom.maxOutputHint')}</span>
            </label>
          ) : null}
        </div>

        <div className={dialogFooterBetween}>
          <button type="button" onClick={onReset} className={dialogGhostButton}>
            {t('settings.agent.custom.resetForm')}
          </button>
          <div className="ml-auto flex items-center gap-2">
            <button type="button" onClick={onClose} className={dialogSecondaryButton}>
              {t('common.cancel')}
            </button>
            <button type="button" onClick={save} disabled={!id.trim()} className={dialogPrimaryButton}>
              {t('common.save')}
            </button>
          </div>
        </div>
      </div>
    </div>
  )
}
