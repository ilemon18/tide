import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { api, errorText, type GitCommitHistory as History } from '../lib/ipc'
import { useT } from '../i18n'
import { Icon } from './Icon'
import { IconButton } from './Button'
import { PanelError } from './PanelState'
import { useDismissLayer } from './overlay/useDismissLayer'
import { COMMIT_MESSAGE_LIMITS as limits, recentCommitMessages } from '../lib/commitMessages'

type Props = {
  root: string
  x: number
  y: number
  onPick: (message: string) => void
  onClose: (restoreFocus?: boolean) => void
}

/** A new repository must never offer messages from the previous one. */
export function GitCommitHistory(props: Props) {
  return <HistoryPopup key={props.root} {...props} />
}

function HistoryPopup({ root, x, y, onPick, onClose }: Props) {
  const t = useT()
  const ref = useRef<HTMLDivElement>(null)
  const input = useRef<HTMLInputElement>(null)
  const active = useRef<HTMLButtonElement>(null)
  const [retry, setRetry] = useState(0)
  const [history, setHistory] = useState<History | null>(null)
  const [error, setError] = useState('')
  const [query, setQuery] = useState('')
  const [index, setIndex] = useState(0)
  const [pos, setPos] = useState({ x, y })
  const recent = useMemo(() => recentCommitMessages(
    history?.messages ?? [],
    history?.limit ?? limits.recent,
  ), [history])
  const term = query.trim().toLocaleLowerCase()
  const messages = useMemo(() => recent.flatMap(message => {
    const [title] = message.split('\n', 1)
    if (!term || title.toLocaleLowerCase().includes(term)) return [{ message, title, match: '' }]
    const match = message.split('\n').find(line => line.toLocaleLowerCase().includes(term))
    return match ? [{ message, title, match }] : []
  }), [recent, term])

  useDismissLayer({ kind: 'popover', layerRef: ref, onEscape: () => onClose(true) })
  useEffect(() => { active.current?.scrollIntoView?.({ block: 'nearest' }) }, [index, messages])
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
    return () => { disposed = true }
  }, [root, retry])
  useEffect(() => {
    const down = (event: MouseEvent) => {
      if (!ref.current?.contains(event.target as Node)) onClose()
    }
    document.addEventListener('mousedown', down)
    return () => document.removeEventListener('mousedown', down)
  }, [onClose])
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
      className="overlay-popover-surface fixed z-[var(--z-popover)] w-[280px] max-w-[calc(100vw-16px)] overflow-hidden"
      style={{ left: pos.x, top: pos.y }}
      onKeyDown={(event) => {
        if (event.target !== input.current || event.nativeEvent.isComposing || event.keyCode === 229) return
        if (event.key === 'ArrowDown') {
          event.preventDefault()
          setIndex((current) => Math.max(0, Math.min(current + 1, messages.length - 1)))
        }
        if (event.key === 'ArrowUp') {
          event.preventDefault()
          setIndex((current) => Math.max(0, current - 1))
        }
        if (event.key === 'Enter') {
          event.preventDefault()
          if (messages[index]) onPick(messages[index].message)
        }
      }}
    >
      <div className="flex items-center gap-1 px-2 py-2">
        <Icon name="search" size={13} className="shrink-0 text-muted" />
        <input
          ref={input}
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
        <IconButton size="sm" label={t('common.close')} onClick={() => onClose(true)}>
          <Icon name="close" size={12} />
        </IconButton>
      </div>
      <section
        aria-label={t('git.recentCommitMessages')}
        className="max-h-[min(320px,50vh)] overflow-y-auto py-1"
      >
        <h3 className="px-3 pb-1 pt-2 text-2xs font-medium text-muted">
          {t('git.recentCommitMessages')}
        </h3>
        {messages.map(({ message, title, match }, itemIndex) => (
          <button
            type="button"
            key={message}
            ref={itemIndex === index ? active : undefined}
            aria-current={itemIndex === index || undefined}
            onClick={() => onPick(message)}
            onMouseMove={() => setIndex(itemIndex)}
            title={message}
            className={`mx-1 block w-[calc(100%-8px)] cursor-pointer truncate rounded px-2 py-1.5 text-left text-sm text-fg ${itemIndex === index ? 'bg-active' : 'hover:bg-hover'}`}
          >
            {title}
            {match && <span className="block truncate text-xs text-muted">{match}</span>}
          </button>
        ))}
        {error ? <div className="px-3 pb-2">
          <PanelError message={error} onRetry={() => {
            input.current?.focus()
            setError('')
            setRetry(value => value + 1)
          }} />
        </div> : !messages.length ? (
          <p role="status" className="px-3 pb-3 pt-1 text-xs text-muted">
            {!history ? t('branch.loading') : term ? t('git.noCommitHistoryMatch') : t('git.commitHistoryEmpty')}
          </p>
        ) : null}
      </section>
    </div>
  )
}
