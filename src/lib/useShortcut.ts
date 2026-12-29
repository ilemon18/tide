import { useT, type MessageKey } from '../i18n'
import { useSettings } from '../store/settings'
import { isMac } from './paths'
import { formatBinding, resolveShortcuts, shortcutFromEvent, shortcutIdentity, type ShortcutEvent } from './shortcuts'

export function shortcutLabel(id: string): string {
  const mac = isMac()
  const { shortcutOverrides, shortcutPreset } = useSettings.getState()
  return (resolveShortcuts(shortcutOverrides, mac, shortcutPreset)[id] ?? [])
    .map(key => formatBinding(key, mac)).join(' / ')
}

export function useShortcut(id: string): string {
  const overrides = useSettings(state => state.shortcutOverrides)
  const mac = isMac()
  const preset = useSettings(state => state.shortcutPreset)
  return (resolveShortcuts(overrides, mac, preset)[id] ?? []).map(key => formatBinding(key, mac)).join(' / ')
}

export function matchesShortcut(id: string, event: ShortcutEvent): boolean {
  const mac = isMac()
  const { shortcutOverrides, shortcutPreset } = useSettings.getState()
  const key = shortcutFromEvent(event, mac)
  return Boolean(key && (resolveShortcuts(shortcutOverrides, mac, shortcutPreset)[id] ?? [])
    .some(binding => shortcutIdentity(binding, mac) === shortcutIdentity(key, mac)))
}

export function useShortcutTip(id: string, label: MessageKey): string {
  const t = useT()
  const keys = useShortcut(id)
  return keys ? t(label) + ' (' + keys + ')' : t(label)
}
