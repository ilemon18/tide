import { useEffect, useMemo, useRef, useState } from 'react'
import { useT } from '../i18n'
import { fileLabel, nextOutstanding } from '../lib/agentTurnChanges'
import type { TaskSummary } from '../lib/agentTaskSummary'
import { taskOwners, type reviewRange } from '../lib/agentTaskReview'
import { verificationStatus } from '../lib/agentVerification'
import { gitPreviewTooLarge } from '../lib/gitPreview'
import { api, errorText, type AgentTurnChangeFile, type GitTaskReview } from '../lib/ipc'
import { budget } from '../lib/memoryBudget'
import { useAgent, type AgentChat } from '../store/agent'
import { invalidateVerifications, useVerification } from '../store/agentVerification'
import { useGit } from '../store/git'
import { useSettings } from '../store/settings'
import { useTabs } from '../store/tabs'
import { useUi } from '../store/ui'
import { Button } from './Button'
import { Checkbox } from './Checkbox'
import { FileIcon } from './FileIcon'
import { GitPatchPreview } from './GitPatchPreview'
import { PreviewLimit, usePreviewExpansion } from './GitPreviewExpansion'
import { Icon } from './Icon'

type Props = {
  source: AgentChat
  summary: TaskSummary
  selected: NonNullable<ReturnType<typeof reviewRange>>
  review: GitTaskReview
  disabled: boolean
  working: boolean
  current: () => boolean
  setWorking: (busy: boolean) => void
  reload: () => void
  onMark: (next: AgentChat) => void
  onClose: () => void
}

function Delta({ file }: { file: Pick<AgentTurnChangeFile, 'additions' | 'deletions'> }) {
  return <span className="inline-flex shrink-0 gap-1.5 font-mono text-2xs tabular-nums">
    <span className="text-success">+{file.additions}</span><span className="text-danger">−{file.deletions}</span>
  </span>
}

export function AgentTaskReviewFiles(props: Props) {
  const { source, summary, selected, review, disabled, current, onMark } = props
  const t = useT()
  const [pending, setPending] = useState(false)
  const [path, setPath] = useState('')
  const active = useRef<HTMLButtonElement>(null)
  const { files } = review.changes
  const rows = useMemo(() => {
    const messages = new Map(source.messages.map(message => [message.id, message]))
    const groups = new Map(selected.groups.map(group => [group.path, group]))
    return files.map((file, index) => {
      const group = groups.get(file.path)
      const owners = taskOwners(summary, group)
      const owner = owners.at(-1)
      const latest = owner && messages.get(owner.messageId)?.changes
      const reviewed = latest ? !!latest.reviewedPaths?.includes(file.path) : group?.latest?.reviewed ?? false
      const loaded = owners.length > 0 && owners.every(entry => messages.has(entry.messageId))
      return { file, index, owners, owner, reviewed, loaded, canMark: !!latest && !latest.stale && !!latest.snapshot.afterWorktree }
    })
  }, [source, selected, summary, files, review])
  const remaining = rows.filter(row => !row.reviewed)
  const visible = pending ? remaining : rows
  const row = visible.find(item => item.file.path === path) ?? visible[0]
  const activePath = row?.file.path
  useEffect(() => { active.current?.scrollIntoView?.({ block: 'nearest' }) }, [activePath, pending])
  const mark = () => {
    if (!row?.owner || !row.canMark || disabled || !current()) return
    const state = useAgent.getState()
    if (!state.updateTaskFiles(source, [row.owner], row.reviewed ? 'unmark' : 'mark')) return
    onMark(useAgent.getState().chats[source.id])
    const next = !row.reviewed && nextOutstanding(remaining.map(item => item.index), row.index)
    if (typeof next === 'number') setPath(files[next].path)
  }
  if (!rows.length) return <div role="status" className="m-auto p-4 text-muted">
    {t(review.incomplete ? 'agent.taskDiff.unknown' : 'agent.taskDiff.empty')}
  </div>
  return <div inert={props.working} className="flex min-h-0 flex-1 flex-col border-t border-line-soft md:flex-row">
    <div className="flex min-h-0 shrink-0 flex-col border-line-soft bg-panel-alt/40 max-md:border-b md:w-[29%] md:border-r">
      <div className="flex flex-wrap items-center justify-between gap-1.5 px-3 pt-3">
        <span className="font-medium">{t('agent.tasks.files', { count: files.length })}</span>
        <Delta file={review.changes} />
      </div>
      <div className="flex flex-wrap items-center justify-between gap-1 px-2.5 py-2">
        <span className="tabular-nums text-muted">{t('agent.review.progress', { reviewed: rows.length - remaining.length, total: rows.length })}</span>
        <Button size="xs" variant={pending ? 'secondary' : 'quiet'} aria-pressed={pending} onClick={() => setPending(!pending)}>
          <Icon name="filter" size={12} />{t('agent.review.pendingOnly')}
        </Button>
      </div>
      <div className="mx-3 mb-2 h-0.5 shrink-0 overflow-hidden rounded-full bg-line-soft">
        <div className="h-full bg-accent" style={{ width: (1 - remaining.length / rows.length) * 100 + '%' }} />
      </div>
      <div className="hidden min-h-0 flex-1 overflow-auto p-1.5 md:block">
        {visible.map(item => {
          const { file, reviewed } = item
          const label = fileLabel(file)
          const blocked = review.blocked.includes(file.path)
          return <button type="button" key={file.path} aria-pressed={row === item}
            ref={row === item ? active : undefined} data-tip={label}
            onClick={() => setPath(file.path)}
            className="flex w-full cursor-pointer items-center gap-2 rounded-[var(--r-row)] p-2 text-left hover:bg-hover aria-pressed:bg-row-selected">
            <FileIcon name={file.path} isDir={false} isOpen={false} size={15} />
            <span className="min-w-0 flex-1">
              <span className="block truncate text-fg" dir="rtl"><bdi dir="ltr">{label}</bdi></span>
              <span className="mt-0.5 flex items-center gap-2 text-2xs text-muted">
                <span>{file.status}</span><Delta file={file} />
                {blocked && <span className="truncate text-warning">{t('agent.taskDiff.check')}</span>}
              </span>
            </span>
            {reviewed && <span className="shrink-0 text-success"><span className="sr-only">{t('agent.review.reviewed')}</span>
              <Icon name="check-circle" size={14} /></span>}
          </button>
        })}
      </div>
      {row && <select className="ui-field mx-3 mb-2 text-xs md:hidden" value={activePath}
        aria-label={t('agent.changes.diffFile')} onChange={event => setPath(event.target.value)}>
        {visible.map(item => <option key={item.file.path} value={item.file.path}>{fileLabel(item.file)}</option>)}
      </select>}
    </div>
    {row ? <FilePatch key={row.file.path} {...props} {...row} mark={mark} /> :
      <p className="m-auto text-muted">{t('agent.review.none')}</p>}
  </div>
}

type PatchProps = Props & {
  file: AgentTurnChangeFile
  owners: ReturnType<typeof taskOwners>
  loaded: boolean
  canMark: boolean
  reviewed: boolean
  mark: () => void
}

function FilePatch({ source, selected, review, file, disabled, loaded, owners, canMark, reviewed,
  mark, current, setWorking, reload, onClose }: PatchProps) {
  const t = useT()
  const { root } = source
  const { path } = file
  const [patch, setPatch] = useState<Awaited<ReturnType<typeof api.gitTurnDiff>>>()
  const [error, setError] = useState('')
  const [hunks, setHunks] = useState<number[]>([])
  const { snapshot } = review.changes
  const expansion = usePreviewExpansion(path)
  const git = useSettings(s => s.gitEnabled !== false)
  const dirty = useTabs(s => s.tabs.some(tab => tab.root === root && tab.dirty &&
    (tab.rel === path || tab.rel === file.oldPath)))
  const checking = useVerification(s => Object.values(s.batches).some(batch => batch.root === root && verificationStatus(batch) === 'running'))
  const staged = useGit(s => {
    const status = s.statuses[root]
    return !!status?.staged.some(item => item.path === path) && !status.changes.some(item => item.path === path)
  })
  useEffect(() => {
    let active = true
    setError('')
    setPatch(undefined)
    setHunks([])
    if (!file.binary) void api.gitTurnDiff(root, snapshot, [file], ...expansion.args).then(result => {
      if (active) setPatch(result)
    }, failure => { if (active) setError(errorText(failure)) })
    return () => { active = false }
  }, [root, file, snapshot, expansion.expanded])
  const drifted = review.drifted.includes(path)
  const blocked = drifted || review.blocked.includes(path) || review.changes.headChanged || review.incomplete || !!selected.range.incomplete
  const warning = dirty ? t('agent.taskDiff.unsaved', { path }) : drifted ? t('agent.taskDiff.drift')
    : !loaded ? t('agent.taskDiff.history') : review.changes.headChanged ? t('agent.taskDiff.head')
    : blocked ? t('agent.taskDiff.readOnly') : review.mixed.includes(path) ? t('agent.taskDiff.mixed') : ''
  const hint = error || (file.binary || patch?.binary ? t('diff.binary') : !patch ? t('diff.loading') : '')
  const limited = useMemo(() => patch && (patch.truncated || gitPreviewTooLarge(patch.patch,
    budget.gitPreviewBytes(expansion.expanded), budget.gitPreviewLines(expansion.expanded))), [patch, expansion.expanded])
  const ready = !!patch?.patch && !hint && !limited && !disabled && !dirty
  const canRestore = ready && loaded && !blocked && !checking
  const undoLabel = hunks.length ? t('agent.taskDiff.undoHunks', { count: hunks.length }) : t('agent.taskDiff.undo')
  const undo = async () => {
    if (!canRestore || !patch?.patch || !current()) return
    setWorking(true)
    const ui = useUi.getState()
    try {
      const whole = !hunks.length || hunks.length === (patch.patch.match(/^@@ -\d+/gm)?.length ?? 0)
      const message = t('agent.taskDiff.confirm', { path: fileLabel(file) })
      const confirmed = await ui.confirm({ title: undoLabel, danger: true, confirmOnEnter: false, confirmText: undoLabel,
        message: whole ? message : message + '\n\n' + t('agent.taskDiff.partial') })
      if (!confirmed || !current()) return
      const stillCurrent = () => current() && !Object.values(useVerification.getState().batches)
        .some(batch => batch.root === root && verificationStatus(batch) === 'running')
      const outcome = await useGit.getState().revertTaskChanges(root, selected.range, file, stillCurrent,
        hunks.length ? hunks : undefined, patch.patch)
      if (outcome === 'ok') {
        invalidateVerifications(root)
        if (current()) useAgent.getState().updateTaskFiles(source, whole ? owners : owners.slice(-1), whole ? 'restore' : 'unmark')
        ui.toast(t('agent.taskDiff.restored', { path }), 'success')
      } else if (outcome === 'stale') ui.toast(t('agent.review.missing'), 'warning')
      reload()
    } catch (reason) {
      ui.toast(errorText(reason), 'error')
    } finally { setWorking(false) }
  }

  return <div className="flex min-h-0 min-w-0 flex-1 flex-col">
    <div className="flex shrink-0 flex-wrap items-center gap-2 border-b border-line-soft px-3 py-2">
      <span className="min-w-0 flex-1 basis-36 truncate font-mono" data-tip={fileLabel(file)}>{fileLabel(file)}</span>
      {git && <Button size="compact" variant="quiet" disabled={disabled} onClick={() => {
        if (!current()) return
        void useTabs.getState().openDiff(root, path, staged)
        onClose()
      }}>{t('agent.taskDiff.git')}</Button>}
      <Button size="compact" variant={reviewed ? 'secondary' : 'primary'} onClick={mark}
        disabled={!ready || !canMark || drifted || review.incomplete || !!selected.range.incomplete}
        icon={<Icon name="check" size={13} />}>{t(reviewed ? 'agent.tasks.unmark' : 'agent.tasks.mark')}</Button>
    </div>
    {warning && <p role="status" className="shrink-0 select-text bg-warning/10 px-3 py-2 text-warning">{warning}</p>}
    {hint ? <div className="m-auto select-text p-3 text-muted" role="status">{hint}</div>
      : limited ? <PreviewLimit expansion={expansion} />
      : patch?.patch && (!/^@@ /m.test(patch.patch) || /^old mode /m.test(patch.patch))
      ? <pre className="min-h-0 flex-1 select-text overflow-auto p-3">{patch.patch}</pre>
      : patch?.patch ? <GitPatchPreview expansion={expansion} patch={patch.patch} reveal={1}
          renderHunk={!blocked && loaded && file.status === 'M' ? index =>
            <Checkbox checked={hunks.includes(index)} disabled={!canRestore}
              label={t('agent.taskDiff.hunk', { number: index + 1 })}
              onChange={on => setHunks(value => on ? [...value, index] : value.filter(item => item !== index))} /> : undefined} />
      : <p className="m-auto text-muted">{t('agent.taskDiff.empty')}</p>}
    <div className="flex shrink-0 flex-wrap items-center gap-2 border-t border-line-soft px-3 py-2">
      <Delta file={file} />
      {checking && <span className="text-muted">{t('agent.verify.running')}</span>}
      <Button size="sm" variant="dangerQuiet" className="ml-auto" disabled={!canRestore} onClick={() => void undo()}
        icon={<Icon name="undo" size={13} />}>{undoLabel}</Button>
    </div>
  </div>
}
