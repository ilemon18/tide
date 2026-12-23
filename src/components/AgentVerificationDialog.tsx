import { useEffect, useId, useState } from 'react'
import { useT } from '../i18n'
import { api } from '../lib/ipc'
import { budget } from '../lib/memoryBudget'
import { latestChangeMessage } from '../lib/agentTurnChanges'
import { formatAgentDuration } from '../lib/agentDuration'
import { initialChecks, sameTurn, verificationLabels, verificationOptions, verificationStatus,
  type VerificationItem, type VerificationTarget } from '../lib/agentVerification'
import type { ProjectScript } from '../lib/terminalTools'
import { useAgent } from '../store/agent'
import { useGit } from '../store/git'
import { useTabs } from '../store/tabs'
import { useWorkspace } from '../store/workspace'
import { runVerifications, stopVerification, useVerification } from '../store/agentVerification'
import { Button } from './Button'
import { Checkbox } from './Checkbox'
import { DialogBody, DialogFooter, DialogHeader } from './DialogParts'
import { ModalOverlay } from './overlay/Overlay'

type Props = VerificationTarget & { onClose: () => void; onDraft: () => void }

function ownsTurn({ chatId, root, messageId }: VerificationTarget) {
  const state = useAgent.getState()
  const chat = state.chats[chatId]
  if (!chat || chat.root !== root || chat.status === 'running' || state.deletingChats[chatId] ||
    state.queues[chatId]?.length || state.interjecting[chatId] || state.pageLoading[chatId] ||
    state.pages[chatId]?.hasLater) return false
  const owner = latestChangeMessage(chat.messages)
  return owner?.id === messageId && !!owner.changes && !owner.changes.revertedAt &&
    useTabs.getState().tabs.some(tab => tab.root === root && tab.id === 'chat:' + chatId)
}

function Duration({ item }: { item: VerificationItem }) {
  const [now, setNow] = useState(Date.now)
  useEffect(() => {
    if (item.status !== 'running') return
    const timer = setInterval(() => { if (!document.hidden) setNow(Date.now()) }, 1000)
    return () => clearInterval(timer)
  }, [item.status])
  if (item.startedAt == null) return null
  const ms = item.durationMs ?? Math.max(0, now - item.startedAt)
  return <span className="tabular-nums text-muted">{ms < 1000 ? ms + ' ms' : formatAgentDuration(ms / 1000)}</span>
}

function VerificationRow({ item, canDraft, onFix }: {
  item: VerificationItem; canDraft: boolean; onFix: (text: string) => void
}) {
  const t = useT()
  const [open, setOpen] = useState(false)
  const [edited, setEdited] = useState<string>()
  const failed = item.status === 'failed' || item.status === 'timeout' || item.status === 'unknown'
  const finished = item.durationMs != null
  const text = edited ?? item.output ?? ''
  return (
    <div className="border-b border-line-soft py-1">
      <button type="button" disabled={!finished} aria-expanded={open} onClick={() => setOpen(!open)}
        className="flex w-full items-center gap-2 rounded-[var(--r-row)] px-2 py-2 text-left enabled:cursor-pointer enabled:hover:bg-hover">
        <code className="min-w-0 flex-1 break-all">{item.command}</code>
        <Duration item={item} />
        <span className={failed ? 'text-danger' : item.status === 'passed' ? 'text-success' : 'text-muted'}>
          {t(verificationLabels[item.status])}{item.exitCode != null && item.exitCode !== 0 && ' (' + item.exitCode + ')'}
        </span>
        {finished && <span className="text-accent">{t(open ? 'agent.verify.hide' : 'agent.verify.output')}</span>}
      </button>
      {open && (
        <div className="space-y-2 px-2 pb-2">
          {item.clipped && <p className="text-warning">{t('terminal.clipped')}</p>}
          {failed ? (
            <>
              <textarea value={text} aria-label={t('agent.verify.output')} spellCheck={false}
                placeholder={t('git.actions.resultEmpty')} onChange={event => setEdited(event.target.value)}
                className="h-36 w-full resize-y rounded-[var(--r-control)] border border-line bg-panel-alt p-2 font-mono leading-relaxed focus-visible:outline-accent" />
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="min-w-0 flex-1 text-muted">{t('agent.verify.privacy')}</span>
                <Button size="sm" disabled={!canDraft} onClick={() => onFix(text)}>{t('agent.verify.fix')}</Button>
              </div>
            </>
          ) : (
            <pre className="max-h-48 overflow-auto whitespace-pre-wrap break-words rounded-[var(--r-control)] bg-panel-alt p-2 font-mono">
              {text || t('git.actions.resultEmpty')}
            </pre>
          )}
        </div>
      )}
    </div>
  )
}

export default function AgentVerificationDialog({ chatId, root, messageId, onClose, onDraft }: Props) {
  const t = useT()
  const titleId = useId()
  const target = { chatId, root, messageId }
  const previous = useVerification(s => s.batches[chatId])
  const batch = previous && sameTurn(previous, target) ? previous : undefined
  const running = !!batch && verificationStatus(batch) === 'running'
  const occupied = useVerification(s => Object.values(s.batches).some(row => verificationStatus(row) === 'running'))
  const gitBusy = useGit(s => !!s.busy || s.gitActionRunning)
  const dirty = useTabs(s => s.tabs.some(tab => tab.root === root && tab.dirty))
  const [options, setOptions] = useState<ProjectScript[]>()
  const [selected, setSelected] = useState<string[]>([])
  const [reload, setReload] = useState(0)
  const stale = batch?.stale
  useEffect(() => {
    if (running) return
    let active = true
    setOptions(undefined)
    void verificationOptions(root, api).then(choices => {
      if (!active) return
      const prior = useVerification.getState().batches[chatId]
      setOptions(choices)
      setSelected(initialChecks(choices, prior?.root === root ? prior : undefined))
    }, () => { if (active) setOptions([]) })
    return () => { active = false }
  }, [chatId, root, running, stale, reload])
  const commands = options?.filter(option => selected.includes(option.command)) ?? []
  const rerun = previous?.root === root && previous.items.length === commands.length &&
    previous.items.every((item, index) => item.command === commands[index].command)
  const run = () => {
    const node = useWorkspace.getState().roots.find(item => item.id === root)
    if (!node || gitBusy || occupied || !commands.length) return
    void runVerifications(target, commands, () => ownsTurn(target) &&
      useWorkspace.getState().roots.some(item => item.id === root && item.lifetime === node.lifetime) &&
      !useTabs.getState().tabs.some(tab => tab.root === root && tab.dirty))
  }
  const fix = (item: VerificationItem, text: string) => {
    if (!ownsTurn(target) || !batch || useVerification.getState().batches[chatId]?.id !== batch.id) return
    const context = [item.command, t(verificationLabels[item.status]) +
      (item.exitCode == null ? '' : ' (' + item.exitCode + ')'), text].join('\n')
    if (useAgent.getState().attachContextText(chatId, context, item.command, 'fixVerification')) onDraft()
  }
  return (
    <ModalOverlay labelledBy={titleId} size="standard" onClose={onClose}>
      <DialogHeader titleId={titleId} title={t('agent.verify.title')} onClose={onClose} closeLabel={t('common.close')} />
      <DialogBody className="space-y-3 text-xs">
        <p className="break-all font-mono text-muted" dir="auto">{root}</p>
        {batch && (
          <section>
            <p role="status" className={stale ? 'mb-1 font-medium text-warning' : 'mb-1 font-medium'}>
              {stale ? t('agent.verify.changed') : t(verificationLabels[verificationStatus(batch)])}
            </p>
            {batch.items.map(item => <VerificationRow key={batch.id + item.command} item={item}
              canDraft={!running} onFix={text => fix(item, text)} />)}
          </section>
        )}
        {!running && (
          <section>
            {!options ? <p role="status" className="text-muted">{t('agent.verify.reading')}</p>
            : !options.length ? (
              <div className="flex items-center justify-between gap-2">
                <p className="text-muted">{t('agent.verify.empty')}</p>
                <Button size="sm" onClick={() => setReload(n => n + 1)}>{t('common.retry')}</Button>
              </div>
            ) : (
              <>
                <p className="mb-1 text-muted">{t('agent.verify.select', { count: budget.verificationCommands() })}</p>
                {options.map(({ command, body }) => {
                  const checked = selected.includes(command)
                  const disabled = !checked && selected.length >= budget.verificationCommands()
                  return (
                    <label key={command} className={'flex items-start gap-2.5 rounded-[var(--r-row)] p-2 ' +
                      (disabled ? 'opacity-50' : 'cursor-pointer hover:bg-hover')}>
                      <Checkbox label={command} checked={checked} disabled={disabled}
                        onChange={on => setSelected(list => on ? [...list, command] : list.filter(name => name !== command))} />
                      <span className="min-w-0 flex-1 break-words font-mono">
                        <span className="block">{command}</span>
                        {body && <bdi className="mt-0.5 block whitespace-pre-wrap text-muted">{body}</bdi>}
                      </span>
                    </label>
                  )
                })}
              </>
            )}
            {(dirty || occupied || gitBusy) && <p role="status" className="mt-2 text-warning">
              {t(dirty ? 'agent.verify.save' : 'agent.verify.busy')}
            </p>}
          </section>
        )}
      </DialogBody>
      <DialogFooter>
        {running ? (
          <>
            <Button variant="dangerQuiet" disabled={batch?.stopping} onClick={() => stopVerification(chatId)}>{t('agent.stop')}</Button>
            <Button onClick={onClose}>{t('agent.verify.background')}</Button>
          </>
        ) : (
          <>
            <Button onClick={onClose}>{t('common.close')}</Button>
            <Button variant="primary" disabled={dirty || occupied || gitBusy || !commands.length} onClick={run}>
              {t(rerun ? 'agent.verify.rerun' : 'agent.verify.run')}
            </Button>
          </>
        )}
      </DialogFooter>
    </ModalOverlay>
  )
}
