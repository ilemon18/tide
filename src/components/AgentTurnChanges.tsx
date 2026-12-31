import { lazy, memo, Suspense, useLayoutEffect, useMemo, useState } from 'react'
import { fileLabel, latestChangeMessage, outsideStaged, reviewProgress, turnFileScope, VISIBLE_TURN_FILES } from '../lib/agentTurnChanges'
import { AgentVerificationButton } from './AgentVerificationButton'
import { invalidateVerifications, useVerification } from '../store/agentVerification'
import { verificationStatus } from '../lib/agentVerification'
import { Checkbox } from './Checkbox'
import type { AgentTurnChangeFile, AgentTurnChanges as TurnChanges } from '../lib/ipc'
import { useAgent } from '../store/agent'
import { useGit } from '../store/git'
import { useSettings } from '../store/settings'
import { useTabs } from '../store/tabs'
import { useUi } from '../store/ui'
import { useWorkspace } from '../store/workspace'
import { useT } from '../i18n'
import { basename } from '../lib/paths'
import { FileIcon } from './FileIcon'
import { Icon } from './Icon'

const TurnPreview = lazy(() => import('./AgentTurnChangesPreview'))

const actionClass = 'flex cursor-pointer items-center gap-1 rounded-inline border border-line-soft px-1.5 py-0.5 text-fg/80 transition-colors duration-fast hover:bg-hover hover:text-fg disabled:cursor-not-allowed disabled:opacity-40'

function statusTone(status: string): string {
  if (status === 'A') return 'text-success'
  if (status === 'D') return 'text-danger'
  if (status === 'R') return 'text-accent'
  return 'text-fg/55'
}

type Props = {
  chatId: string
  root: string
  messageId: string
  changes: TurnChanges
  incomplete?: boolean
  /** The latest editable turn remains available through read-only reviews */
  latest: boolean
  openReview?: boolean
}

/** A missing baseline can leave no file card at all. Offer the unfiltered repository when available. */
export function AgentChangeWarning({ root, reason }: { root: string; reason: 'overlap' | 'unavailable' }) {
  const t = useT()
  const gitEnabled = useSettings(s => s.gitEnabled !== false)
  const openAll = () => {
    const settings = useSettings.getState()
    if (settings.gitEnabled === false) return
    useWorkspace.getState().setActiveRoot(root)
    useGit.getState().showAllChanges()
    useUi.getState().setActivityView('git')
    if (!settings.sidebarVisible) settings.patch({ sidebarVisible: true })
  }
  return (
    <div role="status" className="flex flex-wrap items-center gap-2 rounded-[var(--r-row)] bg-warning/10 px-2.5 py-2 text-xs">
      <span className="min-w-36 flex-1">{t(reason === 'overlap' ? 'agent.write.overlap' : 'agent.write.unavailable')}</span>
      {gitEnabled &&
        <button type="button" className={actionClass} onClick={openAll}>{t('agent.write.openAll')}</button>}
    </div>
  )
}

/** What one finished agent turn changed, with per-file line counts, undo and review. */
export const AgentTurnChanges = memo(function AgentTurnChanges({
  chatId,
  root,
  messageId,
  changes,
  incomplete,
  latest,
  openReview,
}: Props) {
  const t = useT()
  const [expanded, setExpanded] = useState(false)
  const [pending, setPending] = useState(false)
  const [preview, setPreview] = useState<{ index: number; pendingOnly?: boolean } | null>(null)
  const canPreview = Boolean(changes.snapshot.afterWorktree && !changes.stale)
  useLayoutEffect(() => {
    if (!openReview || !latest || !canPreview || !changes.files.length) return
    const first = reviewProgress(changes).pending[0]
    setPreview({ index: first ?? 0, pendingOnly: first != null })
  }, [openReview, latest, canPreview, changes])
  const [excluded, setExcluded] = useState<Set<string>>(() => new Set())
  const [reviewing, setReviewing] = useState(false)
  const gitEnabled = useSettings(s => s.gitEnabled !== false)
  const busy = useGit((s) => s.busy !== null)
  const checking = useVerification(state => {
    const batch = state.batches[chatId]
    return !!batch && batch.root === root && verificationStatus(batch) === 'running'
  })
  const status = useGit(s => latest ? s.statuses[root] : undefined)
  const scope = useMemo(() => turnFileScope(changes), [changes])
  const progress = useMemo(() => reviewProgress(changes), [changes])
  const outside = useMemo(() => status?.staged ? outsideStaged(status, scope) : 0, [status, scope])
  const currentHead = status?.head
  const headChanged = Boolean(
    changes.headChanged ||
    (changes.head && currentHead && changes.head !== currentHead),
  )
  const headWarning = changes.headChanged
    ? t('dialog.agentRevert.messageWithCommit')
    : headChanged
      ? t('dialog.agentRevert.messageHeadChanged')
      : ''
  if (changes.files.length === 0) return null

  const files = expanded ? changes.files : changes.files.slice(0, VISIBLE_TURN_FILES)
  const hidden = changes.files.length - files.length
  const done = new Set(changes.revertedPaths)
  const reviewed = new Set(changes.reviewedPaths)
  const remaining = scope.files
  const selected = remaining.filter(file => !excluded.has(file.path))
  const allSelected = selected.length > 0 && selected.length === remaining.length
  const unavailable = incomplete || !canPreview || changes.truncated || !changes.snapshot.index || !changes.snapshot.afterIndex
  const selectable = latest && !changes.revertedAt && !unavailable
  const canUndoFile = selectable && !pending && !reviewing && !busy && !checking
  const canUndo = canUndoFile && selected.length > 0
  const canReview = latest && !changes.revertedAt && !pending && !reviewing && !busy

  const openGit = () => {
    const settings = useSettings.getState()
    if (settings.gitEnabled === false) return
    useGit.getState().setTurnFilter({ root, chatId, messageId })
    useUi.getState().setActivityView('git')
    if (!settings.sidebarVisible) settings.patch({ sidebarVisible: true })
  }

  const revert = async (only?: AgentTurnChangeFile) => {
    if (!canUndoFile || (only && !remaining.includes(only))) return
    const targets = only ? [only] : selected
    if (!targets.length) return
    const confirmed = await useUi.getState().confirm({
      title: t('dialog.agentRevert.title'),
      message: [
        t('dialog.agentRevert.message', { count: targets.length }),
        ...(targets.length <= VISIBLE_TURN_FILES ? [targets.map(fileLabel).join('\n')] : []),
        headWarning,
      ].filter(Boolean).join('\n\n'),
      confirmText: t('dialog.agentRevert.confirm'),
      danger: true,
      // Destructive and irreversible: require an explicit click, never Enter
      confirmOnEnter: false,
    })
    if (!confirmed) return
    // A queued turn may have started while the dialog was open; never overwrite its writes
    const stillCurrent = () => {
      const state = useAgent.getState()
      const chat = state.chats[chatId]
      const owner = chat && latestChangeMessage(chat.messages)
      return Boolean(chat && chat.root === root && chat.status !== 'running' && !state.pages[chatId]?.hasLater &&
        !state.pageLoading[chatId] && !state.deletingChats[chatId] && !state.queues[chatId]?.length && !state.interjecting[chatId] &&
        owner?.id === messageId && owner.changes === changes)
    }
    if (!stillCurrent()) return
    setPending(true)
    try {
      const result = await useGit.getState().revertTurnChanges(root, { ...changes, files: targets }, stillCurrent)
      if (result === 'ok') {
        invalidateVerifications(root)
        useAgent.getState().markTurnChangesReverted(chatId, messageId, targets.map(file => file.path))
        useUi.getState().toast(targets.length === remaining.length ? t('toast.agentChangesReverted') : t('agent.changes.undoneSelected', { count: targets.length }), 'success')
      } else if (result === 'stale') {
        // The baseline was pruned by `git gc`: keep the summary, drop the dead action
        useAgent.getState().markTurnChangesStale(chatId, messageId)
        useUi.getState().toast(t('agent.changes.unavailable'), 'error')
      }
    } catch {
      // The Git store reports its own failures; never leave the button spinning
    } finally {
      setPending(false)
    }
  }

  const review = async () => {
    if (!canReview) return
    setReviewing(true)
    try {
      await useAgent.getState().reviewTurnChanges(chatId, messageId)
    } finally {
      setReviewing(false)
    }
  }

  return (
    <div
      role="group"
      aria-label={t('agent.changes.title', { count: changes.files.length })}
      data-agent-changes={messageId}
      className="flex flex-col gap-1 rounded-[var(--r-row)] border border-line-soft bg-agent-field/70 px-2.5 py-1.5 text-2xs"
    >
      <div className="flex min-w-0 flex-wrap items-center gap-1.5">
        {selectable ? (
          <Checkbox label={t('agent.changes.selectAll')} checked={allSelected} disabled={pending || reviewing}
            onChange={checked => setExcluded(new Set(checked ? [] : remaining.map(file => file.path)))} />
        ) : <Icon name="git" size={11} className="shrink-0 text-muted" />}
        <span className="shrink-0 text-fg/80">
          {t('agent.changes.title', { count: changes.files.length })}
        </span>
        {changes.additions > 0 ? (
          <span
            className="shrink-0 font-mono text-success"
            data-tip={t('agent.changes.additions')}
            data-changes-additions={changes.additions}
          >
            +{changes.additions}
          </span>
        ) : null}
        {changes.deletions > 0 ? (
          <span
            className="shrink-0 font-mono text-danger"
            data-tip={t('agent.changes.deletions')}
            data-changes-deletions={changes.deletions}
          >
            −{changes.deletions}
          </span>
        ) : null}
        <span className="ml-auto flex flex-wrap items-center justify-end gap-1">
          {canPreview ? (
            <button type="button" className={actionClass} onClick={() => setPreview({ index: progress.pending[0] ?? 0 })}>
              {t('agent.changes.diff')}
            </button>
          ) : <span className="text-muted">{t('agent.changes.currentDiff')}</span>}
          {changes.revertedAt ? (
            <span className="flex items-center gap-1 text-muted">
              <Icon name="check" size={10} />
              {t('agent.changes.reverted')}
            </span>
          ) : latest ? (
            <>
              <AgentVerificationButton root={root} chatId={chatId} messageId={messageId} disabled={pending || reviewing} />
              {unavailable ? (
                <span className="text-muted">{t('agent.changes.unavailable')}</span>
              ) : (
                <button
                  type="button"
                  disabled={!canUndo}
                  onClick={() => void revert()}
                  data-head-changed={headChanged ? '' : undefined}
                  data-tip={headWarning || undefined}
                  className={actionClass}
                >
                  <Icon name="undo" size={10} />
                  {allSelected && !changes.revertedPaths?.length
                    ? t('agent.changes.revert') : t('agent.changes.undoSelected', { count: selected.length })}
                </button>
              )}
              <button
                type="button"
                disabled={!canReview}
                data-tip={canPreview ? t('agent.changes.reviewTip') : undefined}
                onClick={() => void review()}
                className={actionClass}
              >
                <Icon name="eye" size={10} />
                {t('agent.command.review.label')}
              </button>
            </>
          ) : null}
        </span>
      </div>

      <div className="flex flex-col gap-0.5">
        {files.map((file, index) => (
          <div key={file.path} className="flex min-w-0 items-center gap-1">
            {selectable && !done.has(file.path) ? (
              <Checkbox label={fileLabel(file)} checked={!excluded.has(file.path)} disabled={pending || reviewing}
                onChange={checked => setExcluded(previous => {
                  const next = new Set(previous)
                  if (checked) next.delete(file.path)
                  else next.add(file.path)
                  return next
                })} />
            ) : done.has(file.path) && !changes.revertedAt ? (
              <span className="shrink-0 text-muted">{t('agent.changes.reverted')}</span>
            ) : null}
            <button
              type="button"
              title={fileLabel(file)}
              onClick={() => canPreview ? setPreview({ index }) : void useTabs.getState().openDiff(root, file.path, false)}
              className="group flex min-w-0 flex-1 cursor-pointer items-center gap-1.5 rounded-inline px-1 py-1 text-left transition-colors duration-fast hover:bg-hover"
            >
              <FileIcon name={basename(file.path)} size={12} className="shrink-0" />
              <span className={`w-[10px] shrink-0 font-mono ${statusTone(file.status)}`}>
                {file.status}
              </span>
              <span className="min-w-0 flex-1 truncate font-mono text-2xs text-fg/75 group-hover:text-fg">
                {fileLabel(file)}
              </span>
              {file.binary ? (
                <span className="shrink-0 text-muted">{t('agent.changes.binary')}</span>
              ) : file.additions === 0 && file.deletions === 0 ? null : (
                <span className="shrink-0 whitespace-nowrap font-mono">
                  {file.additions > 0 ? <span className="text-success">+{file.additions}</span> : null}
                  {file.deletions > 0 ? (
                    <span className={`text-danger ${file.additions > 0 ? 'ml-1' : ''}`}>
                      −{file.deletions}
                    </span>
                  ) : null}
                </span>
              )}
            </button>
            {latest && !changes.revertedAt && !done.has(file.path) && (
              <button type="button"
                aria-pressed={reviewed.has(file.path)}
                aria-label={t('agent.tasks.markFile', { path: file.path })}
                data-tip={t(reviewed.has(file.path) ? 'agent.tasks.unmark' : 'agent.tasks.mark')}
                disabled={pending || reviewing}
                onClick={() => useAgent.getState().setFileReviewed(chatId, messageId, file.path, !reviewed.has(file.path))}
                className={`flex h-6 w-6 shrink-0 items-center justify-center rounded-[var(--r-control)] hover:bg-hover disabled:opacity-40 ${reviewed.has(file.path) ? 'text-success' : 'text-muted'}`}
              >
                <Icon name={reviewed.has(file.path) ? 'check-circle' : 'eye'} size={13} />
              </button>
            )}
          </div>
        ))}
      </div>
      {preview !== null ? (
        <Suspense fallback={<span role="status">{t('diff.loading')}</span>}>
          <TurnPreview root={root} chatId={chatId} messageId={messageId}
            changes={changes} initial={preview.index} pendingOnly={preview.pendingOnly}
            latest={latest} busy={pending || reviewing} canUndo={canUndoFile}
            onUndo={file => void revert(file)} onClose={() => setPreview(null)} />
        </Suspense>
      ) : null}

      {hidden > 0 ? (
        <button
          type="button"
          onClick={() => setExpanded(true)}
          className="flex w-fit items-center gap-1 rounded-inline px-1 text-accent hover:underline"
        >
          <Icon name="chevron-down" size={10} />
          {t('agent.changes.showMore', { count: hidden })}
        </button>
      ) : null}
      {expanded && changes.files.length > VISIBLE_TURN_FILES ? (
        <button
          type="button"
          onClick={() => setExpanded(false)}
          className="flex w-fit items-center gap-1 rounded-inline px-1 text-accent hover:underline"
        >
          <Icon name="chevron-right" size={10} />
          {t('agent.changes.showLess')}
        </button>
      ) : null}
      {changes.truncated ? (
        <span className="px-1 text-muted">{t('agent.changes.truncated', { count: changes.files.length })}</span>
      ) : null}
      {latest && remaining.length > 0 && (canPreview || outside > 0 || gitEnabled) && (
        <div className="mt-0.5 flex flex-wrap items-center gap-1.5 border-t border-line-soft pt-1.5">
          {canPreview && <span className="tabular-nums text-muted">
            {t('agent.review.progress', { reviewed: progress.reviewed, total: progress.total })}
          </span>}
          {canPreview && progress.pending.length > 0 && progress.reviewed > 0 && (
            <button type="button" className="cursor-pointer text-accent hover:underline"
              onClick={() => setPreview({ index: progress.pending[0], pendingOnly: true })}>
              {t('agent.changes.resumeReview')}
            </button>
          )}
          {outside > 0 && <span className="text-warning">{t('agent.changes.outsideStaged', { count: outside })}</span>}
          {gitEnabled && <button type="button" className={actionClass + ' ml-auto'} disabled={pending} onClick={openGit}>
            <Icon name="git" size={11} />
            {t('agent.changes.openGit')}
          </button>}
        </div>
      )}
    </div>
  )
})
