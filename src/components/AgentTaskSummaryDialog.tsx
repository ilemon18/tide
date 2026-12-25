import { useEffect, useId, useState, type ReactNode } from 'react'
import { useT } from '../i18n'
import { copyText } from '../lib/clipboard'
import { api, errorText } from '../lib/ipc'
import { budget } from '../lib/memoryBudget'
import { gitPreviewTooLarge } from '../lib/gitPreview'
import { fileLabel } from '../lib/agentTurnChanges'
import { verificationLabels } from '../lib/agentVerification'
import { fileState, loadTaskSummary, taskChecks, taskMetrics, taskReport,
  type SummarySource, type TaskChange, type TaskSummary } from '../lib/agentTaskSummary'
import { readTaskPage, useAgent } from '../store/agent'
import { useVerification } from '../store/agentVerification'
import { Button } from './Button'
import { DialogBody, DialogFooter, DialogHeader } from './DialogParts'
import { usePreviewExpansion, PreviewLimit } from './GitPreviewExpansion'
import { GitPatchPreview } from './GitPatchPreview'
import { ModalOverlay } from './overlay/Overlay'

const pageSize = 10

function Rows<T>({ rows, render }: { rows: T[]; render: (row: T) => ReactNode }) {
  const t = useT()
  const [start, setStart] = useState(0)
  return <>
    {rows.length > pageSize && (
      <div className="flex items-center justify-end gap-1 py-1 text-muted">
        <Button size="sm" variant="quiet" disabled={!start} onClick={() => setStart(start - pageSize)}>
          {t('agent.summary.previous')}
        </Button>
        <span className="tabular-nums">{start + 1}–{Math.min(rows.length, start + pageSize)} / {rows.length}</span>
        <Button size="sm" variant="quiet" disabled={start + pageSize >= rows.length} onClick={() => setStart(start + pageSize)}>
          {t('agent.summary.next')}
        </Button>
      </div>
    )}
    {rows.slice(start, start + pageSize).map(render)}
  </>
}

function Snapshot({ root, change, onClose }: { root: string; change: TaskChange; onClose: () => void }) {
  const t = useT()
  const titleId = useId()
  const [result, setResult] = useState<Awaited<ReturnType<typeof api.gitTurnDiff>>>()
  const [error, setError] = useState<string>()
  const { file, snapshot } = change
  const expansion = usePreviewExpansion(JSON.stringify([root, snapshot?.worktree, snapshot?.afterWorktree, file.path, file.oldPath]))
  useEffect(() => {
    if (!snapshot?.afterWorktree || file.binary) return
    setResult(undefined)
    setError(undefined)
    let disposed = false
    const { worktree, afterWorktree } = snapshot
    void api.gitTurnDiff(root, { worktree, afterWorktree }, [file], ...expansion.args).then(
      value => { if (!disposed) setResult(value) },
      reason => { if (!disposed) setError(errorText(reason)) },
    )
    return () => { disposed = true }
  }, [root, file, snapshot, expansion.expanded])
  const limited = result && (result.truncated || gitPreviewTooLarge(result.patch,
    budget.gitPreviewBytes(expansion.expanded), budget.gitPreviewLines(expansion.expanded)))
  const hint = error || (file.binary || result?.binary ? t('diff.binary')
    : !snapshot?.afterWorktree ? t('agent.review.missing')
    : !result ? t('diff.loading')
    : !limited && !result.patch ? t('agent.review.missing') : '')
  return (
    <ModalOverlay size="workspace" height="workspace" labelledBy={titleId} onClose={onClose} dismissOnBackdrop>
      <DialogHeader titleId={titleId} title={t('agent.summary.turn', { number: change.turn }) + ' · ' + fileLabel(file)}
        onClose={onClose} closeLabel={t('common.close')} />
      <DialogBody padded={false} className="flex min-h-0 flex-col">
        {hint ? <p role="status" className="p-4 text-xs text-muted">{hint}</p>
          : limited ? <PreviewLimit expansion={expansion} />
          : result && (/^@@/m.test(result.patch) ? <GitPatchPreview expansion={expansion} patch={result.patch} reveal={1} />
            : <pre className="overflow-auto p-4 text-xs">{result.patch}</pre>)}
      </DialogBody>
    </ModalOverlay>
  )
}

type ShowChange = (change: TaskChange) => void

function ChangeList({ changes, show }: { changes: TaskChange[]; show: ShowChange }) {
  const t = useT()
  return <Rows rows={changes} render={change => (
    <button type="button" key={change.turn + ':' + change.file.path} onClick={() => show(change)}
      className="flex w-full flex-wrap items-center gap-2 rounded-[var(--r-row)] px-2 py-1.5 text-left hover:bg-hover">
      <span className="text-muted">{t('agent.summary.turn', { number: change.turn })}</span>
      <code className="min-w-32 flex-1 break-all">{change.file.status} {fileLabel(change.file)}</code>
      <span className="text-muted">{fileState(change, t)}</span>
      {change.file.binary ? <span>{t('agent.changes.binary')}</span> : (
        <span className="tabular-nums"><span className="text-success">+{change.file.additions}</span>
          {' '}<span className="text-danger">−{change.file.deletions}</span></span>
      )}
      <span className="text-accent">{t('agent.changes.diff')}</span>
    </button>
  )} />
}

function Turns({ turns, show }: { turns: TaskSummary['turns']; show: ShowChange }) {
  const t = useT()
  return <Rows rows={turns} render={turn => (
    <div key={turn.id} className="space-y-1 border-b border-line-soft py-2 last:border-0">
      <div className="flex flex-wrap items-center gap-2 font-medium">
        {t('agent.summary.turn', { number: turn.number })}
        {turn.issue && <span className="text-warning">{t(turn.issue)}</span>}
      </div>
      {turn.excerpt && <p className="break-words leading-relaxed text-fg/90">{turn.excerpt}</p>}
      {turn.truncated && <p className="text-warning">{t('agent.changes.truncated', { count: turn.changes.length })}</p>}
      {!!turn.changes.length && (
        <details>
          <summary className="cursor-pointer py-1 text-accent">{t('agent.tasks.files', { count: turn.changes.length })}</summary>
          <ChangeList changes={turn.changes} show={show} />
        </details>
      )}
    </div>
  )} />
}

function SendReport({ root, report, onClose, onSent }: {
  root: string; report: string; onClose: () => void; onSent: () => void
}) {
  const titleId = useId()
  const t = useT()
  const [text, setText] = useState(report)
  const [busy, setBusy] = useState(false)
  const [failed, setFailed] = useState(false)
  const send = async () => {
    setBusy(true)
    const id = await useAgent.getState().summarizeTask(root, text).catch(() => null)
    if (id) onSent()
    else {
      setBusy(false)
      setFailed(true)
    }
  }
  return (
    <ModalOverlay size="wide" labelledBy={titleId} onClose={onClose} canDismiss={!busy}>
      <DialogHeader titleId={titleId} title={t('agent.summary.generate')} onClose={onClose}
        closeLabel={t('common.close')} closeDisabled={busy} />
      <DialogBody className="space-y-2 text-xs">
        <p className="text-muted">{t('agent.summary.privacy')}</p>
        <textarea value={text} disabled={busy} onChange={event => setText(event.target.value)}
          aria-label={t('agent.summary.title')} maxLength={budget.agentSummaryChars()} spellCheck={false}
          className="h-72 w-full resize-y rounded-[var(--r-control)] border border-line bg-panel-alt p-3 leading-relaxed" />
        {failed && <p role="alert" className="text-danger">{t('agent.summary.failed')}</p>}
      </DialogBody>
      <DialogFooter>
        <Button variant="quiet" disabled={busy} onClick={onClose}>{t('common.cancel')}</Button>
        <Button variant="primary" loading={busy} disabled={!text.trim() || text.length > budget.agentSummaryChars()}
          onClick={send}>{t('agent.send')}</Button>
      </DialogFooter>
    </ModalOverlay>
  )
}

const views = ['agent.summary.overview', 'agent.summary.history', 'agent.summary.diffs', 'agent.summary.checks'] as const

function SummaryContent({ summary, enabled, retry, onPreview }: {
  summary: TaskSummary; enabled: boolean; retry: () => void; onPreview: (report: string) => void
}) {
  const t = useT()
  const [view, setView] = useState<typeof views[number]>(views[0])
  const [change, setChange] = useState<TaskChange>()
  const batch = useVerification(state => state.batches[summary.id])
  const checks = taskChecks(summary, batch)
  const turns = [...summary.turns].reverse()
  const recent = turns.filter(turn => (turn.excerpt || turn.changes.length) && !summary.attention.includes(turn)).slice(0, 3)
  const pending = summary.active - summary.reviewed
  return <>
    <DialogBody className="space-y-3 text-xs">
      {summary.partial && (
        <div role="status" className="flex items-center justify-between gap-2 text-warning">
          {t('agent.summary.partial')}
          {summary.incomplete && <Button size="sm" onClick={retry}>{t('common.retry')}</Button>}
        </div>
      )}
      <dl className="grid grid-cols-2 gap-3 rounded-[var(--r-row)] bg-panel-alt p-3 sm:grid-cols-4">
        {taskMetrics(summary, t).map(([label, count]) => (
          <div key={label}>
            <dt className="text-muted">{label}</dt>
            <dd className="mt-1 text-lg font-medium tabular-nums">{count}</dd>
          </div>
        ))}
      </dl>
      <p className="text-muted">{t('agent.summary.scope')}</p>
      <div className="flex flex-wrap gap-1">
        {views.map(key => (
          <Button key={key} size="sm" aria-pressed={view === key} variant={view === key ? 'secondary' : 'quiet'}
            disabled={key === 'agent.summary.diffs' && !summary.files.length} onClick={() => setView(key)}>{t(key)}</Button>
        ))}
      </div>
      {view === 'agent.summary.overview' && (
        <div className="space-y-3">
          <div className="flex flex-wrap gap-x-4 gap-y-1">
            {!!summary.active && <span>{t('agent.review.progress', { reviewed: summary.reviewed, total: summary.active })}</span>}
            {!!pending && <span className="text-warning">{t('agent.tasks.remaining', { count: pending })}</span>}
            {checks[0] ? <span className={checks[0].status === 'passed' ? 'text-success' : 'text-warning'}>
              {t('agent.summary.turn', { number: checks[0].number })} · {t(verificationLabels[checks[0].status])}
            </span> : <span className="text-muted">{t('agent.summary.noChecks')}</span>}
          </div>
          {!!summary.attention.length && <div>
            <h3 className="font-medium text-warning">{t('agent.tasks.attention')}</h3>
            <Turns turns={summary.attention} show={setChange} />
          </div>}
          {!!recent.length && <div>
            <h3 className="font-medium text-muted">{t('agent.summary.recent')}</h3>
            <Turns turns={recent} show={setChange} />
          </div>}
          {!recent.length && !summary.attention.length && <p className="text-muted">{t('agent.summary.empty')}</p>}
        </div>
      )}
      {view === 'agent.summary.history' && <Turns turns={turns} show={setChange} />}
      {view === 'agent.summary.diffs' && (
        <Rows rows={summary.files} render={group => (
          <details key={group.history[0].turn + ':' + group.history[0].file.path} className="border-b border-line-soft py-1">
            <summary className="cursor-pointer break-all py-1.5">
              <code>{group.path}</code> · {group.history.length} · <span className="text-muted">{fileState(group.latest, t)}</span>
            </summary>
            <ChangeList changes={[...group.history].reverse()} show={setChange} />
          </details>
        )} />
      )}
      {view === 'agent.summary.checks' && (
        <div>
          <p className="text-muted">{t(checks.length ? 'agent.summary.retention' : 'agent.summary.noChecks')}</p>
          <Rows rows={checks} render={check => (
            <div key={check.number} className="space-y-1.5 border-b border-line-soft py-3">
              <h3 className="font-medium">{t('agent.summary.turn', { number: check.number })} · {t(verificationLabels[check.status])}</h3>
              {check.items.map(item => (
                <div key={item.command} className="flex justify-between gap-2">
                  <code className="break-all">{item.command}</code>
                  <span className="shrink-0 text-muted">{t(verificationLabels[item.status])}</span>
                </div>
              ))}
            </div>
          )} />
        </div>
      )}
    </DialogBody>
    <DialogFooter>
      {enabled && <Button disabled={!turns.length} onClick={() => onPreview(taskReport(summary, checks, t))}>
        {t('agent.summary.generate')}
      </Button>}
      <Button variant="primary" disabled={!turns.length} onClick={() => void copyText(taskReport(summary, checks, t), t('agent.summary.title'))}>
        {t('agent.summary.copy')}
      </Button>
    </DialogFooter>
    {change && <Snapshot root={summary.root} change={change} onClose={() => setChange(undefined)} />}
  </>
}

export default function AgentTaskSummaryDialog({
  id, root, messages, hasEarlier, hasLater, interruptedId, enabled, onClose,
}: SummarySource & { enabled: boolean; onClose: () => void }) {
  const titleId = useId()
  const t = useT()
  const [attempt, setAttempt] = useState(0)
  const [summary, setSummary] = useState<TaskSummary>()
  // A background transcript eviction must not reset text the user has already redacted.
  const [report, setReport] = useState<string>()
  useEffect(() => {
    const controller = new AbortController()
    setSummary(undefined)
    void loadTaskSummary({ id, root, messages, hasEarlier, hasLater, interruptedId }, readTaskPage, controller.signal)
      .then(result => { if (!controller.signal.aborted) setSummary(result) })
    return () => controller.abort()
  }, [id, root, messages, hasEarlier, hasLater, interruptedId, attempt])
  return (
    <ModalOverlay size="wide" labelledBy={titleId} onClose={onClose} dismissOnBackdrop>
      <DialogHeader titleId={titleId} title={t('agent.summary.title')} onClose={onClose} closeLabel={t('common.close')} />
      {summary ? <SummaryContent summary={summary} enabled={enabled} retry={() => setAttempt(attempt + 1)} onPreview={setReport} />
        : <DialogBody><p role="status" className="text-xs text-muted">{t('agent.history.loading')}</p></DialogBody>}
      {report && <SendReport root={root} report={report} onClose={() => setReport(undefined)} onSent={onClose} />}
    </ModalOverlay>
  )
}
