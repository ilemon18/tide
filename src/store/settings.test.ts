// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { api, type AgentPermissionMode, type Settings } from '../lib/ipc'
import {
  AGENT_CUSTOM_PROMPT_MAX_CHARS,
  DEFAULT_SETTINGS,
  migrateSettings,
  SETTINGS_SCHEMA_VERSION,
  useSettings,
} from './settings'
import { applyCodeFontStyle, applyUiFontStyle, watchSystemTheme } from '../theme/apply'
import { setEditorLook } from '../editor/stateCache'
import { currentMemoryProfile, setMemoryProfile, subscribeMemoryProfile } from '../lib/memoryBudget'

vi.mock('../lib/ipc', () => ({
  api: { loadSettings: vi.fn(), saveSettings: vi.fn(), configRecovery: vi.fn().mockResolvedValue(undefined) },
  errorText: (error: unknown) => String(error),
}))
vi.mock('../theme/apply', async () => {
  const { paletteFor } = await import('../theme/palettes')
  // Resolve through the real resolver so assertions can check which palette the store handed the editor
  return { applyTheme: vi.fn((selection: never) => paletteFor(selection, false)), applyLigatures: vi.fn(),
    applyMonoFont: vi.fn(), applyUiFontSize: vi.fn(), applyCodeFontStyle: vi.fn(), applyUiFontStyle: vi.fn(),
    watchSystemTheme: vi.fn(), systemPrefersDark: () => false }
})
vi.mock('../editor/stateCache', () => ({ monoStack: () => 'monospace', setEditorLook: vi.fn() }))

let testTime = Date.now()
beforeEach(async () => {
  vi.useFakeTimers()
  // Each case starts beyond the settings broadcast echo window.
  vi.setSystemTime(testTime += 10_000)
  vi.clearAllMocks()
  setMemoryProfile('normal')
  useSettings.setState({ ...DEFAULT_SETTINGS, loaded: false })
  vi.mocked(api.loadSettings).mockResolvedValue({ ...DEFAULT_SETTINGS })
  vi.mocked(api.saveSettings).mockResolvedValue(undefined)
  await useSettings.getState().load()
})
afterEach(async () => {
  setMemoryProfile('normal')
  await vi.runAllTimersAsync()
  vi.useRealTimers()
})

describe('Git interface language', () => {
  it('defaults missing or invalid Git language settings to English and preserves supported values', async () => {
    const { gitLocale: _missing, ...legacy } = DEFAULT_SETTINGS
    vi.mocked(api.loadSettings).mockResolvedValue({ ...legacy, schemaVersion: 21 } as Settings)
    await useSettings.getState().load()
    expect(useSettings.getState().gitLocale).toBe('en')

    vi.mocked(api.loadSettings).mockResolvedValue({ ...DEFAULT_SETTINGS, gitLocale: 'de' } as unknown as Settings)
    await useSettings.getState().load()
    expect(useSettings.getState().gitLocale).toBe('en')

    vi.mocked(api.loadSettings).mockResolvedValue({ ...DEFAULT_SETTINGS, gitLocale: 'fr' })
    await useSettings.getState().load()
    expect(useSettings.getState().gitLocale).toBe('fr')
  })

  it('syncs the Git language preference across windows', () => {
    useSettings.getState().applyExternal({ ...DEFAULT_SETTINGS, gitLocale: 'ru' })
    expect(useSettings.getState().gitLocale).toBe('ru')
  })
})

it.each(['gitEnabled', 'terminalEnabled', 'dimUnusedImports', 'symbolRuler', 'agentMenuBarProgress'] as const)(
  'defaults missing %s on and preserves an explicit off', async key => {
    const legacy: Partial<Settings> = { ...DEFAULT_SETTINGS }
    if (key === 'agentMenuBarProgress') legacy.schemaVersion = 33
    delete legacy[key]
    vi.mocked(api.loadSettings).mockResolvedValue(legacy as Settings)
    await useSettings.getState().load()
    expect(useSettings.getState()[key]).toBe(true)

    vi.mocked(api.loadSettings).mockResolvedValue({ ...DEFAULT_SETTINGS, [key]: false })
    await useSettings.getState().load()
    expect(useSettings.getState()[key]).toBe(false)
  },
)

it('syncs menu-bar agent progress across windows', () => {
  useSettings.getState().applyExternal({ ...DEFAULT_SETTINGS, agentMenuBarProgress: false })
  expect(useSettings.getState().agentMenuBarProgress).toBe(false)
})

it('applies rapid module switches from a differently sized window without broadcasting them back', async () => {
  const { applyExternal } = useSettings.getState()
  const other = { ...DEFAULT_SETTINGS, sidebarWidth: 345, panelVisible: true, browserEnabled: true }
  const disabled = { ...other, terminalEnabled: false, gitEnabled: false, agentEnabled: false,
    browserEnabled: false, notificationCenterEnabled: false, goLiveEnabled: false }
  const changes: boolean[] = []
  const unsubscribe = useSettings.subscribe(s => changes.push(s.terminalEnabled))
  try {
    for (const next of [disabled, other, disabled, structuredClone(disabled)]) applyExternal(next)
    await useSettings.getState().flushAsync()
    expect(changes).toEqual([false, true, false])
    expect(useSettings.getState()).toMatchObject({ ...disabled,
      sidebarWidth: DEFAULT_SETTINGS.sidebarWidth, panelVisible: DEFAULT_SETTINGS.panelVisible })
    expect(api.saveSettings).not.toHaveBeenCalled()
  } finally {
    unsubscribe()
  }
})

describe('Font styling and rainbow preferences', () => {
  it('adds normal styling to legacy settings without resetting other fields', async () => {
    const raw = { ...DEFAULT_SETTINGS, schemaVersion: 17, fontFamily: 'fira', fontSize: 19 } as Partial<Settings>
    for (const key of ['fontWeight', 'fontItalic', 'uiFontWeight', 'uiFontItalic', 'rainbowBrackets'] as const) delete raw[key]
    vi.mocked(api.loadSettings).mockResolvedValue(raw as Settings)
    await useSettings.getState().load()
    expect(useSettings.getState()).toMatchObject({ schemaVersion: SETTINGS_SCHEMA_VERSION, fontFamily: 'fira', fontSize: 19,
      fontWeight: 400, fontItalic: false, uiFontWeight: 400, uiFontItalic: false, rainbowBrackets: true })
  })

  it('defaults malformed styling independently of unrelated preferences', async () => {
    vi.mocked(api.loadSettings).mockResolvedValue({ ...DEFAULT_SETTINGS, fontSize: 19, fontWeight: 350,
      uiFontWeight: 1000, fontItalic: 'yes', uiFontItalic: null, rainbowBrackets: 0 } as unknown as Settings)
    await useSettings.getState().load()
    expect(useSettings.getState()).toMatchObject({ fontSize: 19, fontWeight: 400, uiFontWeight: 400,
      fontItalic: false, uiFontItalic: false, rainbowBrackets: true })
  })

  it('persists independent styles immediately, restores them, and exports them with future fields', async () => {
    vi.mocked(api.loadSettings).mockResolvedValue({ ...DEFAULT_SETTINGS, futureTypography: { enabled: true } } as unknown as Settings)
    await useSettings.getState().load()
    const styles = { fontWeight: 700, fontItalic: true, uiFontWeight: 300, uiFontItalic: true, terminalFontWeight: 800, terminalFontItalic: true, rainbowBrackets: false }
    useSettings.getState().patch(styles)
    await vi.advanceTimersByTimeAsync(0)
    const saved = vi.mocked(api.saveSettings).mock.calls.at(-1)![0]
    expect(saved).toMatchObject(styles)
    expect(useSettings.getState().exportSettings()).toMatchObject({ ...styles, futureTypography: { enabled: true } })
    vi.mocked(api.loadSettings).mockResolvedValue(saved)
    useSettings.setState({ ...DEFAULT_SETTINGS })
    await useSettings.getState().load()
    expect(useSettings.getState()).toMatchObject(styles)
    expect(applyCodeFontStyle).toHaveBeenLastCalledWith(700, true)
    expect(applyUiFontStyle).toHaveBeenLastCalledWith(300, true)
  })

  it('syncs styles across windows and preserves them through theme changes', async () => {
    useSettings.setState({ sidebarWidth: 345 })
    useSettings.getState().applyExternal({ ...DEFAULT_SETTINGS, fontWeight: 600, fontItalic: true,
      uiFontWeight: 500, uiFontItalic: true, rainbowBrackets: false })
    expect(useSettings.getState()).toMatchObject({ sidebarWidth: 345, fontWeight: 600, fontItalic: true,
      uiFontWeight: 500, uiFontItalic: true, rainbowBrackets: false })
    expect(applyCodeFontStyle).toHaveBeenLastCalledWith(600, true)
    expect(applyUiFontStyle).toHaveBeenLastCalledWith(500, true)
    useSettings.getState().patch({ themeDark: 'nord', appearance: 'dark' })
    expect(setEditorLook).toHaveBeenLastCalledWith(useSettings.getState().palette, DEFAULT_SETTINGS.fontSize, DEFAULT_SETTINGS.fontFamily, 600, true)
    vi.mocked(watchSystemTheme).mock.calls.at(-1)![1](useSettings.getState().palette)
    expect(setEditorLook).toHaveBeenLastCalledWith(useSettings.getState().palette, DEFAULT_SETTINGS.fontSize, DEFAULT_SETTINGS.fontFamily, 600, true)
  })
})


describe('Activity bar visibility preferences', () => {
  it('restores defaults for missing and malformed switches while preserving saved values', async () => {
    expect(useSettings.getState()).toMatchObject({
      activityBarWelcomeVisible: true,
      activityBarGitVisible: true,
      activityBarStructureVisible: false,
    })
    const legacy = { ...DEFAULT_SETTINGS, schemaVersion: 15 } as Partial<Settings>
    delete legacy.activityBarWelcomeVisible
    delete legacy.activityBarGitVisible
    delete legacy.activityBarStructureVisible
    vi.mocked(api.loadSettings).mockResolvedValue({ ...legacy, fontSize: 18 } as Settings)
    await useSettings.getState().load()
    expect(useSettings.getState()).toMatchObject({
      activityBarWelcomeVisible: true,
      activityBarGitVisible: true,
      activityBarStructureVisible: false,
      schemaVersion: SETTINGS_SCHEMA_VERSION,
      fontSize: 18,
    })
    vi.mocked(api.loadSettings).mockResolvedValue({
      ...DEFAULT_SETTINGS,
      activityBarGitVisible: 'broken',
      activityBarStructureVisible: 'broken',
    } as unknown as Settings)
    await useSettings.getState().load()
    expect(useSettings.getState()).toMatchObject({ activityBarGitVisible: true, activityBarStructureVisible: false })
    vi.mocked(api.loadSettings).mockResolvedValue({ ...DEFAULT_SETTINGS, activityBarGitVisible: false })
    await useSettings.getState().load()
    expect(useSettings.getState().activityBarGitVisible).toBe(false)
  })

  it('persists visibility and syncs it across windows without changing local layout', async () => {
    useSettings.getState().patch({ activityBarStructureVisible: true })
    await vi.advanceTimersByTimeAsync(400)
    expect(api.saveSettings).toHaveBeenLastCalledWith(expect.objectContaining({ activityBarStructureVisible: true }))
    useSettings.setState({ sidebarWidth: 345 })
    useSettings.getState().applyExternal({ ...DEFAULT_SETTINGS, activityBarStructureVisible: false })
    expect(useSettings.getState()).toMatchObject({ activityBarStructureVisible: false, sidebarWidth: 345 })
  })
})

describe('Favorite files visibility preference', () => {
  it('defaults missing and malformed values on while preserving an explicit off choice', async () => {
    const { favoriteFilesVisible: _missing, ...legacy } = DEFAULT_SETTINGS
    vi.mocked(api.loadSettings).mockResolvedValue({ ...legacy, schemaVersion: 26 } as Settings)
    await useSettings.getState().load()
    expect(useSettings.getState()).toMatchObject({
      favoriteFilesVisible: true,
      schemaVersion: SETTINGS_SCHEMA_VERSION,
    })

    vi.mocked(api.loadSettings).mockResolvedValue({
      ...DEFAULT_SETTINGS,
      favoriteFilesVisible: 'broken',
    } as unknown as Settings)
    await useSettings.getState().load()
    expect(useSettings.getState().favoriteFilesVisible).toBe(true)

    vi.mocked(api.loadSettings).mockResolvedValue({ ...DEFAULT_SETTINGS, favoriteFilesVisible: false })
    await useSettings.getState().load()
    expect(useSettings.getState().favoriteFilesVisible).toBe(false)
  })
})

describe('Inline Git blame default', () => {
  it('starts new installs on while keeping an existing saved choice', async () => {
    expect(DEFAULT_SETTINGS.inlineBlame).toBe(true)
    expect(useSettings.getState().inlineBlame).toBe(true)

    vi.mocked(api.loadSettings).mockResolvedValue({ ...DEFAULT_SETTINGS, schemaVersion: 27, inlineBlame: false })
    await useSettings.getState().load()
    expect(useSettings.getState()).toMatchObject({ inlineBlame: false, schemaVersion: SETTINGS_SCHEMA_VERSION })

    vi.mocked(api.loadSettings).mockResolvedValue({ ...DEFAULT_SETTINGS, schemaVersion: 27, inlineBlame: true })
    await useSettings.getState().load()
    expect(useSettings.getState().inlineBlame).toBe(true)
  })
})

describe('Go Live preference', () => {
  it('defaults on, normalizes malformed values, persists immediately and syncs off', async () => {
    expect(DEFAULT_SETTINGS.goLiveEnabled).toBe(true)
    const legacy = { ...DEFAULT_SETTINGS, schemaVersion: 17 } as Partial<Settings>
    delete legacy.goLiveEnabled
    vi.mocked(api.loadSettings).mockResolvedValue({ ...legacy, fontSize: 18 } as Settings)
    await useSettings.getState().load()
    expect(useSettings.getState()).toMatchObject({
      goLiveEnabled: true,
      schemaVersion: SETTINGS_SCHEMA_VERSION,
      fontSize: 18,
    })

    vi.mocked(api.loadSettings).mockResolvedValue({
      ...DEFAULT_SETTINGS,
      goLiveEnabled: 'broken',
    } as unknown as Settings)
    await useSettings.getState().load()
    expect(useSettings.getState().goLiveEnabled).toBe(true)

    useSettings.getState().patch({ goLiveEnabled: false })
    await vi.advanceTimersByTimeAsync(0)
    expect(api.saveSettings).toHaveBeenLastCalledWith(expect.objectContaining({ goLiveEnabled: false }))

    // Model a later external window update, after our own broadcast echo has expired.
    await vi.advanceTimersByTimeAsync(10_000)
    useSettings.setState({ sidebarWidth: 345, goLiveEnabled: true })
    useSettings.getState().applyExternal({ ...DEFAULT_SETTINGS, goLiveEnabled: false })
    expect(useSettings.getState()).toMatchObject({ goLiveEnabled: false, sidebarWidth: 345 })
  })

  it('keeps an explicitly disabled Go Live through a schema upgrade', async () => {
    vi.mocked(api.loadSettings).mockResolvedValue({
      ...DEFAULT_SETTINGS,
      schemaVersion: 23,
      goLiveEnabled: false,
    })
    await useSettings.getState().load()
    expect(useSettings.getState()).toMatchObject({
      goLiveEnabled: false,
      schemaVersion: SETTINGS_SCHEMA_VERSION,
    })
    await vi.advanceTimersByTimeAsync(400)
    expect(api.saveSettings).toHaveBeenLastCalledWith(expect.objectContaining({
      goLiveEnabled: false,
      schemaVersion: SETTINGS_SCHEMA_VERSION,
    }))
  })
})

describe('Agent preference persistence', () => {
  it.each([
    { agentDefaultProvider: 'codex' },
    { agentDefaultModel: '' },
    { agentDefaultEffort: '' },
    { agentDefaultPermissionMode: 'full-access' as const },
    { agentCustomPrompt: 'Use tabs and keep diffs small.' },
  ])('writes each Agent default immediately: %j', async (patch) => {
    useSettings.getState().patch(patch)
    await vi.advanceTimersByTimeAsync(0)
    expect(api.saveSettings).toHaveBeenCalledTimes(1)
    expect(api.saveSettings).toHaveBeenCalledWith(expect.objectContaining(patch))
  })

  it.each(['read-only', 'workspace-write', 'full-access'] as const)(
    'restores the model, effort and %s permissions after reloading settings', async (mode) => {
    let disk: Settings = { ...DEFAULT_SETTINGS }
    vi.mocked(api.saveSettings).mockImplementation(async (next) => { disk = structuredClone(next) })
    vi.mocked(api.loadSettings).mockImplementation(async () => structuredClone(disk))
    useSettings.getState().patch({ agentDefaultProvider: 'codex', agentDefaultModel: 'custom-model',
      agentDefaultEffort: 'high', agentDefaultPermissionMode: mode })
    await vi.advanceTimersByTimeAsync(0)
    useSettings.setState({ ...DEFAULT_SETTINGS, loaded: false })
    await useSettings.getState().load()
    expect(useSettings.getState()).toMatchObject({ loaded: true, agentDefaultProvider: 'codex',
      agentDefaultModel: 'custom-model', agentDefaultEffort: 'high', agentDefaultPermissionMode: mode })
  })

  it('persists Default as empty strings across a reload', async () => {
    useSettings.getState().patch({ agentDefaultProvider: 'codex', agentDefaultModel: 'custom-model', agentDefaultEffort: 'high' })
    useSettings.getState().patch({ agentDefaultModel: '', agentDefaultEffort: '' })
    await vi.advanceTimersByTimeAsync(0)
    const saved = vi.mocked(api.saveSettings).mock.calls.at(-1)![0]
    expect(saved).toMatchObject({ agentDefaultProvider: 'codex', agentDefaultModel: '', agentDefaultEffort: '' })
    vi.mocked(api.loadSettings).mockResolvedValue(structuredClone(saved))
    useSettings.setState({ agentDefaultModel: 'stale-model', agentDefaultEffort: 'low' })
    await useSettings.getState().load()
    expect(useSettings.getState()).toMatchObject({ agentDefaultModel: '', agentDefaultEffort: '' })
  })

  it('serializes rapid choices and keeps the most recent value on disk', async () => {
    let finishFirst!: () => void
    vi.mocked(api.saveSettings).mockImplementationOnce(() => new Promise<void>((resolve) => { finishFirst = resolve }))
    useSettings.getState().patch({ agentDefaultPermissionMode: 'read-only' })
    await vi.advanceTimersByTimeAsync(0)
    useSettings.getState().patch({ agentDefaultPermissionMode: 'full-access' })
    await vi.advanceTimersByTimeAsync(0)
    expect(api.saveSettings).toHaveBeenCalledTimes(1)
    finishFirst()
    await vi.advanceTimersByTimeAsync(0)
    expect(api.saveSettings).toHaveBeenCalledTimes(2)
    expect(api.saveSettings).toHaveBeenLastCalledWith(expect.objectContaining({ agentDefaultPermissionMode: 'full-access' }))
  })

  it('syncs Agent preferences across windows while keeping local layout', async () => {
    useSettings.setState({ sidebarWidth: 333 })
    useSettings.getState().patch({ panelHeight: 444, activityBarGitVisible: false })
    const next: Settings = { ...DEFAULT_SETTINGS, agentDefaultProvider: 'claude',
      agentDefaultModel: 'claude-model', agentDefaultEffort: 'high', agentDefaultPermissionMode: 'read-only', terminalEnabled: false }
    useSettings.getState().applyExternal(next)
    await vi.advanceTimersByTimeAsync(0)
    expect(api.saveSettings).not.toHaveBeenCalled()
    expect(useSettings.getState()).toMatchObject({ agentDefaultProvider: 'claude', agentDefaultModel: 'claude-model',
      agentDefaultEffort: 'high', agentDefaultPermissionMode: 'read-only', sidebarWidth: 333, panelHeight: 444,
      activityBarGitVisible: false, terminalEnabled: false })
    await vi.advanceTimersByTimeAsync(400)
    expect(api.saveSettings).toHaveBeenCalledTimes(1)
    expect(api.saveSettings).toHaveBeenCalledWith(expect.objectContaining({
      ...next, sidebarWidth: 333, panelHeight: 444, activityBarGitVisible: false,
    }))
  })

  it('flushes the latest sidebar width immediately after a drag commit', async () => {
    useSettings.getState().patch({ sidebarWidth: 368 })
    useSettings.getState().flush()
    await vi.advanceTimersByTimeAsync(0)
    expect(api.saveSettings).toHaveBeenCalledWith(expect.objectContaining({ sidebarWidth: 368 }))
  })

  it('rounds fractional layout geometry at the settings IPC boundary', async () => {
    useSettings.getState().patch({
      sidebarWidth: 245.3663787841797,
      panelHeight: 320.7,
      agentComposerHeight: 120.4,
    })
    await useSettings.getState().flushAsync()

    expect(api.saveSettings).toHaveBeenLastCalledWith(expect.objectContaining({
      sidebarWidth: 245,
      panelHeight: 321,
      agentComposerHeight: 120,
    }))
    // The in-memory values stay fractional so splitter dragging remains smooth.
    expect(useSettings.getState()).toMatchObject({
      sidebarWidth: 245.3663787841797,
      panelHeight: 320.7,
      agentComposerHeight: 120.4,
    })
  })

  it('ignores an older self echo after a newer permission selection', async () => {
    useSettings.getState().patch({ agentDefaultPermissionMode: 'read-only' })
    await vi.advanceTimersByTimeAsync(0)
    const older = vi.mocked(api.saveSettings).mock.calls.at(-1)![0]
    useSettings.getState().patch({ agentDefaultPermissionMode: 'full-access' })
    await vi.advanceTimersByTimeAsync(0)
    useSettings.getState().applyExternal(older)
    expect(useSettings.getState().agentDefaultPermissionMode).toBe('full-access')
    expect(api.saveSettings).toHaveBeenCalledTimes(2)
  })
})

describe('Custom providers', () => {
  it('defaults to none and normalizes whatever an imported config carries', async () => {
    expect(useSettings.getState().customProviders).toEqual([])
    vi.mocked(api.loadSettings).mockResolvedValue({
      ...DEFAULT_SETTINGS,
      customProviders: [
        { id: 'cp-1', name: 'Company', cli: 'claude', baseUrl: 'https://x.com/v1',
          models: [{ id: 'glm-5.2' }], apiKey: 'sk-leak' },
        { id: 'cp-2', name: 'Bad', baseUrl: 'file:///etc/passwd' },
      ],
    } as unknown as Settings)
    await useSettings.getState().load()
    const [first, second] = useSettings.getState().customProviders
    expect(first).toMatchObject({ id: 'cp-1', name: 'Company', baseUrl: 'https://x.com/v1' })
    expect(first.models.map((model) => model.id)).toEqual(['glm-5.2'])
    // A non-http URL never reaches a spawned CLI.
    expect(second.baseUrl).toBe('')
    // The leaked key is dropped on the way in and never written back.
    expect(JSON.stringify(useSettings.getState().exportSettings())).not.toContain('sk-leak')
  })

  it('persists immediately and syncs across windows without touching layout', async () => {
    useSettings.getState().patch({
      customProviders: [
        { id: 'cp-1', name: 'Company', cli: 'claude', enabled: true, baseUrl: '',
          hasApiKey: false, wireApi: 'responses', models: [] },
      ],
    })
    await vi.advanceTimersByTimeAsync(0)
    expect(api.saveSettings).toHaveBeenLastCalledWith(
      expect.objectContaining({ customProviders: [expect.objectContaining({ id: 'cp-1' })] }),
    )

    useSettings.setState({ sidebarWidth: 345 })
    useSettings.getState().applyExternal({
      ...DEFAULT_SETTINGS,
      customProviders: [
        { id: 'cp-2', name: 'Other', cli: 'codex', enabled: true, baseUrl: '',
          hasApiKey: true, wireApi: 'chat', models: [] },
      ],
    })
    expect(useSettings.getState()).toMatchObject({ sidebarWidth: 345 })
    expect(useSettings.getState().customProviders.map((p) => p.id)).toEqual(['cp-2'])
  })

  it('treats a structurally identical list as unchanged so echoes are not misread', async () => {
    const list = [
      { id: 'cp-1', name: 'Company', cli: 'claude' as const, enabled: true, baseUrl: '',
        hasApiKey: false, wireApi: 'responses' as const, models: [{ id: 'm', efforts: ['low'] }] },
    ]
    useSettings.getState().patch({ customProviders: list })
    await vi.advanceTimersByTimeAsync(0)
    const writes = vi.mocked(api.saveSettings).mock.calls.length
    // The broadcast echoing the same content must not be treated as another window's change.
    useSettings.getState().applyExternal({ ...DEFAULT_SETTINGS, customProviders: structuredClone(list) })
    expect(vi.mocked(api.saveSettings).mock.calls.length).toBe(writes)
  })
})

describe('Appearance mode and palette slots', () => {
  it('follows the system by default with Tide by day and Dark Modern by night', () => {
    expect(useSettings.getState()).toMatchObject({
      appearance: 'system',
      themeLight: 'tide',
      themeDark: 'dark-modern',
    })
  })

  it('migrates a legacy light theme into the day slot and pins the light side', async () => {
    const { appearance: _a, themeLight: _l, themeDark: _d, ...legacy } = DEFAULT_SETTINGS
    vi.mocked(api.loadSettings).mockResolvedValue({ ...legacy, theme: 'solarized-light', schemaVersion: 17 } as unknown as Settings)
    await useSettings.getState().load()
    expect(useSettings.getState()).toMatchObject({
      appearance: 'light',
      themeLight: 'solarized-light',
      themeDark: 'dark-modern',
    })
  })

  it('migrates a legacy dark theme into the night slot and pins the dark side', async () => {
    const { appearance: _a, themeLight: _l, themeDark: _d, ...legacy } = DEFAULT_SETTINGS
    vi.mocked(api.loadSettings).mockResolvedValue({ ...legacy, theme: 'nord', schemaVersion: 17 } as unknown as Settings)
    await useSettings.getState().load()
    expect(useSettings.getState()).toMatchObject({ appearance: 'dark', themeDark: 'nord', themeLight: 'tide' })
  })

  it('keeps following the system when the saved legacy theme was system', async () => {
    const { appearance: _a, themeLight: _l, themeDark: _d, ...legacy } = DEFAULT_SETTINGS
    vi.mocked(api.loadSettings).mockResolvedValue({ ...legacy, theme: 'system', schemaVersion: 17 } as unknown as Settings)
    await useSettings.getState().load()
    expect(useSettings.getState()).toMatchObject({ appearance: 'system', themeLight: 'tide', themeDark: 'dark-modern' })
  })

  it('sends a palette added by a newer build on the wrong side back to that side default', async () => {
    vi.mocked(api.loadSettings).mockResolvedValue({
      ...DEFAULT_SETTINGS, themeLight: 'dracula', themeDark: 'tide',
    } as Settings)
    await useSettings.getState().load()
    expect(useSettings.getState()).toMatchObject({ themeLight: 'tide', themeDark: 'dark-modern' })
  })

  it('writes the appearance immediately and syncs it across windows', async () => {
    useSettings.getState().setAppearance('dark')
    await vi.advanceTimersByTimeAsync(0)
    expect(api.saveSettings).toHaveBeenLastCalledWith(expect.objectContaining({ appearance: 'dark' }))

    useSettings.setState({ sidebarWidth: 345 })
    useSettings.getState().applyExternal({ ...DEFAULT_SETTINGS, appearance: 'light', themeLight: 'github-light' })
    expect(useSettings.getState()).toMatchObject({ appearance: 'light', themeLight: 'github-light', sidebarWidth: 345 })
  })

  it('pins the matching side when a palette is picked for a slot', () => {
    useSettings.getState().setThemeFor('dark', 'monokai')
    expect(useSettings.getState()).toMatchObject({ appearance: 'dark', themeDark: 'monokai' })
    useSettings.getState().setThemeFor('light', 'github-light')
    expect(useSettings.getState()).toMatchObject({ appearance: 'light', themeLight: 'github-light', themeDark: 'monokai' })
  })

  it('toggles to the opposite of what is on screen and never repeats the current side', () => {
    useSettings.getState().setAppearance('system')
    // The mocked resolver reports the light side for system, so a toggle pins the dark side
    useSettings.getState().toggleAppearance()
    expect(useSettings.getState().appearance).toBe('dark')
    useSettings.getState().toggleAppearance()
    expect(useSettings.getState().appearance).toBe('light')
  })

  it('cycles system -> light -> dark -> system', () => {
    useSettings.getState().setAppearance('system')
    useSettings.getState().cycleAppearance()
    expect(useSettings.getState().appearance).toBe('light')
    useSettings.getState().cycleAppearance()
    expect(useSettings.getState().appearance).toBe('dark')
    useSettings.getState().cycleAppearance()
    expect(useSettings.getState().appearance).toBe('system')
  })

  it.each([
    ['liquid-glass-light', 'liquid-glass-dark'],
    ['one-ui-9-light', 'one-ui-9-dark'],
  ] as const)('persists %s and %s and accepts them from another window', async (themeLight, themeDark) => {
    useSettings.getState().setThemeFor('light', themeLight)
    useSettings.getState().setThemeFor('dark', themeDark)
    useSettings.getState().setAppearance('system')
    await vi.advanceTimersByTimeAsync(0)
    const saved = vi.mocked(api.saveSettings).mock.calls.at(-1)![0]
    const pair = { appearance: 'system', themeLight, themeDark }
    expect(saved).toMatchObject(pair)
    // Simulate a later broadcast, outside the store's self-echo window.
    await vi.advanceTimersByTimeAsync(10_000)
    useSettings.getState().applyExternal(DEFAULT_SETTINGS)
    expect(useSettings.getState().themeLight).toBe('tide')
    useSettings.getState().applyExternal(saved)
    expect(useSettings.getState()).toMatchObject(pair)
  })

  it('repaints with the selected slot and stops persisting the retired theme key', async () => {
    useSettings.getState().setThemeFor('dark', 'gruvbox-dark')
    await vi.advanceTimersByTimeAsync(0)
    const saved = vi.mocked(api.saveSettings).mock.calls.at(-1)?.[0] as Record<string, unknown>
    expect(saved).toMatchObject({ appearance: 'dark', themeDark: 'gruvbox-dark' })
    expect(saved).not.toHaveProperty('theme')
    expect(useSettings.getState().palette.id).toBe('gruvbox-dark')
  })
})

describe('Automatic update preference', () => {
  it('adds the disabled default when loading an older settings schema', async () => {
    const { autoUpdate: _omitted, ...legacy } = DEFAULT_SETTINGS
    vi.mocked(api.loadSettings).mockResolvedValue({ ...legacy, schemaVersion: 11 } as Settings)
    await useSettings.getState().load()
    expect(useSettings.getState().autoUpdate).toBe(false)
    expect(useSettings.getState().schemaVersion).toBe(SETTINGS_SCHEMA_VERSION)
  })
})

it('enables editor recovery only on explicit opt-in, independently of auto-save', () => {
  expect(migrateSettings({ schemaVersion: 32, autoSave: true } as Settings).editorRecovery).toBe(false)
  expect(migrateSettings({ schemaVersion: 34, agentMenuBarProgress: false } as Settings)).toMatchObject({
    editorRecovery: false, agentMenuBarProgress: false, schemaVersion: SETTINGS_SCHEMA_VERSION,
  })
  expect(migrateSettings({ ...DEFAULT_SETTINGS, editorRecovery: true })).toMatchObject({
    editorRecovery: true, autoSave: false,
  })
  expect(migrateSettings({ editorRecovery: 'true' } as unknown as Settings).editorRecovery).toBe(false)
})

describe('Automatic save preference', () => {
  it('adds the disabled default when loading an older settings schema', async () => {
    const { autoSave: _omitted, ...legacy } = DEFAULT_SETTINGS
    vi.mocked(api.loadSettings).mockResolvedValue({ ...legacy, schemaVersion: 12 } as Settings)
    await useSettings.getState().load()
    expect(useSettings.getState().autoSave).toBe(false)
  })

})

describe('Agent history preference', () => {
  it('defaults to enabled and adds the enabled default for older settings', async () => {
    expect(useSettings.getState().agentHistoryEnabled).toBe(true)
    const { agentHistoryEnabled: _omitted, ...legacy } = DEFAULT_SETTINGS
    vi.mocked(api.loadSettings).mockResolvedValue({ ...legacy, schemaVersion: 12 } as Settings)
    await useSettings.getState().load()
    expect(useSettings.getState().agentHistoryEnabled).toBe(true)
    expect(useSettings.getState().schemaVersion).toBe(SETTINGS_SCHEMA_VERSION)
  })

  it('persists disabled state and synchronizes it across windows', async () => {
    useSettings.getState().patch({ agentHistoryEnabled: false })
    await vi.advanceTimersByTimeAsync(400)
    expect(api.saveSettings).toHaveBeenCalledWith(expect.objectContaining({ agentHistoryEnabled: false }))
    useSettings.getState().applyExternal({ ...DEFAULT_SETTINGS, agentHistoryEnabled: false })
    expect(useSettings.getState().agentHistoryEnabled).toBe(false)
  })
})

describe('Agent browser preference', () => {
  it('stays off for older settings instead of turning a network surface on', async () => {
    expect(useSettings.getState().browserEnabled).toBe(false)
    const { browserEnabled: _omitted, ...legacy } = DEFAULT_SETTINGS
    vi.mocked(api.loadSettings).mockResolvedValue({ ...legacy, schemaVersion: 24 } as Settings)
    await useSettings.getState().load()
    expect(useSettings.getState().browserEnabled).toBe(false)
    expect(useSettings.getState().schemaVersion).toBe(SETTINGS_SCHEMA_VERSION)
  })

  it('repairs a damaged value to off and keeps an explicit on', async () => {
    vi.mocked(api.loadSettings).mockResolvedValue(
      { ...DEFAULT_SETTINGS, browserEnabled: 'yes' } as unknown as Settings,
    )
    await useSettings.getState().load()
    expect(useSettings.getState().browserEnabled).toBe(false)

    useSettings.getState().patch({ browserEnabled: true })
    await vi.advanceTimersByTimeAsync(400)
    expect(api.saveSettings).toHaveBeenCalledWith(expect.objectContaining({ browserEnabled: true }))
    useSettings.getState().applyExternal({ ...DEFAULT_SETTINGS, browserEnabled: true })
    expect(useSettings.getState().browserEnabled).toBe(true)
  })
})

describe('Agent settings migration', () => {
  it('hides the old default microphone without discarding configured voice preferences', () => {
    const agentVoice = { ...DEFAULT_SETTINGS.agentVoice, showButton: true }
    const legacy = { ...DEFAULT_SETTINGS, schemaVersion: 42, agentVoice }
    expect(migrateSettings(legacy).agentVoice.showButton).toBe(false)
    expect(migrateSettings({ ...DEFAULT_SETTINGS, agentVoice }).agentVoice.showButton).toBe(true)
    for (const showButton of [true, false]) {
      const configured = { ...agentVoice, providerId: 'custom', model: 'gpt-transcribe', showButton }
      expect(migrateSettings({ ...legacy, agentVoice: configured }).agentVoice).toEqual(configured)
    }
  })

  it('defaults the custom prompt to empty and clamps malformed or oversized values', async () => {
    expect(DEFAULT_SETTINGS.agentCustomPrompt).toBe('')

    const { agentCustomPrompt: _omitted, ...legacy } = DEFAULT_SETTINGS
    vi.mocked(api.loadSettings).mockResolvedValue({
      ...legacy,
      schemaVersion: 28,
      fontSize: 17,
    } as unknown as Settings)
    await useSettings.getState().load()
    expect(useSettings.getState()).toMatchObject({
      agentCustomPrompt: '',
      schemaVersion: SETTINGS_SCHEMA_VERSION,
      fontSize: 17,
    })

    vi.mocked(api.loadSettings).mockResolvedValue({
      ...DEFAULT_SETTINGS,
      agentCustomPrompt: 7,
    } as unknown as Settings)
    await useSettings.getState().load()
    expect(useSettings.getState().agentCustomPrompt).toBe('')

    vi.mocked(api.loadSettings).mockResolvedValue({
      ...DEFAULT_SETTINGS,
      agentCustomPrompt: 'x'.repeat(AGENT_CUSTOM_PROMPT_MAX_CHARS + 20),
    })
    await useSettings.getState().load()
    expect(useSettings.getState().agentCustomPrompt).toHaveLength(AGENT_CUSTOM_PROMPT_MAX_CHARS)
  })

  it('syncs the custom prompt across windows', async () => {
    await vi.advanceTimersByTimeAsync(10_000)
    useSettings.getState().applyExternal({
      ...DEFAULT_SETTINGS,
      agentCustomPrompt: 'Shared instructions',
    })
    expect(useSettings.getState().agentCustomPrompt).toBe('Shared instructions')
  })

  it.each([
    { saved: undefined, expected: 90 },
    { saved: 60, expected: 90 },
    { saved: 80, expected: 90 },
    { saved: 90, expected: 90 },
    { saved: 150, expected: 150 },
    { saved: 600, expected: 600 },
  ])('normalizes composer height $saved to $expected without resetting other preferences', async ({ saved, expected }) => {
    const { agentComposerHeight: _omitted, ...legacy } = DEFAULT_SETTINGS
    vi.mocked(api.loadSettings).mockResolvedValue({ ...legacy, fontSize: 17,
      ...(saved === undefined ? {} : { agentComposerHeight: saved }) } as Settings)
    await useSettings.getState().load()
    expect(useSettings.getState()).toMatchObject({ agentComposerHeight: expected, fontSize: 17 })
  })

  it('adds workspace-write to v10 settings and preserves known and unknown values', async () => {
    const { agentDefaultPermissionMode: _omitted, ...legacy } = DEFAULT_SETTINGS
    // Legacy IPC data intentionally omits the field required by the current Settings DTO.
    vi.mocked(api.loadSettings).mockResolvedValue({ ...legacy, schemaVersion: 10, fontSize: 17,
      agentDefaultProvider: 'codex', agentDefaultModel: 'custom-model', agentDefaultEffort: 'high',
      futurePreference: { enabled: true } } as unknown as Settings)
    await useSettings.getState().load()
    await vi.advanceTimersByTimeAsync(400)
    expect(api.saveSettings).toHaveBeenLastCalledWith(expect.objectContaining({ schemaVersion: SETTINGS_SCHEMA_VERSION,
      agentDefaultPermissionMode: 'workspace-write', fontSize: 17, agentDefaultProvider: 'codex',
      agentDefaultModel: 'custom-model', agentDefaultEffort: 'high', futurePreference: { enabled: true } }))
  })

  it.each(['unsupported', '', null, 7])(
    'falls back from invalid permissions %j without resetting other settings', async (invalid) => {
    vi.mocked(api.loadSettings).mockResolvedValue({ ...DEFAULT_SETTINGS, fontSize: 17,
      agentDefaultModel: 'custom-model', agentDefaultPermissionMode: invalid as AgentPermissionMode })
    await useSettings.getState().load()
    expect(useSettings.getState()).toMatchObject({ agentDefaultPermissionMode: 'workspace-write',
      fontSize: 17, agentDefaultModel: 'custom-model' })
  })
})


describe('Shortcut settings', () => {
  it('migrates legacy settings to empty overrides without resetting other preferences', async () => {
    const { shortcutPreset: _preset, shortcutOverrides: _missing, ...legacy } = DEFAULT_SETTINGS
    vi.mocked(api.loadSettings).mockResolvedValue({ ...legacy, schemaVersion: 13, fontSize: 19 } as Settings)
    await useSettings.getState().load()
    expect(useSettings.getState()).toMatchObject({ schemaVersion: SETTINGS_SCHEMA_VERSION, shortcutPreset: 'vscode', shortcutOverrides: {}, fontSize: 19 })
  })

  it('writes transferred ownership immediately and restores explicit unbinding after reload', async () => {
    const shortcutOverrides = { 'agent.ask': ['Mod+Shift+p'], 'view.commands': [], futureCommand: ['Mod+Shift+i'] }
    useSettings.getState().patch({ shortcutPreset: 'idea', shortcutOverrides })
    await vi.advanceTimersByTimeAsync(0)
    expect(api.saveSettings).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ shortcutOverrides }))
    const saved = structuredClone(vi.mocked(api.saveSettings).mock.calls[0][0])
    vi.mocked(api.loadSettings).mockResolvedValue(saved)
    useSettings.setState({ shortcutPreset: 'vscode', shortcutOverrides: {} })
    await useSettings.getState().load()
    expect(useSettings.getState().shortcutPreset).toBe('idea')
    expect(useSettings.getState().shortcutOverrides).toEqual(shortcutOverrides)
  })

  it('applies external key changes without saving them again or resetting local geometry', async () => {
    const shortcutOverrides = { 'view.commands': [], 'agent.ask': ['Mod+Shift+p'] }
    useSettings.setState({ shortcutOverrides, sidebarWidth: 333 })
    useSettings.getState().applyExternal({ ...DEFAULT_SETTINGS, shortcutOverrides: {
      'agent.ask': ['Mod+Shift+p'], 'view.commands': [],
    } })
    await vi.advanceTimersByTimeAsync(0)
    expect(api.saveSettings).not.toHaveBeenCalled()
    useSettings.getState().applyExternal({ ...DEFAULT_SETTINGS, shortcutPreset: 'idea', shortcutOverrides: { 'agent.ask': [] } })
    await vi.advanceTimersByTimeAsync(0)
    expect(useSettings.getState()).toMatchObject({ shortcutPreset: 'idea', shortcutOverrides: { 'agent.ask': [] }, sidebarWidth: 333 })
    expect(api.saveSettings).not.toHaveBeenCalled()
  })

  it('ignores a cloned echo of a recent write without rolling back a newer binding', async () => {
    useSettings.getState().patch({ shortcutOverrides: { 'agent.ask': ['Mod+Shift+i'] } })
    await vi.advanceTimersByTimeAsync(0)
    const old = structuredClone(vi.mocked(api.saveSettings).mock.calls[0][0])
    useSettings.getState().patch({ shortcutOverrides: { 'agent.ask': ['Mod+Shift+l'] } })
    await vi.advanceTimersByTimeAsync(0)
    useSettings.getState().applyExternal(old)
    expect(useSettings.getState().shortcutOverrides).toEqual({ 'agent.ask': ['Mod+Shift+l'] })
    expect(api.saveSettings).toHaveBeenCalledTimes(2)
  })
})

describe('Configuration import and forward compatibility', () => {
  it('falls back from timestamps outside the calendar range without resetting other imports', async () => {
    await useSettings.getState().importSettings({ ...DEFAULT_SETTINGS, fontSize: 20,
      configBackupLastAt: 1e30, futureSetting: { enabled: true } } as Settings)
    expect(useSettings.getState()).toMatchObject({ fontSize: 20, configBackupLastAt: 0 })
    expect(api.saveSettings).toHaveBeenLastCalledWith(expect.objectContaining({
      configBackupLastAt: 0, futureSetting: { enabled: true },
    }))
  })
  it('normalizes damaged fields individually, preserves future fields and schema, and saves a recovery copy first', async () => {
    useSettings.getState().patch({ fontSize: 18 })
    await useSettings.getState().importSettings({ schemaVersion: 99, fontSize: 'broken', wordWrap: false,
      uiFontSize: -8, terminalScrollback: null, configBackupInterval: 'unknown',
      shortcutOverrides: { 'agent.ask': [], futureCommand: ['Mod+Shift+i'] },
      futureSetting: { value: 42 }, patch: 'untrusted' } as unknown as Settings)
    await vi.advanceTimersByTimeAsync(0)
    expect(api.configRecovery).toHaveBeenCalledWith(expect.objectContaining({ fontSize: 18 }))
    expect(useSettings.getState()).toMatchObject({ schemaVersion: 99, fontSize: DEFAULT_SETTINGS.fontSize,
      uiFontSize: DEFAULT_SETTINGS.uiFontSize, wordWrap: false, configBackupEnabled: false })
    expect(typeof useSettings.getState().patch).toBe('function')
    expect(api.saveSettings).toHaveBeenLastCalledWith(expect.objectContaining({ schemaVersion: 99,
      futureSetting: { value: 42 }, shortcutOverrides: { 'agent.ask': [], futureCommand: ['Mod+Shift+i'] } }))
  })
  it('keeps settings unchanged when the recovery copy cannot be saved', async () => {
    vi.mocked(api.configRecovery).mockRejectedValueOnce(new Error('disk full'))
    await expect(useSettings.getState().importSettings({ ...DEFAULT_SETTINGS, fontSize: 20 })).rejects.toThrow('disk full')
    expect(useSettings.getState().fontSize).toBe(DEFAULT_SETTINGS.fontSize)
  })
  it('exports the native shell preference and retains unknown fields across reloads', async () => {
    vi.mocked(api.loadSettings).mockResolvedValue({ ...DEFAULT_SETTINGS, terminalShell: '/bin/fish',
      futureSetting: { enabled: true } } as Settings)
    await useSettings.getState().load()
    expect(useSettings.getState().exportSettings()).toMatchObject({ terminalShell: '/bin/fish', futureSetting: { enabled: true } })
  })
})

it('defaults terminal styling independently and preserves valid typography through migration', async () => {
  const { migrateSettings, DEFAULT_SETTINGS } = await import('./settings')
  expect(migrateSettings({ schemaVersion: 18, fontWeight: 700, fontItalic: true } as Settings)).toMatchObject({ terminalFontWeight: 400, terminalFontItalic: false, fontWeight: 700, fontItalic: true })
  expect(migrateSettings({ schemaVersion: 99, terminalFontWeight: 900, terminalFontItalic: true } as Settings)).toMatchObject({ terminalFontWeight: 900, terminalFontItalic: true, schemaVersion: 99 })
  expect(migrateSettings({ terminalFontWeight: 355, terminalFontItalic: 'true' } as unknown as Settings)).toMatchObject({ terminalFontWeight: DEFAULT_SETTINGS.terminalFontWeight, terminalFontItalic: false })
})

it('defaults Git graph preferences across projects and preserves valid user choices', async () => {
  const { migrateSettings, DEFAULT_SETTINGS } = await import('./settings')
  expect(DEFAULT_SETTINGS).toMatchObject({ gitGraphScope: 'all', gitGraphAscending: false, gitGraphRemote: true, gitGraphTags: true })
  expect(migrateSettings({ schemaVersion: 24 } as Settings)).toMatchObject({ gitGraphScope: 'all', gitGraphAscending: false, gitGraphRemote: true, gitGraphTags: true })
  expect(migrateSettings({ gitGraphScope: 'current', gitGraphAscending: true, gitGraphRemote: false, gitGraphTags: false } as Settings))
    .toMatchObject({ gitGraphScope: 'current', gitGraphAscending: true, gitGraphRemote: false, gitGraphTags: false })
  expect(migrateSettings({ gitGraphScope: 'invalid', gitGraphAscending: 'old', gitGraphRemote: 'false', gitGraphTags: false } as unknown as Settings))
    .toMatchObject({ gitGraphScope: 'all', gitGraphAscending: false, gitGraphRemote: true, gitGraphTags: false })
})

it('uses readable, coordinated default font sizes and preserves saved choices', async () => {
  const { migrateSettings, DEFAULT_SETTINGS } = await import('./settings')
  expect(DEFAULT_SETTINGS).toMatchObject({ fontSize: 14, uiFontSize: 13, terminalFontSize: 13 })
  expect(migrateSettings({ schemaVersion: 25 } as Settings)).toMatchObject({ fontSize: 14, uiFontSize: 13, terminalFontSize: 13 })
  expect(migrateSettings({ fontSize: 12, uiFontSize: 15, terminalFontSize: 11 } as Settings))
    .toMatchObject({ fontSize: 12, uiFontSize: 15, terminalFontSize: 11 })
})

it('rounds fractional native integers when loading imported settings', async () => {
  vi.mocked(api.loadSettings).mockResolvedValue({
    ...DEFAULT_SETTINGS,
    schemaVersion: 25,
    fontSize: 18,
    sidebarWidth: 245.3663787841797,
    panelHeight: 320.7,
    agentComposerHeight: 120.4,
  })
  await useSettings.getState().load()
  await vi.advanceTimersByTimeAsync(400)

  expect(useSettings.getState()).toMatchObject({
    schemaVersion: SETTINGS_SCHEMA_VERSION,
    fontSize: 18,
    sidebarWidth: 245,
    panelHeight: 321,
    agentComposerHeight: 120,
  })
  expect(api.saveSettings).toHaveBeenLastCalledWith(expect.objectContaining({
    fontSize: 18,
    sidebarWidth: 245,
    panelHeight: 321,
    agentComposerHeight: 120,
  }))
})

it('retires custom commit message templates from loaded, saved and exported settings', async () => {
  vi.mocked(api.loadSettings).mockResolvedValue({
    ...DEFAULT_SETTINGS,
    commitMessageTemplates: ['feat: add file'],
  } as unknown as Settings)
  await useSettings.getState().load()
  expect(useSettings.getState()).not.toHaveProperty('commitMessageTemplates')
  expect(useSettings.getState().exportSettings()).not.toHaveProperty('commitMessageTemplates')

  useSettings.getState().patch({ tabSize: 4 })
  await vi.advanceTimersByTimeAsync(400)
  expect(vi.mocked(api.saveSettings).mock.calls.at(-1)?.[0]).not.toHaveProperty('commitMessageTemplates')
})


it('commits the memory profile before notifying settings subscribers', () => {
  const order: string[] = []
  const stopProfile = subscribeMemoryProfile(() => order.push(`profile:${currentMemoryProfile()}`))
  const stopSettings = useSettings.subscribe(() => order.push(`setting:${useSettings.getState().lightweightMode}`))
  useSettings.getState().patch({ lightweightMode: true })
  stopSettings()
  stopProfile()
  expect(order.slice(0, 2)).toEqual(['profile:light', 'setting:true'])
})

it('requires explicit opt-in to share Agent recovery preferences', () => {
  expect(DEFAULT_SETTINGS.agentRecovery).toBe(false)
  expect(migrateSettings({ schemaVersion: 36, editorRecovery: true } as Settings)).toMatchObject({
    agentRecovery: false, editorRecovery: true, schemaVersion: SETTINGS_SCHEMA_VERSION,
  })
  expect(migrateSettings({ agentRecovery: 'true' } as unknown as Settings).agentRecovery).toBe(false)
  useSettings.getState().applyExternal({ ...DEFAULT_SETTINGS, agentRecovery: true })
  expect(useSettings.getState().agentRecovery).toBe(true)
  useSettings.getState().applyExternal({ ...DEFAULT_SETTINGS, agentRecovery: false })
  expect(useSettings.getState().agentRecovery).toBe(false)
})

it('defaults task sounds off and shares individual mutes even while off', async () => {
  expect(migrateSettings({ schemaVersion: 38 } as Settings)).toMatchObject({
    agentTaskSounds: false, agentCompletedSound: true, agentWaitingSound: true, agentPlanSound: true, agentFailedSound: true,
  })
  expect(migrateSettings({ ...DEFAULT_SETTINGS, schemaVersion: 40, agentWaitingSound: false }).agentPlanSound).toBe(false)
  expect(migrateSettings({ ...DEFAULT_SETTINGS, agentWaitingSound: false }).agentPlanSound).toBe(true)
  const saved = { ...DEFAULT_SETTINGS, agentTaskSounds: false, agentCompletedSound: false, agentWaitingSound: false, agentPlanSound: false, agentFailedSound: false }
  expect(migrateSettings(saved)).toMatchObject({
    agentTaskSounds: false, agentCompletedSound: false, agentWaitingSound: false, agentPlanSound: false, agentFailedSound: false,
  })
  useSettings.getState().applyExternal({ ...saved, agentTaskSounds: true })
  expect(useSettings.getState()).toMatchObject({
    agentTaskSounds: true, agentCompletedSound: false, agentWaitingSound: false, agentPlanSound: false, agentFailedSound: false,
  })
  useSettings.getState().patch({ agentTaskSounds: false })
  await vi.advanceTimersByTimeAsync(0)
  expect(api.saveSettings).toHaveBeenLastCalledWith(expect.objectContaining({
    agentTaskSounds: false, agentCompletedSound: false, agentWaitingSound: false, agentPlanSound: false, agentFailedSound: false,
  }))
})

it('migrates task alerts independently of history and preserves a shared opt-out', () => {
  expect(migrateSettings({ schemaVersion: 35, agentHistoryEnabled: false } as Settings)).toMatchObject({
    agentTaskAlerts: true, agentHistoryEnabled: false, schemaVersion: SETTINGS_SCHEMA_VERSION,
  })
  expect(migrateSettings({ ...DEFAULT_SETTINGS, agentTaskAlerts: false }).agentTaskAlerts).toBe(false)
  useSettings.getState().applyExternal({ ...DEFAULT_SETTINGS, agentTaskAlerts: false })
  expect(useSettings.getState().agentTaskAlerts).toBe(false)
})

it('retires focus mode and preserves notification preferences across shared updates', () => {
  expect(migrateSettings({ schemaVersion: 37 } as Settings)).toMatchObject({
    notificationCenterEnabled: true,
  })
  const legacy = { ...DEFAULT_SETTINGS, focusModeEnabled: false, notificationCenterEnabled: false }
  const disabled = migrateSettings(legacy)
  expect(disabled).not.toHaveProperty('focusModeEnabled')
  useSettings.getState().applyExternal(disabled)
  expect(useSettings.getState().notificationCenterEnabled).toBe(false)
  useSettings.getState().applyExternal({ ...disabled, notificationCenterEnabled: true })
  expect(useSettings.getState().notificationCenterEnabled).toBe(true)
})
