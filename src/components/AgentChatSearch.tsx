import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { useT } from '../i18n'
import { projectChatPages, type SummarySource } from '../lib/agentTaskSummary'
import { readTaskPage, useAgent, type AgentMessage } from '../store/agent'
import { QuickOverlay } from './overlay/Overlay'
import { Icon } from './Icon'

type Hit = { id: string; role: AgentMessage['role']; excerpt: string }

export function messageHits(messages: AgentMessage[], query: string): Hit[] {
  const needle = query.trim().toLocaleLowerCase()
  const hits: Hit[] = []
  for (const message of messages) {
    if (!needle && message.role !== 'user') continue
    const parts = message.role === 'user' ? [message.text] :
      [...(message.items ?? []).filter(item => item.type === 'text').map(item => item.text), message.text]
    for (const text of parts) {
      if (typeof text !== 'string' || !text.trim()) continue
      const index = needle ? text.toLocaleLowerCase().indexOf(needle) : 0
      if (index < 0) continue
      const start = Math.max(0, index - 16)
      const excerpt = (start ? '…' : '') + text.slice(start, start + 180).replace(/\s+/g, ' ').trim()
      hits.push({ id: message.id, role: message.role, excerpt })
      break
    }
  }
  return hits
}

function highlightedExcerpt(text: string, query: string) {
  const term = query.trim().replace(/\s+/g, ' ')
  if (!term) return text
  const at = text.toLocaleLowerCase().indexOf(term.toLocaleLowerCase())
  if (at < 0) return text
  const end = at + term.length
  return <>{text.slice(0, at)}<mark className="rounded-sm bg-accent/15 text-accent">{text.slice(at, end)}</mark>{text.slice(end)}</>
}

export default function AgentChatSearch({ source, running, onClose }: {
  source: SummarySource; running: boolean; onClose: () => void
}) {
  const t = useT()
  const [query, setQuery] = useState('')
  const [composing, setComposing] = useState(false)
  const [index, setIndex] = useState(0)
  const [result, setResult] = useState<{ query: string; rows: Hit[]; partial: boolean }>()
  const [opening, setOpening] = useState(false)
  const [failed, setFailed] = useState(false)
  const list = useRef<HTMLDivElement>(null)
  const alive = useRef(true)
  useLayoutEffect(() => {
    alive.current = true
    return () => { alive.current = false }
  }, [])
  // Snapshot on open. Streaming tokens must not restart a scan or reorder the list.
  const [snapshot] = useState(source)
  useEffect(() => {
    if (composing) return
    const controller = new AbortController()
    const timer = setTimeout(async () => {
      const pages = await projectChatPages(running ? { ...snapshot, hasEarlier: false, hasLater: false } : snapshot,
        readTaskPage, controller.signal, messages => messageHits(messages, query))
      if (!pages || controller.signal.aborted) return
      setResult({ query, rows: pages.chunks.flat().reverse(), partial: pages.incomplete || pages.capped ||
        (running && (snapshot.hasEarlier || snapshot.hasLater)) })
    }, query ? 180 : 0)
    return () => { clearTimeout(timer); controller.abort() }
  }, [query, snapshot, running, composing])
  const rows = result?.rows ?? []
  const selected = Math.max(0, Math.min(index, rows.length - 1))
  const busy = composing || opening || result?.query !== query
  const start = Math.floor(selected / 40) * 40
  useLayoutEffect(() => {
    list.current?.querySelector('[data-active="true"]')?.scrollIntoView?.({ block: 'nearest' })
  }, [index, result])
  const jump = async (hit: Hit) => {
    if (busy) return
    const { id, root } = snapshot
    const current = () => useAgent.getState().chats[id]
    const stillOpen = () => alive.current && current()?.root === root
    if (!stillOpen()) return
    setOpening(true)
    if (!current().messages.some(m => m.id === hit.id)) {
      await useAgent.getState().loadPage(id, 'pending', { messageId: hit.id, stillOpen })
    }
    if (!stillOpen()) {
      if (alive.current) onClose()
      return
    }
    if (!current().messages.some(m => m.id === hit.id)) {
      setOpening(false)
      setFailed(true)
      return
    }
    useAgent.setState({ historyTarget: { chatId: id, messageId: hit.id } })
    onClose()
  }
  return <QuickOverlay label={t('agent.findChat')} onClose={onClose} dismissOnBackdrop>
    <div className="flex h-11 shrink-0 items-center gap-2 border-b border-line-soft px-4">
      <Icon name="search" size={15} className="text-muted" />
      <input autoFocus data-dialog-initial-focus type="search" aria-label={t('agent.findChat')} placeholder={t('agent.findChat')}
        className="min-w-0 flex-1 bg-transparent text-sm outline-none" readOnly={opening} value={query}
        onCompositionStart={() => setComposing(true)}
        onCompositionEnd={e => { setQuery(e.currentTarget.value); setComposing(false) }}
        onChange={e => { setQuery(e.target.value); setIndex(0); setFailed(false) }}
        onKeyDown={e => {
          if (busy || !rows.length || e.nativeEvent.isComposing || e.keyCode === 229) return
          if (e.key === 'Enter') { e.preventDefault(); void jump(rows[selected]) }
          if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
            e.preventDefault()
            setIndex((selected + (e.key === 'ArrowDown' ? 1 : -1) + rows.length) % rows.length)
          }
        }} />
      {busy ? <span role="status" className="text-xs text-muted">{opening ? t('agent.loading') : t('search.searching')}</span> :
        <span className="text-xs tabular-nums text-muted">{rows.length ? selected + 1 : 0} / {rows.length}</span>}
      <button className="toolbar-icon" aria-label={t('common.close')} onClick={onClose}><Icon name="close" size={13} /></button>
    </div>
    <div ref={list} aria-busy={busy} className="h-[min(420px,52dvh)] overflow-y-auto p-1.5">
      {!busy && !rows.length && <p className="p-6 text-center text-sm text-muted">{t('search.noResults')}</p>}
      {rows.slice(start, start + 40).map((hit, i) => <button key={hit.id} disabled={busy} type="button"
        aria-label={`${t(hit.role === 'user' ? 'agent.you' : 'settings.section.agent.label')} · ${hit.excerpt}`}
        data-active={selected === start + i} onClick={() => void jump(hit)}
        className="flex w-full items-start gap-2.5 rounded-[var(--r-row)] px-3 py-2 text-left hover:bg-hover data-[active=true]:bg-row-selected">
        <Icon name={hit.role === 'user' ? 'user' : 'sparkle'} size={14} className="mt-1 shrink-0 text-accent" />
        <span className="min-w-0 flex-1">
          <span className="block text-2xs text-muted">{t(hit.role === 'user' ? 'agent.you' : 'settings.section.agent.label')}</span>
          <span className="line-clamp-2 break-words text-sm text-fg">{highlightedExcerpt(hit.excerpt, result?.query ?? '')}</span>
        </span>
      </button>)}
    </div>
    {!busy && (failed || result?.partial) && <p role="status" className="px-4 py-2 text-xs text-warning">{t(failed ? 'agent.findGone' : 'agent.findPartial')}</p>}
    {rows.length > 40 && <div className="flex justify-between border-t border-line-soft px-4 py-2 text-xs text-accent">
      <button disabled={busy || !start} className="disabled:opacity-40" onClick={() => setIndex(start - 40)}>{t('agent.summary.previous')}</button>
      <button disabled={busy || start + 40 >= rows.length} className="disabled:opacity-40" onClick={() => setIndex(start + 40)}>{t('agent.summary.next')}</button>
    </div>}
  </QuickOverlay>
}
