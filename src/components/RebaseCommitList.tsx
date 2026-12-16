import { useState, type MouseEvent as ReactMouseEvent } from 'react'
import { useT, currentLocale } from '../i18n'
import type { GitRebaseEntry } from '../lib/ipc'
import { absoluteTime } from '../lib/format'
import { rebaseDisplayGroups } from '../lib/rebaseSelection'
import { Icon } from './Icon'
import { Checkbox } from './Checkbox'

export function RebaseCommitList({
  entries,
  selected,
  disabled,
  onSelect,
  onGroup,
  onEditMessage,
  onAmend,
}: {
  entries: GitRebaseEntry[]
  selected: ReadonlySet<number>
  disabled: boolean
  onSelect: (
    index: number,
    event: Pick<ReactMouseEvent<HTMLDivElement>, 'shiftKey' | 'ctrlKey' | 'metaKey'>,
  ) => void
  onGroup: (indices: number[]) => void
  onEditMessage: (indices: number[]) => void
  onAmend: (index: number, checked: boolean) => void
}) {
  const t = useT()
  const [collapsed, setCollapsed] = useState<Set<string>>(new Set())
  const groups = rebaseDisplayGroups(entries)
  const columns = 'grid-cols-[80px_44px_minmax(0,1fr)_128px]'

  return (
    <div
      role="grid"
      aria-multiselectable
      className="max-h-[280px] min-h-[160px] overflow-auto border-y border-line"
    >
      <div
        data-rebase-header
        className={`sticky top-0 z-10 grid ${columns} h-8 items-center gap-2 border-b border-line bg-panel px-3 text-xs font-semibold text-muted`}
      >
        <span className="min-w-0 truncate" data-tip={t('git.graph.commitId')}>
          {t('git.graph.commitId')}
        </span>
        <span className="min-w-0 truncate" data-tip={t('git.rebase.editColumn')}>
          {t('git.rebase.editColumn')}
        </span>
        <span className="min-w-0 truncate" data-tip={t('git.graph.message')}>
          {t('git.graph.message')}
        </span>
        <span className="min-w-0 truncate text-right" data-tip={t('git.graph.date')}>
          {t('git.graph.date')}
        </span>
      </div>
      {groups.map(({ first, last, indices }) => {
        const group = entries[first]
        const latest = entries[last]
        const multiple = last > first
        const summary =
          latest.message?.split('\n', 1)[0] ??
          `${latest.subject} (${t('git.rebase.squashed', { count: last - first })})`

        return (
          <div key={group.sha}>
            {multiple ? (
              <div
                role="row"
                tabIndex={0}
                aria-selected={indices.every(index => selected.has(index))}
                className={`grid ${columns} h-7 cursor-pointer items-center gap-2 bg-panel-alt px-3 text-xs`}
                onClick={() => onGroup(indices)}
                onDoubleClick={event => {
                  if (disabled) return
                  event.preventDefault()
                  onEditMessage(indices)
                }}
                onKeyDown={event => {
                  if (event.target !== event.currentTarget) return
                  if (event.key === 'Enter' || event.key === ' ') {
                    event.preventDefault()
                    onGroup(indices)
                  }
                }}
              >
                <button
                  type="button"
                  className="flex min-w-0 items-center gap-1 text-left"
                  aria-expanded={!collapsed.has(group.sha)}
                  aria-label={t(
                    collapsed.has(group.sha)
                      ? 'git.rebase.expandGroup'
                      : 'git.rebase.collapseGroup',
                  )}
                  data-tip={t(
                    collapsed.has(group.sha)
                      ? 'git.rebase.expandGroup'
                      : 'git.rebase.collapseGroup',
                  )}
                  onClick={event => {
                    event.stopPropagation()
                    setCollapsed(current => {
                      const next = new Set(current)
                      if (next.has(group.sha)) next.delete(group.sha)
                      else next.add(group.sha)
                      return next
                    })
                  }}
                  onDoubleClick={event => event.stopPropagation()}
                >
                  <Icon name={collapsed.has(group.sha) ? 'chevron-right' : 'chevron-down'} size={10} />
                  <span className="min-w-0 truncate">{t('git.rebase.group', { count: indices.length })}</span>
                </button>
                <span />
                <span className="truncate" data-tip={latest.message ?? summary}>
                  {summary}
                </span>
                <span />
              </div>
            ) : null}
            {!multiple || !collapsed.has(group.sha)
              ? indices.map(index => {
                  const entry = entries[index]
                  const visibleMessage =
                    entry.action === 'squash' ? entry.subject : (entry.message ?? entry.subject)
                  return (
                    <div
                      key={entry.sha}
                      role="row"
                      tabIndex={0}
                      aria-selected={selected.has(index)}
                      className={`grid ${columns} h-7 cursor-pointer items-center gap-2 px-3 text-xs ${selected.has(index) ? 'bg-row-selected' : 'hover:bg-hover'}`}
                      onClick={event => onSelect(index, event)}
                      onKeyDown={event => {
                        if (event.target !== event.currentTarget) return
                        if (event.key === 'Enter' || event.key === ' ') {
                          event.preventDefault()
                          onSelect(index, event)
                        }
                      }}
                      onDoubleClick={event => {
                        if (disabled) return
                        event.preventDefault()
                        onEditMessage([index])
                      }}
                    >
                      <span className={`min-w-0 truncate font-mono text-muted ${multiple ? 'pl-4' : ''}`}>
                        {entry.sha.slice(0, 8)}
                      </span>
                      <span className="flex h-full items-center">
                        <Checkbox
                          checked={entry.action === 'edit'}
                          disabled={disabled}
                          label={t('git.rebase.amend')}
                          onChange={checked => onAmend(index, checked)}
                        />
                      </span>
                      <span
                        className={`min-w-0 truncate ${entry.action === 'drop' ? 'line-through text-muted' : ''}`}
                        data-tip={visibleMessage}
                      >
                        {visibleMessage.split('\n', 1)[0]}
                      </span>
                      <span
                        className="min-w-0 truncate text-right text-muted"
                        data-tip={absoluteTime(entry.time, currentLocale())}
                      >
                        {absoluteTime(entry.time, currentLocale())}
                      </span>
                    </div>
                  )
                })
              : null}
          </div>
        )
      })}
    </div>
  )
}
