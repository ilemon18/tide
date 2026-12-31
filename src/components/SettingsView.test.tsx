// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import type { SettingsSectionId } from '../lib/settingsSections'

const platform = vi.hoisted(() => ({ mac: true, windows: false }))
vi.mock('../lib/paths', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../lib/paths')>()),
  isMac: () => platform.mac,
  isWindows: () => platform.windows,
}))

vi.mock('../store/settings', async () => {
  const { create } = await import('zustand')
  const { defaultVoice } = await import('../lib/agentVoice')
  return { DEFAULT_SETTINGS: { terminalEnabled: true, gitEnabled: true, agentVoice: defaultVoice, agentTaskSounds: false, agentFailedSound: true, agentWaitingSound: true, agentPlanSound: true, agentCompletedSound: true, notificationCenterEnabled: true, tabSize: 2, autoSave: false, wordWrap: false }, AGENT_CUSTOM_PROMPT_MAX_CHARS: 8000, useSettings: create(() => ({
lightweightMode: false, locale: 'en', appearance: 'light', themeLight: 'tide', themeDark: 'dark-modern', fontFamily: 'default', uiFontSize: 13,
    fontWeight: 400, fontItalic: false, uiFontWeight: 400, uiFontItalic: false, rainbowBrackets: true, dimUnusedImports: true,
    fontSize: 14, ligatures: false, autoSave: false, editorRecovery: false, wordWrap: true, tabSize: 4, formatMode: 'off',
    formatTool: 'auto', inlineBlame: false, indentGuides: false, symbolRuler: true, trimTrailingWhitespace: false,
    insertFinalNewline: true, iconTheme: 'material', showHidden: false, compactFolders: false,
    terminalFontSize: 13, terminalScrollback: 2000, terminalWebgl: false, agentEnabled: true,
    goLiveEnabled: true, notificationCenterEnabled: true,
    agentCustomPrompt: '', agentDefaultProvider: '', agentDefaultModel: '', agentDefaultEffort: '',
    agentDefaultPermissionMode: 'workspace-write', agentHistoryEnabled: true, agentTaskAlerts: true, agentRecovery: false,
    agentMenuBarProgress: true, agentMenuBarWindows: true, agentMenuBarRecentFiles: true, autoUpdate: false,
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
    toast: vi.fn(), confirm: vi.fn(),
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
const copyUpdateError = vi.hoisted(() => vi.fn())
vi.mock('../lib/clipboard', async importOriginal => ({
  ...await importOriginal<typeof import('../lib/clipboard')>(), copyText: copyUpdateError,
}))
vi.mock('../store/update', async () => {
  const { create } = await import('zustand')
  return { useUpdate: create(() => ({
    status: 'idle', info: null, percent: 0, error: null, diagnostics: null, installedTo: '',
    check: vi.fn(), download: vi.fn(), install: vi.fn(), retry: vi.fn(), openPage: vi.fn(),
  })) }
})
vi.mock('../lib/update', () => ({
  updateApi: { appVersion: vi.fn().mockResolvedValue('1.0.0'), openPage: vi.fn() },
}))
vi.mock('./Icon', () => ({ Icon: () => <span /> }))
vi.mock('./TideMark', () => ({ TideMark: () => <span /> }))
vi.mock('./AgentProviderIcon', () => ({ AgentProviderIcon: () => <span /> }))

import { defaultVoice } from '../lib/agentVoice'
import { api } from '../lib/ipc'
import { setVoiceDraft } from '../lib/agentVoiceDraft'
import { SettingsView } from './SettingsView'
import { applyLocale, awaitCatalog, t } from '../i18n'
import { useUi } from '../store/ui'
import { useSettings } from '../store/settings'
import { useUpdate } from '../store/update'

const originalScrollTo = Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'scrollTo')
beforeEach(() => {
  platform.mac = true
  platform.windows = false
  applyLocale('en')
  useUi.setState({ settingsSection: 'general' })
  useUpdate.setState({ status: 'idle', info: null, percent: 0, error: null, diagnostics: null, installedTo: '' })
  useSettings.setState({ terminalEnabled: true, gitEnabled: true, agentVoice: defaultVoice, iconTheme: 'material', configBackupEnabled: false, configBackupFolder: '', agentEnabled: true, agentTaskAlerts: true, agentRecovery: false,
    agentDefaultProvider: '', agentDefaultEffort: '',
    agentTaskSounds: false, agentCompletedSound: true, agentWaitingSound: true, agentPlanSound: true, agentFailedSound: true })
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

it('keeps unsaved voice fields across settings sections without saving credentials', () => {
  render(<SettingsView />)
  selectSection('agent')
  const toggle = screen.getByRole('switch', { name: t('voice.title') })
  expect(toggle.getAttribute('aria-checked')).toBe('false')
  expect(screen.queryByLabelText(t('settings.agent.custom.modelId'))).toBeNull()
  fireEvent.click(toggle)
  const agentVoice = { ...defaultVoice, showButton: true }
  expect(useSettings.getState().patch).toHaveBeenCalledWith({ agentVoice })
  vi.mocked(useSettings.getState().patch).mockClear()
  act(() => useSettings.setState({ agentVoice }))
  const model = () => screen.getByLabelText<HTMLInputElement>(t('settings.agent.custom.modelId'))
  const key = () => screen.getByLabelText<HTMLInputElement>(t('settings.agent.custom.apiKey'))
  fireEvent.change(model(), { target: { value: 'unfinished' } })
  fireEvent.change(key(), { target: { value: 'temporary' } })
  selectSection('general')
  selectSection('agent')
  expect(model().value).toBe('unfinished')
  expect(key().value).toBe('temporary')
  expect(useSettings.getState().patch).not.toHaveBeenCalled()
  fireEvent.change(screen.getByPlaceholderText('https://api.openai.com/v1'), {
    target: { value: 'https://example.org' },
  })
  expect(key().value).toBe('')
  act(() => setVoiceDraft('settings'))
})

it('restores the names-only card and switches file icon themes in the same group', () => {
  useSettings.setState({ iconTheme: 'none' })
  render(<SettingsView />)
  selectSection('files')
  expect(screen.queryByText(t('settings.files.associations'))).toBeNull()
  const themes = within(screen.getByRole('group', { name: t('settings.files.iconTheme') }))
  expect(themes.getByRole('button', { pressed: true }).getAttribute('aria-label')).toBe(t('icons.none'))
  for (const iconTheme of ['classic', 'pastel', 'none'] as const) {
    const card = themes.getByRole('button', { name: t(`icons.${iconTheme}`), pressed: false })
    fireEvent.click(card)
    expect(useSettings.getState().patch).toHaveBeenLastCalledWith({ iconTheme })
    act(() => useSettings.setState({ iconTheme }))
    expect(themes.getByRole('button', { pressed: true })).toBe(card)
  }
})

it('only registers Tide on an explicit Windows toggle and keeps the default app choice separate', async () => {
  platform.mac = false
  platform.windows = true
  const associations = vi.spyOn(api, 'fileAssociations').mockImplementation(async enabled => enabled ?? false)
  const open = vi.spyOn(api, 'openDefaultApps').mockRejectedValue({ code: 'settings.openDefaultApps' })
  try {
    render(<SettingsView />)
    const search = screen.getByRole('searchbox', { name: t('settings.search') })
    fireEvent.change(search, { target: { value: t('settings.files.associations') } })
    expect(associations).not.toHaveBeenCalled()
    await act(async () => { fireEvent.keyDown(search, { key: 'Enter' }) })
    expect(useUi.getState().settingsSection).toBe('files')
    const toggle = (checked: boolean) => screen.getByRole('switch', { name: t('settings.files.associations'), checked })
    expect(associations).toHaveBeenCalledExactlyOnceWith(undefined)
    await act(async () => { fireEvent.click(toggle(false)) })
    expect(associations).toHaveBeenLastCalledWith(true)
    expect(open).not.toHaveBeenCalled()
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: t('settings.files.openDefaultApps') }))
    })
    expect(open).toHaveBeenCalledExactlyOnceWith()
    expect(useUi.getState().toast).toHaveBeenCalledWith(t('error.settings.openDefaultApps'), 'error')
    associations.mockRejectedValueOnce({ code: 'settings.fileAssociations', params: { error: 'denied' } })
    await act(async () => { fireEvent.click(toggle(true)) })
    expect(useUi.getState().toast).toHaveBeenCalledWith(t('error.settings.fileAssociations', { error: 'denied' }), 'error')
    await act(async () => { fireEvent.click(toggle(true)) })
    expect(associations.mock.calls.map(([enabled]) => enabled)).toEqual([undefined, true, false, false])
    expect(toggle(false)).toBeTruthy()
    expect(useSettings.getState().patch).not.toHaveBeenCalled()
  } finally {
    associations.mockRestore()
    open.mockRestore()
  }
})

it('retries a failed status read without applying a guessed default', async () => {
  platform.mac = false
  platform.windows = true
  const associations = vi.spyOn(api, 'fileAssociations')
    .mockRejectedValueOnce(new Error('unavailable'))
    .mockResolvedValueOnce(true)
    .mockResolvedValueOnce(false)
  try {
    render(<SettingsView />)
    await act(async () => { selectSection('files') })
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: t('common.retry') })) })
    const name = t('settings.files.associations')
    expect(screen.getByRole('switch', { name, checked: true })).toBeTruthy()
    await act(async () => { window.dispatchEvent(new Event('focus')) })
    expect(screen.getByRole('switch', { name, checked: false })).toBeTruthy()
    expect(associations.mock.calls.every(([enabled]) => enabled === undefined)).toBe(true)
  } finally {
    associations.mockRestore()
  }
})

it('shows Claude effort names in localized settings and saves the selected ID', async () => {
  await awaitCatalog('ja')
  applyLocale('ja')
  useSettings.setState({ agentDefaultProvider: 'claude', agentDefaultEffort: 'max' })
  render(<SettingsView />)
  selectSection('agent')
  fireEvent.click(screen.getByRole('button', { name: 'Max' }))
  const menu = within(screen.getByRole('menu'))
  expect(menu.getByRole('button', { name: t('agent.picker.defaultEffort') })).toBeTruthy()
  fireEvent.click(menu.getByRole('button', { name: 'High' }))
  expect(useSettings.getState().patch).toHaveBeenCalledWith({ agentDefaultEffort: 'high' })
})

it('offers opt-in recovery and confirms clearing unsent copies independently of history', async () => {
  render(<SettingsView />)
  selectSection('agent')
  fireEvent.click(screen.getByRole('button', { name: t('settings.agent.recovery') }))
  expect(useSettings.getState().patch).toHaveBeenCalledWith({ agentRecovery: true })
  act(() => useSettings.setState({ agentRecovery: true }))
  const key = 'tide.agent.recovery.v1:test'
  localStorage.setItem(key, 'saved')
  vi.mocked(useUi.getState().confirm).mockResolvedValueOnce(false).mockResolvedValueOnce(true)
  const clear = screen.getByRole('button', { name: t('settings.agent.clearRecovery') })
  await act(async () => { fireEvent.click(clear) })
  expect(localStorage.getItem(key)).toBe('saved')
  await act(async () => { fireEvent.click(clear) })
  expect(localStorage.getItem(key)).toBeNull()
})

it('hides event choices until enabled and previews without changing muted events', async () => {
  const pause = vi.spyOn(HTMLMediaElement.prototype, 'pause').mockImplementation(() => {})
  const play = vi.spyOn(HTMLMediaElement.prototype, 'play').mockResolvedValue()
  try {
    render(<SettingsView />)
    selectSection('agent')
    const event = () => screen.queryByRole('button', { name: t('settings.agent.failedSound') })
    expect(event()).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: t('settings.agent.taskSounds') }))
    expect(useSettings.getState().patch).toHaveBeenCalledWith({ agentTaskSounds: true })
    act(() => useSettings.setState({ agentTaskSounds: true }))
    const plan = () => screen.getByRole('button', { name: t('settings.agent.planSound') })
    fireEvent.click(plan())
    expect(useSettings.getState().patch).toHaveBeenCalledWith({ agentPlanSound: false })
    act(() => useSettings.setState({ agentPlanSound: false }))
    fireEvent.click(plan())
    expect(useSettings.getState().patch).toHaveBeenCalledWith({ agentPlanSound: true })
    fireEvent.click(event()!)
    expect(useSettings.getState().patch).toHaveBeenCalledWith({ agentFailedSound: false })
    act(() => useSettings.setState({ agentFailedSound: false }))
    const label = t('settings.agent.failedSound')
    const preview = screen.getByRole('button', { name: t('settings.agent.previewSound', { label }) })
    play.mockRejectedValueOnce(new Error('blocked'))
    await act(async () => { fireEvent.click(preview) })
    expect(useUi.getState().toast).toHaveBeenCalledWith(t('settings.agent.soundFailed'), 'error')
    expect(useSettings.getState().patch).toHaveBeenLastCalledWith({ agentFailedSound: false })
    fireEvent.click(screen.getByRole('button', { name: t('settings.resetOne', { label }) }))
    expect(useSettings.getState().patch).toHaveBeenLastCalledWith({ agentFailedSound: true })
    act(() => useSettings.setState({ agentTaskSounds: false }))
    expect(event()).toBeNull()
    expect(play).toHaveBeenCalledTimes(3)
  } finally {
    pause.mockRestore()
    play.mockRestore()
  }
})

it('allows background task alerts to be muted independently of macOS menu-bar progress', () => {
  platform.mac = false
  render(<SettingsView />)
  selectSection('agent')
  const toggle = screen.getByRole('button', { name: t('settings.agent.taskAlerts') })
  fireEvent.click(toggle)
  expect(useSettings.getState().patch).toHaveBeenCalledWith({ agentTaskAlerts: false })
  act(() => useSettings.setState({ agentEnabled: false }))
  expect((toggle as HTMLButtonElement).disabled).toBe(true)
})

it('groups menu-bar preferences in a macOS-only section and disables them with the agent', () => {
  render(<SettingsView />)
  const labels = [t('settings.agent.menuBar'), t('settings.agent.menuBarWindows'), t('settings.agent.menuBarRecentFiles')]
  selectSection('menuBar')
  const toggle = screen.getByRole('button', { name: t('settings.agent.menuBar') })
  expect(toggle.getAttribute('aria-pressed')).toBe('true')
  fireEvent.click(toggle)
  expect(useSettings.getState().patch).toHaveBeenCalledWith({ agentMenuBarProgress: false })
  expect(useSettings.getState().flush).toHaveBeenCalled()

  act(() => useSettings.setState({ agentEnabled: false }))
  for (const name of labels) expect((screen.getByRole('button', { name }) as HTMLButtonElement).disabled).toBe(true)
  cleanup()
  platform.mac = false
  useUi.setState({ settingsSection: 'general' })
  render(<SettingsView />)
  expect(screen.queryByRole('button', { name: t('settings.section.menuBar.label') })).toBeNull()
  selectSection('agent')
  expect(screen.queryByRole('button', { name: t('settings.agent.menuBar') })).toBeNull()
})

it('places the custom prompt under Agent with an 8000-character limit', () => {
  render(<SettingsView />)
  selectSection('agent')
  const prompt = screen.getByRole('textbox', { name: t('settings.agent.customPrompt') })
  expect(prompt.getAttribute('maxlength')).toBe('8000')
  fireEvent.change(prompt, { target: { value: 'Use tabs and keep diffs small.' } })
  expect(useSettings.getState().patch).toHaveBeenCalledWith({
    agentCustomPrompt: 'Use tabs and keep diffs small.',
  })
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

it('copies the full update failure from About after the toast expires', () => {
  const diagnostics = 'Tide v1.0.0 → v1.1.0\nexit=5'
  useUpdate.setState({ status: 'error', error: 'failed', diagnostics })
  render(<SettingsView />)
  selectSection('about')
  fireEvent.click(screen.getByRole('button', { name: t('agent.copy.error') }))
  expect(copyUpdateError).toHaveBeenCalledWith(diagnostics, t('settings.about.updates'))
})

it('shows incoming release notes from the update manifest in About', () => {
  useUpdate.setState({ info: { available: true, hasRelease: true, current: '1.0.0', latest: '9.0.0', publishedAt: '2026-11-27', notes: '- Export preferences to JSON' } as never })
  render(<SettingsView />)
  selectSection('about')
  expect(screen.getByRole('heading', { name: t('settings.about.changelog') })).toBeTruthy()
  expect(screen.getByText('Export preferences to JSON')).toBeTruthy()
})

it('keeps installed release notes collapsed until requested, even after an update check', () => {
  render(<SettingsView />)
  selectSection('about')
  const toggle = () => screen.getByRole('button', { name: new RegExp(t('settings.about.changelog')) })
  expect(toggle().getAttribute('aria-expanded')).toBe('false')
  act(() => useUpdate.setState({ info: { available: false, hasRelease: true, current: '1.0.0', latest: '1.0.0', publishedAt: '2026-11-27', notes: '- Installed changes' } as never }))
  expect(screen.queryByText('Installed changes')).toBeNull()
  fireEvent.click(toggle())
  expect(toggle().getAttribute('aria-expanded')).toBe('true')
  expect(screen.getByText('Installed changes')).toBeTruthy()
  fireEvent.click(toggle())
  expect(screen.queryByText('Installed changes')).toBeNull()
})

it('offers opt-in recovery independently from automatic file saves', () => {
  render(<SettingsView />)
  selectSection('editor')
  const toggle = screen.getByRole('switch', { name: t('settings.editor.recovery') })
  expect(toggle.getAttribute('aria-checked')).toBe('false')
  fireEvent.click(toggle)
  expect(useSettings.getState().patch).toHaveBeenLastCalledWith({ editorRecovery: true })
})

it('finds an editor preference without toggling it', () => {
  render(<SettingsView />)
  const before = useSettings.getState().wordWrap
  const search = screen.getByRole('searchbox', { name: t('settings.search') })
  fireEvent.change(search, { target: { value: t('settings.editor.wordWrap') } })
  fireEvent.keyDown(search, { key: 'Enter', isComposing: true })
  expect(useUi.getState().settingsSection).toBe('general')
  fireEvent.keyDown(search, { key: 'Enter' })
  expect(useUi.getState().settingsSection).toBe('editor')
  expect(screen.getByRole('button', { name: t('settings.editor.wordWrap') }).closest('[data-highlight]')).toBeTruthy()
  expect(useSettings.getState().wordWrap).toBe(before)
})

it('moves through search hits and restores the selected result without changing settings', () => {
  render(<SettingsView />)
  const nav = within(screen.getByRole('navigation'))
  const search = nav.getByRole('searchbox') as HTMLInputElement
  const query = t('settings.section.editor.label')
  fireEvent.change(search, { target: { value: query } })
  const options = nav.getAllByRole('option')
  fireEvent.keyDown(search, { key: 'ArrowDown', isComposing: true })
  expect(nav.getByRole('option', { selected: true })).toBe(options[0])
  fireEvent.keyDown(search, { key: 'ArrowDown' })
  expect(nav.getByRole('option', { selected: true })).toBe(options[1])
  fireEvent.keyDown(search, { key: 'Enter' })
  expect(search.value).toBe('')
  fireEvent.click(nav.getByText(t('settings.returnResults')))
  expect(search.value).toBe(query)
  expect(nav.getByRole('option', { selected: true }).textContent).toBe(options[1]!.textContent)
  fireEvent.keyDown(search, { key: 'ArrowUp' })
  expect(nav.getByRole('option', { selected: true }).textContent).toBe(options[0]!.textContent)
  fireEvent.change(search, { target: { value: 'zzzz-no-match' } })
  fireEvent.click(nav.getByText(t('commands.search.clear')))
  expect(search.value).toBe('')
  expect(useSettings.getState().patch).not.toHaveBeenCalled()
})

it('finds nested configuration controls without saving or importing', () => {
  render(<SettingsView />)
  const search = screen.getByRole('searchbox', { name: t('settings.search') })
  fireEvent.change(search, { target: { value: 'settings.json' } })
  fireEvent.keyDown(search, { key: 'Enter' })
  expect(useUi.getState().settingsSection).toBe('config')
  expect(screen.getByText('settings.json').closest('[data-highlight]')).toBeTruthy()
  expect(useSettings.getState().patch).not.toHaveBeenCalled()
})

it('filters modified preferences and resets only the selected setting', () => {
  useSettings.setState({ tabSize: 4, autoSave: false })
  render(<SettingsView />)
  fireEvent.click(screen.getByRole('button', { name: t('settings.modified') }))
  const nav = within(screen.getByRole('navigation'))
  expect(nav.queryByText(t('settings.editor.autoSave'))).toBeNull()
  const label = t('settings.editor.tabSize')
  fireEvent.click(nav.getByText(label))
  fireEvent.click(screen.getByRole('button', { name: t('settings.resetOne', { label }) }))
  expect(useSettings.getState().patch).toHaveBeenLastCalledWith({ tabSize: 2 })
})

it('offers the notification center switch in General', () => {
  render(<SettingsView />)
  fireEvent.click(screen.getByRole('switch', { name: t('settings.workspace.notifications'), checked: true }))
  expect(useSettings.getState().patch).toHaveBeenLastCalledWith({ notificationCenterEnabled: false })
})

it('keeps module switches out of navigation and disabled settings reachable', () => {
  render(<SettingsView />)
  const nav = within(screen.getByRole('navigation'))
  expect(nav.queryByRole('switch')).toBeNull()
  fireEvent.click(screen.getByRole('switch', { name: t('settings.gitIntegration') }))
  expect(useSettings.getState().patch).toHaveBeenLastCalledWith({ gitEnabled: false })
  act(() => useSettings.setState({ terminalEnabled: false }))
  selectSection('terminal')
  expect(useSettings.getState().patch).toHaveBeenCalledTimes(1)
  fireEvent.click(screen.getByRole('switch', { name: t('settings.terminal.enable'), checked: false }))
  expect(useSettings.getState().patch).toHaveBeenLastCalledWith({ terminalEnabled: true })
})
