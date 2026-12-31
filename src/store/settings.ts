import { defaultVoice, normalizeVoice } from '../lib/agentVoice'
import { normalizeOverrides, overridesEqual } from '../lib/shortcuts'
import { create } from 'zustand'
import { api, errorText, type MonoFont, type Settings } from '../lib/ipc'
import {
  applyLigatures,
  applyMonoFont,
  applyTheme,
  applyUiFontSize,
  applyUiFontStyle,
  applyCodeFontStyle,
  systemPrefersDark,
  watchSystemTheme,
} from '../theme/apply'
import {
  APPEARANCE_MODES,
  DEFAULT_APPEARANCE,
  DEFAULT_DARK_THEME,
  DEFAULT_THEME,
  isAppearanceMode,
  normalizeThemeSlot,
  palettes,
  paletteFor,
  themeSide,
  type AppearanceMode,
  type Palette,
  type ThemeSelection,
} from '../theme/palettes'
import {
  customProvidersEqual,
  normalizeCustomProviders,
} from '../lib/customProviders'
import { monoStack, setEditorLook } from '../editor/stateCache'
import { DEFAULT_ICON_THEME } from '../lib/iconTheme'
import { DEFAULT_MONO_FONT, normalizedFontWeight } from '../lib/fonts'
import { applyGitLocale, applyLocale, DEFAULT_GIT_LOCALE, DEFAULT_LOCALE, isGitLocale, isLocale } from '../i18n'
import previewLimits from '../lib/gitPreviewLimits.json'
import { normalizeGitPreview } from '../lib/gitPreview'
import { applyMemoryProfileChange, setMemoryProfile, setGitPreviewLimits } from '../lib/memoryBudget'

export const SETTINGS_SCHEMA_VERSION = 44
export const AGENT_COMPOSER_MIN_HEIGHT = 90
export const AGENT_COMPOSER_MAX_HEIGHT = 480
export const AGENT_CUSTOM_PROMPT_MAX_CHARS = 8000

export const DEFAULT_SETTINGS: Settings = {
  shortcutPreset: 'vscode',
  shortcutOverrides: {},
  schemaVersion: SETTINGS_SCHEMA_VERSION,
  locale: DEFAULT_LOCALE,
  appearance: DEFAULT_APPEARANCE,
  themeLight: DEFAULT_THEME,
  themeDark: DEFAULT_DARK_THEME,
  gitLocale: DEFAULT_GIT_LOCALE,
  iconTheme: DEFAULT_ICON_THEME,
  fontFamily: DEFAULT_MONO_FONT,
  fontWeight: 400,
  fontItalic: false,
  uiFontWeight: 400,
  uiFontItalic: false,
  uiFontSize: 13,
  fontSize: 14,
  gitDiffPreviewBytes: previewLimits.defaults.bytes,
  gitDiffPreviewLines: previewLimits.defaults.lines,
  gitGraphScope: 'all',
  gitGraphAscending: false,
  gitGraphRemote: true,
  gitGraphTags: true,
  gitGraphRemoteMode: 'all',
  gitGraphTagMode: 'all',
  terminalFontSize: 13,
  terminalFontWeight: 400,
  terminalFontItalic: false,
  terminalScrollback: 2000,
  terminalShell: '',
  tabSize: 2,
  autoSave: false,
  editorRecovery: false,
  wordWrap: false,
  trimTrailingWhitespace: false,
  insertFinalNewline: false,
  indentGuides: true,
  symbolRuler: true,
  rainbowBrackets: true,
  dimUnusedImports: true,
  ligatures: false,
  formatMode: 'off',
  formatTool: 'auto',
  showHidden: true,
  compactFolders: true,
  inlineBlame: true,
  terminalWebgl: false,
  lightweightMode: false,
  autoUpdate: false,
  configBackupEnabled: false,
  configBackupFolder: '',
  configBackupInterval: 'daily',
  configBackupMode: 'dated',
  configBackupLastAt: 0,
  gitEnabled: true,
  terminalEnabled: true,
  agentEnabled: true,
  goLiveEnabled: true,
  agentHistoryEnabled: true,
  notificationCenterEnabled: true,
  agentTaskAlerts: true,
  agentVoice: defaultVoice,
  agentTaskSounds: false,
  agentCompletedSound: true,
  agentWaitingSound: true,
  agentPlanSound: true,
  agentFailedSound: true,
  agentRecovery: false,
  agentMenuBarProgress: true,
  agentMenuBarWindows: true,
  agentMenuBarRecentFiles: true,
  agentCustomPrompt: '',
  activityBarWelcomeVisible: true,
  activityBarGitVisible: true,
  activityBarStructureVisible: false,
  favoriteFilesVisible: true,
  agentDefaultProvider: '',
  agentDefaultModel: '',
  agentDefaultEffort: '',
  agentDefaultPermissionMode: 'workspace-write',
  customProviders: [],
  agentComposerHeight: AGENT_COMPOSER_MIN_HEIGHT,
  browserEnabled: false,
  sidebarWidth: 220,
  panelHeight: 240,
  sidebarVisible: true,
  panelVisible: false,
}

/** Settings Rust deserializes as u32; the snapshot boundary keeps them exact JSON integers. */
const U32_SETTING_KEYS = [
  'schemaVersion',
  'fontWeight',
  'uiFontWeight',
  'uiFontSize',
  'fontSize',
  'gitDiffPreviewBytes',
  'gitDiffPreviewLines',
  'terminalFontSize',
  'terminalFontWeight',
  'terminalScrollback',
  'tabSize',
  'agentComposerHeight',
  'sidebarWidth',
  'panelHeight',
] as const satisfies readonly (keyof Settings)[]

const INTEGER_SETTING_KEYS = [
  ...U32_SETTING_KEYS,
  'configBackupLastAt',
] as const satisfies readonly (keyof Settings)[]

/**
 * Pointer geometry and DOM measurements can be fractional on scaled displays. Round only when creating the IPC
 * snapshot so drags stay smooth, while Rust always receives the integer types declared in its Settings DTO.
 */
function normalizeIntegerSettings<T extends Partial<Settings>>(settings: T): T {
  const normalized = { ...settings }
  const values = normalized as unknown as Record<string, unknown>
  for (const key of INTEGER_SETTING_KEYS) {
    const value = normalized[key]
    if (typeof value !== 'number') continue
    const rounded = Number.isFinite(value)
      ? Math.max(0, Math.round(value))
      : DEFAULT_SETTINGS[key]
    values[key] = key === 'configBackupLastAt' ? rounded : Math.min(0xffffffff, rounded)
  }
  return normalized
}

type SettingsStore = Settings & {
  exportSettings: () => Settings
  importSettings: (raw: Settings) => Promise<void>
  flushAsync: () => Promise<void>
  loaded: boolean
  palette: Palette
  load: () => Promise<void>
  patch: (patch: Partial<Settings>) => void
  /** Set the appearance mode, keeping both palettes */
  setAppearance: (mode: AppearanceMode) => void
  /** Assign a palette to the day or night slot; selecting it also pins that side */
  setThemeFor: (side: 'light' | 'dark', id: string) => void
  /** Flip between day and night and pin the result */
  toggleAppearance: () => void
  /** Step through system -> light -> dark */
  cycleAppearance: () => void
  /** Another window changed settings: apply locally, do not write back to disk */
  applyExternal: (next: Settings) => void
  /** Write to disk now (window hide / quit), dropping the pending debounced save */
  flush: () => void
}

/**
 * Fields that must match across windows. Layout fields (sidebar width, panel height, visibility) belong to each
 * window and stay out of sync, otherwise windows fight each other.
 */
const SHARED_KEYS = [
  'schemaVersion',
  'shortcutPreset',
  'shortcutOverrides',
  'locale',
  'appearance',
  'themeLight',
  'themeDark',
  'gitLocale',
  'iconTheme',
  'fontFamily',
  'fontWeight',
  'fontItalic',
  'uiFontWeight',
  'uiFontItalic',
  'uiFontSize',
  'fontSize',
  'gitDiffPreviewBytes',
  'gitDiffPreviewLines',
  'gitGraphScope',
  'gitGraphAscending',
  'gitGraphRemote',
  'gitGraphTags',
  'gitGraphRemoteMode',
  'gitGraphTagMode',
  'terminalFontSize',
  'terminalFontWeight',
  'terminalFontItalic',
  'terminalScrollback',
  'terminalShell',
  'tabSize',
  'autoSave',
  'editorRecovery',
  'wordWrap',
  'trimTrailingWhitespace',
  'insertFinalNewline',
  'indentGuides',
  'symbolRuler',
  'rainbowBrackets',
  'dimUnusedImports',
  'ligatures',
  'formatMode',
  'formatTool',
  'showHidden',
  'compactFolders',
  'inlineBlame',
  'terminalWebgl',
  'lightweightMode',
  'autoUpdate',
  'configBackupEnabled',
  'configBackupFolder',
  'configBackupInterval',
  'configBackupMode',
  'configBackupLastAt',
  'gitEnabled',
  'terminalEnabled',
  'agentEnabled',
  'goLiveEnabled',
  'agentHistoryEnabled',
  'notificationCenterEnabled',
  'agentTaskAlerts',
  'agentVoice',
  'agentTaskSounds',
  'agentCompletedSound',
  'agentWaitingSound',
  'agentPlanSound',
  'agentFailedSound',
  'agentRecovery',
  'agentMenuBarProgress',
  'agentMenuBarWindows',
  'agentMenuBarRecentFiles',
  'agentCustomPrompt',
  'activityBarWelcomeVisible',
  'activityBarGitVisible',
  'activityBarStructureVisible',
  'favoriteFilesVisible',
  'agentDefaultProvider',
  'agentDefaultModel',
  'agentDefaultEffort',
  'agentDefaultPermissionMode',
  'customProviders',
  'agentComposerHeight',
  'browserEnabled',
] as const satisfies readonly (keyof Settings)[]

// Rust serializes these fields in a different order than the UI. Compare both levels in one order.
const VOICE_KEYS = [...Object.keys(defaultVoice), ...Object.keys(defaultVoice.service)]

/** Compare content, including cloned arrays in native cross-window broadcasts. */
function settingEqual(key: keyof Settings, a: Settings, b: Settings): boolean {
  if (key === 'shortcutOverrides') return overridesEqual(a[key], b[key])
  if (key === 'agentVoice') return JSON.stringify(a[key], VOICE_KEYS) === JSON.stringify(b[key], VOICE_KEYS)
  // Array of objects: `===` would always report a change, defeating the self-echo check that keeps
  // two windows from fighting over the same setting.
  if (key === 'customProviders') return customProvidersEqual(a[key], b[key])
  return a[key] === b[key]
}
function settingsEqual(a: Settings, b: Settings): boolean {
  return (Object.keys(DEFAULT_SETTINGS) as (keyof Settings)[]).every(key => settingEqual(key, a, b))
}

/**
 * Fields on disk this version does not know yet are written back as-is: otherwise a newer version's config
 * loses them after one open in an older version, and the user sees "settings reset after the update".
 */
let unknownFields: Record<string, unknown> = {}

/** Retired settings: unknown and no longer written back. Without this list old keys stay "unknown" forever. */
const RETIRED_KEYS = new Set(['breadcrumbs', 'activityBarTasksVisible', 'tasksEnabled', 'theme', 'commitMessageTemplates', 'focusModeEnabled'])

/** Pick the keys this version does not know from the loaded config */
function pickUnknownFields(raw: Settings): Record<string, unknown> {
  const known = new Set(Object.keys(DEFAULT_SETTINGS))
  const extras: Record<string, unknown> = Object.create(null)
  for (const [key, value] of Object.entries(raw as Record<string, unknown>)) {
    if (!known.has(key) && !RETIRED_KEYS.has(key)) extras[key] = value
  }
  return extras
}

let saveTimer: ReturnType<typeof setTimeout> | null = null
/** Local edits still waiting for the debounce must survive an unrelated window's full snapshot. */
const pendingKeys = new Set<keyof Settings>()
/** Serial write queue: IPC commands run concurrently, two quick theme clicks can land out of order, chaining keeps it ordered */
let saveChain: Promise<unknown> = Promise.resolve()
let saveError: unknown = null

/**
 * The settings:changed broadcast echoes back to us, and during fast edits (arrow-key preview, repeated clicks)
 * those echoes can arrive after a newer local state and roll the theme back. Remember what we just wrote and
 * ignore matching echoes.
 */
const ECHO_WINDOW_MS = 5000
const recentWrites: { at: number; settings: Settings }[] = []

function rememberWrite(settings: Settings) {
  const now = Date.now()
  while (recentWrites.length > 0 && now - recentWrites[0].at > ECHO_WINDOW_MS) recentWrites.shift()
  recentWrites.push({ at: now, settings })
  if (recentWrites.length > 16) recentWrites.shift()
}

function isSelfEcho(next: Settings): boolean {
  const now = Date.now()
  return recentWrites.some((w) => now - w.at <= ECHO_WINDOW_MS && settingsEqual(w.settings, next))
}

function writeSettings(settings: Settings) {
  pendingKeys.clear()
  rememberWrite(settings)
  saveChain = saveChain
    .then(async () => { await api.saveSettings(settings); saveError = null })
    .catch((e) => { saveError = e; console.error('保存设置失败', errorText(e)) })
}

function snapshot(s: SettingsStore): Settings {
  const values = Object.fromEntries(Object.keys(DEFAULT_SETTINGS).map(key => [key, s[key as keyof Settings]]))
  return normalizeIntegerSettings({
    ...unknownFields,
    ...values,
    schemaVersion: Math.max(SETTINGS_SCHEMA_VERSION, s.schemaVersion),
  } as Settings)
}

/** Appearance and Agent defaults write at once so a new window can read the latest choices. */
function persist(get: () => SettingsStore, delay = 400) {
  if (saveTimer) clearTimeout(saveTimer)
  if (delay <= 0) {
    saveTimer = null
    writeSettings(snapshot(get()))
    return
  }
  saveTimer = setTimeout(() => {
    saveTimer = null
    writeSettings(snapshot(get()))
  }, delay)
}

/** Migrate old configs */
export function migrateSettings(raw: Settings): Settings {
  const next = { ...DEFAULT_SETTINGS }
  for (const key of Object.keys(DEFAULT_SETTINGS) as (keyof Settings)[]) {
    const value = raw[key]
    const fallback = DEFAULT_SETTINGS[key]
    if (typeof value !== typeof fallback) continue
    if (typeof value === 'number' && (!Number.isFinite(value) || value < 0 || (key !== 'configBackupLastAt' && value > 0xffffffff) || (!['schemaVersion', 'configBackupLastAt'].includes(key) && value === 0))) continue
    // Date's calendar range is narrower than the native timestamp integer; reject unusable backups.
    if (key === 'configBackupLastAt' && typeof value === 'number' && !Number.isFinite(new Date(value).getTime())) continue
    ;(next as Record<string, unknown>)[key] = value
  }
  for (const key of RETIRED_KEYS) delete (next as unknown as Record<string, unknown>)[key]
  const version = typeof raw.schemaVersion === 'number' && Number.isFinite(raw.schemaVersion) ? raw.schemaVersion : 0

  // The single `theme` field was retired in v21 in favour of appearance + two palette slots. It no
  // longer exists on the type, so read it back through the raw record; older migrations rewrite this
  // value and it is folded into the slots at the end.
  const legacyRaw = (raw as unknown as Record<string, unknown>).theme
  let legacyTheme = typeof legacyRaw === 'string' ? legacyRaw : ''

  // v1 → v2: the old default theme was 'system' (really light); unify onto the new default Dracula.
  // Only for v1, otherwise it would override "follow system" chosen by the user in v2.
  if (version < 2) {
    if (!legacyTheme || legacyTheme === 'system') legacyTheme = DEFAULT_THEME
    if (legacyTheme === 'dark') legacyTheme = 'dracula'
  }

  // v2→v3 adds iconTheme (DEFAULT_SETTINGS covers it); v3→v4 changes the default theme to Dark Modern: only
  // migrate configs still on the old default Dracula, leave explicit choices alone.
  if (version < 4 && legacyTheme === 'dracula') legacyTheme = DEFAULT_THEME

  // v4 → v5: default theme becomes grey-white Tide. Only migrate configs still on the previous default Dark Modern.
  if (version < 5 && legacyTheme === 'dark-modern') legacyTheme = DEFAULT_THEME

  // v5 → v6: default sidebar width narrows from 260 to 220.
  // Saved values dragged very wide (>320) converge once, otherwise every start needs a manual shrink.
  if (version < 6 && (raw.sidebarWidth ?? 0) > 320) {
    next.sidebarWidth = DEFAULT_SETTINGS.sidebarWidth
  }

  // v6 → v7: adds locale. Old configs lack it and default to English;
  // an unknown value (added later, then downgraded) also falls back, so the UI never renders empty.
  if (!isLocale(next.locale)) next.locale = DEFAULT_LOCALE
  if (!isGitLocale(next.gitLocale)) next.gitLocale = DEFAULT_GIT_LOCALE

  // v8 -> v9 adds ligatures, v9 -> v10 adds agentComposerHeight, v10 -> v11 adds
  // agentDefaultPermissionMode, v11 -> v12 adds autoUpdate, v12 -> v13 adds agentHistoryEnabled,
  // v15 -> v16 adds the activity bar visibility switches. DEFAULT_SETTINGS covers
  // v16 -> v17 adds configuration backup preferences; missing values use DEFAULT_SETTINGS.
  // v17 -> v18 adds Go Live visibility, independent font styling and rainbow brackets, preserving existing preferences.
  // v18 -> v19 adds terminal styling; v19 -> v20 bounded commit messages; v20 -> v21 appearance slots;
  // v21 -> v22 Git preview limits; v22 -> v23 independent Git UI language.
  // Keep larger stored heights when the current window is short: the composer clamps them for display only.
  // v34 -> v35: local copies of unsaved project text require explicit opt-in.
  next.editorRecovery = raw.editorRecovery === true
  // v36 -> v37: unsent prompts and attachment text stay in memory unless explicitly enabled.
  next.agentRecovery = raw.agentRecovery === true
  // v37 -> v38: keep existing workspace features enabled unless explicitly disabled.
  // Schema 44: existing workspaces keep their Git and terminal integrations.
  next.gitEnabled = raw.gitEnabled !== false
  next.terminalEnabled = raw.terminalEnabled !== false
  next.notificationCenterEnabled = raw.notificationCenterEnabled !== false
  next.agentVoice = normalizeVoice(raw.agentVoice)
  // Older versions saved the visible microphone even when no service was set up.
  if (version < 43 && !next.agentVoice.providerId && !next.agentVoice.service.id) {
    next.agentVoice.showButton = false
  }
  // Preserve saved master and event mutes independently.
  next.agentTaskSounds = raw.agentTaskSounds === true
  next.agentCompletedSound = raw.agentCompletedSound !== false
  next.agentWaitingSound = raw.agentWaitingSound !== false
  // v40 -> v41: plan decisions used to share the input sound, including its mute.
  next.agentPlanSound = version < 41 ? next.agentWaitingSound : raw.agentPlanSound !== false
  next.agentFailedSound = raw.agentFailedSound !== false
  // v41 -> v42: retain existing custom bindings on the original keymap.
  next.shortcutPreset = raw.shortcutPreset === 'idea' ? 'idea' : 'vscode'
  next.shortcutOverrides = normalizeOverrides(next.shortcutOverrides)
  next.schemaVersion = Math.max(SETTINGS_SCHEMA_VERSION, next.schemaVersion)
  next.fontWeight = normalizedFontWeight(next.fontWeight)
  next.uiFontWeight = normalizedFontWeight(next.uiFontWeight)
  const preview = normalizeGitPreview(next.gitDiffPreviewBytes, next.gitDiffPreviewLines)
  next.gitDiffPreviewBytes = preview.bytes; next.gitDiffPreviewLines = preview.lines
if (next.gitGraphScope !== 'all' && next.gitGraphScope !== 'current') next.gitGraphScope = DEFAULT_SETTINGS.gitGraphScope
  if (raw.gitGraphRemoteMode === undefined) next.gitGraphRemoteMode = raw.gitGraphRemote === false ? 'none' : 'all'
  else if (!['none', 'local', 'all'].includes(next.gitGraphRemoteMode ?? '')) next.gitGraphRemoteMode = DEFAULT_SETTINGS.gitGraphRemoteMode
  if (raw.gitGraphTagMode === undefined) next.gitGraphTagMode = raw.gitGraphTags === false ? 'none' : 'all'
  else if (!['none', 'local', 'all'].includes(next.gitGraphTagMode ?? '')) next.gitGraphTagMode = DEFAULT_SETTINGS.gitGraphTagMode
  // v29 -> v30 adds local-only middle states for graph remote and tag filters; v31 -> v32 adds
  // unused-import dimming; v32 -> v33 adds the right-edge symbol ruler; v33 -> v34 adds the macOS
  // menu-bar agent progress view. All default on, and an
  // explicit off is preserved by the boolean copy above.
  // v23 -> v24 adds saved custom providers; v25 -> v26 adds the agent browser window (off by default);
  // v26 -> v27 adds the favorite-files status-bar entry (on by default); v27 -> v28 turns inline Git
  // blame on for new installs. Every config since the first schema carries `inlineBlame`, so existing
  // users keep their saved choice (including off) and only a config without the field takes the default.
  // The list is user data, so normalize rather than trust
  // it: bound the count, drop unknown CLIs and keep only absolute http(s) base URLs.
  next.customProviders = normalizeCustomProviders(raw.customProviders)
  next.terminalFontWeight = normalizedFontWeight(next.terminalFontWeight)
  if (!['daily', 'threeDays', 'weekly', 'monthly'].includes(next.configBackupInterval)) next.configBackupInterval = DEFAULT_SETTINGS.configBackupInterval
  if (!['overwrite', 'dated'].includes(next.configBackupMode)) next.configBackupMode = DEFAULT_SETTINGS.configBackupMode
  if (!next.configBackupFolder) next.configBackupEnabled = false
  // Native integer settings must remain JSON integers after importing hand-edited files.
  Object.assign(next, normalizeIntegerSettings(next))

  // Theme / icon set / font: only check the type, keep unknown-but-valid strings so an older version does not
  // erase values from a newer config; the render side already falls back (paletteFor → side default, FileIcon →
  // material, font → default).
  // v20 → v21 splits the single `theme` into appearance + a day slot + a night slot: a saved light palette
  // pins Light, a saved dark palette pins Dark, and `system` keeps following the OS. Configs that already
  // carry the new fields are left alone, so upgrading never overwrites a newer choice.
  if (raw.appearance === undefined) {
    if (isAppearanceMode(legacyTheme)) {
      next.appearance = legacyTheme
    } else if (legacyTheme) {
      const side = themeSide(legacyTheme)
      if (side) {
        next.appearance = side
        if (side === 'dark') next.themeDark = normalizeThemeSlot(legacyTheme, 'dark')
        else next.themeLight = normalizeThemeSlot(legacyTheme, 'light')
      }
    }
  }
  if (!isAppearanceMode(next.appearance)) next.appearance = DEFAULT_APPEARANCE
  next.themeLight = normalizeThemeSlot(next.themeLight, 'light')
  next.themeDark = normalizeThemeSlot(next.themeDark, 'dark')
  if (typeof next.iconTheme !== 'string' || !next.iconTheme) next.iconTheme = DEFAULT_ICON_THEME
  if (typeof next.fontFamily !== 'string' || !next.fontFamily) next.fontFamily = DEFAULT_MONO_FONT

  // Formatting switches have a fixed value set: unknown values fall back to default,
  // so a dirty value cannot suddenly rewrite files on save
  if (!['off', 'manual', 'onSave'].includes(next.formatMode)) {
    next.formatMode = DEFAULT_SETTINGS.formatMode
  }
  if (!['auto', 'prettier', 'rustfmt', 'gofmt', 'black'].includes(next.formatTool)) {
    next.formatTool = DEFAULT_SETTINGS.formatTool
  }

  // Agent defaults: free-form ids stay as written (a provider may add models later); only
  // the switch itself is normalized, so a corrupt value cannot hide the feature.
  if (typeof next.agentEnabled !== 'boolean') next.agentEnabled = true
  if (typeof next.goLiveEnabled !== 'boolean') next.goLiveEnabled = true
  if (typeof next.agentHistoryEnabled !== 'boolean') next.agentHistoryEnabled = true
  // v35 -> v36 adds background task alerts, preserving an explicit opt-out.
  if (typeof next.agentTaskAlerts !== 'boolean') next.agentTaskAlerts = true
  if (typeof next.agentMenuBarProgress !== 'boolean') next.agentMenuBarProgress = true
  if (typeof next.agentMenuBarWindows !== 'boolean') next.agentMenuBarWindows = true
  if (typeof next.agentMenuBarRecentFiles !== 'boolean') next.agentMenuBarRecentFiles = true
  next.agentCustomPrompt = typeof next.agentCustomPrompt === 'string'
    ? next.agentCustomPrompt.slice(0, AGENT_CUSTOM_PROMPT_MAX_CHARS)
    : ''
  if (typeof next.browserEnabled !== 'boolean') next.browserEnabled = false
  if (typeof next.activityBarWelcomeVisible !== 'boolean') next.activityBarWelcomeVisible = true
  if (typeof next.activityBarGitVisible !== 'boolean') next.activityBarGitVisible = true
  if (typeof next.activityBarStructureVisible !== 'boolean') next.activityBarStructureVisible = DEFAULT_SETTINGS.activityBarStructureVisible
  if (typeof next.favoriteFilesVisible !== 'boolean') next.favoriteFilesVisible = true
  if (typeof next.autoUpdate !== 'boolean') next.autoUpdate = false
  if (typeof next.agentDefaultProvider !== 'string') next.agentDefaultProvider = ''
  if (typeof next.agentDefaultModel !== 'string') next.agentDefaultModel = ''
  if (typeof next.agentDefaultEffort !== 'string') next.agentDefaultEffort = ''
  if (!['read-only', 'workspace-write', 'full-access'].includes(next.agentDefaultPermissionMode)) {
    next.agentDefaultPermissionMode = DEFAULT_SETTINGS.agentDefaultPermissionMode
  }
  if (
    typeof next.agentComposerHeight !== 'number' ||
    !Number.isFinite(next.agentComposerHeight)
  ) {
    next.agentComposerHeight = AGENT_COMPOSER_MIN_HEIGHT
  } else {
    next.agentComposerHeight = Math.max(
      AGENT_COMPOSER_MIN_HEIGHT,
      Math.round(next.agentComposerHeight),
    )
  }
  return next
}

/** Appearance fields the theme resolver needs: read from state at apply time, never cached */
function selectionOf(state: Pick<Settings, 'appearance' | 'themeLight' | 'themeDark'>): ThemeSelection {
  return {
    mode: isAppearanceMode(state.appearance) ? state.appearance : DEFAULT_APPEARANCE,
    light: state.themeLight,
    dark: state.themeDark,
  }
}

/** True when a patch touches anything that repaints: mode or either palette slot */
function touchesAppearance(patch: Partial<Settings>): boolean {
  return (
    patch.appearance !== undefined ||
    patch.themeLight !== undefined ||
    patch.themeDark !== undefined
  )
}

/** Repaint after an appearance change and hand the new palette to the editor */
function repaint(set: (value: Partial<SettingsStore>) => void, get: () => SettingsStore) {
  const palette = applyTheme(selectionOf(get()))
  // Carry the font weight/italic through: a theme switch must not reset the code font look
  setEditorLook(palette, get().fontSize, get().fontFamily, get().fontWeight, get().fontItalic)
  set({ palette })
}

export const useSettings = create<SettingsStore>((set, get) => ({
  ...DEFAULT_SETTINGS,
  exportSettings: () => snapshot(get()),
  importSettings: async raw => {
    const next = migrateSettings(raw)
    await api.configRecovery(snapshot(get()))
    unknownFields = pickUnknownFields(raw)
    get().patch(next)
    await get().flushAsync()
  },
  flushAsync: async () => { get().flush(); await saveChain; if (saveError) throw saveError },
  loaded: false,
  palette: palettes.tide,

  load: async () => {
    let settings = DEFAULT_SETTINGS
    // Write back only if the migration changed something: otherwise every window start would overwrite the
    // file with the snapshot it just read and clobber a theme another window just set
    let migrated = false
    try {
      const loaded = await api.loadSettings()
      // Keep fields this version does not know, to write them back unchanged
      unknownFields = pickUnknownFields(loaded)
      settings = migrateSettings(loaded)
      migrated = !settingsEqual(settings, { ...DEFAULT_SETTINGS, ...loaded })
    } catch (e) {
      console.error('读取设置失败，使用默认值', errorText(e))
    }
    const palette = applyTheme(selectionOf(settings))
    applyLocale(settings.locale)
    applyGitLocale(settings.gitLocale)
    applyUiFontSize(settings.uiFontSize)
    applyUiFontStyle(settings.uiFontWeight, settings.uiFontItalic)
    applyCodeFontStyle(settings.fontWeight, settings.fontItalic)
    applyLigatures(settings.ligatures)
    applyMonoFont(monoStack(settings.fontFamily))
    setMemoryProfile(settings.lightweightMode ? 'light' : 'normal')
    setGitPreviewLimits(settings.gitDiffPreviewBytes, settings.gitDiffPreviewLines)
    setEditorLook(palette, settings.fontSize, settings.fontFamily, settings.fontWeight, settings.fontItalic)
    set({ ...settings, palette, loaded: true })

    watchSystemTheme(
      () => selectionOf(get()),
      (p) => {
        setEditorLook(p, get().fontSize, get().fontFamily, get().fontWeight, get().fontItalic)
        set({ palette: p })
      },
    )

    // Write the migrated config back to disk
    if (migrated) persist(get)
  },

  patch: (patch) => {
    if (patch.shortcutOverrides !== undefined) patch = { ...patch, shortcutOverrides: normalizeOverrides(patch.shortcutOverrides) }
    // Update the budget clock before React sees the setting so every subscriber renders against one profile.
    if (patch.lightweightMode !== undefined) setMemoryProfile(patch.lightweightMode ? 'light' : 'normal')
    set(patch as Partial<SettingsStore>)
    setGitPreviewLimits(get().gitDiffPreviewBytes, get().gitDiffPreviewLines)
    if (patch.locale) applyLocale(patch.locale)
    if (patch.gitLocale) applyGitLocale(patch.gitLocale)
    if (patch.lightweightMode) applyMemoryProfileChange()
    if (touchesAppearance(patch)) {
      repaint(set, get)
    } else if (patch.fontSize !== undefined || patch.fontFamily !== undefined || patch.fontWeight !== undefined || patch.fontItalic !== undefined) {
      setEditorLook(get().palette, get().fontSize, get().fontFamily, get().fontWeight, get().fontItalic)
    }
    if (patch.uiFontSize !== undefined) applyUiFontSize(patch.uiFontSize)
    if (patch.uiFontWeight !== undefined || patch.uiFontItalic !== undefined) applyUiFontStyle(get().uiFontWeight, get().uiFontItalic)
    if (patch.fontWeight !== undefined || patch.fontItalic !== undefined) applyCodeFontStyle(get().fontWeight, get().fontItalic)
    if (patch.ligatures !== undefined) applyLigatures(patch.ligatures)
    if (patch.fontFamily !== undefined) applyMonoFont(monoStack(patch.fontFamily as MonoFont))
    // Appearance and Agent defaults persist at once for new / other windows.
    const immediate =
      patch.shortcutPreset !== undefined ||
      patch.shortcutOverrides !== undefined ||
      patch.locale !== undefined ||
      patch.gitLocale !== undefined ||
      patch.gitGraphScope !== undefined ||
      patch.gitGraphAscending !== undefined ||
      patch.gitGraphRemote !== undefined ||
      patch.gitGraphTags !== undefined ||
      patch.gitGraphRemoteMode !== undefined ||
      patch.gitGraphTagMode !== undefined ||
      touchesAppearance(patch) ||
      patch.iconTheme !== undefined ||
      patch.fontFamily !== undefined ||
      patch.fontWeight !== undefined ||
      patch.fontItalic !== undefined ||
      patch.uiFontWeight !== undefined ||
      patch.uiFontItalic !== undefined ||
      patch.terminalFontWeight !== undefined ||
      patch.terminalFontItalic !== undefined ||
      patch.uiFontSize !== undefined ||
      patch.autoUpdate !== undefined ||
      patch.configBackupEnabled !== undefined ||
      patch.configBackupFolder !== undefined ||
      patch.configBackupLastAt !== undefined ||
      patch.gitEnabled !== undefined ||
      patch.terminalEnabled !== undefined ||
      patch.agentEnabled !== undefined ||
      patch.goLiveEnabled !== undefined ||
      patch.agentHistoryEnabled !== undefined ||
      patch.notificationCenterEnabled !== undefined ||
      patch.agentTaskAlerts !== undefined ||
      patch.agentVoice !== undefined ||
      patch.agentTaskSounds !== undefined ||
      patch.agentCompletedSound !== undefined ||
      patch.agentWaitingSound !== undefined ||
      patch.agentPlanSound !== undefined ||
      patch.agentFailedSound !== undefined ||
      patch.agentRecovery !== undefined ||
      patch.agentMenuBarProgress !== undefined ||
      patch.agentMenuBarWindows !== undefined ||
      patch.agentMenuBarRecentFiles !== undefined ||
      patch.agentCustomPrompt !== undefined ||
      patch.browserEnabled !== undefined ||
      patch.editorRecovery !== undefined ||
      patch.agentDefaultProvider !== undefined ||
      patch.agentDefaultModel !== undefined ||
      patch.customProviders !== undefined ||
      patch.agentDefaultEffort !== undefined ||
      patch.agentDefaultPermissionMode !== undefined
    if (!immediate) {
      for (const key of Object.keys(patch) as (keyof Settings)[]) pendingKeys.add(key)
    }
    persist(get, immediate ? 0 : 400)
  },

  setAppearance: (mode) => get().patch({ appearance: mode }),

  setThemeFor: (side, id) =>
    get().patch(side === 'dark' ? { themeDark: id, appearance: 'dark' } : { themeLight: id, appearance: 'light' }),

  toggleAppearance: () => {
    // Resolve the side actually on screen, so a click from 'system' lands on the opposite one
    const p = get().palette
    get().patch({ appearance: p.dark ? 'light' : 'dark' })
  },

  cycleAppearance: () => {
    const index = APPEARANCE_MODES.indexOf(get().appearance as AppearanceMode)
    const next = APPEARANCE_MODES[(index + 1) % APPEARANCE_MODES.length]
    get().patch({ appearance: next })
  },

  applyExternal: (next) => {
    // Our own write echoed back: local state is newer, ignore it
    const extras = pickUnknownFields(next)
    next = migrateSettings(next)
    if (isSelfEcho(next)) return
    unknownFields = extras
    const current = get()
    // Never echo a broadcast. A pending local save reads the merged state when its timer fires.
    const patch: Partial<SettingsStore> = {}
    for (const key of SHARED_KEYS) {
      if (pendingKeys.has(key)) continue
      if (!settingEqual(key, next, current)) (patch as Record<string, unknown>)[key] = next[key]
    }
    // Layout fields (sidebar width, panel height, ...) are per window, leave them alone
    if (Object.keys(patch).length === 0) return
    if (patch.lightweightMode !== undefined) setMemoryProfile(patch.lightweightMode ? 'light' : 'normal')
    set(patch)
    if (patch.lightweightMode) applyMemoryProfileChange()
    setGitPreviewLimits(get().gitDiffPreviewBytes, get().gitDiffPreviewLines)
    if (patch.locale) applyLocale(patch.locale)
    if (patch.gitLocale) applyGitLocale(patch.gitLocale)
    if (touchesAppearance(patch)) {
      repaint(set, get)
    } else if (patch.fontSize !== undefined || patch.fontFamily !== undefined || patch.fontWeight !== undefined || patch.fontItalic !== undefined) {
      setEditorLook(get().palette, get().fontSize, get().fontFamily, get().fontWeight, get().fontItalic)
    }
    if (patch.uiFontSize !== undefined) applyUiFontSize(patch.uiFontSize)
    if (patch.uiFontWeight !== undefined || patch.uiFontItalic !== undefined) applyUiFontStyle(get().uiFontWeight, get().uiFontItalic)
    if (patch.fontWeight !== undefined || patch.fontItalic !== undefined) applyCodeFontStyle(get().fontWeight, get().fontItalic)
    if (patch.ligatures !== undefined) applyLigatures(patch.ligatures)
    if (patch.fontFamily !== undefined) applyMonoFont(monoStack(patch.fontFamily as MonoFont))
  },

  flush: () => {
    if (!saveTimer) return
    clearTimeout(saveTimer)
    saveTimer = null
    writeSettings(snapshot(get()))
  },
}))

/** Resolve a selection without touching the DOM (standalone callers and tests) */
export function resolvePalette(selection: ThemeSelection): Palette {
  return paletteFor(selection, systemPrefersDark())
}
