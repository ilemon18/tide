import { useId, useMemo, useState } from 'react'
import { useShallow } from 'zustand/react/shallow'
import { useT } from '../i18n'
import type { AgentDraft } from '../lib/agentCommand'
import { pastedTextLineCount, unsentAttachmentBytes } from '../lib/agentContext'
import {
  contextEntries, formatContextBytes, previewRequest, withoutContext, type ContextEntry,
} from '../lib/agentContextPreview'
import { isImagePath } from '../lib/media'
import { budget } from '../lib/memoryBudget'
import { useAgent } from '../store/agent'
import { useSettings } from '../store/settings'
import { AgentAttachmentsPreview } from './AgentAttachmentsPreview'
import { Button } from './Button'
import { Checkbox } from './Checkbox'
import { DialogBody, DialogFooter, DialogHeader } from './DialogParts'
import { ModalOverlay } from './overlay/Overlay'

const empty: AgentDraft = { text: '', mentions: [] }
const none: ReadonlySet<string> = new Set()

type Props = { chatId: string; continuingPlan?: boolean; onClose: () => void }
type Row = { key: string; title: string; text: string; detail?: string; entry?: ContextEntry; chars?: number }

function Meter({ label, value, max, bytes }: { label: string; value: number; max: number; bytes?: boolean }) {
  const format = bytes ? formatContextBytes : String
  const reading = format(value) + ' / ' + format(max)
  return (
    <div className="min-w-0">
      <div className="text-2xs text-muted">{label}</div>
      <div className="mt-0.5 font-medium tabular-nums">{reading}</div>
      <div role="meter" aria-label={label} aria-valuenow={Math.min(value, max)} aria-valuemin={0}
        aria-valuemax={max} aria-valuetext={reading} className="mt-1 h-1 overflow-hidden rounded-full bg-line-soft">
        <div className={value > max ? 'h-full bg-danger' : 'h-full bg-accent'}
          style={{ width: Math.min(100, 100 * value / max) + '%' }} />
      </div>
    </div>
  )
}

function describe(entry: ContextEntry, t: ReturnType<typeof useT>): Row {
  const { key } = entry
  switch (entry.kind) {
    case 'mention': {
      const path = entry.item.rel + (entry.item.isDir ? '/' : '')
      return { key, entry, title: '@' + path, text: path, detail: t('agent.context.pathOnly') }
    }
    case 'skill':
      return { key, entry, title: '$' + entry.item.name, text: entry.item.path }
    case 'quote': {
      const name = entry.item.author === 'user' ? t('agent.you') : t('agent.reply.assistant')
      return { key, entry, title: t('agent.reply.replyingTo', { name }), text: entry.item.text }
    }
    case 'attachment': {
      const { item } = entry
      const row = { key, entry, title: item.label, text: item.text }
      if (item.kind === 'file') {
        return { ...row, detail: item.path, text: item.text || t('agent.context.pathOnly') }
      }
      if (item.kind === 'editor-selection') {
        const range = item.startLine + ':' + item.startColumn + '–' + item.endLine + ':' + item.endColumn
        return { ...row, detail: [item.rel, range, item.unsaved && t('agent.context.unsaved')].filter(Boolean).join(' · ') }
      }
      if (item.kind === 'terminal-selection') {
        const path = item.startupRel === null ? t('agent.context.locationUnavailable') : item.startupRel || '.'
        return { ...row, detail: t('agent.context.startup', { path }) }
      }
      const number = entry.inline
      const title = item.label === 'Pasted text'
        ? t('agent.context.pastedText', { count: pastedTextLineCount(item.text) }) : item.label
      return { ...row, title: number ? '#' + number + ' ' + title : title }
    }
  }
}

function Preview({ row, prompt }: { row: Row; prompt?: string }) {
  const t = useT()
  const [showImage, setShowImage] = useState(false)
  const item = row.entry?.kind === 'attachment' ? row.entry.item : undefined
  const textClass = 'whitespace-pre-wrap break-words font-mono text-xs leading-relaxed select-text'
  return (
    <section className="min-w-0 overflow-auto rounded-[var(--r-row)] bg-panel-alt/40 p-3" aria-label={row.title}>
      <h3 className="break-all font-medium">{row.title}</h3>
      {row.detail && <div className="mt-1 select-text break-all text-2xs text-muted">{row.detail}</div>}
      {item && (
        <time className="mt-1 block text-2xs text-muted" dateTime={new Date(item.capturedAt).toISOString()}>
          {new Date(item.capturedAt).toLocaleString()}
        </time>
      )}
      {item?.kind === 'file' && isImagePath(item.path) && (
        <div className="mt-2">
          <Button size="sm" onClick={() => setShowImage(true)}>{t('agent.context.previewImage')}</Button>
          {showImage && <AgentAttachmentsPreview item={item} onClose={() => setShowImage(false)} />}
        </div>
      )}
      {row.text && <pre className={'mt-3 ' + textClass}>{row.text}</pre>}
      {prompt && (
        <details className="mt-3">
          <summary className="cursor-pointer text-accent">{t('agent.context.instructions')}</summary>
          <pre className={'mt-2 ' + textClass}>{prompt}</pre>
        </details>
      )}
    </section>
  )
}

export default function AgentContextDialog({ chatId, continuingPlan, onClose }: Props) {
  const t = useT()
  const titleId = useId()
  const drafts = useAgent(s => s.chatDrafts)
  const queues = useAgent(s => s.queues)
  const draft = drafts[chatId] ?? empty
  const custom = useSettings(s => s.agentCustomPrompt)
  const context = useAgent(useShallow(s => {
    const chat = s.chats[chatId]
    return {
      sessionId: chat?.sessionId ?? null, compactSummary: chat?.compactSummary, carryContext: chat?.carryContext,
      permissionMode: chat?.permissionMode, planning: chat?.planning,
      missingQuote: !!draft.quote && !chat?.messages.some(m => m.id === draft.quote?.messageId),
    }
  }))
  const [selection, setSelection] = useState<{ source: AgentDraft; keys: Set<string> }>()
  const [activeKey, setActiveKey] = useState('draft')
  const [failed, setFailed] = useState(false)
  const selected = selection?.source === draft ? selection.keys : none
  const entries = useMemo(() => contextEntries(draft, selected), [draft, selected])
  const total = useMemo(() => unsentAttachmentBytes(drafts, queues), [drafts, queues])
  const projected = useMemo(() => withoutContext(draft, selected), [draft, selected])
  const preview = useMemo(() => {
    const sendable = context.missingQuote ? { ...projected, quote: undefined } : projected
    return previewRequest(context, sendable, continuingPlan)
  }, [context, projected, continuingPlan])
  let bytes = 0
  let saved = 0
  for (const entry of entries) {
    if (entry.kind !== 'attachment') continue
    if (selected.has(entry.key)) saved += entry.bytes
    else bytes += entry.bytes
  }
  const duplicates = entries.filter(row => row.duplicate)
  const chars = preview.request?.requestChars ?? 0
  const parts = preview.request?.parts
  const command = preview.command ? '/' + preview.command : ''
  const body = [command, preview.text].filter(Boolean).join(' ')
  const rows: Row[] = [{
    key: 'draft', title: t('agent.context.draft'), chars: parts?.body,
    text: body || (preview.request ? '' : t('agent.context.emptyDraft')),
    detail: preview.control ? t('agent.context.control') : undefined,
  }]
  if (preview.summary) rows.push({
    key: 'summary', title: t('agent.context.historySummary'), text: preview.summary, chars: parts?.summary,
  })
  if (context.carryContext) rows.push({
    key: 'carry', title: t('agent.context.carry'), text: context.carryContext, chars: parts?.carry,
  })
  if (custom.trim()) rows.push({ key: 'custom', title: t('settings.agent.customPrompt'), text: custom })
  for (const entry of entries) {
    const row = describe(entry, t)
    if (entry.kind === 'quote') {
      if (context.missingQuote) row.detail = t('agent.context.missingQuote')
      else row.chars = parts?.quote
    }
    rows.push(row)
  }
  const active = rows.find(row => row.key === activeKey) ?? rows[0]

  function stage(keys: Set<string>) {
    setFailed(false)
    setSelection({ source: draft, keys })
  }
  function apply() {
    if (useAgent.getState().removeDraftContext(chatId, draft, selected)) onClose()
    else setFailed(true)
  }

  return (
    <ModalOverlay labelledBy={titleId} size="wide" height="tall" onClose={onClose}>
      <DialogHeader titleId={titleId} title={t('agent.context.manage')} onClose={onClose} closeLabel={t('common.close')} />
      <DialogBody className="flex flex-col gap-3 text-xs">
        <div className="grid shrink-0 gap-3 sm:grid-cols-3">
          <Meter label={t('agent.context.requestChars')} value={chars} max={budget.agentCompactChars()} />
          <Meter label={t('agent.context.attachments') + ' · ' + (projected.attachments?.length ?? 0) + '/' + budget.agentAttachments()}
            value={bytes} max={budget.agentMessageAttachmentBytes()} bytes />
          <Meter label={t('agent.context.unsent')} value={total - saved} max={budget.agentUnsentAttachmentBytes()} bytes />
        </div>
        <div className="shrink-0 text-2xs leading-relaxed text-muted">
          <p>{t('agent.context.budgetHint')}</p>
          <p>{t('agent.context.scope')}</p>
          {chars > budget.agentCompactChars() && <p role="alert" className="text-danger">{t('error.agent.requestTooLarge')}</p>}
          {total - saved > budget.agentUnsentAttachmentBytes() && <p role="alert" className="text-danger">{t('agent.context.memory')}</p>}
          {(failed || (selection?.keys.size && selection.source !== draft)) ?
            <p role="alert" className="text-warning">{t('agent.context.changed')}</p> : null}
        </div>
        <div className="grid min-h-64 flex-1 grid-rows-2 gap-3 sm:grid-cols-[minmax(0,2fr)_minmax(0,3fr)] sm:grid-rows-1">
          <div className="min-w-0 overflow-y-auto">
            {rows.map(({ key, title, entry, chars }) => (
              <div key={key} className={'flex items-center gap-2 rounded-[var(--r-row)] px-2 ' +
                (active.key === key ? 'bg-row-selected' : 'hover:bg-hover')}>
                {entry && <Checkbox label={t('agent.context.select', { name: title })} checked={selected.has(key)}
                  onChange={checked => {
                    const next = new Set(selected)
                    if (checked) next.add(key)
                    else next.delete(key)
                    stage(next)
                  }} />}
                <button type="button" aria-pressed={active.key === key} title={title} onClick={() => setActiveKey(key)}
                  className="flex min-w-0 flex-1 items-center gap-2 py-2 text-left">
                  <span className={'flex-1 truncate ' + (selected.has(key) ? 'text-muted line-through' : '')}>{title}</span>
                  {entry?.duplicate && <span className="text-2xs text-warning">{t('agent.context.duplicate')}</span>}
                  {chars !== undefined && (
                    <span className="shrink-0 text-2xs tabular-nums text-muted">{t('agent.context.charCount', { count: chars })}</span>
                  )}
                  {entry?.kind === 'attachment' && (
                    <span className="shrink-0 text-2xs tabular-nums text-muted">{formatContextBytes(entry.bytes)}</span>
                  )}
                </button>
              </div>
            ))}
          </div>
          <Preview key={active.key} row={active} prompt={active.key === 'draft' ? preview.request?.body : undefined} />
        </div>
      </DialogBody>
      <DialogFooter leading={duplicates.length > 0 ?
        <Button size="sm" onClick={() => stage(new Set([...selected, ...duplicates.map(row => row.key)]))}>
          {t('agent.context.selectDuplicates', { count: duplicates.length })}
        </Button> : null}>
        <Button onClick={onClose}>{t(selected.size ? 'common.cancel' : 'common.close')}</Button>
        <Button variant="primary" disabled={!selected.size} onClick={apply}>
          {t('agent.context.removeSelected', { count: selected.size })}
        </Button>
      </DialogFooter>
    </ModalOverlay>
  )
}
