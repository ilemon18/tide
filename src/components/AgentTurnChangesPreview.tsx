import { useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent } from 'react'
import { api, errorCode, errorText, type AgentTurnChangeFile, type AgentTurnChanges } from '../lib/ipc'
import { fileLabel, nextOutstanding, reviewProgress } from '../lib/agentTurnChanges'
import type { PatchRow } from '../lib/gitLineSelection'
import { basename } from '../lib/paths'
import { useT } from '../i18n'
import { useAgent } from '../store/agent'
import { Button, IconButton } from './Button'
import { DialogBody, DialogHeader } from './DialogParts'
import { ModalOverlay } from './overlay/Overlay'
import { AgentVerificationButton } from './AgentVerificationButton'
import { usePreviewExpansion, PreviewLimit, type PreviewExpansion } from './GitPreviewExpansion'
import { GitPatchPreview } from './GitPatchPreview'
import { FileIcon } from './FileIcon'
import { Icon } from './Icon'

type Props = {
  root: string
  chatId: string
  messageId: string
  changes: AgentTurnChanges
  initial: number
  pendingOnly?: boolean
  latest: boolean
  busy: boolean
  canUndo: boolean
  onUndo: (file: AgentTurnChangeFile) => void
  onClose: () => void
}

type Result = {
  file: AgentTurnChangeFile
  patch?: string
  error?: string
  truncated?: boolean
  binary?: boolean
}

/** The selected rows belong to this exact patch. Changing files unmounts them. */
function ReviewPatch({ expansion, patch, file, chatId, root, busy, onClose }: Pick<Props, 'chatId' | 'root' | 'busy' | 'onClose'> & {
  expansion: PreviewExpansion
  patch: string
  file: AgentTurnChangeFile
}) {
  const t = useT()
  const [rows, setRows] = useState<PatchRow[]>([])
  const ask = (intent: 'explain' | 'refactor') => {
    const state = useAgent.getState()
    if (!rows.length || state.chats[chatId]?.root !== root) return
    const text = JSON.stringify({
      path: file.path, oldPath: file.oldPath,
      changes: rows.map(({ oldLine, newLine, oldText, newText }) => ({ oldLine, newLine, oldText, newText })),
    })
    if (state.attachContextText(chatId, text, basename(file.path), intent)) onClose()
  }
  return (
    <>
      <GitPatchPreview expansion={expansion} patch={patch} onSelectedRows={setRows} reveal={1} />
      <div className="flex min-h-10 shrink-0 flex-wrap items-center gap-1 border-t border-line-soft px-3 py-1 text-xs text-muted">
        {rows.length ? (
          <>
            <Button size="sm" variant="quiet" disabled={busy} onClick={() => ask('explain')}>
              {t('agent.context.explain')}
            </Button>
            <Button size="sm" variant="quiet" disabled={busy} onClick={() => ask('refactor')}>
              {t('agent.context.refactor')}
            </Button>
          </>
        ) : t('agent.review.selectHint')}
      </div>
    </>
  )
}

/** One bounded, read-only snapshot diff at a time, independent of the editable worktree tabs. */
export default function AgentTurnChangesPreview({
  root, chatId, messageId, changes, initial, pendingOnly = false, latest, busy, canUndo, onUndo, onClose,
}: Props) {
  const t = useT()
  const titleId = useId()
  const panel = useRef<HTMLDivElement>(null)
  const activeRow = useRef<HTMLButtonElement>(null)
  const [cursor, setCursor] = useState(initial)
  const [filtered, setFiltered] = useState(pendingOnly)
  const [result, setResult] = useState<Result>()
  const { files, snapshot: { worktree, afterWorktree } } = changes
  const progress = useMemo(() => reviewProgress(changes), [changes])
  const indices = useMemo(() => filtered ? progress.pending : files.map((_, i) => i), [files, filtered, progress])
  const index = indices.find(i => i >= cursor) ?? indices[0]
  const file = files[index]
  const expansion = usePreviewExpansion(JSON.stringify([root, worktree, afterWorktree, file?.path, file?.oldPath]))
  const current = file && result?.file === file ? result : undefined
  const info = changes.stale ? t('agent.review.missing') : !current ? t('diff.loading') : current.error ||
    (current.binary ? t('diff.binary') : '')
  const undone = useMemo(() => new Set(changes.revertedPaths), [changes.revertedPaths])
  const seen = useMemo(() => new Set(changes.reviewedPaths), [changes.reviewedPaths])
  const reverted = (path: string) => !!changes.revertedAt || undone.has(path)
  const reviewed = (path: string) => seen.has(path)
  const actionable = file && latest && !reverted(file.path) && !changes.stale
  const canMark = actionable && !busy && !!current && !current.truncated && !info
  const at = indices.indexOf(index)
  const previous = indices[at - 1]
  const next = indices[at + 1]
  const outstanding = nextOutstanding(progress.pending, index)

  useEffect(() => {
    if (!file || changes.stale) {
      setResult(undefined)
      return
    }
    setResult(undefined)
    let active = true
    void api.gitTurnDiff(root, { worktree, afterWorktree }, [file], ...expansion.args)
      .then(diff => { if (active) setResult({ file, ...diff }) })
      .catch(error => {
        if (!active) return
        setResult({ file, error: errorText(error) })
        if (errorCode(error) === 'git.turnSnapshotMissing') useAgent.getState().markTurnChangesStale(chatId, messageId)
      })
    return () => { active = false }
  }, [root, chatId, messageId, file, worktree, afterWorktree, changes.stale, expansion.expanded])

  useLayoutEffect(() => {
    activeRow.current?.scrollIntoView?.({ block: 'nearest' })
  }, [index, filtered])

  const move = (to: number | undefined) => {
    if (to == null || busy) return
    setCursor(to)
    panel.current?.focus({ preventScroll: true })
  }
  const mark = () => {
    if (!canMark) return
    const value = !reviewed(file.path)
    const changed = useAgent.getState().setFileReviewed(chatId, messageId, file.path, value)
    if (changed && value) move(outstanding ?? index)
  }
  const keys = (event: KeyboardEvent<HTMLDivElement>) => {
    if (!event.currentTarget.contains(event.target as Node) || !event.altKey || event.ctrlKey || event.metaKey || event.shiftKey || event.nativeEvent.isComposing ||
        event.defaultPrevented || event.target instanceof HTMLSelectElement) return
    if (!['ArrowUp', 'ArrowDown', 'Enter'].includes(event.key)) return
    event.preventDefault()
    event.stopPropagation()
    if (event.key === 'Enter') {
      if (!event.repeat) mark()
    } else move(event.key === 'ArrowUp' ? previous : next)
  }
  const toggle = () => {
    setCursor(index ?? cursor)
    setFiltered(!filtered)
    panel.current?.focus({ preventScroll: true })
  }

  return (
    <ModalOverlay size="workspace" height="workspace" labelledBy={titleId} initialFocusRef={panel}
      canDismiss={!busy} dismissOnBackdrop onClose={onClose}>
      <DialogHeader title={t('agent.changes.diff')} titleId={titleId}
        actions={<span aria-live="polite" className="text-xs tabular-nums text-muted">
          {progress.total ? t('agent.review.progress', { reviewed: progress.reviewed, total: progress.total })
            : t('agent.changes.reverted')}
        </span>}
        onClose={onClose} closeDisabled={busy} closeLabel={t('common.close')} />
      <DialogBody padded={false} className="flex min-h-0 flex-col">
        <div ref={panel} tabIndex={-1} onKeyDown={keys}
          className="mt-3 flex min-h-0 flex-1 flex-col border-t border-line-soft outline-none">
          <div className="flex shrink-0 flex-wrap items-center gap-1.5 px-3 py-2">
            <Button variant={filtered ? 'secondary' : 'quiet'} size="sm" aria-pressed={filtered}
              disabled={busy} onClick={toggle} icon={<Icon name="filter" size={12} />}>
              {t('agent.review.pendingOnly')} · {progress.pending.length}
            </Button>
            <IconButton label={t('agent.review.previous')} data-tip={t('agent.review.previous') + ' (Alt+↑)'}
              aria-keyshortcuts="Alt+ArrowUp" disabled={busy || previous == null} onClick={() => move(previous)}>
              <Icon name="arrow-up" size={14} />
            </IconButton>
            {file && <span className="text-xs tabular-nums text-muted">{at + 1} / {indices.length}</span>}
            <IconButton label={t('agent.review.next')} data-tip={t('agent.review.next') + ' (Alt+↓)'}
              aria-keyshortcuts="Alt+ArrowDown" disabled={busy || next == null} onClick={() => move(next)}>
              <Icon name="arrow-down" size={14} />
            </IconButton>
            {latest && !changes.stale && outstanding != null && (
              <Button variant="quiet" size="sm" disabled={busy} onClick={() => move(outstanding)}>
                {t('agent.review.nextPending')}
              </Button>
            )}
            {latest && !changes.revertedAt && (
              <div className="ml-auto">
                <AgentVerificationButton root={root} chatId={chatId} messageId={messageId} disabled={busy} onDraft={onClose} />
              </div>
            )}
            {actionable && (
              <div className="flex flex-wrap items-center gap-1.5">
                <Button variant="dangerQuiet" size="sm" disabled={!canUndo || !current || !!current.error}
                  data-tip={canUndo ? undefined : t('agent.changes.unavailable')}
                  onClick={() => onUndo(file)} icon={<Icon name="undo" size={12} />}>
                  {t('agent.review.undoFile')}
                </Button>
                <Button variant={reviewed(file.path) ? 'secondary' : 'primary'} size="sm" disabled={!canMark}
                  onClick={mark} aria-keyshortcuts="Alt+Enter" data-tip={t(reviewed(file.path) ? 'agent.tasks.unmark' : 'agent.tasks.mark') + ' (Alt+Enter)'}
                  icon={<Icon name="check" size={12} />}>
                  {t(reviewed(file.path) ? 'agent.tasks.unmark' : 'agent.tasks.mark')}
                </Button>
              </div>
            )}
          </div>
          {changes.truncated && <p role="status" className="shrink-0 px-4 pb-2 text-xs text-warning">
            {t('agent.changes.truncated', { count: files.length })}
          </p>}
          {file ? (
            <div className="flex min-h-0 flex-1 border-t border-line-soft">
              <nav aria-label={t('agent.changes.diffFile')}
                className="hidden w-[26%] max-w-72 shrink-0 flex-col gap-0.5 overflow-y-auto border-r border-line-soft bg-panel-alt/40 p-2 md:flex">
                {indices.map(i => {
                  const item = files[i]
                  const name = fileLabel(item)
                  const status = reverted(item.path) ? t('agent.changes.reverted')
                    : reviewed(item.path) ? t('agent.review.reviewed') : t('agent.tasks.review')
                  return (
                    <button key={item.path} ref={i === index ? activeRow : undefined} type="button"
                      title={name + ' · ' + status} aria-label={name + ' · ' + status} aria-current={i === index ? 'true' : undefined}
                      disabled={busy} onClick={() => move(i)}
                      className={'flex w-full shrink-0 items-center gap-2 rounded-[var(--r-row)] px-2 py-1.5 text-left text-xs ' +
                        (i === index ? 'bg-row-selected text-fg' : 'text-muted hover:bg-hover hover:text-fg')}>
                      <FileIcon name={basename(item.path)} size={13} className="shrink-0" />
                      <span className="min-w-0 flex-1">
                        <span className="block truncate font-medium">{basename(item.path)}</span>
                        {name !== basename(item.path) && <span className="block truncate text-2xs text-muted">{name}</span>}
                      </span>
                      {reverted(item.path) ? <Icon name="undo" size={12} /> : reviewed(item.path)
                        ? <Icon name="check-circle" size={13} className="text-success" />
                        : <span className="font-mono text-2xs">{item.status}</span>}
                    </button>
                  )
                })}
              </nav>
              <section className="flex min-h-0 min-w-0 flex-1 flex-col">
                <div className="flex shrink-0 items-center gap-2 border-b border-line-soft px-3 py-2 font-mono text-xs">
                  <span className="hidden min-w-0 flex-1 truncate md:block" title={fileLabel(file)}>{fileLabel(file)}</span>
                  <select className="min-w-0 flex-1 truncate rounded-[var(--r-control)] bg-agent-block p-1 md:hidden"
                    value={index} disabled={busy} aria-label={t('agent.changes.diffFile')}
                    onChange={event => setCursor(Number(event.target.value))}>
                    {indices.map(i => <option key={files[i].path} value={i}>{fileLabel(files[i])}</option>)}
                  </select>
                  <span className="text-success">+{file.additions}</span>
                  <span className="text-danger">−{file.deletions}</span>
                </div>
                {info ? <div role="status" className="break-words p-5 text-xs text-muted">{info}</div>
                  : current?.truncated ? <PreviewLimit expansion={expansion} />
                  : current?.patch && /^@@ /m.test(current.patch)
                    ? <ReviewPatch expansion={expansion} key={file.path} patch={current.patch} file={file} chatId={chatId}
                        root={root} busy={busy} onClose={onClose} />
                    : <pre className="diff-selectable min-h-0 flex-1 overflow-auto p-5 font-mono text-xs">{current?.patch}</pre>}
              </section>
            </div>
          ) : (
            <div className="flex flex-1 flex-col items-center justify-center gap-3 text-sm text-muted">
              <span>{t('agent.review.none')}</span>
              <Button size="sm" onClick={toggle}>{t('agent.review.showAll')}</Button>
            </div>
          )}
        </div>
      </DialogBody>
    </ModalOverlay>
  )
}
