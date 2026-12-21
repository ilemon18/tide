// @vitest-environment jsdom
import React from 'react'
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import type { SettingsSectionId } from '../lib/settingsSections'

const platform = vi.hoisted(() => ({ mac: true }))
vi.mock('../lib/paths', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../lib/paths')>()),
  isMac: () => platform.mac,
}))

vi.mock('../store/settings', async () => {
  const { create } = await import('zustand')
  return { AGENT_CUSTOM_PROMPT_MAX_CHARS: 8000, useSettings: create(() => ({
lightweightMode: false, locale: 'en', appearance: 'light', themeLight: 'tide', themeDark: 'dark-modern', fontFamily: 'default', uiFontSize: 13,
    fontWeight: 400, fontItalic: false, uiFontWeight: 400, uiFontItalic: false, rainbowBrackets: true, dimUnusedImports: true,
    fontSize: 14, ligatures: false, autoSave: false, wordWrap: true, tabSize: 4, formatMode: 'off',
    formatTool: 'auto', inlineBlame: false, indentGuides: false, symbolRuler: true, trimTrailingWhitespace: false,
    insertFinalNewline: true, iconTheme: 'material', showHidden: false, compactFolders: false,
    terminalFontSize: 13, terminalScrollback: 2000, terminalWebgl: false, agentEnabled: true,
    goLiveEnabled: true,
    agentCustomPrompt: '', agentDefaultProvider: '', agentDefaultModel: '', agentDefaultEffort: '',
    agentDefaultPermissionMode: 'workspace-write', agentHistoryEnabled: true, agentMenuBarProgress: true, autoUpdate: false,
    browserEnabled: false,
    configBackupEnabled: false, configBackupFolder: '', configBackupInterval: 'daily', configBackupMode: 'dated', configBackupLastAt: 0,
    activityBarWelcomeVisible: true, activityBarGitVisible: true, activityBarStructureVisible: true,
    favoriteFilesVisible: true,
    patch: vi.fn(), setThemeFor: vi.fn(), flush: vi.fn(), customProviders: [],
  })) }
})
vi.mock('../store/ui', async () => {
  const { create } = await import('zustand')
  const useUi = create(() => ({
    settingsSection: 'general' as SettingsSectionId,
    setSettingsSection: (settingsSection: SettingsSectionId) => useUi.setState({ settingsSection }),
    toast: vi.fn(),
  }))
  return { useUi }
})
vi.mock('../store/agent', async () => {
  const { create } = await import('zustand')
  return { useAgent: create(() => ({
    providers: [], providersLoading: false, catalogs: {},
    loadProviders: vi.fn().mockResolvedValue(undefined), loadCatalog: vi.fn().mockResolvedValue(undefined),
  })) }
})
vi.mock('../store/update', async () => {
  const { create } = await import('zustand')
  return { useUpdate: create(() => ({
    status: 'idle', info: null, percent: 0, error: null, installedTo: '',
    check: vi.fn(), download: vi.fn(), install: vi.fn(), retry: vi.fn(), openPage: vi.fn(),
  })) }
})
vi.mock('../lib/update', () => ({
  updateApi: { appVersion: vi.fn().mockResolvedValue('1.0.0'), openPage: vi.fn() },
}))
vi.mock('./Icon', () => ({ Icon: () => <span /> }))
vi.mock('./TideMark', () => ({ TideMark: () => <span /> }))
vi.mock('./AgentProviderIcon', () => ({ AgentProviderIcon: () => <span /> }))

import { SettingsView } from './SettingsView'
import { ACTIVITY_BAR_ITEMS } from '../lib/activityBar'
import { applyLocale, t } from '../i18n'
import { useUi } from '../store/ui'
import { useSettings } from '../store/settings'
import { useUpdate } from '../store/update'

const originalScrollTo = Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'scrollTo')
beforeEach(() => {
  platform.mac = true
  applyLocale('en')
  useUi.setState({ settingsSection: 'general' })
  useUpdate.setState({ status: 'idle', info: null, percent: 0, error: null, installedTo: '' })
  useSettings.setState({ configBackupEnabled: false, configBackupFolder: '' })
  vi.clearAllMocks()
  Object.defineProperty(HTMLElement.prototype, 'scrollTo', { configurable: true, value: vi.fn() })
})
afterEach(() => {
  cleanup()
  if (originalScrollTo) Object.defineProperty(HTMLElement.prototype, 'scrollTo', originalScrollTo)
  else Reflect.deleteProperty(HTMLElement.prototype, 'scrollTo')
})

function selectSection(section: SettingsSectionId) {
  fireEvent.click(screen.getByRole('button', { name: t(`settings.section.${section}.label`) }))
}

it('adjusts code/UI font styles independently and previews the actual preferences', () => {
  render(<SettingsView />)
  selectSection('appearance')
  for (const [key, field] of [['settings.appearance.codeFontWeight', 'fontWeight'], ['settings.appearance.uiFontWeight', 'uiFontWeight']] as const) {
    fireEvent.click(screen.getByRole('button', { name: t(key) }))
    fireEvent.click(screen.getByRole('button', { name: '700' }))
    expect(useSettings.getState().patch).toHaveBeenLastCalledWith({ [field]: 700 })
  }
  for (const [key, field] of [['settings.appearance.codeFontItalic', 'fontItalic'], ['settings.appearance.uiFontItalic', 'uiFontItalic']] as const) {
    fireEvent.click(screen.getByRole('switch', { name: t(key) }))
    expect(useSettings.getState().patch).toHaveBeenLastCalledWith({ [field]: true })
  }
  act(() => useSettings.setState({ fontWeight: 700, fontItalic: true, uiFontWeight: 300, uiFontItalic: false }))
  const code = screen.getByText(t('fonts.preview'))
  const ui = screen.getByText(t('fonts.uiPreview'))
  expect([code.style.fontWeight, code.style.fontStyle]).toEqual(['700', 'italic'])
  expect([ui.style.fontWeight, ui.style.fontStyle]).toEqual(['300', 'normal'])
  act(() => useSettings.setState({ fontWeight: 400, fontItalic: false, uiFontWeight: 400, uiFontItalic: false }))
})

it('offers a rainbow bracket toggle in editor display settings', () => {
  render(<SettingsView />)
  selectSection('editor')
  const toggle = screen.getByRole('switch', { name: t('settings.editor.rainbowBrackets') })
  expect(toggle.getAttribute('aria-checked')).toBe('true')
  fireEvent.click(toggle)
  expect(useSettings.getState().patch).toHaveBeenLastCalledWith({ rainbowBrackets: false })
})

it('offers a symbol ruler toggle in editor display settings', () => {
  render(<SettingsView />)
  selectSection('editor')
  const toggle = screen.getByRole('switch', { name: t('settings.editor.symbolRuler') })
  expect(toggle.getAttribute('aria-checked')).toBe('true')
  fireEvent.click(toggle)
  expect(useSettings.getState().patch).toHaveBeenLastCalledWith({ symbolRuler: false })
})

it('offers an unused-import dimming toggle in editor display settings', () => {
  render(<SettingsView />)
  selectSection('editor')
  const toggle = screen.getByRole('switch', { name: t('settings.editor.dimUnusedImports') })
  expect(toggle.getAttribute('aria-checked')).toBe('true')
  fireEvent.click(toggle)
  expect(useSettings.getState().patch).toHaveBeenLastCalledWith({ dimUnusedImports: false })
})

it('offers Consolas, Smiley Sans and the existing Fira Code with compatible preference ids', () => {
  render(<SettingsView />)
  selectSection('appearance')
  for (const [id, key] of [['consolas', 'fonts.consolas'], ['smiley-sans', 'fonts.smileySans'], ['fira', 'fonts.fira']] as const) {
    const buttons = screen.getAllByRole('button', { name: t(key) })
    expect(buttons).toHaveLength(1)
    fireEvent.click(buttons[0])
    expect(useSettings.getState().patch).toHaveBeenLastCalledWith({ fontFamily: id })
  }
  const previous = useSettings.getState().fontFamily
  act(() => useSettings.setState({ fontFamily: 'consolas' }))
  expect(screen.getByText(t('fonts.consolasHint'))).toBeTruthy()
  expect(screen.getByText(t('fonts.preview'))).toBeTruthy()
  act(() => useSettings.setState({ fontFamily: previous }))
})

it('exposes activity bar visibility toggles under General', () => {
  render(<SettingsView />)
  const card = screen.getByRole('heading', { name: t('settings.activityBar.card') }).closest('section')!
  for (const item of ACTIVITY_BAR_ITEMS) {
    const toggle = within(card).getByRole('button', { name: t(item.labelKey) })
    expect(toggle.getAttribute('aria-pressed')).toBe('true')
  }
  fireEvent.click(within(card).getByRole('button', { name: t('activity.welcomeTip') }))
  expect(useSettings.getState().patch).toHaveBeenCalledExactlyOnceWith({ activityBarWelcomeVisible: false })
})

it('switches file icon themes from the files section', () => {
  render(<SettingsView />)
  selectSection('files')
  const group = screen.getByRole('group', { name: t('settings.files.iconTheme') })
  fireEvent.click(within(group).getByRole('button', { name: new RegExp(t('icons.vscode')) }))
  expect(useSettings.getState().patch).toHaveBeenLastCalledWith({ iconTheme: 'vscode' })
})

it('exposes the favorite files status-bar switch under General', () => {
  render(<SettingsView />)
  const card = screen.getByRole('heading', { name: t('favorites.title') }).closest('section')!
  const toggle = within(card).getByRole('button', { name: t('settings.favoriteFiles.visible') })
  expect(toggle.getAttribute('aria-pressed')).toBe('true')
  fireEvent.click(toggle)
  expect(useSettings.getState().patch).toHaveBeenLastCalledWith({ favoriteFilesVisible: false })
})

it('exposes the Go Live switch under General', () => {
  render(<SettingsView />)
  const card = screen.getByRole('heading', { name: t('settings.live.card') }).closest('section')!
  const toggle = within(card).getByRole('button', { name: t('settings.live.enabled') })
  expect(toggle.getAttribute('aria-pressed')).toBe('true')
  fireEvent.click(toggle)
  expect(useSettings.getState().patch).toHaveBeenCalledExactlyOnceWith({ goLiveEnabled: false })
})

it('exposes the appearance mode and both palette slots under Appearance', () => {
  render(<SettingsView />)
  selectSection('appearance')

  const labels = {
    system: t('settings.appearance.system'),
    light: t('settings.appearance.light'),
    dark: t('settings.appearance.dark'),
  }
  // Three modes, with the current one pressed
  for (const label of Object.values(labels)) {
    expect(screen.getByRole('button', { name: label })).toBeTruthy()
  }
  expect(screen.getByRole('button', { name: labels.light }).getAttribute('aria-pressed')).toBe('true')

  fireEvent.click(screen.getByRole('button', { name: labels.dark }))
  expect(useSettings.getState().patch).toHaveBeenCalledWith({ appearance: 'dark' })

  // Picking a palette assigns it to that side and pins the side
  fireEvent.click(screen.getByRole('button', { name: 'Dracula' }))
  expect(useSettings.getState().setThemeFor).toHaveBeenCalledWith('dark', 'dracula')

  // The day slot holds Tide, so that chip is pressed
  expect(screen.getByRole('button', { name: 'Tide' }).getAttribute('aria-pressed')).toBe('true')
})

it('places the history preference under Agent and patches it when toggled', () => {
  render(<SettingsView />)
  selectSection('agent')
  const toggle = screen.getByRole('button', { name: t('settings.agent.history') })
  expect(toggle.getAttribute('aria-pressed')).toBe('true')
  fireEvent.click(toggle)
  expect(useSettings.getState().patch).toHaveBeenCalledExactlyOnceWith({ agentHistoryEnabled: false })

  selectSection('about')
  expect(screen.queryByText(t('settings.agent.history'))).toBeNull()
})

it('places the browser window preference under Agent and patches it when toggled', () => {
  render(<SettingsView />)
  selectSection('agent')
  const toggle = screen.getByRole('button', { name: t('settings.agent.browser') })
  // Off by default: loading remote pages must stay an explicit choice.
  expect(toggle.getAttribute('aria-pressed')).toBe('false')
  fireEvent.click(toggle)
  expect(useSettings.getState().patch).toHaveBeenCalledWith({ browserEnabled: true })
})

it('shows the menu-bar progress preference only on macOS and hides it while the agent is disabled', () => {
  render(<SettingsView />)
  selectSection('agent')
  const toggle = screen.getByRole('button', { name: t('settings.agent.menuBar') })
  expect(toggle.getAttribute('aria-pressed')).toBe('true')
  fireEvent.click(toggle)
  expect(useSettings.getState().patch).toHaveBeenCalledWith({ agentMenuBarProgress: false })
  expect(useSettings.getState().flush).toHaveBeenCalled()

  act(() => useSettings.setState({ agentEnabled: false }))
  expect((screen.getByRole('button', { name: t('settings.agent.menuBar') }) as HTMLButtonElement).disabled).toBe(true)
  cleanup()
  platform.mac = false
  render(<SettingsView />)
  selectSection('agent')
  expect(screen.queryByRole('button', { name: t('settings.agent.menuBar') })).toBeNull()
})

it('places the custom prompt under Agent with an 8000-character limit', () => {
  render(<SettingsView />)
  selectSection('agent')
  const prompt = screen.getByRole('textbox', { name: t('settings.agent.customPrompt') })
  expect(prompt.getAttribute('maxlength')).toBe('8000')
  expect(screen.getByText('0/8000')).toBeTruthy()
  fireEvent.change(prompt, { target: { value: 'Use tabs and keep diffs small.' } })
  expect(useSettings.getState().patch).toHaveBeenCalledWith({
    agentCustomPrompt: 'Use tabs and keep diffs small.',
  })
})

it('places automatic updates in the About update card and removes them from General', () => {
  render(<SettingsView />)
  expect(screen.queryByText(t('settings.about.autoUpdate'))).toBeNull()

  selectSection('about')
  const card = screen.getByRole('heading', { name: t('settings.about.updates') }).closest('section')!
  const toggle = within(card).getByRole('button', { name: t('settings.about.autoUpdate') })
  expect(toggle.getAttribute('aria-pressed')).toBe('false')
  expect(within(card).getByRole('button', { name: t('settings.about.checkUpdates') })).toBeTruthy()
  fireEvent.click(toggle)
  expect(useSettings.getState().patch).toHaveBeenCalledExactlyOnceWith({ autoUpdate: true })

  selectSection('general')
  expect(screen.queryByText(t('settings.about.autoUpdate'))).toBeNull()
})

it.each(['checking', 'downloading', 'installing'] as const)('shows the %s state once in the update card', status => {
  useUpdate.setState({ status, percent: 42 })
  render(<SettingsView />)
  selectSection('about')
  const card = screen.getByRole('heading', { name: t('settings.about.updates') }).closest('section')!
  const label = status === 'downloading' ? t('update.downloading', { percent: 42 })
    : t(status === 'checking' ? 'settings.about.checking' : 'settings.about.installing')
  expect(within(card).getAllByText(label)).toHaveLength(1)
  expect(within(card).getByRole('button', { name: label }).getAttribute('aria-busy')).toBe('true')
  if (status === 'installing') expect(within(card).getByText(t('settings.about.restartAfterInstall'))).toBeTruthy()
})

it('omits the downloaded instruction when the install button already expresses it', () => {
  useUpdate.setState({ status: 'ready' })
  render(<SettingsView />)
  selectSection('about')
  expect(screen.getByRole('button', { name: t('settings.about.install') })).toBeTruthy()
  expect(screen.queryByText(t('settings.about.downloaded'))).toBeNull()
})

it('removes the default permission picker and explanation from Agent settings', () => {
  render(<SettingsView />)
  selectSection('agent')
  expect(screen.queryByText('Default permissions')).toBeNull()
  expect(screen.queryByRole('heading', { name: 'Permissions' })).toBeNull()
  expect(screen.queryByText(/Choose permissions per chat/)).toBeNull()
  expect(screen.queryByRole('button', { name: t('agent.permission.workspace-write') })).toBeNull()
  expect(screen.getByText(t('settings.agent.defaultAgent'))).toBeTruthy()
  expect(screen.getByText(t('settings.agent.defaultModel'))).toBeTruthy()
  expect(screen.getByText(t('settings.agent.defaultComplexity'))).toBeTruthy()
})

it('places configuration export above About and keeps automatic sync disabled initially', () => {
  render(<SettingsView />)
  const config = screen.getByRole('button', { name: t('settings.section.config.label') })
  const about = screen.getByRole('button', { name: t('settings.section.about.label') })
  expect(config.compareDocumentPosition(about) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
  fireEvent.click(config)
  expect(screen.getByRole('switch', { name: t('config.automatic') }).getAttribute('aria-checked')).toBe('false')
  expect(screen.getByRole('button', { name: t('config.export') })).toBeTruthy()
  expect(screen.getByRole('button', { name: t('config.importFile') })).toBeTruthy()
  const transfer = screen.getByRole('heading', { name: t('config.transfer') }).closest('section')!
  expect(within(transfer).getByText('settings.json')).toBeTruthy()
})

it('locks automatic backup options until automatic sync is enabled', () => {
  render(<SettingsView />)
  selectSection('config')
  const folder = () => screen.getByRole('button', { name: t('config.folder') }) as HTMLButtonElement
  const daily = () => screen.getByRole('button', { name: t('config.daily') }) as HTMLButtonElement
  const dated = () => screen.getByRole('button', { name: t('config.dated') }) as HTMLButtonElement
  expect([folder().disabled, daily().disabled, dated().disabled]).toEqual([true, true, true])

  act(() => useSettings.setState({ configBackupEnabled: true }))
  expect([folder().disabled, daily().disabled, dated().disabled]).toEqual([false, false, false])
})

it('keeps the settings file out of About', () => {
  render(<SettingsView />)
  selectSection('about')
  expect(screen.queryByText('settings.json')).toBeNull()
})
it('shows incoming release notes from the update manifest in About', () => {
  useUpdate.setState({ info: { available: true, hasRelease: true, current: '1.0.0', latest: '9.0.0', publishedAt: '2026-11-27', notes: '- Export preferences to JSON' } as never })
  render(<SettingsView />)
  selectSection('about')
  expect(screen.getByRole('heading', { name: t('settings.about.changelog') })).toBeTruthy()
  expect(screen.getByText('Export preferences to JSON')).toBeTruthy()
})

it('does not show release notes while up to date or before checking updates', () => {
  render(<SettingsView />)
  selectSection('about')
  expect(screen.queryByRole('heading', { name: t('settings.about.changelog') })).toBeNull()
  act(() => useUpdate.setState({ info: { available: false, hasRelease: true, current: '1.0.0', latest: '1.0.0', publishedAt: '2026-11-27', notes: '- Old changes' } as never }))
  expect(screen.queryByRole('heading', { name: t('settings.about.changelog') })).toBeNull()
})
