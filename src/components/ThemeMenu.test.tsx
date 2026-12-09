// @vitest-environment jsdom
import React from 'react'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { applyLocale, t } from '../i18n'

const settingsState = {
  appearance: 'system' as string,
  themeLight: 'tide',
  themeDark: 'dark-modern',
  setAppearance: vi.fn(),
  setThemeFor: vi.fn(),
}

vi.mock('../store/settings', async () => {
  const { create } = await import('zustand')
  return { useSettings: create(() => settingsState) }
})

vi.mock('../store/ui', async () => {
  const { create } = await import('zustand')
  return {
    useUi: create(() => ({
      themeMenu: { left: 100, bottom: 40, maxHeight: 600 },
      closeThemeMenu: vi.fn(),
    })),
  }
})

const { ThemeMenu } = await import('./ThemeMenu')

beforeEach(() => {
  applyLocale('en')
  vi.clearAllMocks()
  settingsState.appearance = 'system'
  settingsState.themeLight = 'tide'
  settingsState.themeDark = 'dark-modern'
  // jsdom has no layout, so the menu's scroll-into-view cannot run unguarded here
  Object.defineProperty(HTMLElement.prototype, 'scrollIntoView', {
    configurable: true,
    value: vi.fn(),
  })
})

afterEach(() => cleanup())

it('offers the three appearance modes and both palette slots', () => {
  render(<ThemeMenu />)
  for (const mode of ['system', 'light', 'dark'] as const) {
    expect(screen.getByRole('button', { name: t(`settings.appearance.${mode}`) })).toBeTruthy()
  }
  // Palettes are still listed, grouped by the slot they belong to
  expect(screen.getByRole('button', { name: 'Dracula' })).toBeTruthy()
  expect(screen.getByRole('button', { name: 'Dracula Soft' })).toBeTruthy()
  // Eye care goes through a catalog key, so it must follow the active locale
  expect(screen.getByRole('button', { name: t('theme.name.eyecare') })).toBeTruthy()
})

it('switches the appearance mode without touching the palette slots', () => {
  render(<ThemeMenu />)
  fireEvent.click(screen.getByRole('button', { name: t('settings.appearance.dark') }))
  expect(settingsState.setAppearance).toHaveBeenCalledWith('dark')
  expect(settingsState.setThemeFor).not.toHaveBeenCalled()
})

it('pins the matching side when a palette is chosen', () => {
  render(<ThemeMenu />)
  fireEvent.click(screen.getByRole('button', { name: 'Dracula' }))
  expect(settingsState.setThemeFor).toHaveBeenCalledWith('dark', 'dracula')
  fireEvent.click(screen.getByRole('button', { name: 'Dracula Soft' }))
  expect(settingsState.setThemeFor).toHaveBeenCalledWith('dark', 'dracula-soft')
  fireEvent.click(screen.getByRole('button', { name: 'GitHub Light' }))
  expect(settingsState.setThemeFor).toHaveBeenCalledWith('light', 'github-light')
})

it('opens with the highlight on the active mode instead of the first palette', () => {
  settingsState.appearance = 'dark'
  render(<ThemeMenu />)
  const active = document.querySelector('[data-active="true"]')
  expect(active?.textContent).toContain('Night')
})