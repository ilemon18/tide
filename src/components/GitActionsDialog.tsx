import { useEffect, useRef, useState } from 'react'
import { api, type GitActions } from '../lib/ipc'
import { useT } from '../i18n'
import { useGit } from '../store/git'
import { useUi } from '../store/ui'
import { useTaskStore } from '../store/tasks'
import { runGitAction } from '../lib/gitActions'
import { reportGitError } from '../lib/gitErrors'
import { copyText } from '../lib/clipboard'
import defaults from '../lib/gitActionDefaults.json'
import { Icon } from './Icon'
import { settingsInput, settingsButton } from './SettingsControls'

export function GitActionsDialog({ root, config, initial, autoRun = false, onSaved, onClose }: { root: string; config: GitActions; initial?: string; autoRun?: boolean; onSaved: (config: GitActions) => void; onClose: () => void }) {
  const t = useT(), busy = useGit(state => Boolean(state.busy))
  const [actions, setActions] = useState(config.actions), [selected, setSelected] = useState(initial ?? config.actions[0]?.id ?? ''), [revision, setRevision] = useState(config.revision), [running, setRunning] = useState(false), [saving, setSaving] = useState(false), [executionId, setExecutionId] = useState('')
  const started = useRef(false), execution = useTaskStore(state => state.executions[executionId])
  const action = actions.find(action => action.id === selected), locked = running || saving || busy
  const valid = actions.every(action => action.name.trim() && action.command.trim() && new TextEncoder().encode(action.name).length <= defaults.limits.nameBytes && new TextEncoder().encode(action.command).length <= defaults.limits.commandBytes)
  const run = async () => {
    if (!action || locked || !valid) return
    if (!await useUi.getState().confirm({ title: action.name, message: t('git.actions.runConfirm', { command: action.command }), danger: true })) return
    setRunning(true)
    try { await runGitAction(root, action, setExecutionId) } catch (error) { reportGitError(error, root, action.name) }
    finally { setRunning(false) }
  }
  useEffect(() => { if (autoRun && !started.current) { started.current = true; void run() } }, [])
  useEffect(() => { const key = (event: KeyboardEvent) => { if (event.key === 'Escape' && !locked && !useUi.getState().confirmReq) { event.preventDefault(); event.stopImmediatePropagation(); onClose() } }; window.addEventListener('keydown', key, true); return () => window.removeEventListener('keydown', key, true) }, [locked, onClose])
  const save = async () => {
    if (!valid || locked) return; setSaving(true)
    try { const saved = await api.gitSaveActions(actions, revision); setRevision(saved.revision); onSaved(saved) }
    catch (error) { reportGitError(error, root, t('git.actions.title')) }
    finally { setSaving(false) }
  }
  return <div className="fixed inset-0 z-[var(--z-popover)] flex items-center justify-center bg-black/35 p-5" data-shortcut-dialog><div role="dialog" aria-modal="true" aria-label={t('git.actions.title')} className="flex h-[560px] max-h-[88vh] w-[900px] max-w-full flex-col overflow-hidden rounded-popup border border-line bg-panel shadow-popup">
    <div className="flex items-center border-b border-line px-4 py-3"><h2 className="flex-1 font-semibold">{t('git.actions.title')}</h2><button className="rounded p-1 hover:bg-hover" disabled={locked} onClick={onClose} aria-label={t('common.close')}><Icon name="close" size={14} /></button></div>
    <div className="flex min-h-0 flex-1"><div className="flex w-[230px] shrink-0 flex-col border-r border-line-soft"><div className="min-h-0 flex-1 overflow-auto py-1">{actions.map(item => <button key={item.id} className={`flex h-8 w-full items-center px-3 text-left text-xs ${selected === item.id ? 'bg-row-selected' : 'hover:bg-hover'}`} disabled={locked} onClick={() => setSelected(item.id)} title={item.name}><span className="truncate">{item.name}</span></button>)}</div><div className="flex gap-1 border-t border-line p-2"><button className={settingsButton} disabled={locked || actions.length >= defaults.limits.actions} aria-label={t('git.actions.add')} onClick={() => { const id = crypto.randomUUID(); setActions(current => [...current, { id, name: t('git.actions.new'), command: '' }]); setSelected(id) }}><Icon name="plus" size={13} /></button><button className={settingsButton} disabled={locked || !action} aria-label={t('git.actions.remove')} onClick={() => { setActions(current => current.filter(item => item.id !== selected)); setSelected(actions.find(item => item.id !== selected)?.id ?? '') }}><Icon name="minus" size={13} /></button></div></div>
      <div className="flex min-h-0 min-w-0 flex-1 flex-col gap-3 overflow-auto p-4">{action ? <><label className="text-xs text-muted">{t('git.actions.name')}<input className={`${settingsInput} mt-1`} value={action.name} disabled={locked} maxLength={defaults.limits.nameBytes} onChange={event => setActions(current => current.map(item => item.id === selected ? { ...item, name: event.target.value } : item))} /></label><label className="flex min-h-0 flex-col text-xs text-muted">{t('git.actions.command')}<textarea className={`${settingsInput} mt-1 h-[160px] resize-none font-mono`} value={action.command} disabled={locked} maxLength={defaults.limits.commandBytes} onChange={event => setActions(current => current.map(item => item.id === selected ? { ...item, command: event.target.value } : item))} /></label></> : null}
        {execution ? <div className="flex min-h-[80px] flex-1 flex-col"><div className="mb-1 flex items-center gap-2 text-xs text-muted"><span>{execution.label}</span><span className="ml-auto">{t(running ? 'tasks.running' : execution.status === 'success' ? 'tasks.success' : execution.status === 'stopped' ? 'tasks.stopped' : 'tasks.failed')}</span><button className="hover:text-fg" onClick={() => void copyText(execution.output, t('git.actions.output'))}><Icon name="copy" size={12} /></button></div><pre className="min-h-0 flex-1 select-text overflow-auto whitespace-pre-wrap break-words rounded border border-line bg-bg p-2 font-mono text-2xs">{execution.output}</pre></div> : null}
      </div>
    </div><div className="flex justify-end gap-2 border-t border-line px-4 py-3">{running && executionId ? <button className={`${settingsButton} text-danger`} onClick={() => void useTaskStore.getState().stop(executionId).catch(error => reportGitError(error, root, action?.name))}>{t('tasks.stop')}</button> : <button className={settingsButton} disabled={locked || !valid || !action} onClick={() => void run()}>{t('tasks.run')}</button>}<button className={settingsButton} disabled={locked} onClick={onClose}>{t('common.close')}</button><button className={`${settingsButton} bg-accent text-accent-fg`} disabled={locked || !valid} onClick={() => void save()}>{t('common.save')}</button></div>
  </div></div>
}
