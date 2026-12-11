import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { api, errorText, type GitCommitHistory as History } from '../lib/ipc'
import { useT } from '../i18n'
import { Icon } from './Icon'
import { COMMIT_MESSAGE_LIMITS as limits, recentCommitMessages } from '../lib/commitMessages'

/** Only mounted while open; project history is released on dismissal. */
export function GitCommitHistory({
  root,
  x,
  y,
  onPick,
  onClose,
}: {
  root: string
  x: number
  y: number
  onPick: (message: string) => void
  onClose: (restoreFocus?: boolean) => void
}) {
  const t = useT()
  const ref = useRef<HTMLDivElement>(null)
  const [history, setHistory] = useState<History | null>(null)
  const [error, setError] = useState('')
  const [query, setQuery] = useState('')
  const [index, setIndex] = useState(0)
  const [pos, setPos] = useState({ x, y })
  const matches = (message: string) =>
    message.toLocaleLowerCase().includes(query.toLocaleLowerCase())
  const messages = recentCommitMessages(
    history?.messages ?? [],
    history?.limit ?? limits.recent,
  ).filter(matches)

  useEffect(() => { setIndex(current => Math.min(current, Math.max(0, messages.length - 1))) }, [messages.length])
  useEffect(() => {
    let disposed = false
    void api
      .gitCommitHistory(root)
      .then((value) => {
        if (!disposed) setHistory(value)
      })
      .catch((error) => {
        if (!disposed) setError(errorText(error))
      })
    const down = (event: MouseEvent) => {
      if (!ref.current?.contains(event.target as Node)) onClose()
    }
    document.addEventListener('mousedown', down)
    return () => {
      disposed = true
      document.removeEventListener('mousedown', down)
    }
  }, [root, onClose])
  useLayoutEffect(() => {
    const rect = ref.current?.getBoundingClientRect()
    if (rect)
      setPos((previous) => {
        const next = {
          x: Math.max(8, Math.min(x - rect.width, window.innerWidth - rect.width - 8)),
          y: Math.max(8, Math.min(y, window.innerHeight - rect.height - 8)),
        }
        return Math.abs(previous.x - next.x) < 0.5 && Math.abs(previous.y - next.y) < 0.5
          ? previous
          : next
      })
  }, [x, y, history, error, query, messages.length])

  return (
    <div
      ref={ref}
      role="dialog"
      data-shortcut-dialog
      aria-label={t('git.commitHistory')}
      className="fixed z-[var(--z-popover)] w-[280px] max-w-[calc(100vw-16px)] overflow-hidden rounded-popup border border-line-soft bg-panel shadow-popup"
      style={{ left: pos.x, top: pos.y }}
      onKeyDown={(event) => {
        if (event.key === 'Escape') {
          event.preventDefault()
          event.stopPropagation()
          onClose(true)
        }
        if (event.key === 'ArrowDown') {
          event.preventDefault()
          setIndex((current) => Math.max(0, Math.min(current + 1, messages.length - 1)))
        }
        if (event.key === 'ArrowUp') {
          event.preventDefault()
          setIndex((current) => Math.max(0, current - 1))
        }
        if (event.key === 'Enter' && event.target instanceof HTMLInputElement) {
          event.preventDefault()
          if (messages[index]) onPick(messages[index])
        }
      }}
    >
      <div className="flex items-center gap-1 border-b border-line px-2 py-2">
        <Icon name="search" size={13} className="shrink-0 text-muted" />
        <input
          autoFocus
          aria-label={t('git.searchCommitHistory')}
          placeholder={t('git.searchCommitHistory')}
          value={query}
          onChange={(event) => {
            setQuery(event.target.value)
            setIndex(0)
          }}
          className="h-6 min-w-0 flex-1 bg-transparent text-sm outline-none placeholder:text-muted/60"
        />
        <button
          type="button"
          aria-label={t('common.close')}
          className="flex h-6 w-6 shrink-0 cursor-pointer items-center justify-center rounded text-muted hover:bg-hover hover:text-fg"
          onClick={() => onClose(true)}
        >
          <Icon name="close" size={12} />
        </button>
      </div>
      <section
        aria-label={t('git.recentCommitMessages')}
        className="max-h-[min(320px,50vh)] overflow-y-auto py-1"
      >
        <h3 className="px-3 pb-1 pt-2 text-2xs font-medium text-muted">
          {t('git.recentCommitMessages')}
        </h3>
        {messages.map((message, itemIndex) => (
          <button
            type="button"
            key={message}
            onClick={() => onPick(message)}
            onMouseEnter={() => setIndex(itemIndex)}
            title={message}
            className={`mx-1 block w-[calc(100%-8px)] cursor-pointer truncate rounded px-2 py-1.5 text-left text-sm text-fg ${itemIndex === index ? 'bg-active' : 'hover:bg-hover'}`}
          >
            {message.split('\n')[0]}
          </button>
        ))}
        {!messages.length ? (
          <p className="px-3 pb-3 pt-1 text-xs text-muted">
            {query
              ? t('git.noCommitHistoryMatch')
              : error || (history ? t('git.commitHistoryEmpty') : t('branch.loading'))}
          </p>
        ) : null}
      </section>
    </div>
  )
}
