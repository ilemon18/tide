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

it('keeps a second blank row while the first one is still empty', () => {
  render(<AgentProvidersSettings />)
  const add = screen.getByRole('button', { name: t('settings.agent.custom.addModel') })
  fireEvent.click(add)
  fireEvent.click(add)
  expect(screen.getAllByPlaceholderText(t('settings.agent.custom.modelId'))).toHaveLength(2)
})

it('does not persist a blank row as a model', () => {
  render(<AgentProvidersSettings />)
  fireEvent.click(screen.getByRole('button', { name: t('settings.agent.custom.addModel') }))
  // The blank row stays in the draft; what reaches settings is still an empty model list.
  const written = settingsState.patch.mock.calls.at(-1)?.[0]
  expect(written?.customProviders?.[0]?.models ?? []).toEqual([])
})

it('removes a row again', () => {
  render(<AgentProvidersSettings />)
  fireEvent.click(screen.getByRole('button', { name: t('settings.agent.custom.addModel') }))
  fireEvent.click(screen.getByRole('button', { name: t('settings.agent.custom.removeModel') }))
  expect(screen.getByText(t('settings.agent.custom.modelsEmpty'))).toBeTruthy()
})