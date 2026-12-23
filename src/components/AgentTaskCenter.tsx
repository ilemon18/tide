import { memo, useEffect, useMemo, useState } from 'react'
import { useShallow } from 'zustand/react/shallow'
import { t, useT } from '../i18n'
import { elapsedSeconds, formatAgentDuration } from '../lib/agentDuration'
import { createTaskSelector, taskNotice, taskStages, type OpenTask } from '../lib/agentTasks'
import { api, type AgentTaskStage } from '../lib/ipc'
import { useAgent } from '../store/agent'
import { useSettings } from '../store/settings'
import { useTabs } from '../store/tabs'
import { useUi } from '../store/ui'
import { useWorkspace } from '../store/workspace'
import { stopVerification, useVerification } from '../store/agentVerification'
import { verificationLabels, verificationStatus } from '../lib/agentVerification'
import { AgentProviderIcon } from './AgentProviderIcon'
import { Button } from './Button'
import { DialogBody, DialogFooter, DialogHeader } from './DialogParts'
import { Icon } from './Icon'
import { ModalOverlay } from './overlay/Overlay'

const order: AgentTaskStage[] = ['waiting', 'failed', 'review', 'running', 'idle', 'stopped', 'completed']

async function openChat(task: OpenTask) {
  const { id, root } = task
  const state = useAgent.getState()
  const ui = useUi.getState()
  if (!useSettings.getState().agentEnabled || state.resumingChatId || state.forkingChatId) return
  if (state.chats[id]?.root !== root || !useTabs.getState().tabs.some(tab => tab.root === root && tab.id === 'chat:' + id)) {
    ui.toast(t('agent.missingChat'), 'error')
    return
  }
  if (ui.historyOpen && useWorkspace.getState().activeRootId !== root) ui.closeHistory()
  const restored = task.stage === 'review' ? await state.resumeChat(id, root, task.messageId, 'review')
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
    let attention = false
    for (const task of tasks) {
      if (focused && active === 'chat:' + task.id) continue
      const notice = taskNotice(before.get(task.id), task)
      if (!notice) continue
      attention = true
      useUi.getState().toast(
        (task.title || t('agent.newChat')) + ' · ' + t(taskStages[notice].label),
        notice === 'failed' ? 'error' : notice === 'waiting' ? 'warning' : 'success',
        { label: t('agent.tasks.open'), run: () => { close(); void openChat(task) } },
      )
    }
    if (attention && !focused) void api.requestTaskAttention().catch(() => {})
  })
}

function TaskList({ tasks, onOpen }: { tasks: OpenTask[]; onOpen: (task: OpenTask) => void }) {
  const translate = useT()
  const roots = useWorkspace(s => s.roots)
  const batches = useVerification(s => s.batches)
  const pausedQueues = useAgent(s => s.pausedQueues)
  const busy = useAgent(s => !!(s.resumingChatId || s.forkingChatId))
  const [now, setNow] = useState(Date.now)
  const live = tasks.some(task => task.startedAt != null)
  useEffect(() => {
    if (!live) return
    let timer: ReturnType<typeof setInterval> | undefined
    const sync = () => {
      clearInterval(timer)
      if (document.hidden) return
      setNow(Date.now())
      timer = setInterval(() => setNow(Date.now()), 1000)
    }
    sync()
    document.addEventListener('visibilitychange', sync)
    return () => {
      clearInterval(timer)
      document.removeEventListener('visibilitychange', sync)
    }
  }, [live])

  if (!tasks.length) return <p className="py-6 text-center text-sm text-muted">{translate('agent.tasks.empty')}</p>
  return tasks.map(task => {
    const stage = taskStages[task.stage]
    const batch = batches[task.id]
    const verification = task.changeMessageId && batch?.root === task.root && batch.messageId === task.changeMessageId
      ? verificationStatus(batch) : undefined
    const title = task.title || translate('agent.newChat')
    const seconds = task.startedAt != null ? elapsedSeconds(task.startedAt, now)
      : task.durationMs != null ? task.durationMs / 1000 : null
    const details = [
      roots.length > 1 && roots.find(root => root.id === task.root)?.name,
      task.provider,
      seconds != null && translate('agent.completion.duration', { duration: formatAgentDuration(seconds) }),
      task.truncated ? translate('agent.changes.truncated', { count: task.files })
        : task.files > 0 && translate('agent.tasks.files', { count: task.files }),
      task.remaining > 0 && translate('agent.tasks.remaining', { count: task.remaining }),
      task.changeMessageId && !task.remaining && !task.truncated && translate('agent.review.reviewed'),
      task.queued > 0 && translate(pausedQueues[task.id] ? 'agent.queue.paused' : 'agent.queue.badge') + ' ' + task.queued,
    ].filter(Boolean).join(' · ')
    return (
      <button key={task.id} type="button" disabled={busy} onClick={() => onOpen(task)}
        className="flex w-full items-center gap-2.5 rounded-[var(--r-row)] px-2 py-2 text-left hover:bg-hover disabled:opacity-50">
        <AgentProviderIcon provider={task.provider} size={16} className="shrink-0 text-accent" />
        <span className="min-w-0 flex-1">
          <span className="block truncate text-sm font-medium text-fg" title={title}>{title}</span>
          <span className="mt-0.5 block truncate text-xs tabular-nums text-muted" title={details}>{details}</span>
        </span>
        <span className="flex shrink-0 flex-col items-end gap-0.5 text-xs">
          <span className={stage.color}>{translate(stage.label)}</span>
          {task.changeMessageId && <span className={verification === 'failed' ? 'text-danger'
            : verification === 'passed' ? 'text-success' : verification === 'stale' ? 'text-warning' : 'text-muted'}>
            {translate(verification ? verificationLabels[verification] : 'agent.verify.unchecked')}
          </span>}
        </span>
      </button>
    )
  })
}

function AgentTaskCenter() {
  const translate = useT()
  const [open, setOpen] = useState(false)
  const tabs = useTabs(useShallow(s => s.tabs.filter(tab => tab.kind === 'chat')))
  const history = useSettings(s => s.agentHistoryEnabled)
  const alerts = useSettings(s => s.agentTaskAlerts)
  const select = useMemo(() => createTaskSelector(
    tabs.map(tab => ({ id: tab.id.slice(5), root: tab.root })),
  ), [tabs])
  const tasks = useAgent(select)
  const checking = useVerification(s => Object.values(s.batches).find(batch => verificationStatus(batch) === 'running'))
  const currentCheck = checking?.items.find(item => item.status === 'running' || item.status === 'queued')
  useEffect(() => {
    if (alerts) return watchAlerts(select, () => setOpen(false))
  }, [alerts, select])

  const sorted = useMemo(() => [...tasks].sort((a, b) => order.indexOf(a.stage) - order.indexOf(b.stage)), [tasks])
  const counts = order.flatMap(stage => {
    const count = tasks.filter(task => task.stage === stage).length
    return count ? [translate(taskStages[stage].label) + ' ' + count] : []
  })
  const title = translate('agent.tasks.center')
  if (checking) counts.push(translate('agent.verify.running'))
  const label = [title, ...counts].join(' · ')
  const active = sorted.filter(task => task.queued || task.id === checking?.chatId ||
    ['waiting', 'failed', 'review', 'running'].includes(task.stage))
  const first = active[0]?.stage
  return (
    <>
      <button type="button" aria-label={label} data-tip={label} aria-haspopup="dialog" aria-expanded={open}
        onClick={() => setOpen(true)}
        className={'flex shrink-0 items-center gap-1 rounded-[var(--r-row)] px-1.5 py-0.5 tabular-nums hover:bg-hover ' +
          (first ? taskStages[first].color : 'hover:text-fg')}>
        <Icon name={first === 'waiting' || first === 'failed' ? 'alert-circle' : 'agent'} size={14} />
        {active.length > 0 && active.length}
      </button>
      {open && (
        <ModalOverlay label={title} onClose={() => setOpen(false)} dismissOnBackdrop size="form">
          <DialogHeader title={title} onClose={() => setOpen(false)} closeLabel={translate('common.close')} />
          <DialogBody>
            {checking && currentCheck && (
              <div className="mb-1 flex items-center gap-2 border-b border-line-soft px-2 pb-2 text-xs">
                <span className="shrink-0 text-accent">{translate('agent.verify.running')}</span>
                <code className="min-w-0 flex-1 truncate" title={currentCheck.command}>{currentCheck.command}</code>
                <Button variant="dangerQuiet" size="sm" disabled={checking.stopping}
                  onClick={() => stopVerification(checking.chatId)}>{translate('agent.stop')}</Button>
              </div>
            )}
            <TaskList tasks={sorted} onOpen={task => { setOpen(false); void openChat(task) }} />
          </DialogBody>
          {history && (
            <DialogFooter>
              <Button variant="secondary" onClick={() => { setOpen(false); useUi.getState().openTaskHistory() }}>
                {translate('agent.tasks.project')}
              </Button>
            </DialogFooter>
          )}
        </ModalOverlay>
      )}
    </>
  )
}

export default memo(AgentTaskCenter)
