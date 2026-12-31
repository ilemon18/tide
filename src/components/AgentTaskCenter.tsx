import { useAgentTaskClock } from '../lib/agentTaskClock'
import { playTaskSound, type TaskSoundNotice } from '../lib/agentTaskSounds'
import { TideEmptyState } from './TideMark'
import { Fragment, lazy, Suspense, memo, useEffect, useId, useMemo, useRef, useState } from 'react'
import { useShallow } from 'zustand/react/shallow'
import { t, useT } from '../i18n'
import { elapsedSeconds, formatAgentDuration } from '../lib/agentDuration'
import { retryAgentWork, useAgentRecoveryFailures, type RecoveryIssue } from '../lib/agentRecoverySync'
import { budget } from '../lib/memoryBudget'
import { createTaskSelector, taskNotice, taskStages, type OpenTask } from '../lib/agentTasks'
import { registerCommandHandlers } from '../lib/commandRuntime'
import { api } from '../lib/ipc'
import { useShortcutTip } from '../lib/useShortcut'
import { useAgent } from '../store/agent'
import { useSettings } from '../store/settings'
import { useTabs } from '../store/tabs'
import { useUi } from '../store/ui'
import { useWorkspace } from '../store/workspace'
import { stopVerification, useVerification } from '../store/agentVerification'
import { sameTurn, verificationLabels, verificationStatus, type VerificationBatch } from '../lib/agentVerification'
import { AgentProviderIcon } from './AgentProviderIcon'
import { Button } from './Button'
import { DialogBody, DialogFooter, DialogHeader } from './DialogParts'
import { Icon } from './Icon'
import { ModalOverlay } from './overlay/Overlay'

const TaskReview = lazy(() => import('./AgentTaskReview'))

const stages = {
  ...taskStages,
  interrupted: { label: 'agent.tasks.interrupted', color: 'text-warning' },
  draft: { label: 'agent.tasks.draft', color: 'text-muted' },
} as const
const waitingLabels = {
  approval: 'agent.tasks.approval', question: 'agent.tasks.question', plan: 'agent.tasks.plan',
} as const
const recoveryLabels = {
  limit: 'agent.recovery.limit', storage: 'agent.recovery.storage', invalid: 'agent.recovery.invalid',
} as const
const order: (keyof typeof stages)[] = ['waiting', 'failed', 'interrupted', 'review', 'running', 'idle', 'draft', 'stopped', 'completed']
const filters = [
  { id: 'all', label: 'agent.tasks.all' },
  { id: 'attention', label: 'agent.tasks.attention' },
  { id: 'changes', label: 'agent.taskDiff.title' },
  { id: 'unsent', label: 'agent.tasks.unsent' },
] as const
type Filter = typeof filters[number]['id']

function taskRow(task: OpenTask, paused: boolean, batch?: VerificationBatch, failure?: RecoveryIssue, write?: { waiting: boolean }) {
  const stage: keyof typeof stages = write ? 'waiting' : task.interrupted ? 'interrupted'
    : task.stage === 'idle' && task.hasDraft ? 'draft' : task.stage
  const verification = batch && task.changeMessageId && sameTurn(batch, {
    chatId: task.id, root: task.root, messageId: task.changeMessageId,
  }) ? verificationStatus(batch) : undefined
  const held = task.queued > 0 && (paused || stage === 'stopped')
  const unsent = task.hasDraft || task.queued > 0
  const recovery = unsent ? failure : undefined
  const attention = !!write || !!recovery || held || stage === 'waiting' || stage === 'interrupted' || stage === 'failed' || stage === 'review' ||
    verification === 'failed' || verification === 'stale' || verification === 'unknown'
  const changes = !!(task.files || task.changeWarning || task.hasHistory || task.truncated)
  return { task, stage, paused, verification, attention, unsent, recovery, changes, write }
}
type TaskRow = ReturnType<typeof taskRow>

async function openChat(task: OpenTask, filter: Filter = 'all') {
  const { id, root } = task
  const state = useAgent.getState()
  const ui = useUi.getState()
  if (!useSettings.getState().agentEnabled || state.resumingChatId || state.forkingChatId) return
  if (state.chats[id]?.root !== root || !useTabs.getState().tabs.some(tab => tab.root === root && tab.id === 'chat:' + id)) {
    ui.toast(t('agent.missingChat'), 'error')
    return
  }
  if (ui.historyOpen && useWorkspace.getState().activeRootId !== root) ui.closeHistory()
  // A chat may also have a pending review. From Unsent, go straight to its composer.
  const restored = filter === 'unsent' ? await state.resumeChat(id, root)
    : task.stage === 'review' ? await state.resumeChat(id, root, task.messageId, 'review')
    : await state.resumeChat(id, root, task.stage === 'completed' ? task.changeMessageId ?? task.messageId : task.messageId)
  if (!restored) ui.toast(t('agent.missingChat'), 'error')
}

function watchAlerts(select: ReturnType<typeof createTaskSelector>, close: () => void) {
  let previous = select(useAgent.getState())
  return useAgent.subscribe(state => {
    const tasks = select(state)
    if (tasks === previous) return
    const before = new Map(previous.map(task => [task.id, task]))
    previous = tasks
    const focused = document.hasFocus() && document.visibilityState !== 'hidden'
    const active = useTabs.getState().activeId
    const settings = useSettings.getState()
    const notices = new Set<TaskSoundNotice>()
    let attention = false
    for (const task of tasks) {
      if (focused && active === 'chat:' + task.id) continue
      const notice = taskNotice(before.get(task.id), task)
      if (!notice) continue
      if (settings.agentTaskSounds && !((notice === 'review' || notice === 'completed') && task.queued)) {
        notices.add(notice === 'waiting' && task.planDecision ? 'plan' : notice)
      }
      if (!settings.agentTaskAlerts) continue
      attention = true
      useUi.getState().toast(
        (task.title || t('agent.newChat')) + ' · ' + t(taskStages[notice].label),
        notice === 'failed' ? 'error' : notice === 'waiting' ? 'warning' : 'success',
        { label: t('agent.tasks.open'), run: () => { close(); void openChat(task) } },
      )
    }
    if (notices.size) playTaskSound(notices, settings)
    if (attention && !focused) void api.requestTaskAttention().catch(() => {})
  })
}

function TaskList({ rows, checking, onOpen, onReview }: {
  rows: TaskRow[]
  checking?: VerificationBatch
  onOpen: (task: OpenTask, filter: Filter) => void
  onReview: (task: OpenTask) => void
}) {
  const translate = useT()
  const roots = useWorkspace(s => s.roots)
  const activeRoot = useWorkspace(s => s.activeRootId)
  const [filter, setFilter] = useState<Filter>('all')
  const [currentOnly, setCurrentOnly] = useState(false)
  const [query, setQuery] = useState('')
  const [selectedId, setSelectedId] = useState<string>()
  const searchRef = useRef<HTMLInputElement>(null)
  const composing = useRef(false)
  const listId = useId()
  const busy = useAgent(s => !!(s.resumingChatId || s.forkingChatId))
  const canScope = roots.length > 1 && !!activeRoot
  const scope = canScope && currentOnly ? activeRoot : null
  const terms = query.trim().toLowerCase().split(/\s+/).filter(Boolean)
  const scoped = rows.filter(({ task }) => {
    if (scope && task.root !== scope) return false
    if (!terms.length) return true
    const name = roots.find(root => root.id === task.root)?.name ?? ''
    const title = task.title || translate('agent.newChat')
    const text = (title + ' ' + name).toLowerCase()
    return terms.every(term => text.includes(term))
  })
  const checkMatches = checking && (!scope || checking.root === scope) &&
    (!terms.length || scoped.some(({ task }) => task.id === checking.chatId && task.root === checking.root))
  const currentCheck = checkMatches
    ? checking.items.find(item => item.status === 'running' || item.status === 'queued') : undefined
  const project = roots.length > 1 && roots.find(root => root.id === checking?.root)?.name
  const groups = {
    all: scoped,
    attention: scoped.filter(row => row.attention),
    changes: scoped.filter(row => row.changes),
    unsent: scoped.filter(row => row.unsent),
  }
  const results = groups[filter]
  const atCapacity = results.some(row => row.recovery === 'capacity')
  const index = Math.max(0, results.findIndex(row => row.task.id === selectedId))
  const selected = results[index]?.task
  const activeRow = selected ? listId + '-' + selected.id : undefined
  useEffect(() => {
    // Keep the same chat selected when a background task changes the sort order.
    if (selectedId !== selected?.id) setSelectedId(selected?.id)
  }, [selectedId, selected?.id])
  useEffect(() => {
    if (activeRow) document.getElementById(activeRow)?.scrollIntoView?.({ block: 'nearest' })
  }, [activeRow, index, filter, scope, query])
  const resetSelection = () => {
    setSelectedId(undefined)
    searchRef.current?.focus()
  }
  const retry = ({ id, root }: OpenTask) => {
    const result = retryAgentWork(id, root)
    if (!result) return
    if (result === 'saved') {
      searchRef.current?.focus()
      useUi.getState().toast(translate('agent.recovery.saved'), 'success')
    } else {
      useUi.getState().toast(translate(recoveryLabels[result]), 'warning')
    }
  }
  if (!rows.length && !checking && !query) {
    return <DialogBody className="flex flex-col"><TideEmptyState label={translate('agent.tasks.empty')} /></DialogBody>
  }
  return (
    <>
      <div className="mx-5 mt-3 flex h-9 shrink-0 items-center gap-2 rounded-[var(--r-control)] border border-line bg-panel px-3 text-muted focus-within:border-accent">
        <Icon name="search" />
        <input ref={searchRef} type="search" value={query} data-dialog-initial-focus=""
          aria-label={translate('agent.tasks.search')} placeholder={translate('agent.tasks.search')}
          aria-controls={listId} aria-activedescendant={activeRow} aria-keyshortcuts="ArrowUp ArrowDown Enter"
          className="h-full min-w-0 flex-1 bg-transparent text-sm text-fg outline-none placeholder:text-muted"
          onCompositionStart={() => { composing.current = true }}
          onCompositionEnd={() => { composing.current = false }}
          onChange={event => { setQuery(event.target.value); setSelectedId(undefined) }}
          onKeyDown={event => {
            if (composing.current || event.nativeEvent.isComposing || event.keyCode === 229 ||
                event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return
            if (event.key === 'Enter') {
              event.preventDefault()
              if (selected && !busy && !event.repeat) {
                if (filter === 'changes') onReview(selected)
                else onOpen(selected, filter)
              }
            } else if (results.length && (event.key === 'ArrowUp' || event.key === 'ArrowDown')) {
              event.preventDefault()
              const step = event.key === 'ArrowUp' ? -1 : 1
              setSelectedId(results[(index + step + results.length) % results.length].task.id)
            }
          }}
        />
        <span aria-hidden="true" className="flex items-center gap-1">
          <Icon name="arrow-up" size={12} /><Icon name="arrow-down" size={12} /><Icon name="enter" size={13} />
        </span>
      </div>
      <div className="mx-5 mt-2 flex shrink-0 flex-wrap items-center gap-1 border-b border-line-soft pb-2" role="group" aria-label={translate('agent.tasks.filter')}>
        {filters.map(({ id, label }) => (
          <Button key={id} size="sm" variant={filter === id ? 'secondary' : 'quiet'}
            aria-label={`${translate(label)} ${groups[id].length}`}
            aria-pressed={filter === id} onClick={() => { setFilter(id); resetSelection() }}>
            {translate(label)}
            <span className="tabular-nums text-muted">{groups[id].length}</span>
          </Button>
        ))}
        {canScope && (
          <Button className="ml-auto" size="sm" variant={currentOnly ? 'secondary' : 'quiet'}
            aria-pressed={currentOnly} onClick={() => { setCurrentOnly(value => !value); resetSelection() }}>
            <Icon name="check" size={12} className={currentOnly ? '' : 'invisible'} />
            {translate('agent.tasks.currentOnly')}
          </Button>
        )}
      </div>
      <DialogBody className="flex flex-col">
        {atCapacity && (
          <div className="mb-1 flex flex-wrap items-center gap-2 border-b border-line-soft px-2 pb-2 text-xs text-warning">
            <Icon name="alert-circle" className="shrink-0" />
            <span id={listId + ':capacity'} className="min-w-0 flex-1 basis-48" role="status">
              {translate('agent.recovery.capacity', { count: budget.agentSessionTabs() })}
            </span>
            {(filter !== 'unsent' || scope || terms.length > 0) && (
              <Button size="sm" variant="secondary" onClick={() => {
                setFilter('unsent')
                setCurrentOnly(false)
                setQuery('')
                resetSelection()
              }}>{translate('agent.recovery.showUnsent')}</Button>
            )}
          </div>
        )}
        {checking && currentCheck && (
          <div className="mb-1 flex items-center gap-2 border-b border-line-soft px-2 pb-2 text-xs">
            <span className="shrink-0 text-accent">{translate('agent.verify.running')}</span>
            {project && <span className="max-w-[30%] truncate text-muted" title={project}>{project}</span>}
            <code className="min-w-0 flex-1 truncate" title={currentCheck.command}>{currentCheck.command}</code>
            <Button variant="dangerQuiet" size="sm" disabled={checking.stopping}
              onClick={() => stopVerification(checking.chatId)}>{translate('agent.stop')}</Button>
          </div>
        )}
        <div id={listId} className={results.length ? undefined : 'flex flex-auto flex-col'} role="group" aria-label={translate('agent.tasks.center')}>
          {results.length
            ? <TaskRows rows={results} busy={busy} listId={listId} selectedId={selected?.id} reviewFirst={filter === 'changes'}
                onSelect={setSelectedId} onOpen={task => onOpen(task, filter)} onReview={onReview} onRetry={retry}
                onReviewed={() => searchRef.current?.focus()} />
            : <TideEmptyState label={translate('search.noResults')} />}
        </div>
      </DialogBody>
    </>
  )
}

function TaskRows({ rows, busy, listId, selectedId, reviewFirst, onSelect, onOpen, onReview, onRetry, onReviewed }: {
  rows: TaskRow[]
  busy: boolean
  reviewFirst: boolean
  listId: string
  selectedId?: string
  onSelect: (id: string) => void
  onOpen: (task: OpenTask) => void
  onReview: (task: OpenTask) => void
  onRetry: (task: OpenTask) => void
  onReviewed: () => void
}) {
  const translate = useT()
  const roots = useWorkspace(s => s.roots)
  const now = useAgentTaskClock(rows.some(row => row.task.startedAt != null))

  return rows.map(({ task, stage, paused, verification, recovery, changes, write }) => {
    const title = task.title || translate('agent.newChat')
    const rowId = listId + '-' + task.id
    const reviewId = task.reviewAllMessageId
    const seconds = task.startedAt != null ? elapsedSeconds(task.startedAt, now)
      : task.durationMs != null ? task.durationMs / 1000 : null
    const details = [
      roots.length > 1 && roots.find(root => root.id === task.root)?.name,
      task.hasDraft && stage !== 'draft' && translate('agent.tasks.draft'),
      task.queued > 0 && translate(paused ? 'agent.queue.paused' : 'agent.queue.badge') + ' ' + task.queued,
      task.provider,
      seconds != null && translate('agent.completion.duration', { duration: formatAgentDuration(seconds) }),
      task.truncated ? translate('agent.changes.truncated', { count: task.files })
        : task.files > 0 && translate('agent.tasks.files', { count: task.files }),
      !!task.notes && translate('flow.note') + ' ' + task.notes,
      task.remaining > 0 && translate('agent.tasks.remaining', { count: task.remaining }),
      task.changeMessageId && !task.changeWarning && !task.remaining && !task.truncated && translate('agent.review.reviewed'),
    ].filter(Boolean).join(' · ')
    return (
      <Fragment key={task.id}>
        <div data-active={selectedId === task.id}
          className="mb-1 flex flex-wrap items-center gap-1 rounded-[var(--r-row)] pr-2 hover:bg-hover data-[active=true]:bg-row-selected">
          <button id={rowId} type="button" disabled={busy}
            aria-describedby={recovery === 'capacity' ? listId + ':capacity' : recovery ? rowId + ':error' : undefined}
            onFocus={() => onSelect(task.id)} onClick={() => reviewFirst ? onReview(task) : onOpen(task)}
            className="flex min-w-0 flex-1 basis-60 items-center gap-3 rounded-[var(--r-row)] py-3 pl-3 pr-1 text-left focus-visible:outline-accent disabled:opacity-40">
            <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-[var(--r-control)] border border-line-soft bg-panel-alt">
              <AgentProviderIcon provider={task.provider} size={17} className="text-fg/80" />
            </span>
            <span className="min-w-0 flex-1">
              <span id={rowId + ':title'} data-tip={title} className="block truncate text-sm font-medium text-fg">{title}</span>
              <span className="mt-1 block truncate text-xs tabular-nums text-muted" data-tip={details}>{details}</span>
            </span>
            <span className="flex max-w-[36%] shrink-0 flex-col items-end gap-1 text-right text-xs">
              <span className={write ? 'text-warning' : stages[stage].color}>
                {translate(write ? write.waiting ? 'agent.write.waiting' : 'agent.write.choose'
                  : task.waitingFor ? waitingLabels[task.waitingFor] : stages[stage].label)}
              </span>
              {task.pendingEvidence && <span className="text-warning">{translate('agent.taskDiff.check')}</span>}
              {recovery === 'capacity' && <span className="text-warning">{translate('agent.recovery.waiting')}</span>}
              {task.changeMessageId && <span className={verification === 'failed' ? 'text-danger'
                : verification === 'passed' ? 'text-success' : verification === 'stale' || verification === 'unknown' ? 'text-warning' : 'text-muted'}>
                {translate(verification ? verificationLabels[verification] : 'agent.verify.unchecked')}
              </span>}
            </span>
          </button>
          {(changes || (task.messageId && !task.startedAt && !task.waitingFor)) && (
            <Button size="sm" variant={changes ? 'outline' : 'quiet'} disabled={busy}
              aria-describedby={rowId + ':title'} className="ml-auto" onFocus={() => onSelect(task.id)}
              onClick={() => reviewFirst ? onOpen(task) : onReview(task)}>
              {!reviewFirst && <Icon name={changes ? 'files' : 'bookmark'} size={14} />}
              {translate(reviewFirst ? 'agent.tasks.open' : changes ? 'agent.taskDiff.title' : 'agent.taskDiff.points')}
            </Button>
          )}
          {reviewId && (
            <button type="button" className="toolbar-icon ml-2 shrink-0" disabled={busy}
              aria-label={translate('agent.tasks.markAllReviewed')} data-tip={translate('agent.tasks.markAllReviewed')}
              aria-describedby={rowId + ':title'} onFocus={() => onSelect(task.id)}
              onClick={() => {
                if (useAgent.getState().markAllReviewed(task.id, task.root, reviewId)) onReviewed()
              }}>
              <Icon name="list-check" size={16} />
            </button>
          )}
        </div>
        {recovery && recovery !== 'capacity' && (
          <div className="mb-1 ml-8 flex items-center gap-2 px-2 pb-1 text-xs text-warning">
            <span id={rowId + ':error'} className="min-w-0 flex-1">{translate(recoveryLabels[recovery])}</span>
            <Button size="sm" variant="secondary" aria-describedby={rowId + ':title ' + rowId + ':error'}
              onFocus={() => onSelect(task.id)} onClick={() => onRetry(task)}>
              {translate('agent.recovery.retry')}
            </Button>
          </div>
        )}
      </Fragment>
    )
  })
}

function AgentTaskCenter() {
  const translate = useT()
  const [open, setOpen] = useState(false)
  const [review, setReview] = useState<OpenTask>()
  const [working, setWorking] = useState(false)
  const list = useRef<HTMLDivElement>(null)
  const trigger = useRef<HTMLElement | null>(null)
  const back = () => {
    setReview(undefined)
    requestAnimationFrame(() => {
      if (trigger.current?.isConnected) trigger.current.focus()
      else list.current?.querySelector('input')?.focus()
    })
  }
  const close = () => { setOpen(false); setReview(undefined); setWorking(false) }
  const tabs = useTabs(useShallow(s => s.tabs.filter(tab => tab.kind === 'chat')))
  const history = useSettings(s => s.agentHistoryEnabled)
  const alerts = useSettings(s => s.agentTaskAlerts || s.agentTaskSounds)
  const select = useMemo(() => createTaskSelector(
    tabs.map(tab => ({ id: tab.id.slice(5), root: tab.root })),
  ), [tabs])
  const tasks = useAgent(select)
  const pausedQueues = useAgent(s => s.pausedQueues)
  const decisions = useAgent(s => s.writeDecisions)
  const failures = useAgentRecoveryFailures()
  const batches = useVerification(s => s.batches)
  const checking = Object.values(batches).find(batch => verificationStatus(batch) === 'running')
  useEffect(() => {
    if (alerts) return watchAlerts(select, close)
  }, [alerts, select])

  const rows = useMemo(() => tasks
    .map(task => {
      const failure = failures.get(task.id)
      return taskRow(task, !!pausedQueues[task.id], batches[task.id], failure?.root === task.root ? failure.reason : undefined, decisions?.[task.id])
    })
    .sort((a, b) => Number(b.attention) - Number(a.attention) || order.indexOf(a.stage) - order.indexOf(b.stage)),
    [tasks, pausedQueues, batches, failures, decisions])
  const pending = useMemo(() => rows.filter(row => row.attention), [rows])
  useEffect(() => registerCommandHandlers({
    'agent.tasks': { run: () => setOpen(true) },
    'agent.nextTask': {
      available: () => {
        const state = useAgent.getState()
        return pending.length > 0 && !state.resumingChatId && !state.forkingChatId
      },
      run: () => {
        const active = useTabs.getState().activeId
        const current = pending.findIndex(row => 'chat:' + row.task.id === active)
        const next = pending[current + 1] ?? pending[0]
        if (next) return openChat(next.task)
      },
    },
  }), [pending])
  const counts = order.flatMap(stage => {
    const count = rows.filter(row => row.stage === stage).length
    return count ? [translate(stages[stage].label) + ' ' + count] : []
  })
  const title = translate('agent.tasks.center')
  const tip = useShortcutTip('agent.tasks', 'agent.tasks.center')
  const attention = pending.length
  if (attention) counts.unshift(translate('agent.tasks.attention') + ' ' + attention)
  if (checking) counts.push(translate('agent.verify.running'))
  const label = [title, ...counts].join(' · ')
  const active = rows.filter(row => row.attention || row.task.queued || row.stage === 'running' ||
    (row.task.id === checking?.chatId && row.task.root === checking?.root))
  const first = active[0]
  const color = first?.stage === 'failed' || first?.verification === 'failed' ? 'text-danger'
    : first?.attention ? 'text-warning' : first ? 'text-accent' : 'hover:text-fg'
  return (
    <>
      <button type="button" aria-label={label} data-tip-keys data-tip={[tip, ...counts].join(' · ')} aria-haspopup="dialog" aria-expanded={open}
        onClick={() => setOpen(true)}
        className={'flex shrink-0 items-center gap-1 rounded-[var(--r-row)] px-1.5 py-0.5 tabular-nums hover:bg-hover ' + color}>
        <Icon name={attention ? 'alert-circle' : 'agent'} />
        {active.length > 0 && active.length}
      </button>
      {open && (
        <ModalOverlay label={review ? translate('agent.taskDiff.title') : title}
          onClose={review ? back : close} canDismiss={!working} dismissOnBackdrop
          size={review ? 'workspace' : 'wide'} height={review ? 'workspace' : 'list'}>
          <div ref={list} inert={!!review} className={review ? 'hidden' : 'contents'}>
            <DialogHeader title={title} onClose={close} closeLabel={translate('common.close')} />
            <TaskList rows={rows} checking={checking} onReview={task => {
              trigger.current = document.activeElement as HTMLElement | null
              setReview(task)
            }} onOpen={(task, filter) => { close(); void openChat(task, filter) }} />
            {history && (
              <DialogFooter>
                <Button variant="secondary" onClick={() => { close(); useUi.getState().openTaskHistory() }}>
                  {translate('agent.tasks.project')}
                </Button>
              </DialogFooter>
            )}
          </div>
          {review && <Suspense fallback={<DialogBody><span role="status">{translate('common.loading')}</span></DialogBody>}>
            <TaskReview id={review.id} root={review.root} onBack={back} onClose={close}
              working={working} setWorking={setWorking} onChat={() => { close(); void openChat(review, 'unsent') }} />
          </Suspense>}
        </ModalOverlay>
      )}
    </>
  )
}

export default memo(AgentTaskCenter)
