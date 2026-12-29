import { isMac } from './paths'
import type { IconName } from '../components/Icon'
import type { MessageKey } from '../i18n'

/**
 * Settings section list. Lives in lib so that `store/ui.ts` (remembers the last section / deep links)
 * and `SettingsView.tsx` share one definition without a cycle. label / hint hold catalog keys so they
 * follow the language.
 */
export type SettingsSectionId =
  | 'general'
  | 'appearance'
  | 'editor'
  | 'files'
  | 'terminal'
  | 'agent'
  | 'mcp'
  | 'menuBar'
  | 'keys'
  | 'config'
  | 'about'

export type SettingsSection = {
  id: SettingsSectionId
  labelKey: MessageKey
  icon: IconName
}

const SETTINGS_SECTIONS: readonly SettingsSection[] = [
  {
    id: 'general',
    labelKey: 'settings.section.general.label',
    icon: 'settings',
  },
  {
    id: 'appearance',
    labelKey: 'settings.section.appearance.label',
    icon: 'palette',
  },
  {
    id: 'editor',
    labelKey: 'settings.section.editor.label',
    icon: 'edit',
  },
  {
    id: 'files',
    labelKey: 'settings.section.files.label',
    icon: 'files',
  },
  {
    id: 'terminal',
    labelKey: 'settings.section.terminal.label',
    icon: 'terminal',
  },
  {
    id: 'agent',
    labelKey: 'settings.section.agent.label',
    icon: 'agent',
  },
  { id: 'mcp', labelKey: 'settings.section.mcp.label', icon: 'structure' },
  {
    id: 'menuBar',
    labelKey: 'settings.section.menuBar.label',
    icon: 'window',
  },
  {
    id: 'keys',
    labelKey: 'settings.section.keys.label',
    icon: 'command',
  },
  { id: 'config', labelKey: 'settings.section.config.label', icon: 'sync' },
  {
    id: 'about',
    labelKey: 'settings.section.about.label',
    icon: 'dot',
  },
]

export const DEFAULT_SETTINGS_SECTION: SettingsSectionId = 'general'

const NON_MAC_SECTIONS = SETTINGS_SECTIONS.filter(section => section.id !== 'menuBar')

export function getSettingsSections(): readonly SettingsSection[] {
  return isMac() ? SETTINGS_SECTIONS : NON_MAC_SECTIONS
}

export function isSettingsSectionId(value: string): value is SettingsSectionId {
  return getSettingsSections().some((section) => section.id === value)
}
