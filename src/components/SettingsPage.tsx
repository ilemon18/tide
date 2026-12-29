import { useEffect, useId, useRef, useState } from 'react'
import { useT, type MessageKey } from '../i18n'
import { Icon, type IconName } from './Icon'
import { SearchField } from './Fields'

export function useSettingsFilter() {
  const [modified, setModified] = useState(false)
  const [query, setQuery] = useState('')
  return { modified, setModified, query, setQuery, searching: modified || query.trim().length > 0 }
}

type PageHit<Id> = { section: Id; label: string; category: string; target?: string }

export function SettingsPage<Id extends string>({
  section, setSection, sections, filter, hits, context, children, sectionControls,
}: {
  section: Id
  setSection: (id: Id) => void
  sections: readonly { id: Id; labelKey: MessageKey; icon: IconName }[]
  filter: ReturnType<typeof useSettingsFilter>
  hits: PageHit<Id>[] | null
  sectionControls?: Partial<Record<Id, React.ReactNode>>
  context?: string
  children: React.ReactNode
}) {
  const t = useT()
  const { modified, setModified, query, setQuery } = filter
  const activeSection = sections.find(item => item.id === section) ?? sections[0]!
  const contentRef = useRef<HTMLDivElement>(null)
  const [cursor, setCursor] = useState(0)
  const [previous, setPrevious] = useState<{ query: string; cursor: number }>()
  const searchRef = useRef<HTMLInputElement>(null)
  const resultsId = useId()
  const changeQuery = (value: string) => {
    setCursor(0)
    setPrevious(undefined)
    setQuery(value)
  }
  const [destination, setDestination] = useState<PageHit<Id> | null>(null)

  // Jump back to the top on section change so the previous page's scroll offset isn't reused
  useEffect(() => {
    contentRef.current?.scrollTo?.({ top: 0 })
  }, [section])

  useEffect(() => {
    if (!destination || destination.section !== section) return
    const container = contentRef.current
    const target = Array.from(container?.querySelectorAll<HTMLElement>('[data-setting]') ?? [])
      .find(element => element.dataset.setting === destination.target)
    if (!target) {
      container?.scrollTo?.({ top: 0 })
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

  const count = hits?.length ?? 0
  const current = Math.min(cursor, count - 1)
  const currentId = current >= 0 ? resultsId + '-' + current : undefined
  useEffect(() => {
    if (currentId) document.getElementById(currentId)?.scrollIntoView?.({ block: 'nearest' })
  }, [currentId, query, modified])
  const jump = (hit: PageHit<Id>, index: number) => {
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
          </div> : sections.map((item) => (
            <div key={item.id} className="flex shrink-0 items-center">
              {sectionControls?.[item.id]}
              <button
                aria-current={section === item.id ? 'page' : undefined}
                title={t(item.labelKey)}
                onClick={() => setSection(item.id)}
                className={`flex min-w-0 flex-1 items-center gap-2 rounded-[var(--r-control)] px-2.5 py-1.5 text-left text-sm transition-colors duration-fast ${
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
            </div>
          ))}
        </div>
      </nav>

      <div ref={contentRef} className="min-w-0 flex-1 overflow-y-auto">
        <div className="mx-auto w-full max-w-[820px] px-[clamp(12px,4%,32px)] py-6">
          <header className="mb-5">
            <h2 className="text-lg font-semibold text-fg">{t(activeSection.labelKey)}</h2>
            {context && <p className="mt-1 truncate text-xs text-muted" data-tip={context}>{context}</p>}
          </header>
          {children}
        </div>
      </div>
    </div>
  )
}
