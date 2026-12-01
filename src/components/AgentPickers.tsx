import { useLayoutEffect, useRef, useState } from 'react'
import { useAgent } from '../store/agent'
import { useSettings } from '../store/settings'
import { enabledCustomModels, findCustomProvider } from '../lib/customProviders'
import { useUi } from '../store/ui'
import { t, useT } from '../i18n'
import { AgentProviderIcon } from './AgentProviderIcon'
import type { AgentPermissionMode } from '../lib/ipc'
import { Icon } from './Icon'
import { Picker, type PickerOption } from './Picker'
export { Picker } from './Picker'
export type { PickerOption } from './Picker'

/** Reasoning-level ids are the CLIs' own vocabulary; translate the levels we know. */
const EFFORT_KEYS = {
  minimal: 'agent.effort.minimal',
  low: 'agent.effort.low',
  medium: 'agent.effort.medium',
  high: 'agent.effort.high',
  xhigh: 'agent.effort.xhigh',
  max: 'agent.effort.max',
  ultra: 'agent.effort.ultra',
} as const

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
  const custom = findCustomProvider(customProviders, customProviderId)
  // A saved endpoint's own list replaces the CLI catalog: the CLI's built-in names would point at
  // the wrong service once a proxy is in use.
  const customModels = custom && custom.cli === provider ? enabledCustomModels(custom) : []
  const options: PickerOption[] = [
    { id: '', label: t('agent.picker.defaultModel') },
    ...(customModels.length > 0
      ? customModels.map((model) => ({ id: model.id, label: model.label || model.id }))
      : (catalog?.models ?? []).map((model) => ({ id: model.id, label: model.label }))),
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
        void useUi
          .getState()
          .askText({
            title: t('agent.picker.customModel'),
            message: t('agent.picker.customModelHint'),
            value,
            confirmText: t('common.continue'),
          })
          .then((next) => {
            if (next && next.trim()) onPick(next.trim())
          })
      }}
      disabled={disabled}
    />
  )
}

export function EffortPicker({
  provider,
  customProviderId,
  model,
  value,
  onPick,
  disabled,
}: {
  provider: string
  customProviderId?: string
  model: string
  value: string
  onPick: (id: string) => void
  disabled?: boolean
}) {
  const t = useT()
  const catalog = useAgent((s) => s.catalogs[provider])
  const customProviders = useSettings((s) => s.customProviders)
  const custom = findCustomProvider(customProviders, customProviderId)
  const customModel =
    custom && custom.cli === provider ? custom.models.find((item) => item.id === model) : undefined
  const modelInfo = catalog?.models.find((item) => item.id === model)
  const levels =
    customModel?.efforts?.length
      ? customModel.efforts
      : modelInfo && modelInfo.efforts.length > 0
        ? modelInfo.efforts
        : (catalog?.efforts ?? ['low', 'medium', 'high', 'xhigh', 'max'])
  const options: PickerOption[] = [
    { id: '', label: t('agent.picker.defaultEffort') },
    ...levels.map((level) => ({ id: level, label: effortLabel(level, level) })),
  ]
  return (
    <Picker
      label={t('agent.picker.complexity')}
      hideLabel
      tip={t('agent.picker.complexityTip')}
      value={value}
      options={options}
      onPick={onPick}
      disabled={disabled}
    />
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
