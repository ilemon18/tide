import { setVoiceDraft } from '../lib/agentVoiceDraft'
import { AgentVoiceSettings } from './AgentVoiceSettings'
import { SearchField, Textarea } from './Fields'
import { useShallow } from 'zustand/react/shallow'
import { IconButton } from './Button'
import { playClip } from '../lib/agentTaskSounds'
import { Row, Card, Toggle, SettingReset } from './SettingsControls'
import { ReleaseNotes } from './ReleaseNotes'
import { ConfigSettings } from './ConfigSettings'
import { ShortcutSettings } from './ShortcutSettings'
import { useEffect, useId, useRef, useState } from 'react'
import { useUi } from '../store/ui'
import { AGENT_CUSTOM_PROMPT_MAX_CHARS, DEFAULT_SETTINGS, useSettings } from '../store/settings'
import { useUpdate } from '../store/update'
import { updateAction, updateDetail, runUpdateAction, type UpdateView } from '../lib/updateView'
import { updateApi } from '../lib/update'
import { api, errorText, type Settings } from '../lib/ipc'
import {
  APPEARANCE_MODES,
  THEME_GROUPS,
  paletteForId,
  palettes,
  themeGroupSide,
  themeLabel,
  type AppearanceMode,
} from '../theme/palettes'
import { FORMAT_MODES, FORMAT_TOOLS } from '../lib/formatters'
import {
  displayToolVersion,
  loadFormatToolInfos,
  selectAutoFormat,
  selectFormatTool,
  updateFormatTool,
  type FormatToolIdValue,
  type FormatToolInfos,
} from '../lib/formatterActions'
import { DEFAULT_ICON_THEME, isIconThemeId } from '../lib/iconTheme'
import { useAgent } from '../store/agent'
import { IS_PRIMARY_WINDOW, useWorkspace } from '../store/workspace'
import { budget } from '../lib/memoryBudget'
import { clearSavedAgentWork } from '../lib/agentRecoverySync'
import { Picker, effortLabel } from './AgentPickers'
import { effortOptions, normalizeEffort } from '../lib/agentModelFallbacks'
import { AgentProviderIcon } from './AgentProviderIcon'
import { FONT_WEIGHTS, MONO_FONT_OPTIONS, monoStack, terminalStack } from '../lib/fonts'
import { settingsSearch, type SettingsHit } from '../lib/settingsSearch'
import { SETTINGS_SECTIONS, type SettingsSectionId } from '../lib/settingsSections'
import { ACTIVITY_BAR_ITEMS } from '../lib/activityBar'
import { AgentProvidersSettings } from './AgentProvidersSettings'
import { IconThemePicker } from './IconThemePicker'
import { Icon } from './Icon'
import type { IconName } from './Icon'
import { TideMark } from './TideMark'
import { formatVersion } from '../lib/version'
import { isMac } from '../lib/paths'
import {
  LOCALES,
  LOCALE_LABELS,
  useT,
  type MessageKey,
} from '../i18n'

function Stepper({
  value,
  min,
  max,
  onChange,
}: {
  value: number
  min: number
  max: number
  onChange: (v: number) => void
}) {
  return (
    <div className="flex items-center gap-1">
      <button
        onClick={() => onChange(Math.max(min, value - 1))}
        className="flex h-6 w-6 items-center justify-center rounded border border-line text-muted hover:bg-hover hover:text-fg"
      >
        −
      </button>
      <span className="w-8 text-center text-sm">{value}</span>
      <button
        onClick={() => onChange(Math.min(max, value + 1))}
        className="flex h-6 w-6 items-center justify-center rounded border border-line text-muted hover:bg-hover hover:text-fg"
      >
        +
      </button>
    </div>
  )
}

function pill(active: boolean) {
  return `rounded-[var(--r-control)] px-2 py-[3px] text-xs ${
    active ? 'bg-accent/20 text-accent' : 'text-muted hover:bg-hover hover:text-fg'
  }`
}

const APPEARANCE_ICONS: Record<AppearanceMode, IconName> = {
  system: 'monitor',
  light: 'sun',
  dark: 'moon',
}

const APPEARANCE_LABELS: Record<AppearanceMode, MessageKey> = {
  system: 'settings.appearance.system',
  light: 'settings.appearance.light',
  dark: 'settings.appearance.dark',
}

/** Project home; opened through the update module's allowlisted opener (https + github.com only) */
const REPOSITORY_URL = 'https://github.com/ilemon18/tide'

/** Settings page: a normal editor-area tab (`kind: 'settings'`), section nav on the left, items on the right, each scrolling on its own. */
export function SettingsView() {
  const t = useT()
  const previewSound = (sound: Parameters<typeof playClip>[0]) =>
    playClip(sound, () => useUi.getState().toast(t('settings.agent.soundFailed'), 'error'))
  const section = useUi((s) => s.settingsSection)
  const setSection = useUi((s) => s.setSettingsSection)
  const [modified, setModified] = useState(false)
  const [query, setQuery] = useState('')
  const [cursor, setCursor] = useState(0)
  const [previous, setPrevious] = useState<{ query: string; cursor: number }>()
  const searchRef = useRef<HTMLInputElement>(null)
  const resultsId = useId()
  const changeQuery = (value: string) => {
    setCursor(0)
    setPrevious(undefined)
    setQuery(value)
  }
  const [destination, setDestination] = useState<SettingsHit | null>(null)
  const searching = modified || query.trim().length > 0
  const settings = useSettings(useShallow(({ sidebarWidth, panelHeight, ...values }) => values))
  const patch = useSettings((s) => s.patch)
  const setThemeFor = useSettings((s) => s.setThemeFor)
  const contentRef = useRef<HTMLDivElement>(null)
  const [showAllAgents, setShowAllAgents] = useState(false)
  const activeRoot = useWorkspace(s => s.roots.find(root => root.id === s.activeRootId)?.id ?? s.roots[0]?.id ?? null)
  const [toolInfos, setToolInfos] = useState<FormatToolInfos>({})
  const [toolBusy, setToolBusy] = useState<FormatToolIdValue | null>(null)

  // Jump back to the top on section change so the previous page's scroll offset isn't reused
  useEffect(() => {
    contentRef.current?.scrollTo({ top: 0 })
  }, [section])

  useEffect(() => {
    if (!destination || destination.section !== section) return
    const container = contentRef.current
    const target = Array.from(container?.querySelectorAll<HTMLElement>('[data-setting]') ?? [])
      .find(element => element.dataset.setting === destination.target)
    if (!target) {
      container?.scrollTo({ top: 0 })
      setDestination(null)
      return
    }
    target.scrollIntoView?.({ block: 'center' })
    // Focus the row itself so holding Enter cannot toggle a preference or run an action.
    if (!target.matches('input')) target.tabIndex = -1
    target.focus({ preventScroll: true })
    target.dataset.highlight = 'true'
    const timer = setTimeout(() => setDestination(null), 1600)
    return () => {
      clearTimeout(timer)
      delete target.dataset.highlight
      if (!target.matches('input')) target.removeAttribute('tabindex')
    }
  }, [destination, section])

  useEffect(() => {
    if (section !== 'editor') return
    let alive = true
    void loadFormatToolInfos(activeRoot)
      .then((infos) => {
        if (alive) setToolInfos(infos)
      })
      .catch((e) => {
        if (alive) useUi.getState().toast(errorText(e), 'error')
      })
    return () => {
      alive = false
    }
  }, [section, activeRoot])

  const chooseTool = async (id: FormatToolIdValue) => {
    if (toolBusy) return
    setToolBusy(id)
    try {
      const current = toolInfos[id] ?? (await api.formatToolInfo(id, activeRoot))
      const info =
        settings.formatTool === id && current.installed
          ? await updateFormatTool(id, current)
          : await selectFormatTool(id, activeRoot)
      setToolInfos((previous) => ({ ...previous, [id]: info }))
    } catch (e) {
      useUi.getState().toast(errorText(e), 'error')
    } finally {
      setToolBusy(null)
    }
  }

  const set = <K extends keyof Settings>(key: K, value: Settings[K]) =>
    patch({ [key]: value } as Partial<Settings>)

  const resetFor = (key: Exclude<keyof Settings, 'sidebarWidth' | 'panelHeight'>) => {
    if (key === 'agentVoice' && JSON.stringify(settings[key]) === JSON.stringify(DEFAULT_SETTINGS[key])) return undefined
    if (settings[key] === DEFAULT_SETTINGS[key]) return undefined
    return () => {
      if (key === 'agentVoice') setVoiceDraft('settings')
      if (key === 'agentDefaultProvider') patch({ agentDefaultProvider: '', agentDefaultModel: '', agentDefaultEffort: '' })
      else if (key === 'agentDefaultModel') patch({ agentDefaultModel: '', agentDefaultEffort: '' })
      else set(key, DEFAULT_SETTINGS[key])
    }
  }

  // Agent page: the provider scan is lazy (first open of the page / new chat), never at startup
  const showAgent = searching || section === 'agent'
  const agentProviders = useAgent(s => showAgent ? s.providers : null)
  const agentProvidersLoading = useAgent(s => showAgent && s.providersLoading)
  const agentCatalog = useAgent(s => showAgent ? s.catalogs[settings.agentDefaultProvider] : undefined)
  const agentEfforts = effortOptions(settings.agentDefaultProvider, settings.agentDefaultModel, agentCatalog)
  const usableAgents = (agentProviders ?? []).filter(
    (provider) => provider.installed && provider.supported,
  )
  const hiddenAgentCount = Math.max(
    0,
    (agentProviders ?? []).filter((provider) => !provider.installed).length - 5,
  )
  const visibleAgentIds = new Set(
    (agentProviders ?? [])
      .filter((provider) => !provider.installed)
      .slice(0, 5)
      .map((provider) => provider.id),
  )
  useEffect(() => {
    if (section !== 'agent') return
    void useAgent.getState().loadProviders()
  }, [section])
  useEffect(() => {
    if (section !== 'agent' || !settings.agentDefaultProvider) return
    void useAgent.getState().loadCatalog(settings.agentDefaultProvider)
  }, [section, settings.agentDefaultProvider])

  // The version comes from the backend (`app_version` → Cargo version, set by the tag),
  // so the frontend no longer hardcodes one — the old hardcoded 0.2.0 drifted from the tag.
  const [version, setVersion] = useState<string | null>(null)
  useEffect(() => {
    let alive = true
    void updateApi
      .appVersion()
      .then((value) => {
        if (alive) setVersion(value)
      })
      .catch(() => {})
    return () => {
      alive = false
    }
  }, [])

  // Update state: the status-bar badge and this page share one state machine (see lib/updateView.ts)
  const updateStatus = useUpdate((s) => s.status)
  const updateInfo = useUpdate((s) => s.info)
  const updatePercent = useUpdate(s => section === 'about' || searching ? s.percent : 0)
  const updateError = useUpdate((s) => s.error)
  const installedTo = useUpdate((s) => s.installedTo)

  const updateView: UpdateView = {
    status: updateStatus,
    info: updateInfo,
    percent: updatePercent,
    error: updateError,
    installedTo,
    version,
  }
  const action = updateAction(updateView)
  const detail = updateDetail(updateView)
  const busy = action.kind === 'wait'

  const activeSection = SETTINGS_SECTIONS.find((item) => item.id === section) ?? SETTINGS_SECTIONS[0]

  const content: Record<SettingsSectionId, React.ReactNode> = {
    general: (searching || section === 'general') && (
      <>
        <Card title={t('settings.memory.card')}>
          <Row reset={resetFor('lightweightMode')} label={t('settings.memory.lightweight')} hint={t('settings.memory.lightweightHint')}>
            <Toggle ariaLabel={t('settings.memory.lightweight')}
              value={settings.lightweightMode}
              onChange={(v) => set('lightweightMode', v)}
            />
          </Row>
        </Card>

        <Card title={t('settings.activityBar.card')}>
          {ACTIVITY_BAR_ITEMS.map((item) => (
            <Row reset={resetFor(item.settingKey)} key={item.id} label={t(item.labelKey)}>
              <Toggle
                value={settings[item.settingKey]}
                onChange={(value) => set(item.settingKey, value)}
                ariaLabel={t(item.labelKey)}
              />
            </Row>
          ))}
        </Card>

        <Card title={t('settings.workspace.tools')}>
          <Row reset={resetFor('notificationCenterEnabled')} label={t('settings.workspace.notifications')}
            hint={t('settings.workspace.notificationsHint')}>
            <Toggle role="switch" ariaLabel={t('settings.workspace.notifications')} value={settings.notificationCenterEnabled}
              onChange={value => set('notificationCenterEnabled', value)} />
          </Row>
        </Card>

        <Card title={t('favorites.title')}>
          <Row reset={resetFor('favoriteFilesVisible')}
            label={t('settings.favoriteFiles.visible')}
            hint={t('settings.favoriteFiles.visibleHint')}
          >
            <Toggle
              value={settings.favoriteFilesVisible}
              onChange={(value) => set('favoriteFilesVisible', value)}
              ariaLabel={t('settings.favoriteFiles.visible')}
            />
          </Row>
        </Card>

        <Card title={t('settings.live.card')}>
          <Row reset={resetFor('goLiveEnabled')} label={t('settings.live.enabled')} hint={t('settings.live.enabledHint')}>
            <Toggle
              value={settings.goLiveEnabled}
              onChange={(value) => set('goLiveEnabled', value)}
              ariaLabel={t('settings.live.enabled')}
            />
          </Row>
        </Card>

        <Card title={t('settings.language.card')} reset={resetFor('locale')}>
        <div className="settings-languages grid gap-1.5 px-4 py-3">
          {LOCALES.map((locale) => {
            const active = settings.locale === locale
            return (
              <button
                key={locale}
                onClick={() => set('locale', locale)}
                aria-pressed={active}
                className={`flex items-center gap-2 rounded-[var(--r-control)] border px-3 py-2 text-left text-sm transition-colors duration-fast ${
                  active
                    ? 'border-accent bg-accent/12 text-accent'
                    : 'border-line text-muted hover:bg-hover hover:text-fg'
                }`}
              >
                <span className="flex h-3.5 w-3.5 shrink-0 items-center justify-center">
                  {active ? <Icon name="check" size={12} /> : null}
                </span>
                <span className="min-w-0 flex-1 truncate">{LOCALE_LABELS[locale]}</span>
              </button>
            )
          })}
        </div>
      </Card>
      </>
    ),

    appearance: (searching || section === 'appearance') && (
      <>
        <Card title={t('settings.appearance.mode')}>
          <Row reset={resetFor('appearance')} label={t('settings.appearance.mode')} hint={t('settings.appearance.modeHint')}>
            <div className="flex flex-wrap justify-end gap-1">
              {APPEARANCE_MODES.map((mode) => (
                <button
                  key={mode}
                  onClick={() => set('appearance', mode)}
                  aria-pressed={settings.appearance === mode}
                  className={`flex items-center gap-1 ${pill(settings.appearance === mode)}`}
                >
                  {settings.appearance === mode ? <Icon name="check" size={10} /> : null}
                  <Icon name={APPEARANCE_ICONS[mode]} size={12} />
                  {t(APPEARANCE_LABELS[mode])}
                </button>
              ))}
            </div>
          </Row>
        </Card>

        <Card title={t('settings.appearance.colors')}>
          <div className="px-4 pt-3">
            <div className="mb-3 flex flex-wrap items-center gap-x-6 gap-y-2 border-b border-line/60 pb-3">
              {(['light', 'dark'] as const).map((side) => {
                const label = t(side === 'light' ? 'settings.appearance.daySlot' : 'settings.appearance.nightSlot')
                const key = side === 'light' ? 'themeLight' : 'themeDark'
                return (
                  <div key={side} data-setting={label} className="flex min-h-5 min-w-0 items-center gap-2">
                    <span className="shrink-0 text-2xs text-muted">{label}</span>
                    <span className="min-w-0 text-xs font-medium text-fg [overflow-wrap:anywhere]">
                      {themeLabel(paletteForId(settings[key], side), t)}
                    </span>
                    <SettingReset label={label} reset={resetFor(key)} />
                  </div>
                )
              })}
            </div>
            {THEME_GROUPS.map((group) => {
              const side = themeGroupSide(group.group)
              const slot = side === 'dark' ? settings.themeDark : settings.themeLight
              return (
                <div key={group.group} className="mb-2.5 last:mb-0">
                  <div className="mb-1 flex items-baseline gap-1.5 text-2xs text-subtle">
                    <span>{t(group.titleKey)}</span>
                    <span className="text-subtle">
                      {side === 'dark'
                        ? t('settings.appearance.nightSlot')
                        : t('settings.appearance.daySlot')}
                    </span>
                  </div>
                  <div className="flex flex-wrap gap-1.5">
                    {group.ids.map((id) => {
                      const p = palettes[id]
                      const active = slot === id
                      return (
                        <button
                          key={id}
                          onClick={() => setThemeFor(side, id)}
                          aria-pressed={active}
                          className={`flex max-w-full items-center gap-1.5 rounded-[var(--r-control)] border px-2 py-1 text-xs [overflow-wrap:anywhere] ${
                            active
                              ? 'border-accent bg-accent/12 text-accent'
                              : 'border-line text-muted hover:bg-hover hover:text-fg'
                          }`}
                        >
                          <span className="flex shrink-0 overflow-hidden rounded-inline border border-black/20">
                            {[p.ui.bg, p.ui.accent, p.syntax.string, p.syntax.keyword].map(
                              (color, i) => (
                                <span key={i} style={{ background: color, width: 5, height: 11 }} />
                              ),
                            )}
                          </span>
                          {themeLabel(p, t)}
                        </button>
                      )
                    })}
                  </div>
                </div>
              )
            })}
            <div className="pb-3 text-2xs text-subtle">{t('settings.appearance.slotHint')}</div>
          </div>
        </Card>

        <Card>
          <Row reset={resetFor('fontFamily')} label={t('settings.appearance.fontFamily')} hint={settings.fontFamily === 'consolas' ? t('fonts.consolasHint') : settings.fontFamily === 'smiley-sans' ? t('fonts.smileyHint') : undefined}>
            <div className="flex max-w-[320px] flex-wrap justify-end gap-1">
              {MONO_FONT_OPTIONS.map((option) => (
                <button
                  key={option.id}
                  onClick={() => set('fontFamily', option.id)}
                  className={pill(settings.fontFamily === option.id)}
                >
                  {t(option.labelKey)}
                </button>
              ))}
            </div>
          </Row>
        </Card>
        <Card title={t('settings.appearance.codeFont')}>
          <Row reset={resetFor('fontSize')} label={t('settings.appearance.editorFontSize')}>
            <Stepper value={settings.fontSize} min={10} max={24} onChange={(v) => set('fontSize', v)} />
          </Row>
          <Row reset={resetFor('fontWeight')} label={t('settings.appearance.codeFontWeight')}>
            <Picker label={t('settings.appearance.codeFontWeight')} hideLabel value={String(settings.fontWeight)}
              options={FONT_WEIGHTS.map(weight => ({ id: String(weight), label: String(weight) }))}
              onPick={weight => set('fontWeight', Number(weight))} />
          </Row>
          <Row reset={resetFor('fontItalic')} label={t('settings.appearance.codeFontItalic')}>
            <Toggle role="switch" ariaLabel={t('settings.appearance.codeFontItalic')} value={settings.fontItalic} onChange={value => set('fontItalic', value)} />
          </Row>
          <Row reset={resetFor('ligatures')} label={t('settings.appearance.ligatures')}>
            <Toggle role="switch" ariaLabel={t('settings.appearance.ligatures')} value={settings.ligatures} onChange={(v) => set('ligatures', v)} />
          </Row>
          <div className="border-b border-line/60 px-4 py-3">
            <div
              className="code-font-preview truncate rounded-[var(--r-control)] border border-line/70 bg-bg/60 px-3 py-2 text-xs text-fg/80"
              style={{ fontFamily: monoStack(settings.fontFamily), fontSize: settings.fontSize, fontWeight: settings.fontWeight, fontStyle: settings.fontItalic ? 'italic' : 'normal' }}
            >
              {t('fonts.preview')}
            </div>
          </div>
        </Card>
        <Card title={t('settings.appearance.uiFont')}>
          <Row reset={resetFor('uiFontSize')} label={t('settings.appearance.uiFontSize')}>
            <Stepper
              value={settings.uiFontSize}
              min={11}
              max={16}
              onChange={(v) => set('uiFontSize', v)}
            />
          </Row>
          <Row reset={resetFor('uiFontWeight')} label={t('settings.appearance.uiFontWeight')}>
            <Picker label={t('settings.appearance.uiFontWeight')} hideLabel value={String(settings.uiFontWeight)}
              options={FONT_WEIGHTS.map(weight => ({ id: String(weight), label: String(weight) }))}
              onPick={weight => set('uiFontWeight', Number(weight))} />
          </Row>
          <Row reset={resetFor('uiFontItalic')} label={t('settings.appearance.uiFontItalic')}>
            <Toggle role="switch" ariaLabel={t('settings.appearance.uiFontItalic')} value={settings.uiFontItalic} onChange={value => set('uiFontItalic', value)} />
          </Row>
          <div className="border-b border-line/60 px-4 py-3">
            <div className="ui-font-preview truncate rounded-[var(--r-control)] border border-line/70 bg-bg/60 px-3 py-2 text-sm text-fg/80"
              style={{ fontWeight: settings.uiFontWeight, fontStyle: settings.uiFontItalic ? 'italic' : 'normal' }}>{t('fonts.uiPreview')}</div>
          </div>
        </Card>
      </>
    ),

    editor: (searching || section === 'editor') && (
      <>
        <Card title={t('settings.editor.edit')}>
          <Row reset={resetFor('autoSave')} label={t('settings.editor.autoSave')} hint={t('settings.editor.autoSaveHint')}>
            <Toggle ariaLabel={t('settings.editor.autoSave')} value={settings.autoSave} onChange={(v) => set('autoSave', v)} />
          </Row>
          <Row reset={resetFor('editorRecovery')} label={t('settings.editor.recovery')} hint={t('settings.editor.recoveryHint')}>
            <Toggle role="switch" ariaLabel={t('settings.editor.recovery')} value={settings.editorRecovery} onChange={(v) => set('editorRecovery', v)} />
          </Row>
          <Row reset={resetFor('wordWrap')} label={t('settings.editor.wordWrap')} hint={t('settings.editor.wordWrapHint')}>
            <Toggle ariaLabel={t('settings.editor.wordWrap')} value={settings.wordWrap} onChange={(v) => set('wordWrap', v)} />
          </Row>
          <Row reset={resetFor('tabSize')} label={t('settings.editor.tabSize')} hint={t('settings.editor.tabSizeHint')}>
            <Stepper value={settings.tabSize} min={1} max={8} onChange={(v) => set('tabSize', v)} />
          </Row>
        </Card>

        <Card title={t('settings.editor.format')}>
          <Row reset={resetFor('formatMode')} label={t('settings.editor.formatMode')}>
            <div className="flex flex-wrap justify-end gap-1">
              {FORMAT_MODES.map((mode) => (
                <button
                  key={mode.id}
                  onClick={() => set('formatMode', mode.id)}
                  className={`flex items-center gap-1 ${pill(settings.formatMode === mode.id)}`}
                >
                  {settings.formatMode === mode.id ? <Icon name="check" size={10} /> : null}
                  {t(mode.labelKey)}
                </button>
              ))}
            </div>
          </Row>
          <Row reset={resetFor('formatTool')} label={t('settings.editor.formatTool')} compactLabel>
            <div className="flex w-full flex-wrap justify-end gap-1">
              <button
                onClick={selectAutoFormat}
                data-tip={t('settings.editor.formatToolAutoHint')}
                className={`flex items-center gap-1 ${pill(settings.formatTool === 'auto')}`}
              >
                {settings.formatTool === 'auto' ? <Icon name="check" size={10} /> : null}
                {t('settings.editor.formatAuto')}
              </button>
              {FORMAT_TOOLS.map((tool) => {
                const info = toolInfos[tool.id]
                const busy = toolBusy === tool.id
                const selected = settings.formatTool === tool.id
                const version = info?.installed ? displayToolVersion(info) : null
                const status = busy
                  ? t('format.tool.checking')
                  : !info
                    ? t('format.tool.checking')
                    : info.installed
                      ? version
                      : t('format.tool.notInstalled')
                return (
                  <button
                    key={tool.id}
                    onClick={() => void chooseTool(tool.id)}
                    disabled={busy}
                    className={`flex items-center gap-1 ${pill(selected)} disabled:opacity-40`}
                    data-tip={`${t(tool.hintKey)}${status ? ` · ${status}` : ''}`}
                  >
                    {busy ? (
                      <Icon name="spinner" size={10} className="animate-spin" />
                    ) : selected ? (
                      <Icon name="check" size={10} />
                    ) : null}
                    {tool.label}
                    {!tool.bundled ? (
                      <span className="text-2xs text-subtle">
                        {t('settings.editor.formatSystemBadge')}
                      </span>
                    ) : null}
                    {status ? (
                      <span className={`text-2xs ${info?.installed ? 'text-subtle' : 'text-warning'}`}>
                        {status}
                      </span>
                    ) : null}
                  </button>
                )
              })}
            </div>
          </Row>
        </Card>

        <Card title={t('settings.editor.display')}>
          <Row reset={resetFor('inlineBlame')} label={t('settings.editor.inlineBlame')}>
            <Toggle ariaLabel={t('settings.editor.inlineBlame')} value={settings.inlineBlame} onChange={(v) => set('inlineBlame', v)} />
          </Row>
          <Row reset={resetFor('indentGuides')} label={t('settings.editor.indentGuides')}>
            <Toggle ariaLabel={t('settings.editor.indentGuides')} value={settings.indentGuides} onChange={(v) => set('indentGuides', v)} />
          </Row>
          <Row reset={resetFor('symbolRuler')} label={t('settings.editor.symbolRuler')} hint={t('settings.editor.symbolRulerHint')}>
            <Toggle role="switch" ariaLabel={t('settings.editor.symbolRuler')} value={settings.symbolRuler} onChange={value => set('symbolRuler', value)} />
          </Row>
          <Row reset={resetFor('rainbowBrackets')} label={t('settings.editor.rainbowBrackets')} hint={t('settings.editor.rainbowBracketsHint')}>
            <Toggle role="switch" ariaLabel={t('settings.editor.rainbowBrackets')} value={settings.rainbowBrackets} onChange={value => set('rainbowBrackets', value)} />
          </Row>
          <Row reset={resetFor('dimUnusedImports')} label={t('settings.editor.dimUnusedImports')} hint={t('settings.editor.dimUnusedImportsHint')}>
            <Toggle role="switch" ariaLabel={t('settings.editor.dimUnusedImports')} value={settings.dimUnusedImports} onChange={value => set('dimUnusedImports', value)} />
          </Row>
        </Card>

        <Card title={t('settings.editor.onSave')}>
          <Row reset={resetFor('trimTrailingWhitespace')} label={t('settings.editor.trimTrailingWhitespace')}>
            <Toggle ariaLabel={t('settings.editor.trimTrailingWhitespace')}
              value={settings.trimTrailingWhitespace}
              onChange={(v) => set('trimTrailingWhitespace', v)}
            />
          </Row>
          <Row reset={resetFor('insertFinalNewline')} label={t('settings.editor.insertFinalNewline')}>
            <Toggle ariaLabel={t('settings.editor.insertFinalNewline')} value={settings.insertFinalNewline} onChange={(v) => set('insertFinalNewline', v)} />
          </Row>
        </Card>
      </>
    ),

    files: (searching || section === 'files') && (
      <Card>
        <IconThemePicker label={t('settings.files.iconTheme')} reset={resetFor('iconTheme')}
          value={isIconThemeId(settings.iconTheme) ? settings.iconTheme : DEFAULT_ICON_THEME}
          onChange={(iconTheme) => set('iconTheme', iconTheme)}
        />
        <Row reset={resetFor('showHidden')} label={t('settings.files.showHidden')}>
          <Toggle ariaLabel={t('settings.files.showHidden')} value={settings.showHidden} onChange={(v) => set('showHidden', v)} />
        </Row>
        <Row reset={resetFor('compactFolders')} label={t('settings.files.compactFolders')}>
          <Toggle ariaLabel={t('settings.files.compactFolders')} value={settings.compactFolders} onChange={(v) => set('compactFolders', v)} />
        </Row>
      </Card>
    ),

    terminal: (searching || section === 'terminal') && (
      <Card>
        <Row reset={resetFor('terminalFontSize')} label={t('settings.terminal.fontSize')}>
          <Stepper
            value={settings.terminalFontSize}
            min={9}
            max={22}
            onChange={(v) => set('terminalFontSize', v)}
          />
        </Row>
        <Row reset={resetFor('terminalFontWeight')} label={t('settings.terminal.fontWeight')}>
          <Picker label={t('settings.terminal.fontWeight')} hideLabel value={String(settings.terminalFontWeight)}
            options={FONT_WEIGHTS.map(weight => ({ id: String(weight), label: String(weight) }))}
            onPick={weight => set('terminalFontWeight', Number(weight))} />
        </Row>
        <Row reset={resetFor('terminalFontItalic')} label={t('settings.terminal.fontItalic')}>
          <Toggle role="switch" ariaLabel={t('settings.terminal.fontItalic')} value={settings.terminalFontItalic} onChange={value => set('terminalFontItalic', value)} />
        </Row>
        <div className="border-b border-line/60 px-4 py-3">
          <div className="truncate rounded-[var(--r-control)] border border-line/70 bg-bg/60 px-3 py-2 text-xs text-fg/80"
            style={{ fontFamily: terminalStack(settings.fontFamily, settings.terminalFontItalic), fontWeight: settings.terminalFontWeight, fontStyle: 'normal' }}>{t('fonts.terminalPreview')}</div>
        </div>
        <Row reset={resetFor('terminalScrollback')} label={t('settings.terminal.scrollback')}>
          <div className="flex flex-wrap items-center gap-1">
            {[1000, 2000, 5000].map((value) => (
              <button
                key={value}
                onClick={() => set('terminalScrollback', value)}
                className={pill(settings.terminalScrollback === value)}
              >
                {t('settings.terminal.scrollbackLines', { count: value })}
              </button>
            ))}
          </div>
        </Row>
        <Row reset={resetFor('terminalWebgl')} label={t('settings.terminal.webgl')}>
          <Toggle ariaLabel={t('settings.terminal.webgl')} value={settings.terminalWebgl} onChange={(v) => set('terminalWebgl', v)} />
        </Row>
      </Card>
    ),

    agent: showAgent && (
      <>
        <Card title={t('settings.agent.card')}>
          <Row reset={resetFor('agentEnabled')} label={t('settings.agent.enable')}>
            <Toggle ariaLabel={t('settings.agent.enable')} value={settings.agentEnabled} onChange={(v) => set('agentEnabled', v)} />
          </Row>
          <Row reset={resetFor('agentDefaultProvider')} label={t('settings.agent.defaultAgent')}>
            <Picker
              label=""
              value={settings.agentDefaultProvider}
              options={[
                { id: '', label: t('agent.picker.auto') },
                ...usableAgents.map((provider) => ({ id: provider.id, label: provider.name })),
              ]}
              onPick={(id) => {
                patch({ agentDefaultProvider: id, agentDefaultModel: '', agentDefaultEffort: '' })
              }}
            />
          </Row>
          <Row reset={resetFor('agentDefaultModel')} label={t('settings.agent.defaultModel')}>
            <Picker
              label=""
              value={settings.agentDefaultModel}
              options={[
                { id: '', label: t('agent.picker.defaultModel') },
                ...(agentCatalog?.models ?? []).map((model) => ({
                  id: model.id,
                  label: model.label,
                })),
              ]}
              onPick={(id) => {
                const effort = normalizeEffort(
                  settings.agentDefaultProvider,
                  id,
                  agentCatalog,
                  settings.agentDefaultEffort,
                )
                patch({ agentDefaultModel: id, agentDefaultEffort: effort })
              }}
              disabled={!settings.agentDefaultProvider}
            />
          </Row>
          <Row reset={resetFor('agentDefaultEffort')} label={t('settings.agent.defaultComplexity')}>
            <Picker
              label=""
              value={settings.agentDefaultEffort}
              options={[
                { id: '', label: t('agent.picker.defaultEffort') },
                ...agentEfforts.map((level) => ({ id: level, label: effortLabel(level, level) })),
              ]}
              onPick={(id) => set('agentDefaultEffort', id)}
              disabled={!settings.agentDefaultProvider}
            />
          </Row>
          <Row reset={resetFor('agentHistoryEnabled')} label={t('settings.agent.history')}>
            <Toggle
              ariaLabel={t('settings.agent.history')}
              value={settings.agentHistoryEnabled}
              onChange={(value) => set('agentHistoryEnabled', value)}
            />
          </Row>
          <Row reset={resetFor('agentRecovery')} label={t('settings.agent.recovery')} hint={t('settings.agent.recoveryHint', { count: budget.agentSessionTabs() })}>
            {settings.agentRecovery && IS_PRIMARY_WINDOW && (
              <button type="button" className="mr-3 rounded-[var(--r-control)] px-2 py-1 text-xs text-danger hover:bg-danger/10"
                onClick={async () => {
                  const confirmed = await useUi.getState().confirm({
                    title: t('settings.agent.clearRecovery'), message: t('settings.agent.clearRecoveryHint'),
                    confirmText: t('settings.agent.clearRecovery'), danger: true,
                  })
                  if (!confirmed) return
                  if (clearSavedAgentWork()) useUi.getState().toast(t('agent.recovery.cleared'), 'success')
                  else useUi.getState().toast(t('agent.recovery.clearFailed'), 'error')
                }}>
                {t('settings.agent.clearRecovery')}
              </button>
            )}
            <Toggle ariaLabel={t('settings.agent.recovery')} value={settings.agentRecovery}
              disabled={!settings.agentEnabled && !settings.agentRecovery}
              onChange={value => set('agentRecovery', value)} />
          </Row>
          <Row reset={resetFor('agentTaskAlerts')} label={t('settings.agent.taskAlerts')} hint={t('settings.agent.taskAlertsHint')}>
            <Toggle
              ariaLabel={t('settings.agent.taskAlerts')}
              value={settings.agentTaskAlerts}
              disabled={!settings.agentEnabled}
              onChange={(value) => set('agentTaskAlerts', value)}
            />
          </Row>
          <Row reset={resetFor('agentTaskSounds')} label={t('settings.agent.taskSounds')} hint={t('settings.agent.taskSoundsHint')}>
            <Toggle ariaLabel={t('settings.agent.taskSounds')} value={settings.agentTaskSounds}
              disabled={!settings.agentEnabled}
              onChange={value => {
                set('agentTaskSounds', value)
                if (value && useSettings.getState().agentCompletedSound) previewSound('completed')
              }} />
          </Row>
          {settings.agentTaskSounds && ([
            ['agentCompletedSound', 'settings.agent.completedSound', 'completed'],
            ['agentWaitingSound', 'settings.agent.waitingSound', 'waiting'],
            ['agentPlanSound', 'settings.agent.planSound', 'plan'],
            ['agentFailedSound', 'settings.agent.failedSound', 'failed'],
          ] as const).map(([key, label, sound]) => (
            <Row key={key} reset={resetFor(key)} label={t(label)}>
              <IconButton size="sm" label={t('settings.agent.previewSound', { label: t(label) })}
                data-tip={t('settings.agent.previewSound', { label: t(label) })}
                disabled={!settings.agentEnabled} onClick={() => previewSound(sound)}>
                <Icon name="play" size={13} />
              </IconButton>
              <Toggle ariaLabel={t(label)} value={settings[key]} disabled={!settings.agentEnabled}
                onChange={value => {
                  set(key, value)
                  if (value) previewSound(sound)
                }} />
            </Row>
          ))}
          <Row reset={resetFor('browserEnabled')} label={t('settings.agent.browser')} hint={t('settings.agent.browserHint')}>
            <Toggle
              ariaLabel={t('settings.agent.browser')}
              value={settings.browserEnabled}
              onChange={(value) => set('browserEnabled', value)}
            />
          </Row>
          <div className="px-4 py-3">
            <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
              <label htmlFor="agent-custom-prompt" className="text-sm text-fg">
                {t('settings.agent.customPrompt')}
              </label>
              <span className="shrink-0 text-2xs text-muted">
                {settings.agentCustomPrompt.length}/{AGENT_CUSTOM_PROMPT_MAX_CHARS}
              </span>
            </div>
            <p id="agent-custom-prompt-hint" className="mt-0.5 text-xs leading-relaxed text-muted">
              {t('settings.agent.customPromptHint')}
            </p>
            <Textarea
              id="agent-custom-prompt"
              aria-label={t('settings.agent.customPrompt')}
              aria-describedby="agent-custom-prompt-hint"
              value={settings.agentCustomPrompt}
              maxLength={AGENT_CUSTOM_PROMPT_MAX_CHARS}
              onChange={(event) => set(
                'agentCustomPrompt',
                event.target.value.slice(0, AGENT_CUSTOM_PROMPT_MAX_CHARS),
              )}
              className="min-h-[140px] resize-y mt-2"
            />
          </div>
        </Card>

        {isMac() ? (
          <Card title={t('settings.agent.menuBarCard')}>
            <Row reset={resetFor('agentMenuBarProgress')} label={t('settings.agent.menuBar')} hint={t('settings.agent.menuBarHint')}>
              <Toggle
                ariaLabel={t('settings.agent.menuBar')}
                value={settings.agentMenuBarProgress}
                disabled={!settings.agentEnabled}
                onChange={(value) => {
                  set('agentMenuBarProgress', value)
                  useSettings.getState().flush()
                }}
              />
            </Row>
            <Row reset={resetFor('agentMenuBarWindows')} label={t('settings.agent.menuBarWindows')} hint={t('settings.agent.menuBarWindowsHint')}>
              <Toggle
                ariaLabel={t('settings.agent.menuBarWindows')}
                value={settings.agentMenuBarWindows}
                disabled={!settings.agentEnabled}
                onChange={(value) => {
                  set('agentMenuBarWindows', value)
                  useSettings.getState().flush()
                }}
              />
            </Row>
            <Row reset={resetFor('agentMenuBarRecentFiles')} label={t('settings.agent.menuBarRecentFiles')} hint={t('settings.agent.menuBarRecentFilesHint')}>
              <Toggle
                ariaLabel={t('settings.agent.menuBarRecentFiles')}
                value={settings.agentMenuBarRecentFiles}
                disabled={!settings.agentEnabled}
                onChange={(value) => {
                  set('agentMenuBarRecentFiles', value)
                  useSettings.getState().flush()
                }}
              />
            </Row>
          </Card>
        ) : null}

        <Card title={t('voice.title')} reset={resetFor('agentVoice')}>
          <AgentVoiceSettings />
        </Card>
        <AgentProvidersSettings />

        <Card title={t('settings.agent.detected')}>
          <div className="flex justify-end border-b border-line/60 px-4 py-2">
            <button
              type="button"
              disabled={agentProvidersLoading}
              aria-busy={agentProvidersLoading}
              onClick={() => {
                const agent = useAgent.getState()
                if (agent.providersLoading) return
                void agent.loadProviders(true).then(() => {
                  // A CLI installed after the first scan may still have an empty cached catalog
                  const providers = useAgent.getState().providers ?? []
                  for (const provider of providers) {
                    if (provider.installed && provider.supported) {
                      void useAgent.getState().loadCatalog(provider.id, true)
                    }
                  }
                })
              }}
              className="flex shrink-0 items-center gap-1 rounded-[var(--r-control)] border border-line-soft px-2 py-0.5 text-2xs text-fg/80 transition-colors duration-fast hover:bg-hover disabled:cursor-not-allowed disabled:opacity-40 disabled:hover:bg-transparent"
            >
              {agentProvidersLoading ? (
                <>
                  <Icon name="spinner" size={11} className="animate-spin" />
                  {t('settings.agent.scanning')}
                </>
              ) : (
                t('settings.agent.rescan')
              )}
            </button>
          </div>
          {agentProviders === null ? (
            <div className="flex items-center gap-2 px-4 py-3 text-xs text-muted">
              <Icon name="spinner" size={12} className="animate-spin" />
              {t('settings.agent.scanning')}
            </div>
          ) : agentProviders.length === 0 ? (
            <div className="px-4 py-3 text-xs text-muted">{t('settings.agent.none')}</div>
          ) : (
            <>
              {agentProviders
                .filter((provider) => provider.installed || showAllAgents || visibleAgentIds.has(provider.id))
                .map((provider) => (
                  <div
                    key={provider.id}
                    className="flex items-center justify-between gap-3 border-b border-line/60 px-4 py-2 last:border-b-0"
                  >
                    <div className="flex min-w-0 items-center gap-2">
                      <AgentProviderIcon
                        provider={provider.id}
                        size={14}
                        className={provider.installed ? 'shrink-0 text-fg/80' : 'shrink-0 text-subtle'}
                      />
                      <span className="truncate text-sm text-fg/90">{provider.name}</span>
                      <span className="min-w-0 truncate font-mono text-2xs text-muted">
                        {provider.version ?? ''}
                      </span>
                    </div>
                    {!provider.installed ? (
                      <span className="shrink-0 text-2xs text-muted">
                        {t('settings.agent.notInstalled')}
                      </span>
                    ) : provider.supported ? null : (
                      <span className="shrink-0 text-2xs text-warning">
                        {t('settings.agent.unsupported')}
                      </span>
                    )}
                  </div>
                ))}
              {hiddenAgentCount > 0 ? (
                <button
                  type="button"
                  onClick={() => setShowAllAgents((visible) => !visible)}
                  className="flex w-full items-center justify-between px-4 py-2 text-xs text-accent hover:bg-hover"
                >
                  <span>{showAllAgents ? t('settings.agent.less') : t('settings.agent.more')}</span>
                  {!showAllAgents ? (
                    <span className="text-2xs text-muted">{t('settings.agent.moreCount', { count: hiddenAgentCount })}</span>
                  ) : null}
                </button>
              ) : null}
            </>
          )}
        </Card>
      </>
    ),

    keys: section === 'keys' ? <ShortcutSettings /> : null,

    config: (searching || section === 'config') && <ConfigSettings />,
    about: (searching || section === 'about') && (
      <>
        <Card>
          <div className="flex min-h-[88px] items-center justify-between gap-6 border-b border-line/60 px-5 py-4">
            <TideMark size={52} />
            <div className="min-w-0 text-right">
              <div className="text-xs text-muted">{t('settings.about.version')}</div>
              <div className="mt-1 font-mono text-base text-fg/90">
                {version ? formatVersion(version) : '—'}
              </div>
            </div>
          </div>
          {/* The URL is not copy: it stays as-is in every language, only the label is translated */}
          <Row label={t('settings.about.repository')}>
            <button
              type="button"
              onClick={() => {
                // Same allowlisted opener the update flow uses (https on github.com only)
                void updateApi.openPage(REPOSITORY_URL).catch((e) => {
                  useUi.getState().toast(errorText(e), 'error')
                })
              }}
              className="flex min-w-0 items-center gap-1 text-xs text-accent [overflow-wrap:anywhere] hover:underline"
            >
              <span>github.com/ilemon18/tide</span>
              <Icon name="external" size={11} />
            </button>
          </Row>
        </Card>

        <Card title={t('settings.about.updates')}>
          <Row reset={resetFor('autoUpdate')} label={t('settings.about.autoUpdate')}>
            <Toggle
              ariaLabel={t('settings.about.autoUpdate')}
              value={settings.autoUpdate}
              onChange={(v) => set('autoUpdate', v)}
            />
          </Row>
          <div className="px-4 py-3">
            <button
              type="button"
              onClick={() => runUpdateAction(action.kind)}
              // aria-disabled instead of disabled: a disabled button swallows pointer events,
              // and "downloading 42%" is exactly the busy-state hint worth keeping
              aria-disabled={busy}
              aria-busy={busy}
              className={`flex items-center gap-2 rounded-[var(--r-control)] px-3 py-1.5 text-sm transition-colors duration-fast ${
                busy
                  ? 'cursor-wait bg-active/60 text-muted'
                  : action.tone === 'accent'
                    ? 'bg-accent/15 text-accent hover:bg-accent/25'
                    : action.tone === 'danger'
                      ? 'bg-warning/15 text-warning hover:bg-warning/25'
                      : 'border border-line text-fg/80 hover:bg-hover'
              }`}
            >
              <Icon
                name={action.icon}
                size={13}
                className={
                  action.motion === 'spin'
                    ? 'animate-spin'
                    : action.motion === 'pulse'
                      ? 'animate-pulse'
                      : ''
                }
              />
              <span className="tabular-nums">{action.label}</span>
            </button>
            {detail ? (
              <p className="mt-2 text-xs leading-relaxed text-muted">{detail}</p>
            ) : null}
          </div>
        </Card>
        <ReleaseNotes installedVersion={version} />
      </>
    ),
  }

  const hits = searching ? settingsSearch(query, SETTINGS_SECTIONS.map(item => ({
    section: item.id, category: t(item.labelKey), content: content[item.id],
  })), Row, Card, t, modified) : null
  const count = hits?.length ?? 0
  const current = Math.min(cursor, count - 1)
  const currentId = current >= 0 ? resultsId + '-' + current : undefined
  useEffect(() => {
    if (currentId) document.getElementById(currentId)?.scrollIntoView?.({ block: 'nearest' })
  }, [currentId, query, modified])
  const jump = (hit: SettingsHit, index: number) => {
    if (query.trim()) setPrevious({ query, cursor: index })
    setCursor(0)
    setSection(hit.section)
    setDestination(hit)
    setQuery('')
  }

  return (
    <div className="tide-settings absolute inset-0 grid overflow-hidden bg-bg">
      <nav className="settings-nav flex shrink-0 flex-col border-r border-line-soft bg-panel px-2 py-3">
        <SearchField ref={searchRef} aria-controls={hits ? resultsId : undefined}
          aria-activedescendant={currentId} className="mb-2 shrink-0"
          value={query} aria-label={t('settings.search')} placeholder={t('settings.search')}
          onChange={event => changeQuery(event.target.value)}
          onKeyDown={event => {
            if (event.nativeEvent.isComposing || event.keyCode === 229) return
            if (count && !event.altKey && !event.metaKey && !event.ctrlKey && !event.shiftKey && (event.key === 'ArrowDown' || event.key === 'ArrowUp')) {
              event.preventDefault()
              setCursor(Math.max(0, Math.min(count - 1, current + (event.key === 'ArrowDown' ? 1 : -1))))
            }
            if (event.key === 'Enter' && hits?.length) {
              event.preventDefault()
              if (!event.repeat) jump(hits[current]!, current)
            }
            if (event.key === 'Escape' && query) { event.stopPropagation(); changeQuery('') }
          }} />
        <button type="button" aria-label={t('settings.modified')} aria-pressed={modified} onClick={() => { setModified(value => !value); setCursor(0); setPrevious(undefined) }}
          className="mb-2 flex shrink-0 items-center gap-2 rounded-[var(--r-control)] px-2.5 py-1.5 text-xs text-muted hover:bg-hover aria-pressed:bg-accent/10 aria-pressed:text-accent">
          <Icon name="filter" size={13} />{t('settings.modified')}
          {modified && <span className="ml-auto tabular-nums">{count}</span>}
        </button>
        <div className="settings-links flex min-h-0 flex-1 flex-col gap-0.5 overflow-y-auto">
          {previous && <button type="button" className="p-2 text-left text-xs text-accent" onClick={() => {
            setQuery(previous.query)
            setCursor(previous.cursor)
            setPrevious(undefined)
            searchRef.current?.focus()
          }}>{t('settings.returnResults')}</button>}
          {query.trim() && <div className="flex flex-wrap items-center justify-between gap-1 px-2 text-xs text-muted">
            <button type="button" className="py-1 text-accent" onClick={() => {
              changeQuery('')
              searchRef.current?.focus()
            }}>{t('commands.search.clear')}</button>
            {!modified && <span role="status" className="tabular-nums">{count}</span>}
          </div>}
          {hits?.length === 0 && <span role="status" className="p-2 text-xs text-muted">
            {t(modified && !query.trim() ? 'settings.noneModified' : 'search.noResults')}
          </span>}
          {hits ? <div id={resultsId} role="listbox" aria-label={t('settings.search')} className="flex flex-col gap-0.5">
            {hits.map((hit, index) => (
              <button key={hit.section + hit.label} id={resultsId + '-' + index} type="button" role="option" tabIndex={current === index ? 0 : -1}
                onFocus={() => setCursor(index)}
                onKeyDown={event => {
                  if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return
                  event.preventDefault()
                  const next = index + (event.key === 'ArrowDown' ? 1 : -1)
                  document.getElementById(resultsId + '-' + next)?.focus()
                }}
                aria-selected={current === index} onClick={() => jump(hit, index)}
                className="shrink-0 rounded-[var(--r-control)] px-2 py-1.5 text-left text-sm break-words aria-selected:bg-row-selected aria-selected:text-fg aria-[selected=false]:hover:bg-hover">
                {hit.target && <span className="block text-2xs text-muted">{hit.category}</span>}
                {hit.label}
              </button>
            ))}
          </div> : SETTINGS_SECTIONS.map((item) => (
            <button
              key={item.id}
              aria-current={section === item.id ? 'page' : undefined}
              title={t(item.labelKey)}
              onClick={() => setSection(item.id)}
              className={`flex items-center gap-2 rounded-[var(--r-control)] px-2.5 py-1.5 text-left text-sm transition-colors duration-fast ${
                section === item.id
                  ? 'bg-row-selected text-fg'
                  : 'text-muted hover:bg-hover hover:text-fg'
              }`}
            >
              <Icon
                name={item.icon}
                size={14}
                className={`shrink-0 ${section === item.id ? 'text-accent' : ''}`}
              />
              <span className="truncate">{t(item.labelKey)}</span>
            </button>
          ))}
        </div>
      </nav>

      <div ref={contentRef} className="min-w-0 flex-1 overflow-y-auto">
        <div className="mx-auto w-full max-w-[820px] px-[clamp(12px,4%,32px)] py-6">
          <header className="mb-5">
            <h2 className="text-lg font-semibold text-fg">{t(activeSection.labelKey)}</h2>
          </header>
          {content[section]}
        </div>
      </div>
    </div>
  )
}
