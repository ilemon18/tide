import { useEffect, useMemo, useRef, useState } from 'react'
import { useT } from '../i18n'
import { interruptedTurn } from '../lib/agentRecovery'
import { taskProgress } from '../lib/agentTaskFiles'
import { latestChangeMessage } from '../lib/agentTurnChanges'
import { loadTaskSummary, type TaskSummary } from '../lib/agentTaskSummary'
import { MAX_CHECKPOINT_NAME, MAX_TASK_CHECKPOINTS, reviewRange } from '../lib/agentTaskReview'
import { api, errorText, type GitTaskReview } from '../lib/ipc'
import { readTaskPage, useAgent, type AgentChat } from '../store/agent'
import { useGit } from '../store/git'
import { useSettings } from '../store/settings'
import { useTabs } from '../store/tabs'
import { useUi } from '../store/ui'
import { useWorkspace } from '../store/workspace'
import { AgentVerificationButton } from './AgentVerificationButton'
import { AgentTaskReviewFiles } from './AgentTaskReviewFiles'
import AgentTaskSummaryDialog from './AgentTaskSummaryDialog'
import { Button, IconButton } from './Button'
import { DialogBody, DialogHeader } from './DialogParts'
import { Icon } from './Icon'

type Props = {
  root: string
  id: string
  onBack: () => void
  onClose: () => void
  onChat: () => void
  working: boolean
  setWorking: (busy: boolean) => void
}

type Loaded = {
  summary: TaskSummary
  source: AgentChat
  selected: NonNullable<ReturnType<typeof reviewRange>>
  review?: GitTaskReview
  error?: string
}

/** Keep the list mounted behind this view. Only an explicit open reads history or snapshots. */
export default function AgentTaskReview({ id, root, onBack, onClose, onChat, working, setWorking }: Props) {
  const t = useT()
  const [start, setStart] = useState('')
  const [refresh, setRefresh] = useState(0)
  const [loaded, setLoaded] = useState<Loaded>()
  const [error, setError] = useState('')
  const [history, setHistory] = useState(false)
  const back = useRef<HTMLButtonElement>(null)
  const live = useRef(true)
  const chat = useAgent(s => s.chats[id])
  const page = useAgent(s => s.pages[id])
  const blocked = useAgent(s => !!(s.queues[id]?.length || s.pageLoading[id] || s.deletingChats[id] || s.interjecting[id]))
  const dirty = useTabs(s => s.tabs.some(tab => tab.root === root && tab.dirty))
  const open = useTabs(s => s.tabs.some(tab => tab.root === root && tab.id === 'chat:' + id))
  const lifetime = useWorkspace(s => s.roots.find(node => node.id === root)?.lifetime)
  const gitEnabled = useSettings(s => s.gitEnabled !== false)
  const gitBusy = useGit(s => !!s.busy || s.gitActionRunning)
  const attached = open && chat?.root === root && lifetime != null
  const points = chat?.taskCheckpoints ?? []
  const running = chat?.status === 'running'
  const pending = useMemo(() => {
    if (!chat || running || start || page?.hasEarlier || page?.hasLater) return false
    const progress = taskProgress(chat.messages)
    return progress.pendingEvidence || !!progress.pending.length
  }, [chat, running, start, page])
  const reload = () => { setLoaded(undefined); setRefresh(value => value + 1) }
  useEffect(() => {
    live.current = true
    back.current?.focus()
    return () => { live.current = false }
  }, [])
  useEffect(() => {
    setLoaded(undefined)
    setError('')
    if (!attached || running) return
    const controller = new AbortController()
    const { signal } = controller
    const read = async () => {
      const summary = await loadTaskSummary({
        id, root, messages: chat.messages, hasEarlier: !!page?.hasEarlier, hasLater: !!page?.hasLater,
        interruptedId: interruptedTurn(chat, page)?.id,
      }, readTaskPage, signal)
      if (!summary || signal.aborted) return
      const selected = reviewRange(summary, start, points)
      if (!selected) { setError(t('agent.review.missing')); return }
      const result: Loaded = { source: chat, summary, selected }
      if (selected.range.turns.some(turn => turn.files.length)) {
        try { result.review = await api.gitTaskReview(root, selected.range) }
        catch (reason) { result.error = errorText(reason) }
      }
      if (!signal.aborted) setLoaded(result)
    }
    void read().catch(reason => { if (!signal.aborted) setError(errorText(reason)) })
    return () => controller.abort()
    // A changed source invalidates actions. Do not recapture the whole worktree on a review mark.
  }, [root, id, lifetime, attached, running, start, refresh])

  const changed = !!loaded && chat !== loaded.source
  const disabled = working || changed || running || blocked || !!page?.hasLater || gitBusy || !attached
  function current(source: AgentChat) {
    const state = useAgent.getState()
    return live.current && state.chats[id] === source && source.root === root && source.status !== 'running' &&
      !state.queues[id]?.length && !state.pageLoading[id] && !state.deletingChats[id] && !state.interjecting[id] &&
      !state.pages[id]?.hasLater && useWorkspace.getState().roots.some(node => node.id === root && node.lifetime === lifetime) &&
      useTabs.getState().tabs.some(tab => tab.id === 'chat:' + id && tab.root === root)
  }
  const last = loaded?.summary.turns.at(-1)
  const point = points.find(entry => 'point:' + entry.name === start)
  const acknowledge = async () => {
    if (!loaded || !pending || disabled || !current(chat)) return
    const ui = useUi.getState()
    setWorking(true)
    try {
      const title = t('agent.taskDiff.manual')
      if (!await ui.confirm({ title, confirmText: title, confirmOnEnter: false, message: t('agent.taskDiff.manualHint') })) return
      if (!current(chat) || !useAgent.getState().acknowledgeTask(chat)) {
        ui.toast(t('flow.stale'), 'warning')
        return
      }
      setLoaded({ ...loaded, source: useAgent.getState().chats[id] })
      ui.toast(t('agent.review.reviewed'), 'success')
    } finally { if (live.current) setWorking(false) }
  }
  const checkpoint = async (remove: boolean) => {
    if (disabled || !current(chat)) return
    const ui = useUi.getState()
    setWorking(true)
    try {
      let next = points
      if (remove) {
        if (!point || !await ui.confirm({ title: t('agent.taskDiff.delete'), message: point.name,
          confirmText: t('common.delete'), danger: true })) return
        next = points.filter(item => item !== point)
      } else {
        if (!last || points.length >= MAX_TASK_CHECKPOINTS) return
        const name = (await ui.askText({ title: t('agent.taskDiff.create'), message: t('agent.taskDiff.pointHint'),
          placeholder: t('agent.taskDiff.name'), confirmText: t('common.save') }))?.trim()
        if (!name) return
        if (points.some(entry => entry.name === name) || name.length > MAX_CHECKPOINT_NAME) {
          ui.toast(t('agent.taskDiff.invalid', { count: MAX_CHECKPOINT_NAME }), 'warning')
          return
        }
        const unsaved = () => useTabs.getState().tabs.some(tab => tab.root === root && tab.dirty)
        if (unsaved() || !current(chat)) throw new Error(t('flow.stale'))
        const saved = await api.gitTaskCheckpoint(root)
        if (unsaved()) throw new Error(t('flow.stale'))
        next = [...points, { name, afterId: last.id, point: saved }]
      }
      if (!current(chat) || !useAgent.getState().setTaskCheckpoints(chat, next)) throw new Error(t('flow.stale'))
      if (remove) setStart('')
      else ui.toast(t('agent.taskDiff.saved', { name: next[next.length - 1].name }), 'success')
      reload()
    } catch (reason) {
      ui.toast(errorText(reason), 'error')
    } finally { if (live.current) setWorking(false) }
  }
  const openGit = () => {
    if (!gitEnabled || !attached) return
    useWorkspace.getState().setActiveRoot(root)
    useGit.getState().showAllChanges()
    useUi.getState().setActivityView('git')
    const settings = useSettings.getState()
    if (!settings.sidebarVisible) settings.patch({ sidebarVisible: true })
    onClose()
  }
  const owner = attached && !page?.hasLater ? latestChangeMessage(chat.messages) : undefined
  const alert = !attached ? t('agent.missingChat') : running ? t('agent.verify.busy')
    : changed ? t('flow.stale') : error || loaded?.error
  const warning = loaded?.selected.warning
  const incomplete = loaded?.selected.range.incomplete || loaded?.review?.incomplete
  const review = loaded?.review
  const pointLimit = points.length >= MAX_TASK_CHECKPOINTS
  return <>
    <DialogHeader title={chat?.title || t('agent.newChat')}
      leading={<IconButton ref={back} label={t('agent.tasks.center')} disabled={working} onClick={onBack}>
        <Icon name="chevron-left" /></IconButton>}
      actions={<>
        <IconButton label={t('git.refreshTip')} disabled={working || running} onClick={reload}><Icon name="refresh" /></IconButton>
        <Button size="sm" variant="quiet" disabled={!attached || working} onClick={onChat}>{t('agent.tasks.open')}</Button>
      </>}
      onClose={onClose} closeDisabled={working} closeLabel={t('common.close')} />
    <DialogBody padded={false} className="mt-3 flex min-h-0 flex-col border-t border-line-soft text-xs">
      <div className="flex shrink-0 flex-wrap items-center gap-1.5 px-4 py-2">
        <span className="text-muted">{t('agent.taskDiff.from')}</span>
        <select className="ui-field h-7 min-w-24 max-w-[42%] truncate text-xs" aria-label={t('agent.taskDiff.from')}
          value={start} disabled={(!loaded && !error) || working} onChange={event => { setLoaded(undefined); setStart(event.target.value) }}>
          {!!start && !point && !loaded && <option value={start} disabled>{t(error ? 'agent.review.missing' : 'common.loading')}</option>}
          <option value="">{t('agent.taskDiff.begin')}</option>
          {!!points.length && <optgroup label={t('agent.taskDiff.points')}>
            {points.map(item => <option key={item.name} value={'point:' + item.name}>{item.name}</option>)}
          </optgroup>}
          <optgroup label={t('agent.summary.history')}>
            {loaded?.summary.turns.filter(turn => turn.baseline).map(turn => (
              <option key={turn.id} value={'turn:' + turn.id}>
                {t('agent.taskDiff.before', { number: turn.number })}{turn.excerpt ? ' · ' + turn.excerpt.slice(0, 55) : ''}
              </option>
            ))}
          </optgroup>
        </select>
        <span className="text-muted">→ {t('agent.taskDiff.disk')}</span>
        {point && <IconButton size="sm" danger label={t('agent.taskDiff.delete')}
          disabled={disabled} onClick={() => void checkpoint(true)}><Icon name="trash" size={14} /></IconButton>}
        <Button size="sm" variant="quiet" disabled={disabled || dirty || pointLimit || !last}
          data-tip={dirty ? t('agent.taskDiff.saveFirst') : pointLimit ? t('agent.taskDiff.limit') : undefined}
          onClick={() => void checkpoint(false)} icon={<Icon name="bookmark" size={14} />}>{t('agent.taskDiff.create')}</Button>
        <div className="ml-auto flex flex-wrap items-center gap-2">
          {loaded && pending && <Button size="sm" variant="quiet" disabled={disabled || dirty}
            onClick={() => void acknowledge()} icon={<Icon name="list-check" size={14} />}>{t('agent.taskDiff.manual')}</Button>}
          <Button size="sm" variant="quiet" disabled={working || !attached || running}
            onClick={() => setHistory(true)}>{t('agent.summary.history')}</Button>
          {owner?.changes?.files.length && !owner.changes.revertedAt ? <AgentVerificationButton
            root={root} chatId={id} messageId={owner.id} disabled={disabled} onDraft={onChat} /> : null}
          {gitEnabled && <Button size="sm" variant="outline" disabled={working || !attached}
            onClick={openGit}>{t('agent.changes.openGit')}</Button>}
        </div>
      </div>
      {alert && <p role="alert" className="select-text border-t border-line-soft px-4 py-2 text-warning">{alert}</p>}
      {warning && <p role="status" className="px-4 pb-2 text-warning">{t(warning === 'overlap' ? 'agent.write.overlap' : 'agent.write.unavailable')}</p>}
      {!warning && incomplete &&
        <p role="status" className="px-4 pb-2 text-warning">{t('agent.summary.partial')}</p>}
      {loaded && review && attached && !changed ? (
        <AgentTaskReviewFiles source={chat} summary={loaded.summary} selected={loaded.selected} review={review}
          disabled={disabled} working={working} current={() => current(chat)} onClose={onClose} setWorking={setWorking} reload={reload}
          onMark={next => setLoaded({ ...loaded, source: next })} />
      ) : !alert && <div role="status" className="m-auto p-4 text-muted">
        {t(!loaded ? 'common.loading' : incomplete ? 'agent.taskDiff.unknown' : 'agent.taskDiff.empty')}
      </div>}
    </DialogBody>
    {history && attached && <AgentTaskSummaryDialog id={id} root={root} messages={chat.messages}
      hasEarlier={!!page?.hasEarlier} hasLater={!!page?.hasLater} interruptedId={interruptedTurn(chat, page)?.id}
      enabled={false} onClose={() => setHistory(false)} />}
  </>
}
