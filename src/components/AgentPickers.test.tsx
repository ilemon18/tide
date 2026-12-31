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

const modes: AgentPermissionMode[] = ['read-only', 'workspace-write', 'full-access']

it.each(['codex', 'claude'] as const)('keeps %s permission descriptions and selects a new mode', provider => {
  const onPick = vi.fn()
  render(<PermissionPicker provider={provider} value="workspace-write" onPick={onPick} />)
  fireEvent.click(screen.getByRole('button', { name: t('agent.permission.workspace-write') }))

  for (const value of modes) {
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

it('keeps the agent picker accessible and selects another provider', () => {
  const onPick = vi.fn()
  render(<AgentPicker value="codex" onPick={onPick} />)
  const label = `${t('agent.picker.agent')}: Codex`
  fireEvent.click(screen.getByRole('button', { name: label }))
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
    name: `${t('agent.picker.modelReasoning')}: Model A · High`,
  })
  expect(within(trigger).getByText('Model A')).toBeTruthy()
  expect(within(trigger).getByText('High')).toBeTruthy()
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
  const selected = within(dialog).getByRole('button', { name: 'Model A' })
  expect(selected.getAttribute('aria-pressed')).toBe('true')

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

it('focuses the dialog for pointer opens and the selected model for keyboard opens', () => {
  renderModelReasoning()
  const trigger = screen.getByRole('button', {
    name: `${t('agent.picker.modelReasoning')}: Model A · ${t('agent.picker.defaultEffort')}`,
  })

  fireEvent.click(trigger, { detail: 1 })
  const dialog = screen.getByRole('dialog', { name: t('agent.picker.modelReasoning') })
  expect(document.activeElement).toBe(dialog)

  fireEvent.click(trigger, { detail: 1 })
  trigger.focus()
  fireEvent.click(trigger, { detail: 0 })
  const selected = within(screen.getByRole('dialog', { name: t('agent.picker.modelReasoning') }))
    .getByRole('button', { name: 'Model A' })
  expect(document.activeElement).toBe(selected)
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
  expect(screen.queryByText(t('agent.effort.costHint'))).toBeNull()

  fireEvent.change(slider, { target: { value: '1' } })
  view.rerender(<ModelReasoningPicker {...props} onEffort={onEffort} effort="low" />)
  fireEvent.change(slider, { target: { value: '2' } })
  view.rerender(<ModelReasoningPicker {...props} onEffort={onEffort} effort="high" />)
  fireEvent.change(slider, { target: { value: '0' } })
  expect(onEffort.mock.calls).toEqual([['low'], ['high'], ['']])
})

it('keeps the default model’s effort names and protocol values across locale changes', async () => {
  await awaitCatalog('zh-CN')
  const previous = agentState.catalogs.codex
  agentState.catalogs.codex = {
    ...previous, defaultModel: 'astra',
    models: [{ id: 'astra', label: 'Astra', efforts: ['low', 'medium', 'high', 'xhigh', 'max', 'ultra', 'persistent'], defaultEffort: 'medium' }],
  }
  try {
    const { view, ...props } = renderModelReasoning({ model: '', effort: 'persistent' })
    fireEvent.click(screen.getByRole('button', {
      name: `${t('agent.picker.modelReasoning')}: ${t('agent.picker.defaultModel')} · Persistent`,
    }))
    act(() => applyLocale('zh-CN'))
    const slider = screen.getByRole('slider', { name: t('agent.picker.reasoning') }) as HTMLInputElement
    expect(slider.max).toBe('7')
    expect(slider.value).toBe('7')
    expect(slider.getAttribute('aria-valuetext')).toBe('Persistent')
    const costHint = screen.getByText(t('agent.effort.costHint'))
    expect(slider.getAttribute('aria-describedby')).toBe(costHint.id)
    const dialog = within(screen.getByRole('dialog'))
    for (const [value, effort, label] of [['6', 'ultra', 'Ultra'], ['5', 'max', 'Max'], ['4', 'xhigh', 'Extra High']]) {
      fireEvent.change(slider, { target: { value } })
      expect(props.onEffort).toHaveBeenLastCalledWith(effort)
      view.rerender(<ModelReasoningPicker {...props} effort={effort} />)
      expect(dialog.getByText(label)).toBeTruthy()
      expect(slider.getAttribute('aria-valuetext')).toBe(label)
    }
  } finally {
    agentState.catalogs.codex = previous
  }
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
    models: [{ id: 'proxy-model', label: 'Proxy Model', efforts: ['pro', 'low', 'Vendor-tier'], enabled: true }],
  }]
  const { view, ...props } = renderModelReasoning({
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
  expect(slider.max).toBe('3')
  fireEvent.change(slider, { target: { value: '1' } })
  view.rerender(<ModelReasoningPicker {...props} effort="pro" />)
  expect(slider.getAttribute('aria-valuetext')).toBe('Pro')
  fireEvent.change(slider, { target: { value: '2' } })
  fireEvent.change(slider, { target: { value: '3' } })
  view.rerender(<ModelReasoningPicker {...props} effort="Vendor-tier" />)
  expect(slider.getAttribute('aria-valuetext')).toBe('Vendor-tier')
  expect(props.onEffort.mock.calls).toEqual([['pro'], ['low'], ['Vendor-tier']])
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
