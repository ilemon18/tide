// @vitest-environment jsdom
import React from 'react'
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import type { CustomProvider } from '../lib/customProviders'
import type { AgentCatalog, AgentPermissionMode } from '../lib/ipc'
import { applyLocale, awaitCatalog, t } from '../i18n'

const { agentState, settingsState, ui } = vi.hoisted(() => ({
  agentState: {
    providers: [
      { id: 'codex', name: 'Codex', installed: true, supported: true },
      { id: 'claude', name: 'Claude', installed: true, supported: true },
    ],
    catalogs: {
      codex: {
        provider: 'codex',
        models: [
          { id: 'model-a', label: 'Model A', efforts: ['low', 'high'], defaultEffort: 'high' },
          { id: 'model-b', label: 'Model B', efforts: ['medium', 'max'], defaultEffort: 'medium' },
          { id: 'model-plain', label: 'Plain model', efforts: [], defaultEffort: '' },
        ],
        efforts: ['low', 'high', 'medium', 'max'],
        defaultModel: '',
      } satisfies AgentCatalog,
    } as Record<string, AgentCatalog>,
  },
  settingsState: { customProviders: [] as CustomProvider[] },
  ui: { askText: vi.fn<(options: { value?: string }) => Promise<string | null>>() },
}))

vi.mock('../store/agent', () => ({
  useAgent: (select: (state: unknown) => unknown) => select(agentState),
}))
vi.mock('../store/settings', () => ({
  useSettings: (select: (state: unknown) => unknown) => select(settingsState),
}))
vi.mock('../store/ui', () => ({ useUi: { getState: () => ui } }))
vi.mock('./Icon', () => ({ Icon: ({ name }: { name: string }) => <span data-icon={name} /> }))

import {
  AgentPicker,
  ModelReasoningPicker,
  PermissionPicker,
} from './AgentPickers'

beforeEach(() => {
  applyLocale('en')
  settingsState.customProviders = []
  ui.askText.mockReset()
})
afterEach(() => { cleanup(); applyLocale('en'); vi.restoreAllMocks(); vi.unstubAllGlobals() })

const modes: { value: AgentPermissionMode; icon: string }[] = [
  { value: 'read-only', icon: 'eye' },
  { value: 'workspace-write', icon: 'edit' },
  { value: 'full-access', icon: 'unlock' },
]

it.each(['en', 'zh-CN'] as const)('shows each permission name and updates its icon in %s', async locale => {
  await awaitCatalog(locale)
  applyLocale(locale)
  const onPick = vi.fn()
  const view = render(<PermissionPicker provider="codex" value="read-only" onPick={onPick} />)

  for (const { value, icon } of modes) {
    view.rerender(<PermissionPicker provider="codex" value={value} onPick={onPick} />)
    const label = t(`agent.permission.${value}`)
    const button = screen.getByRole('button', { name: label })
    expect(within(button).getByText(label)).toBeTruthy()
    expect(button.textContent).toBe(label)
    expect(button.getAttribute('data-tip')).toBe(label)
    expect(button.querySelector(`[data-icon="${icon}"]`)).toBeTruthy()
    expect(button.querySelector('[data-icon="chevron-down"]')).toBeTruthy()
  }
})

it.each(['codex', 'claude'] as const)('keeps %s permission descriptions and selects a new mode', provider => {
  const onPick = vi.fn()
  render(<PermissionPicker provider={provider} value="workspace-write" onPick={onPick} />)
  fireEvent.click(screen.getByRole('button', { name: t('agent.permission.workspace-write') }))

  for (const { value } of modes) {
    expect(screen.getByText(t(`agent.permission.${provider}.${value}`))).toBeTruthy()
  }
  const current = screen.getByRole('button', {
    name: name => name.includes(t('agent.permission.workspace-write')) &&
      name.includes(t(`agent.permission.${provider}.workspace-write`)),
  })
  expect((current as HTMLButtonElement).disabled).toBe(true)
  fireEvent.click(screen.getByRole('button', {
    name: name => name.includes(t('agent.permission.full-access')) &&
      name.includes(t(`agent.permission.${provider}.full-access`)),
  }))
  expect(onPick).toHaveBeenCalledExactlyOnceWith('full-access')
  expect(screen.queryByText(t(`agent.permission.${provider}.full-access`))).toBeNull()
})

it('keeps the current permission visible while disabled and does not open the menu', () => {
  const onPick = vi.fn()
  render(<PermissionPicker provider="codex" value="workspace-write" onPick={onPick} disabled />)
  const label = t('agent.permission.workspace-write')
  const button = screen.getByRole('button', { name: label })
  expect((button as HTMLButtonElement).disabled).toBe(true)
  expect(within(button).getByText(label)).toBeTruthy()
  fireEvent.click(button)
  expect(screen.queryByText(t('agent.permission.full-access'))).toBeNull()
  expect(onPick).not.toHaveBeenCalled()
})

it('preserves the compact icon-only agent picker and its accessible provider name', () => {
  const onPick = vi.fn()
  render(<AgentPicker value="codex" onPick={onPick} />)
  const label = `${t('agent.picker.agent')}: Codex`
  const button = screen.getByRole('button', { name: label })
  expect(button.textContent).toBe('')
  expect(button.querySelector('img')).toBeNull()
  expect(button.querySelector('[style*="mask-image"]')).toBeTruthy()
  expect(button.querySelector('[data-icon="chevron-down"]')).toBeNull()
  expect(button.getAttribute('data-tip')).toBe(label)
  fireEvent.click(button)
  fireEvent.click(screen.getByRole('button', { name: 'Claude' }))
  expect(onPick).toHaveBeenCalledExactlyOnceWith('claude')
})

function renderModelReasoning(overrides: Partial<React.ComponentProps<typeof ModelReasoningPicker>> = {}) {
  const onModel = vi.fn()
  const onEffort = vi.fn()
  const props: React.ComponentProps<typeof ModelReasoningPicker> = {
    provider: 'codex',
    model: 'model-a',
    effort: '',
    onModel,
    onEffort,
    ...overrides,
  }
  const view = render(<ModelReasoningPicker {...props} />)
  return { ...props, onModel, onEffort, view }
}

it('shows the model and effort as one trigger and omits an unsupported effort', () => {
  const { view } = renderModelReasoning({ effort: 'high' })
  const trigger = screen.getByRole('button', {
    name: `${t('agent.picker.modelReasoning')}: Model A · ${t('agent.effort.high')}`,
  })
  expect(within(trigger).getByText('Model A')).toBeTruthy()
  expect(within(trigger).getByText(t('agent.effort.high'))).toBeTruthy()
  expect(trigger.getAttribute('aria-haspopup')).toBe('dialog')
  expect(trigger.getAttribute('aria-expanded')).toBe('false')

  view.rerender(
    <ModelReasoningPicker
      provider="codex"
      model="model-plain"
      effort=""
      onModel={vi.fn()}
      onEffort={vi.fn()}
    />,
  )
  const plain = screen.getByRole('button', {
    name: `${t('agent.picker.modelReasoning')}: Plain model`,
  })
  expect(within(plain).queryByText(t('agent.picker.defaultEffort'))).toBeNull()
})

it('keeps the dialog open when selecting a model and pins a hand-entered current model', () => {
  const { onModel } = renderModelReasoning()
  const trigger = screen.getByRole('button', {
    name: `${t('agent.picker.modelReasoning')}: Model A · ${t('agent.picker.defaultEffort')}`,
  })
  fireEvent.click(trigger)
  const dialog = screen.getByRole('dialog', { name: t('agent.picker.modelReasoning') })
  expect(within(dialog).getByRole('button', { name: 'Model A' }).getAttribute('aria-pressed')).toBe(
    'true',
  )

  fireEvent.click(within(dialog).getByRole('button', { name: 'Model B' }))
  expect(onModel).toHaveBeenCalledExactlyOnceWith('model-b')
  expect(screen.getByRole('dialog', { name: t('agent.picker.modelReasoning') })).toBe(dialog)

  cleanup()
  renderModelReasoning({ model: 'hand-entered-model' })
  fireEvent.click(screen.getByRole('button', {
    name: `${t('agent.picker.modelReasoning')}: hand-entered-model · ${t('agent.picker.defaultEffort')}`,
  }))
  const group = screen.getByRole('group', { name: t('agent.picker.model') })
  expect(within(group).getByRole('button', { name: 'hand-entered-model' }).getAttribute('aria-pressed')).toBe(
    'true',
  )
})

it('maps every slider stop to an exact effort value without inventing intermediate levels', () => {
  const { view, onEffort, ...props } = renderModelReasoning()
  fireEvent.click(screen.getByRole('button', {
    name: `${t('agent.picker.modelReasoning')}: Model A · ${t('agent.picker.defaultEffort')}`,
  }))
  const slider = screen.getByRole('slider', { name: t('agent.picker.reasoning') }) as HTMLInputElement
  expect(slider.min).toBe('0')
  expect(slider.max).toBe('2')
  expect(slider.value).toBe('0')
  expect(slider.getAttribute('aria-valuetext')).toBe(t('agent.picker.defaultEffort'))

  fireEvent.change(slider, { target: { value: '1' } })
  view.rerender(<ModelReasoningPicker {...props} onEffort={onEffort} effort="low" />)
  fireEvent.change(slider, { target: { value: '2' } })
  view.rerender(<ModelReasoningPicker {...props} onEffort={onEffort} effort="high" />)
  fireEvent.change(slider, { target: { value: '0' } })
  expect(onEffort.mock.calls).toEqual([['low'], ['high'], ['']])
})

it('does not render a slider when the selected model reports no reasoning levels', () => {
  renderModelReasoning({ model: 'model-plain' })
  fireEvent.click(screen.getByRole('button', {
    name: `${t('agent.picker.modelReasoning')}: Plain model`,
  }))
  expect(screen.getByText(t('agent.picker.reasoning'))).toBeTruthy()
  expect(screen.queryByRole('slider', { name: t('agent.picker.reasoning') })).toBeNull()
})

it('uses a custom endpoint model and its configured reasoning levels', () => {
  settingsState.customProviders = [{
    id: 'proxy',
    name: 'Proxy',
    cli: 'codex',
    enabled: true,
    baseUrl: '',
    hasApiKey: false,
    wireApi: 'responses',
    models: [{ id: 'proxy-model', label: 'Proxy Model', efforts: ['max', 'low'], enabled: true }],
  }]
  const { onEffort } = renderModelReasoning({
    customProviderId: 'proxy',
    model: 'proxy-model',
  })
  fireEvent.click(screen.getByRole('button', {
    name: `${t('agent.picker.modelReasoning')}: Proxy Model · ${t('agent.picker.defaultEffort')}`,
  }))
  const group = screen.getByRole('group', { name: t('agent.picker.model') })
  expect(within(group).queryByRole('button', { name: 'Model A' })).toBeNull()
  expect(within(group).getByRole('button', { name: 'Proxy Model' }).getAttribute('aria-pressed')).toBe(
    'true',
  )

  const slider = screen.getByRole('slider', { name: t('agent.picker.reasoning') }) as HTMLInputElement
  expect(slider.max).toBe('2')
  fireEvent.change(slider, { target: { value: '1' } })
  fireEvent.change(slider, { target: { value: '2' } })
  expect(onEffort.mock.calls).toEqual([['max'], ['low']])
})

it('closes before opening the custom-model prompt and applies the trimmed id', async () => {
  ui.askText.mockResolvedValue('  typed-model  ')
  const { onModel } = renderModelReasoning()
  fireEvent.click(screen.getByRole('button', {
    name: `${t('agent.picker.modelReasoning')}: Model A · ${t('agent.picker.defaultEffort')}`,
  }))
  fireEvent.click(screen.getByRole('button', { name: t('agent.picker.customModel') }))

  expect(screen.queryByRole('dialog', { name: t('agent.picker.modelReasoning') })).toBeNull()
  expect(ui.askText).toHaveBeenCalledWith(expect.objectContaining({ value: 'model-a' }))
  await waitFor(() => expect(onModel).toHaveBeenCalledExactlyOnceWith('typed-model'))
})

it('closes on outside pointer or Escape, restores focus, and does not stop a running turn', () => {
  renderModelReasoning()
  const trigger = screen.getByRole('button', {
    name: `${t('agent.picker.modelReasoning')}: Model A · ${t('agent.picker.defaultEffort')}`,
  })
  fireEvent.click(trigger)
  expect(screen.getByRole('dialog', { name: t('agent.picker.modelReasoning') })).toBeTruthy()
  fireEvent.pointerDown(document.body)
  expect(screen.queryByRole('dialog', { name: t('agent.picker.modelReasoning') })).toBeNull()

  fireEvent.click(trigger)
  const windowEscape = vi.fn()
  window.addEventListener('keydown', windowEscape)
  fireEvent.keyDown(document, { key: 'Escape' })
  window.removeEventListener('keydown', windowEscape)
  expect(screen.queryByRole('dialog', { name: t('agent.picker.modelReasoning') })).toBeNull()
  expect(document.activeElement).toBe(trigger)
  expect(windowEscape).not.toHaveBeenCalled()
})

it('stays closed while disabled and closes an open dialog when it becomes disabled', () => {
  const { view, ...props } = renderModelReasoning({ disabled: true })
  const trigger = screen.getByRole('button', {
    name: `${t('agent.picker.modelReasoning')}: Model A · ${t('agent.picker.defaultEffort')}`,
  })
  expect((trigger as HTMLButtonElement).disabled).toBe(true)
  fireEvent.click(trigger)
  expect(screen.queryByRole('dialog', { name: t('agent.picker.modelReasoning') })).toBeNull()

  view.rerender(<ModelReasoningPicker {...props} disabled={false} />)
  fireEvent.click(trigger)
  expect(screen.getByRole('dialog', { name: t('agent.picker.modelReasoning') })).toBeTruthy()
  view.rerender(<ModelReasoningPicker {...props} disabled />)
  expect(screen.queryByRole('dialog', { name: t('agent.picker.modelReasoning') })).toBeNull()
})

function mockPermissionSizes(initialAvailable: number, initialRequired: number) {
  const sizes = { available: initialAvailable, required: initialRequired }
  const callbacks = new Set<() => void>()
  vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (this: HTMLElement) {
    const width = this.getAttribute('aria-hidden') === 'true' ? sizes.required : sizes.available
    return { x: 0, y: 0, top: 0, left: 0, right: width, bottom: 24, width, height: 24, toJSON: () => ({}) }
  })
  vi.stubGlobal('ResizeObserver', class {
    constructor(private callback: () => void) { callbacks.add(callback) }
    observe() {}
    disconnect() { callbacks.delete(this.callback) }
  })
  return {
    resize(available: number, required = sizes.required) {
      sizes.available = available
      sizes.required = required
      act(() => { for (const callback of callbacks) callback() })
    },
    callbacks,
  }
}

it('hides the entire permission label when it cannot fit and restores it exactly at the fit boundary', () => {
  const { resize, callbacks } = mockPermissionSizes(120, 120)
  const onPick = vi.fn()
  const view = render(<PermissionPicker provider="codex" value="workspace-write" onPick={onPick} />)
  const label = t('agent.permission.workspace-write')
  const button = screen.getByRole('button', { name: label })
  expect(within(button).getByText(label)).toBeTruthy()

  resize(119.5)
  expect(button.textContent).toBe('')
  expect(button.querySelector('[data-icon="edit"]')).toBeTruthy()
  expect(button.querySelector('[data-icon="chevron-down"]')).toBeNull()
  expect(button.getAttribute('data-tip')).toBe(label)
  // Repeated notifications at the same width must keep the compact state stable.
  resize(119.5)
  expect(button.textContent).toBe('')
  fireEvent.click(button)
  fireEvent.click(screen.getByRole('button', {
    name: name => name.includes(t('agent.permission.full-access')) &&
      name.includes(t('agent.permission.codex.full-access')),
  }))
  expect(onPick).toHaveBeenCalledExactlyOnceWith('full-access')

  resize(120)
  expect(within(button).getByText(label)).toBeTruthy()
  expect(button.querySelector('[data-icon="chevron-down"]')).toBeTruthy()
  view.unmount()
  expect(callbacks.size).toBe(0)
})

it('remeasures permission and locale changes and reacts to content width changes', async () => {
  await awaitCatalog('zh-CN')
  const { resize } = mockPermissionSizes(80, 100)
  const onPick = vi.fn()
  const view = render(<PermissionPicker provider="codex" value="workspace-write" onPick={onPick} />)
  expect(screen.getByRole('button').textContent).toBe('')

  resize(80, 60)
  view.rerender(<PermissionPicker provider="codex" value="read-only" onPick={onPick} />)
  expect(screen.getByRole('button').textContent).toBe(t('agent.permission.read-only'))

  act(() => applyLocale('zh-CN'))
  const button = screen.getByRole('button', { name: t('agent.permission.read-only') })
  expect(within(button).getByText(t('agent.permission.read-only'))).toBeTruthy()
  // A font/content change can require compact mode even when the slot width stays unchanged.
  resize(80, 90)
  expect(button.textContent).toBe('')
  resize(80, 80)
  expect(within(button).getByText(t('agent.permission.read-only'))).toBeTruthy()
})
