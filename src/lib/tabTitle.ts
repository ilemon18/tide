import type { Tab } from '../store/tabs'
import { t } from '../i18n'

export function untitledName(seq = 1): string {
  return seq === 1 ? t('tab.untitledBase') : t('tab.untitledName', { count: seq })
}

/**
 * Display titles for tabs. Welcome / settings / diff tab titles are **not stored in state** — storing
 * them would pin one language's text onto the tab and leave it there after a language switch. They
 * are resolved at render time from the current language.
 */
export function tabTitle(tab: Pick<Tab, 'kind' | 'name' | 'seq' | 'recoveredFrom' | 'root'>): string {
  if (tab.kind === 'welcome') return t('app.welcome')
  if (tab.kind === 'settings') return t(tab.root ? 'git.settings.title' : 'app.settings')
  if (tab.kind === 'git-graph') return t('git.graph.title')
  if (tab.kind === 'chat') return tab.name || t('agent.newChat')
  if (tab.kind === 'untitled' && tab.recoveredFrom) return t('tab.recovered', { path: tab.recoveredFrom.rel })
  if (tab.kind === 'untitled') return untitledName(tab.seq)
  return tab.name
}

/** Full tab tooltip (including pinned state) */
export function tabTooltip(
  tab: Pick<Tab, 'kind' | 'rel' | 'name' | 'pinned' | 'seq' | 'root' | 'external'>,
): string {
  const base = tab.external
    ? tab.root
    : tab.kind === 'file'
      ? tab.rel
      : tab.kind === 'settings' && tab.root
        ? `${tabTitle(tab)} · ${tab.root}`
        : tabTitle(tab)
  return tab.pinned ? `${base}${t('tabs.pinnedSuffix')}` : base
}
