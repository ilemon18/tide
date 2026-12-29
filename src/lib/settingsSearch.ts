import { Children, isValidElement, type ReactNode } from 'react'
import type { MessageKey } from '../i18n'
import type { SettingsSectionId } from './settingsSections'

export type SettingsHit = { section: SettingsSectionId; category: string; label: string; target?: string }

// Child views declare their own rows. List only stable entry points that exist before any edits.
const nested: Partial<Record<SettingsSectionId, MessageKey[]>> = {
  config: ['config.transfer', 'config.export', 'config.importFile', 'config.settingsFile', 'config.url',
    'config.automatic', 'config.folder', 'config.interval', 'config.mode'],
  mcp: ['mcp.start', 'mcp.permissions', 'mcp.token', 'mcp.clients'],
  agent: ['settings.agent.custom.card'],
  keys: ['shortcuts.search'],
}

// Inspect declared labels only. Never mount inactive sections or index user-entered values.
export function settingsSearch(query: string, sections: { section: SettingsSectionId; category: string; content: ReactNode }[],
  row: unknown, card: unknown, translate: (key: MessageKey) => string, modifiedOnly = false): SettingsHit[] {
  const words = query.trim().toLocaleLowerCase().split(/\s+/)
  const hits: SettingsHit[] = []
  for (const { section, category, content } of sections) {
    const seen = new Set<string>()
    function add(label: string, hint = '', target?: string) {
      const text = [category, label, hint].join(' ').toLocaleLowerCase()
      if (seen.has(label) || !words.every(word => text.includes(word))) return
      seen.add(label)
      hits.push({ section, category, label, target })
    }
    function visit(nodes: ReactNode) {
      Children.forEach(nodes, child => {
        if (!isValidElement<{ reset?: () => void; label?: string; hint?: string; title?: string; children?: ReactNode }>(child)) return
        const { label, hint, title, children } = child.props
        if ((child.type === row || 'reset' in child.props) && typeof label === 'string') {
          if (!modifiedOnly || child.props.reset) add(label, hint, label)
        } else {
          if ((!modifiedOnly || child.props.reset) && child.type === card && title) add(title, '', title)
          visit(children)
        }
      })
    }
    if (!modifiedOnly) add(category)
    visit(content)
    if (modifiedOnly) continue
    for (const key of nested[section] ?? []) {
      const label = translate(key)
      add(label, key === 'config.settingsFile' ? 'settings.json' : '', label)
    }
  }
  return hits
}
