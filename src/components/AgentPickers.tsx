import { useEffect, useId, useLayoutEffect, useRef, useState, type CSSProperties } from 'react'
import { createPortal } from 'react-dom'
import { useDismissLayer } from './overlay/useDismissLayer'
import { useAgent } from '../store/agent'
import { useSettings } from '../store/settings'
import { enabledCustomModels, findCustomProvider, type CustomProvider } from '../lib/customProviders'
import { effortOptions } from '../lib/agentModelFallbacks'
import { customEffortOptions } from '../lib/modelEffortProfiles'
import { useUi } from '../store/ui'
import { t, useT } from '../i18n'
import { AgentProviderIcon } from './AgentProviderIcon'
import type { AgentCatalog, AgentPermissionMode } from '../lib/ipc'
import { Icon } from './Icon'
import { Picker, type PickerOption } from './Picker'
export { Picker } from './Picker'
export type { PickerOption } from './Picker'

/** Reasoning-level ids are the CLIs' own vocabulary; translate the levels we know. */
const EFFORT_KEYS = {
  none: 'agent.effort.none',
  minimal: 'agent.effort.minimal',
  low: 'agent.effort.low',
  medium: 'agent.effort.medium',
  high: 'agent.effort.high',
  xhigh: 'agent.effort.xhigh',
  max: 'agent.effort.max',
  ultra: 'agent.effort.ultra',
  persistent: 'agent.effort.persistent',
} as const

type ModelChoice = { id: string; label: string }

/** The model list shared by the slash-command picker and the combined composer control. */
function modelChoices(
  provider: string,
  customProviderId: string | undefined,
  value: string,
  catalog: AgentCatalog | undefined,
  customProviders: readonly CustomProvider[],
  defaultLabel: string,
): ModelChoice[] {
  const custom = findCustomProvider(customProviders, customProviderId)
  // A saved endpoint's own list replaces the CLI catalog: the CLI's built-in names would point at
  // the wrong service once a proxy is in use.
  const customModels = custom && custom.cli === provider ? enabledCustomModels(custom) : []
  const choices: ModelChoice[] = [
    { id: '', label: defaultLabel },
    ...(custom && custom.cli === provider
      ? customModels.map((model) => ({ id: model.id, label: model.label || model.id }))
      : (catalog?.models ?? []).map((model) => ({ id: model.id, label: model.label }))),
  ]
  // A hand-entered id is still the current selection even when discovery cannot name it.
  if (value && !choices.some((choice) => choice.id === value)) {
    choices.push({ id: value, label: value })
  }
  return choices
}

function modelEfforts(
  provider: string,
  customProviderId: string | undefined,
  model: string,
  catalog: AgentCatalog | undefined,
  customProviders: readonly CustomProvider[],
): string[] {
  const custom = findCustomProvider(customProviders, customProviderId)
  const customEfforts = customEffortOptions(custom?.cli === provider ? custom : undefined, model)
  return [...new Set(effortOptions(provider, model, catalog, customEfforts).filter(Boolean))]
}

function askCustomModel(value: string, onPick: (id: string) => void) {
  void useUi
    .getState()
    .askText({
      title: t('agent.picker.customModel'),
      message: t('agent.picker.customModelHint'),
      value,
      confirmText: t('common.continue'),
    })
    .then((next) => {
      const id = next?.trim()
      if (id) onPick(id)
    })
}

export function effortLabel(id: string, fallback: string): string {
  if (!id) return fallback
  const key = EFFORT_KEYS[id as keyof typeof EFFORT_KEYS]
  return key ? t(key) : id
}

export function AgentPicker({
  value,
  onPick,
  disabled,
}: {
  value: string
  onPick: (id: string) => void
  disabled?: boolean
}) {
  const t = useT()
  const providers = useAgent((s) => s.providers)
  const usable = (providers ?? []).filter(
    (provider) => provider.installed && provider.supported,
  )
  const current = usable.find((provider) => provider.id === value)
  return (
    <Picker
      label={t('agent.picker.agent')}
      hideLabel
      tip={t('agent.picker.agentTip')}
      trigger={<AgentProviderIcon provider={value} size={15} />}
      buttonLabel={`${t('agent.picker.agent')}: ${current?.name ?? value}`}
      value={value}
      options={usable.map((provider) => ({ id: provider.id, label: provider.name }))}
      onPick={onPick}
      disabled={disabled || usable.length === 0}
    />
  )
}

/**
 * Which saved endpoint the chat spawns under, for the CLI it already uses.
 *
 * Rendered only when at least one provider matches this CLI: the CLI picker stays the single place
 * that decides the protocol, and this one only redirects `provider` to a different endpoint. It also
 * carries the "CLI default" entry so a chat can always be returned to the native login.
 */
export function CustomProviderPicker({
  provider,
  value,
  onPick,
  disabled,
}: {
  provider: string
  value?: string
  onPick: (id: string | null) => void
  disabled?: boolean
}) {
  const t = useT()
  const providers = useSettings((s) => s.customProviders)
  const options = providers.filter((item) => item.enabled && item.cli === provider)
  if (options.length === 0) return null
  const current = options.find((item) => item.id === value)
  return (
    <Picker
      label={t('agent.picker.endpoint')}
      hideLabel
      tip={t('agent.picker.endpointTip')}
      value={value ?? ''}
      options={[
        { id: '', label: t('agent.picker.endpointDefault') },
        // A provider being renamed has no label yet; fall back to the id so the row stays readable.
        ...options.map((item) => ({ id: item.id, label: item.name || item.id })),
      ]}
      onPick={(id) => onPick(id || null)}
      disabled={disabled}
      icon={current ? <span className="h-1.5 w-1.5 shrink-0 rounded-full bg-success" /> : null}
    />
  )
}

export function ModelPicker({
  provider,
  customProviderId,
  value,
  onPick,
  disabled,
}: {
  provider: string
  /** Saved endpoint whose models should be offered alongside the CLI's own */
  customProviderId?: string
  value: string
  onPick: (id: string) => void
  disabled?: boolean
}) {
  const t = useT()
  const catalog = useAgent((s) => s.catalogs[provider])
  const customProviders = useSettings((s) => s.customProviders)
  const options: PickerOption[] = [
    ...modelChoices(
      provider,
      customProviderId,
      value,
      catalog,
      customProviders,
      t('agent.picker.defaultModel'),
    ),
    { id: '__custom', label: t('agent.picker.customModel') },
  ]
  return (
    <Picker
      label={t('agent.picker.model')}
      hideLabel
      tip={t('agent.picker.modelTip')}
      value={value}
      options={options}
      onPick={(id) => {
        if (id !== '__custom') {
          onPick(id)
          return
        }
        askCustomModel(value, onPick)
      }}
      disabled={disabled}
    />
  )
}

export function ModelReasoningPicker({
  provider,
  customProviderId,
  model,
  effort,
  onModel,
  onEffort,
  disabled,
}: {
  provider: string
  customProviderId?: string
  model: string
  effort: string
  onModel: (id: string) => void
  onEffort: (id: string) => void
  disabled?: boolean
}) {
  const t = useT()
  const catalog = useAgent((s) => s.catalogs[provider])
  const customProviders = useSettings((s) => s.customProviders)
  const choices = modelChoices(
    provider,
    customProviderId,
    model,
    catalog,
    customProviders,
    t('agent.picker.defaultModel'),
  )
  const levels = modelEfforts(provider, customProviderId, model, catalog, customProviders)
  const effortChoices = ['', ...levels]
  const selectedEffort = effortChoices.includes(effort) ? effort : ''
  const selectedIndex = effortChoices.indexOf(selectedEffort)
  const defaultEffortLabel = t('agent.picker.defaultEffort')
  const effortText = effortLabel(selectedEffort, defaultEffortLabel)
  const showEffortCost = ['high', 'xhigh', 'max', 'ultra', 'persistent'].includes(selectedEffort)
  const modelLabel = choices.find((choice) => choice.id === model)?.label ?? model
  const showEffort = levels.length > 0 && (model !== '' || selectedEffort !== '' || Boolean(catalog?.defaultModel))
  const accessibleLabel = showEffort
    ? `${t('agent.picker.modelReasoning')}: ${modelLabel} · ${effortText}`
    : `${t('agent.picker.modelReasoning')}: ${modelLabel}`
  const [open, setOpen] = useState(false)
  const [placement, setPlacement] = useState({ left: 8, top: 8, width: 324, maxHeight: 420 })
  const triggerRef = useRef<HTMLButtonElement>(null)
  const panelRef = useRef<HTMLDivElement>(null)
  const keyboardOpen = useRef(false)
  const panelId = useId()
  const effortCostId = useId()

  useEffect(() => {
    if (disabled) setOpen(false)
  }, [disabled])

  useDismissLayer({
    kind: 'popover',
    enabled: open && !disabled,
    layerRef: panelRef,
    onEscape: () => {
      setOpen(false)
      triggerRef.current?.focus()
    },
  })

  useEffect(() => {
    if (!open || disabled) return
    const panel = panelRef.current
    if (!panel) return
    const selected = keyboardOpen.current
      ? panel.querySelector<HTMLElement>('[data-agent-model-selected="true"]')
      : null
    ;(selected ?? panel).focus({ preventScroll: true })
  }, [open, disabled])

  useEffect(() => {
    if (!open) return
    const onPointerDown = (event: PointerEvent) => {
      const target = event.target
      if (!(target instanceof Node)) return
      if (panelRef.current?.contains(target) || triggerRef.current?.contains(target)) return
      setOpen(false)
    }
    const onFocusIn = (event: FocusEvent) => {
      const target = event.target
      if (!(target instanceof Node)) return
      if (panelRef.current?.contains(target) || triggerRef.current?.contains(target)) return
      setOpen(false)
    }
    const onWindowBlur = () => setOpen(false)
    document.addEventListener('pointerdown', onPointerDown, true)
    document.addEventListener('focusin', onFocusIn, true)
    window.addEventListener('blur', onWindowBlur)
    return () => {
      document.removeEventListener('pointerdown', onPointerDown, true)
      document.removeEventListener('focusin', onFocusIn, true)
      window.removeEventListener('blur', onWindowBlur)
    }
  }, [open])

  useLayoutEffect(() => {
    if (!open) return
    const node = panelRef.current
    const anchor = triggerRef.current
    if (!node || !anchor) return
    const place = () => {
      const rect = anchor.getBoundingClientRect()
      const margin = 8
      const gap = 6
      const width = Math.max(0, Math.min(324, window.innerWidth - margin * 2))
      const viewportMax = Math.max(0, window.innerHeight - margin * 2)
      const naturalHeight = Math.min(Math.max(node.scrollHeight, 0), 420, viewportMax)
      const above = Math.max(0, rect.top - gap - margin)
      const below = Math.max(0, window.innerHeight - rect.bottom - gap - margin)
      const openAbove = above >= naturalHeight || above >= below
      const available = openAbove ? above : below
      const maxHeight = Math.min(420, viewportMax, available > 0 ? available : viewportMax)
      const height = Math.min(naturalHeight, maxHeight)
      const maxLeft = Math.max(margin, window.innerWidth - width - margin)
      const left = Math.min(Math.max(margin, rect.left), maxLeft)
      const idealTop = openAbove ? rect.top - gap - height : rect.bottom + gap
      const maxTop = Math.max(margin, window.innerHeight - height - margin)
      const top = Math.min(Math.max(margin, idealTop), maxTop)
      setPlacement((current) =>
        current.left === left &&
        current.top === top &&
        current.width === width &&
        current.maxHeight === maxHeight
          ? current
          : { left, top, width, maxHeight },
      )
    }
    place()
    const observer = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(place)
    observer?.observe(node)
    observer?.observe(anchor)
    window.addEventListener('resize', place)
    document.addEventListener('scroll', place, true)
    return () => {
      observer?.disconnect()
      window.removeEventListener('resize', place)
      document.removeEventListener('scroll', place, true)
    }
  }, [open])

  const sliderProgress = effortChoices.length > 1 ? (selectedIndex / (effortChoices.length - 1)) * 100 : 0
  const sliderStyle = { '--agent-range-progress': `${sliderProgress}%` } as CSSProperties

  return (
    <>
      <button
        ref={triggerRef}
        type="button"
        disabled={disabled}
        aria-label={accessibleLabel}
        aria-haspopup="dialog"
        aria-expanded={open}
        aria-controls={open ? panelId : undefined}
        onClick={(event) => {
          const opening = !open
          keyboardOpen.current = opening && event.detail === 0
          setOpen(opening)
        }}
        className="flex h-6 min-w-0 max-w-[280px] items-center gap-1 rounded-[var(--r-control)] px-1.5 text-xs text-muted transition-colors duration-fast enabled:hover:bg-hover enabled:hover:text-fg disabled:cursor-not-allowed disabled:opacity-40"
      >
        <span className="min-w-0 truncate text-fg/80">{modelLabel}</span>
        {showEffort ? (
          <>
            <span aria-hidden="true" className="shrink-0 text-subtle">·</span>
            <span className="shrink-0 text-muted">{effortText}</span>
          </>
        ) : null}
        <Icon name="chevron-down" size={10} className="shrink-0 text-subtle" />
      </button>
      {open
        ? createPortal(
            <div
              ref={panelRef}
              id={panelId}
              role="dialog"
              aria-modal="false"
              aria-label={t('agent.picker.modelReasoning')}
              tabIndex={-1}
              className="overlay-popover-surface fixed z-[var(--z-menu)] flex flex-col overflow-hidden p-2.5 outline-none"
              style={placement}
            >
              <div className="shrink-0 px-1 pb-1 text-2xs font-medium text-muted">
                {t('agent.picker.model')}
              </div>
              <div
                role="group"
                aria-label={t('agent.picker.model')}
                className="min-h-0 overflow-y-auto"
              >
                {choices.map((choice) => {
                  const selected = choice.id === model
                  return (
                    <button
                      key={choice.id || '__default'}
                      type="button"
                      aria-pressed={selected}
                      data-selected={selected}
                      data-agent-model-selected={selected ? 'true' : undefined}
                      onClick={() => { if (!selected) onModel(choice.id) }}
                      className={`ui-menu-item h-7 w-full gap-2 px-1.5 text-xs focus-visible:outline-offset-[-2px] ${
                        selected
                          ? 'bg-row-selected text-fg'
                          : 'text-fg/80 hover:bg-hover hover:text-fg'
                      }`}
                    >
                      <span className="min-w-0 flex-1 truncate">{choice.label}</span>
                      {selected ? <Icon name="check" size={11} className="shrink-0 text-accent" /> : null}
                    </button>
                  )
                })}
                <div className="mt-1 pt-1">
                  <button
                    type="button"
                    onClick={() => {
                      setOpen(false)
                      askCustomModel(model, onModel)
                    }}
                    className="flex h-7 w-full items-center rounded-[var(--r-row)] px-1.5 text-left text-xs text-muted transition-colors duration-fast hover:bg-hover hover:text-fg"
                  >
                    {t('agent.picker.customModel')}
                  </button>
                </div>
              </div>
              <div className="mt-2 shrink-0 pt-2">
                <div className="flex items-baseline justify-between gap-3 px-1">
                  <span className="text-2xs font-medium text-muted">{t('agent.picker.reasoning')}</span>
                  <span className="min-w-0 truncate text-xs text-fg/80">{effortText}</span>
                </div>
                {levels.length > 0 ? (
                  <>
                    <div className="agent-reasoning-slider mt-2" style={sliderStyle}>
                      <div className="agent-reasoning-track" aria-hidden="true">
                        <div className="agent-reasoning-fill" />
                      </div>
                      <input
                        type="range"
                        min={0}
                        max={effortChoices.length - 1}
                        step={1}
                        value={selectedIndex}
                        disabled={disabled}
                        aria-label={t('agent.picker.reasoning')}
                        aria-valuetext={effortText}
                        aria-describedby={showEffortCost ? effortCostId : undefined}
                        onChange={(event) => {
                          const next = effortChoices[Number(event.currentTarget.value)]
                          if (next !== undefined) onEffort(next)
                        }}
                        className="agent-reasoning-range"
                      />
                    </div>
                    {showEffortCost ? (
                      <p id={effortCostId} className="mt-1 text-center text-2xs leading-4 text-muted">
                        {t('agent.effort.costHint')}
                      </p>
                    ) : null}
                  </>
                ) : null}
              </div>
            </div>,
            document.body,
          )
        : null}
    </>
  )
}

export function PermissionPicker({ provider, value, onPick, disabled }: {
  provider: string; value: AgentPermissionMode; onPick: (mode: AgentPermissionMode) => void; disabled?: boolean
}) {
  const t = useT()
  const modes = ['read-only', 'workspace-write', 'full-access'] as const
  const permissionLabel = t(`agent.permission.${value}`)
  const slotRef = useRef<HTMLSpanElement>(null)
  const measureRef = useRef<HTMLSpanElement>(null)
  const [compact, setCompact] = useState(false)
  const icon = <Icon name={value === 'read-only' ? 'eye' : value === 'full-access' ? 'unlock' : 'edit'} size={15} />

  useLayoutEffect(() => {
    const slot = slotRef.current
    const content = measureRef.current
    if (!slot || !content) return
    const measure = () => {
      const available = slot.getBoundingClientRect().width
      const required = content.getBoundingClientRect().width
      if (available > 0 && required > 0) setCompact(required > available)
    }
    measure()
    if (typeof ResizeObserver === 'undefined') return
    const observer = new ResizeObserver(measure)
    observer.observe(slot)
    observer.observe(content)
    return () => observer.disconnect()
  }, [permissionLabel])

  return (
    <span ref={slotRef} className="relative flex min-w-6 overflow-hidden">
      {/* Keep the full intrinsic width even while compact, so resize cannot toggle the label repeatedly. */}
      <span ref={measureRef} aria-hidden="true"
        className="pointer-events-none invisible flex h-6 w-max shrink-0 items-center gap-1 whitespace-nowrap px-1.5 text-xs">
        {icon}
        <span>{permissionLabel}</span>
        <Icon name="chevron-down" size={10} />
      </span>
      <span className="absolute inset-0 flex">
        <Picker label={t('agent.local.permissions.label')} hideLabel value={value}
          buttonLabel={permissionLabel} tip={permissionLabel}
          icon={icon} trigger={compact ? icon : undefined}
          options={modes.map(mode => ({ id: mode, label: t(`agent.permission.${mode}`), description: t(`agent.permission.${provider === 'claude' ? 'claude' : 'codex'}.${mode}`) }))}
          onPick={mode => onPick(mode as AgentPermissionMode)} disabled={disabled} />
      </span>
    </span>
  )
}
