import { useState } from 'react'
import { useT } from '../i18n'
import { readBookmarks, toggleBookmark, type SearchScope } from '../lib/projectShortcuts'
import { useSearch } from '../store/search'
import { Icon } from './Icon'

const row = 'min-w-0 cursor-pointer truncate rounded px-1.5 py-1 text-left hover:bg-hover hover:text-fg'

export function SearchPanelShortcuts({ root, close }: { root: string; close: () => void }) {
  const t = useT()
  const entries = useSearch(s => s.recent).filter(item => item.root === root)
  const include = useSearch(s => s.include).trim()
  const exclude = useSearch(s => s.exclude).trim()
  const [scopes, setScopes] = useState(() => readBookmarks(root, 'scopes'))
  const [error, setError] = useState(false)
  const saved = scopes.some(item => item.include === include && item.exclude === exclude)
  const scopeLabel = (scope: SearchScope) => [
    scope.include && `${t('search.include')} ${scope.include}`,
    scope.exclude && `${t('search.exclude')} ${scope.exclude}`,
  ].filter(Boolean).join(' · ')
  const toggle = (scope: SearchScope) => {
    const next = toggleBookmark(root, 'scopes', scope)
    if (next) setScopes(next)
    setError(!next)
  }
  return (
    <div className="sidebar-scroll mt-1 max-h-56 overflow-y-auto rounded border border-line-soft bg-panel p-1 text-xs"
      onKeyDown={event => { if (event.key === 'Escape') { event.stopPropagation(); close() } }}>
      <div className="flex items-center justify-between text-muted">
        <span className="truncate px-1.5">{t('search.scopes')}</span>
        {!saved && (include || exclude) && <button className={row + ' text-accent'}
          onClick={() => toggle({ include, exclude })}>{t('search.saveScope')}</button>}
      </div>
      {error && <div role="alert" className="px-1.5 text-danger">{t('project.bookmarkError')}</div>}
      {!scopes.length && !include && !exclude &&
        <button className={row + ' w-full text-accent'} onClick={() => {
          if (!useSearch.getState().showFilters) useSearch.getState().toggleFilters()
          close()
        }}>{t('search.fileFilter')}</button>}
      {scopes.map(scope => (
        <div key={JSON.stringify(scope)} className="flex items-center">
          <button className={row + ' flex-1'} title={scopeLabel(scope)}
            onClick={() => { useSearch.getState().applyScope(scope); close() }}>{scopeLabel(scope)}</button>
          <button className={row + ' shrink-0 text-muted'} aria-label={t('common.delete')} onClick={() => toggle(scope)}>
            <Icon name="close" size={12} />
          </button>
        </div>
      ))}
      <div className="mt-1 flex items-center justify-between border-t border-line-soft pt-1 text-muted">
        <span className="truncate px-1.5">{t('search.recent')}</span>
        {!!entries.length && <button className={row} onClick={() => useSearch.getState().clearRecent()}>{t('search.clearRecent')}</button>}
      </div>
      {!entries.length && <div className="px-1.5 py-1 text-muted">{t('search.noRecent')}</div>}
      {entries.map(entry => {
        const details = [entry.caseSensitive && 'Aa', entry.wholeWord && 'ab', entry.regex && '.*', scopeLabel(entry)].filter(Boolean).join(' · ')
        return <button key={JSON.stringify(entry)} className={row + ' block w-full'} title={[entry.query, details].filter(Boolean).join('\n')}
          onClick={() => { useSearch.getState().recall(entry); close() }}>
          {entry.query}
          {details && <span className="block truncate text-2xs text-muted">{details}</span>}
        </button>
      })}
    </div>
  )
}
