// @vitest-environment jsdom
import React from 'react'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { applyLocale, t } from '../i18n'
import type { CustomProvider } from '../lib/customProviders'

const { settingsState } = vi.hoisted(() => ({
  settingsState: {
    customProviders: [] as CustomProvider[],
    patch: vi.fn(),
  },
}))

vi.mock('../store/settings', async () => {
  const { create } = await import('zustand')
  const { DEFAULT_SETTINGS } = await import('../store/settings')
  const useSettings = create(() => ({ ...DEFAULT_SETTINGS, ...settingsState }))
  return { useSettings }
})

vi.mock('../lib/ipc', () => ({
  api: {
    agentSecretSet: vi.fn().mockResolvedValue(undefined),
    agentSecretDelete: vi.fn().mockResolvedValue(undefined),
    agentSecretHas: vi.fn().mockResolvedValue(false),
    agentProviderTest: vi.fn().mockResolvedValue({ ok: true, status: 200, detail: '' }),
    agentModelWindow: vi.fn().mockResolvedValue({ contextWindow: 1_000_000, source: 'endpoint', detail: '' }),
  },
  errorText: String,
}))

const { AgentProvidersSettings } = await import('./AgentProvidersSettings')

const provider = (overrides: Partial<CustomProvider> = {}): CustomProvider => ({
  id: 'cp-1',
  name: 'Company',
  cli: 'claude',
  enabled: true,
  baseUrl: 'https://api.example.com/v1',
  hasApiKey: true,
  wireApi: 'responses',
  models: [],
  ...overrides,
})

beforeEach(async () => {
  applyLocale('en')
  vi.clearAllMocks()
  const { useSettings } = await import('../store/settings')
  const list = [provider()]
  settingsState.customProviders = list
  useSettings.setState({ customProviders: list, patch: settingsState.patch })
})

afterEach(() => cleanup())

it('adds a blank model row that survives until an id is typed', () => {
  render(<AgentProvidersSettings />)
  // No models yet: the empty hint is shown instead of a row
  expect(screen.getByText(t('settings.agent.custom.modelsEmpty'))).toBeTruthy()

  fireEvent.click(screen.getByRole('button', { name: t('settings.agent.custom.addModel') }))

  // The row must appear even though the id is still empty; dropping it here was the bug.
  const idInput = screen.getByPlaceholderText(t('settings.agent.custom.modelId'))
  expect(idInput).toBeTruthy()
  expect(screen.queryByText(t('settings.agent.custom.modelsEmpty'))).toBeNull()

  // Typing an id persists the model
  fireEvent.change(idInput, { target: { value: 'deepseek-v4.1-flash' } })
  expect(settingsState.patch).toHaveBeenLastCalledWith(
    expect.objectContaining({
      customProviders: [
        expect.objectContaining({ models: [{ id: 'deepseek-v4.1-flash' }] }),
      ],
    }),
  )
})

it('does not persist a blank row as a model', () => {
  render(<AgentProvidersSettings />)
  fireEvent.click(screen.getByRole('button', { name: t('settings.agent.custom.addModel') }))
  // The blank row stays in the draft; what reaches settings is still an empty model list.
  const written = settingsState.patch.mock.calls.at(-1)?.[0]
  expect(written?.customProviders?.[0]?.models ?? []).toEqual([])
})

it('disables a single model without deleting it', async () => {
  const { useSettings } = await import('../store/settings')
  const list = [provider({ models: [{ id: 'a' }, { id: 'b' }] })]
  settingsState.customProviders = list
  useSettings.setState({ customProviders: list })
  render(<AgentProvidersSettings />)
  const toggle = screen.getByRole('switch', { name: `${t('settings.agent.custom.modelEnabled')} a` })
  fireEvent.click(toggle)
  // The row stays saved; it just carries enabled:false
  const written = settingsState.patch.mock.calls.at(-1)?.[0]
  expect(written?.customProviders?.[0]?.models).toEqual([
    { id: 'a', enabled: false },
    { id: 'b' },
  ])
})

it('reports a successful connection test inline', async () => {
  const { useSettings } = await import('../store/settings')
  const list = [provider({ models: [{ id: 'a' }] })]
  settingsState.customProviders = list
  useSettings.setState({ customProviders: list })
  render(<AgentProvidersSettings />)
  fireEvent.click(screen.getByRole('button', { name: t('settings.agent.custom.testRun') }))
  const { api } = await import('../lib/ipc')
  expect(api.agentProviderTest).toHaveBeenCalledWith('cp-1')
})

it('tests a single model from its own row', async () => {
  const { useSettings } = await import('../store/settings')
  const list = [provider({ models: [{ id: 'a' }, { id: 'b' }] })]
  settingsState.customProviders = list
  useSettings.setState({ customProviders: list })
  render(<AgentProvidersSettings />)
  // Two rows both offer a test; the second must pass its own model id
  const buttons = screen.getAllByRole('button', { name: t('settings.agent.custom.testModel') })
  fireEvent.click(buttons[1])
  const { api } = await import('../lib/ipc')
  expect(api.agentProviderTest).toHaveBeenCalledWith('cp-1', 'b')
})

it('opens the limits dialog from a model row and saves a window and a reply ceiling', async () => {
  const { useSettings } = await import('../store/settings')
  const list = [provider({ cli: 'claude', models: [{ id: 'MiniMax-M3' }] })]
  settingsState.customProviders = list
  useSettings.setState({ customProviders: list })
  render(<AgentProvidersSettings />)

  fireEvent.click(screen.getByRole('button', { name: `${t('settings.agent.custom.modelLimits')} MiniMax-M3` }))
  const dialog = screen.getByRole('dialog', { name: t('settings.agent.custom.modelDialog') })
  expect(dialog).toBeTruthy()

  // A dialog is where the long numbers get a label each; the row only kept id and label.
  const windowInput = screen.getByLabelText(t('settings.agent.custom.contextWindow')) as HTMLInputElement
  const outputInput = screen.getByLabelText(t('settings.agent.custom.maxOutput')) as HTMLInputElement
  // Below the accepted range, so the stored value stays empty but the typed text must survive
  fireEvent.change(windowInput, { target: { value: '1' } })
  expect(windowInput.value).toBe('1')
  fireEvent.change(windowInput, { target: { value: '1000000' } })
  fireEvent.change(outputInput, { target: { value: '64000' } })

  fireEvent.click(screen.getByRole('button', { name: t('common.save') }))
  expect(screen.queryByRole('dialog', { name: t('settings.agent.custom.modelDialog') })).toBeNull()
  expect(settingsState.patch).toHaveBeenLastCalledWith(
    expect.objectContaining({
      customProviders: [
        expect.objectContaining({
          models: [expect.objectContaining({ id: 'MiniMax-M3', contextWindow: 1_000_000, maxOutputTokens: 64_000 })],
        }),
      ],
    }),
  )
})

it('offers the reply ceiling only for Claude, which is the CLI that has one', async () => {
  const { useSettings } = await import('../store/settings')
  const codex = [provider({ cli: 'codex', models: [{ id: 'm' }] })]
  settingsState.customProviders = codex
  useSettings.setState({ customProviders: codex })
  render(<AgentProvidersSettings />)
  fireEvent.click(screen.getByRole('button', { name: `${t('settings.agent.custom.modelLimits')} m` }))
  // Codex has no reply-ceiling setting, so the field would accept a value that does nothing.
  expect(screen.queryByLabelText(t('settings.agent.custom.maxOutput'))).toBeNull()
  expect(screen.getByLabelText(t('settings.agent.custom.contextWindow'))).toBeTruthy()
})

it('looks up the model window from the saved provider and fills the field', async () => {
  const { useSettings } = await import('../store/settings')
  const list = [provider({ cli: 'claude', models: [{ id: 'MiniMax-M3' }] })]
  settingsState.customProviders = list
  useSettings.setState({ customProviders: list })
  render(<AgentProvidersSettings />)

  fireEvent.click(screen.getByRole('button', { name: `${t('settings.agent.custom.modelLimits')} MiniMax-M3` }))
  fireEvent.click(screen.getByRole('button', { name: t('settings.agent.custom.lookupWindow') }))

  const { api } = await import('../lib/ipc')
  expect(api.agentModelWindow).toHaveBeenCalledWith('cp-1', 'MiniMax-M3')
  expect(await screen.findByDisplayValue('1000000')).toBeTruthy()
})

it('looks up provider-specific strength and keeps an explicitly empty capability list', async () => {
  const { useSettings } = await import('../store/settings')
  const list = [provider({ cli: 'codex', models: [{ id: 'model-a' }] })]
  settingsState.customProviders = list
  useSettings.setState({ customProviders: list })
  const { api } = await import('../lib/ipc')
  vi.mocked(api.agentModelWindow).mockResolvedValueOnce({ contextWindow: null, efforts: [], source: 'endpoint', detail: '' })
  render(<AgentProvidersSettings />)
  fireEvent.click(screen.getByRole('button', { name: `${t('settings.agent.custom.modelLimits')} model-a` }))
  fireEvent.click(screen.getByRole('button', { name: t('settings.agent.custom.lookupWindow') }))
  expect(await screen.findByDisplayValue('-')).toBeTruthy()
  fireEvent.click(screen.getByRole('button', { name: t('common.save') }))
  expect(settingsState.patch).toHaveBeenLastCalledWith(expect.objectContaining({
    customProviders: [expect.objectContaining({ models: [expect.objectContaining({ id: 'model-a', efforts: [] })] })],
  }))
})

it('keeps manual entry when the endpoint does not report a window', async () => {
  const { useSettings } = await import('../store/settings')
  const list = [provider({ cli: 'codex', models: [{ id: 'm' }] })]
  settingsState.customProviders = list
  useSettings.setState({ customProviders: list })
  const { api } = await import('../lib/ipc')
  vi.mocked(api.agentModelWindow).mockResolvedValueOnce({ contextWindow: null, source: null, detail: '' })
  render(<AgentProvidersSettings />)

  fireEvent.click(screen.getByRole('button', { name: `${t('settings.agent.custom.modelLimits')} m` }))
  const input = screen.getByLabelText(t('settings.agent.custom.contextWindow')) as HTMLInputElement
  fireEvent.change(input, { target: { value: '32000' } })
  fireEvent.click(screen.getByRole('button', { name: t('settings.agent.custom.lookupWindow') }))

  expect(await screen.findByText(t('settings.agent.custom.lookupWindowMissing'))).toBeTruthy()
  expect(input.value).toBe('32000')
})

it('shows the transport detail when the window lookup fails', async () => {
  const { useSettings } = await import('../store/settings')
  const list = [provider({ cli: 'codex', models: [{ id: 'm' }] })]
  settingsState.customProviders = list
  useSettings.setState({ customProviders: list })
  const { api } = await import('../lib/ipc')
  vi.mocked(api.agentModelWindow).mockResolvedValueOnce({ contextWindow: null, source: null, detail: 'HTTP 401' })
  render(<AgentProvidersSettings />)

  fireEvent.click(screen.getByRole('button', { name: `${t('settings.agent.custom.modelLimits')} m` }))
  fireEvent.click(screen.getByRole('button', { name: t('settings.agent.custom.lookupWindow') }))

  expect(
    await screen.findByText(t('settings.agent.custom.lookupWindowFailed', { detail: 'HTTP 401' })),
  ).toBeTruthy()
})
