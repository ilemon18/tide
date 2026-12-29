import { Picker } from './Picker'
import { SearchField } from './Fields'
import { useEffect, useId, useRef, useState } from 'react'
import { useSettings } from '../store/settings'
import { useUi } from '../store/ui'
import { useT, type MessageKey } from '../i18n'
import { COMMANDS, commandDefinition, defaultBindings, type ShortcutScope } from '../lib/commandRegistry'
import { isMac } from '../lib/paths'
import { Button, buttonClassName } from './Button'
import { DialogBody, DialogFooter, DialogHeader } from './DialogParts'
import { ModalOverlay } from './overlay/Overlay'
import {
  assignShortcuts, captureShortcutRecording, formatBinding, formatModifiers, isReservedShortcut,
  resolveShortcuts, shortcutConflicts, shortcutFromEvent, shortcutModifiers, startShortcutRecording,
} from '../lib/shortcuts'

const SCOPE_KEYS: Record<ShortcutScope, MessageKey> = {
  app: 'shortcuts.scope.app', editor: 'shortcuts.scope.editor', tree: 'shortcuts.scope.tree',
  terminal: 'shortcuts.scope.terminal', context: 'shortcuts.scope.context',
}

type Recording = { id: string; original: string | null; candidate: string | null; modifiers: string[]; invalid: boolean }
const buttonClass = buttonClassName('outline', 'compact')
const bindingOptions = { spaced: true } as const

export function ShortcutSettings() {
  const t = useT()
  const mac = isMac()
  const preset = useSettings(state => state.shortcutPreset) ?? 'vscode'
  const presets = [
    { id: 'vscode', label: t('shortcuts.vscode') },
    { id: 'idea', label: t('shortcuts.idea') },
  ] as const
  const overrides = useSettings(state => state.shortcutOverrides) ?? {}
  const [query, setQuery] = useState('')
  const [recording, setRecording] = useState<Recording | null>(null)
  const recordingInput = useRef<HTMLInputElement>(null)
  const recordingDialog = useRef<HTMLDivElement>(null)
  const recordingTrigger = useRef<HTMLButtonElement | null>(null)
  const titleId = useId()
  const hintId = useId()
  const resolved = resolveShortcuts(overrides, mac, preset)

  // A different window can switch keymaps while a binding is being recorded.
  useEffect(() => { setRecording(null) }, [preset])

  useEffect(() => {
    if (!recording) return
    const trigger = recordingTrigger.current
    const row = trigger?.closest('[data-command-id]')
    const bindingIndex = trigger?.getAttribute('data-binding-index')
    recordingInput.current?.focus()
    const stop = startShortcutRecording(event => {
      if (event.key === 'Escape') { setRecording(null); return }
      if (event.repeat) return
      if (['Meta', 'Control', 'Alt', 'Shift', 'AltGraph'].includes(event.key)) {
        // Show Command / Shift / Option / Control immediately, even before a final key arrives.
        setRecording(previous => previous && { ...previous, modifiers: shortcutModifiers(event, mac) })
        return
      }
      const key = shortcutFromEvent(event, mac)
      const invalid = !key || isReservedShortcut(key, mac) || event.isComposing || event.keyCode === 229
      setRecording(previous => previous && { ...previous, candidate: invalid ? null : key, modifiers: [], invalid })
    }, event => event.key === 'Escape' || (document.activeElement === recordingInput.current &&
      !(event.key === 'Tab' && !event.metaKey && !event.ctrlKey && !event.altKey)))
    // Also work when this surface is mounted by itself. App dispatch calls the same recorder first.
    const capture = (event: KeyboardEvent) => { captureShortcutRecording(event) }
    window.addEventListener('keydown', capture, true)
    const keepFocus = (event: FocusEvent) => {
      if (event.target instanceof Node && !recordingDialog.current?.contains(event.target)) recordingInput.current?.focus()
    }
    document.addEventListener('focusin', keepFocus)
    return () => {
      stop()
      window.removeEventListener('keydown', capture, true)
      document.removeEventListener('focusin', keepFocus)
      const replacement = bindingIndex !== null && bindingIndex !== undefined
        ? row?.querySelector<HTMLButtonElement>(`button[data-binding-index="${bindingIndex}"]`) : null
      const target = trigger?.isConnected ? trigger : replacement ?? row?.querySelector<HTMLButtonElement>('button[data-add-binding]')
      if (target?.isConnected) target.focus()
    }
  }, [Boolean(recording), mac])

  const beginRecording = (id: string, index: number | null, trigger: HTMLButtonElement) => {
    recordingTrigger.current = trigger
    setRecording({ id, original: index === null ? null : resolved[id][index], candidate: null, modifiers: [], invalid: false })
  }

  const replace = (id: string, keys: readonly string[], reset = false) => {
    const current = useSettings.getState().shortcutOverrides ?? {}
    const conflicts = shortcutConflicts(id, keys, current, mac, preset)
    const next = assignShortcuts(id, keys, current, mac, preset)
    if (reset) delete next[id]
    useSettings.getState().patch({ shortcutOverrides: next })
    if (conflicts.length) useUi.getState().toast(t('shortcuts.replaced', {
      commands: conflicts.map(other => t(commandDefinition(other)!.titleKey)).join(', '),
    }))
  }
  const save = () => {
    if (!recording?.candidate) return
    const current = resolveShortcuts(useSettings.getState().shortcutOverrides, mac, preset)[recording.id] ?? []
    const next = [...current]
    const index = recording.original ? current.indexOf(recording.original) : -1
    if (index < 0) next.push(recording.candidate)
    else next[index] = recording.candidate
    replace(recording.id, next)
    setRecording(null)
  }
  const switchPreset = async (id: string) => {
    const target = presets.find(option => option.id === id)
    if (!target || target.id === preset) return
    const before = useSettings.getState()
    if (Object.keys(before.shortcutOverrides ?? {}).length) {
      const confirmed = await useUi.getState().confirm({
        title: t('shortcuts.switchTitle', { name: target.label }),
        message: t('shortcuts.switchMessage'),
        confirmText: t('shortcuts.switchConfirm'),
        danger: true,
      })
      const latest = useSettings.getState()
      if (!confirmed || latest.shortcutPreset !== before.shortcutPreset ||
        latest.shortcutOverrides !== before.shortcutOverrides) return
    }
    setRecording(null)
    useSettings.getState().patch({ shortcutPreset: target.id, shortcutOverrides: {} })
  }
  const resetAll = async () => {
    if (Object.keys(useSettings.getState().shortcutOverrides ?? {}).length === 0) return
    const confirmed = await useUi.getState().confirm({
      title: t('shortcuts.resetAllTitle'),
      message: t('shortcuts.resetAllMessage'),
      confirmText: t('shortcuts.resetAllConfirm'),
      danger: true,
    })
    if (!confirmed) return
    setRecording(null)
    useSettings.getState().patch({ shortcutOverrides: {} })
  }
  const q = query.trim().toLowerCase()
  const commands = COMMANDS.filter(command => !q || [command.id, t(command.titleKey), t(command.groupKey),
    ...(resolved[command.id] ?? []).flatMap(key => [key, formatBinding(key, mac),
      formatBinding(key, mac, bindingOptions)])]
    .some(text => text.toLowerCase().includes(q)))
  const groups = [...new Set(commands.map(command => command.groupKey))]
  const gestureTitle = t('shortcuts.multicursor')
  const gestureHint = t('shortcuts.multicursorHint')
  const showGesture = !q || [gestureTitle, gestureHint, 'alt', 'option', '⌥']
    .some(text => text.toLowerCase().includes(q))
  const conflicts = recording?.candidate ? shortcutConflicts(recording.id, [recording.candidate], overrides, mac, preset) : []
  const preview = recording?.candidate
    ? formatBinding(recording.candidate, mac, bindingOptions)
    : formatModifiers(recording?.modifiers ?? [], mac)

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-3">
        <Picker label={t('shortcuts.preset')} value={preset} options={[...presets]}
          className={buttonClass} onPick={id => void switchPreset(id)} />
        <SearchField type="text" density="standard" data-setting={t('shortcuts.search')} aria-label={t('shortcuts.search')} placeholder={t('shortcuts.search')} value={query}
          onChange={event => setQuery(event.target.value)}
          className="min-w-0 flex-[1_1_10rem] px-3" />
        <button className={buttonClass} disabled={Object.keys(overrides).length === 0}
          onClick={() => void resetAll()}>{t('shortcuts.resetAll')}</button>
      </div>
      {showGesture && <section aria-label={gestureTitle} className="rounded border border-line-soft bg-panel px-4 py-3">
        <div className="text-sm text-fg">{gestureTitle}</div>
        <p className="mt-1 cursor-text select-text text-xs leading-relaxed text-muted">{gestureHint}</p>
      </section>}
      {recording && (
        <ModalOverlay size="form" height="compact" labelledBy={titleId} initialFocusRef={recordingInput} dismissOnBackdrop onClose={() => setRecording(null)}>
          <div ref={recordingDialog} className="flex min-h-0 flex-1 flex-col">
            <DialogHeader title={t('shortcuts.recordTitle')} titleId={titleId} onClose={() => setRecording(null)} closeLabel={t('common.close')} />
            <DialogBody>
              <p className="text-sm text-fg">{t(commandDefinition(recording.id)!.titleKey)}</p>
              {recording.original && <p className="mt-2 text-xs text-muted">{t('shortcuts.currentBinding', {
                keys: formatBinding(recording.original, mac, bindingOptions),
              })}</p>}
              <input ref={recordingInput} readOnly aria-label={t('shortcuts.recordTitle')}
                aria-describedby={recording.invalid ? hintId : undefined} aria-invalid={recording.invalid} value={preview}
                placeholder={t('shortcuts.recordHint')} spellCheck={false}
                className="mt-4 w-full rounded border border-line bg-bg px-3 py-4 text-center font-mono text-lg outline-none placeholder:font-sans placeholder:text-sm focus:border-accent" />
              {recording.invalid && <p id={hintId} className="mt-2 text-xs leading-relaxed text-warning" aria-live="polite">
                {t('shortcuts.invalid')}
              </p>}
              {conflicts.length > 0 && <p className="mt-3 text-xs text-warning" role="status">{t('shortcuts.conflict', {
                commands: conflicts.map(id => t(commandDefinition(id)!.titleKey)).join(', '),
              })}</p>}
            </DialogBody>
            <DialogFooter>
              <Button variant="secondary" onClick={() => setRecording(null)}>{t('common.cancel')}</Button>
              <Button variant="primary" disabled={!recording.candidate} onClick={save}>{t('shortcuts.save')}</Button>
            </DialogFooter>
          </div>
        </ModalOverlay>
      )}
      {groups.map(group => (
        <section key={group}>
          <h3 className="mb-2 text-xs font-medium text-muted">{t(group)}</h3>
          <div className="rounded border border-line-soft bg-panel">
            {commands.filter(command => command.groupKey === group).map(command => {
              const keys = resolved[command.id] ?? []
              const modified = Object.prototype.hasOwnProperty.call(overrides, command.id)
              return (
                <div key={command.id} data-command-id={command.id} className="flex flex-wrap items-center justify-between gap-3 border-b border-line/40 px-4 py-3 last:border-b-0">
                  <div className="min-w-0 [overflow-wrap:anywhere]">
                    <div className="text-sm">{t(command.titleKey)}{modified && <span className="ml-2 text-xs text-accent">{t('shortcuts.modified')}</span>}</div>
                    <div className="mt-1 text-xs text-muted">{t(SCOPE_KEYS[command.scope])} · <span className="font-mono">{command.id}</span></div>
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    {!keys.length && <span className="text-xs text-muted">{t('shortcuts.unbound')}</span>}
                    {keys.map((key, index) => <span key={key} className="flex max-w-full items-center rounded border border-line [overflow-wrap:anywhere]">
                      <button data-binding-index={index} className="px-2 py-1 font-mono text-xs hover:bg-hover" aria-label={t('shortcuts.editBinding', { keys: formatBinding(key, mac, bindingOptions) })}
                        onClick={event => beginRecording(command.id, index, event.currentTarget)}>{formatBinding(key, mac, bindingOptions)}</button>
                      <button className="border-l border-line px-2 py-1 text-xs text-muted hover:text-danger" aria-label={t('shortcuts.removeBinding', { keys: formatBinding(key, mac, bindingOptions) })}
                        onClick={() => replace(command.id, keys.filter((_, i) => i !== index))}>×</button>
                    </span>)}
                    <button data-add-binding className={buttonClass} onClick={event => beginRecording(command.id, null, event.currentTarget)}>{t('shortcuts.add')}</button>
                    {modified && <button className={buttonClass} onClick={() => replace(command.id, defaultBindings(command, mac, preset), true)}>{t('shortcuts.reset')}</button>}
                  </div>
                </div>
              )
            })}
          </div>
        </section>
      ))}
      {!commands.length && !showGesture && <p className="text-sm text-muted">{t('commands.noResults')}</p>}
    </div>
  )
}
