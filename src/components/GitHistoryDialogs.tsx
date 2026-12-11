import { useEffect, useRef, useState, type MouseEvent as ReactMouseEvent } from 'react'
import { api, type GitGraphCommit, type GitHistoryAction, type GitRebaseEntry, type GitRebasePlan, type GitFile } from '../lib/ipc'
import { useT, currentLocale } from '../i18n'
import { useUi } from '../store/ui'
import { branchMutation, commitIdentity } from '../store/git'
import { budget } from '../lib/memoryBudget'
import { reportGitError } from '../lib/gitErrors'
import { GitPatchPreview } from './GitPatchPreview'
import { settingsInput, settingsPicker } from './SettingsControls'
import {
  dialogFooter,
  dialogHeader,
  dialogIconButton,
  dialogPrimaryButton,
  dialogSecondaryButton,
  dialogSurface,
  dialogTitle,
} from './DialogControls'
import { Icon } from './Icon'
import { Checkbox } from './Checkbox'
import { Picker } from './Picker'

export type GitHistoryDialog = { root: string; commit: GitGraphCommit; head: string; branch: string; initialName?: string; source?: GitHistoryAction['source'];
  action: GitHistoryAction['action'] | 'interactive' }
export function GitHistoryDialogs({ dialog, onClose, onChanged }: { dialog: GitHistoryDialog; onClose: () => void; onChanged: () => void }) {
  const t = useT()
  const [checkoutBranches, setCheckoutBranches] = useState<string[] | null>(dialog.action === 'checkout' ? null : [])
  const [name, setName] = useState(dialog.initialName ?? ''), [mode, setMode] = useState<'soft' | 'mixed' | 'hard'>('mixed'), [parent, setParent] = useState(1), [checkout, setCheckout] = useState(false)
  const [commitImmediately, setCommitImmediately] = useState(true), [includeSource, setIncludeSource] = useState(false)
  const [plan, setPlan] = useState<GitRebasePlan | null>(null), [original, setOriginal] = useState<GitRebaseEntry[]>([])
  const [selected, setSelected] = useState(0), [files, setFiles] = useState<GitFile[]>([]), [file, setFile] = useState(''), [patch, setPatch] = useState(''), [previewSkipped, setPreviewSkipped] = useState(false), [running, setRunning] = useState(false), [moreFiles, setMoreFiles] = useState(false), [filesLoading, setFilesLoading] = useState(false)
  const [selectedRows, setSelectedRows] = useState<number[]>([0])
  const selectionAnchor = useRef(0)
  const filesOffset = useRef(0), fileGeneration = useRef(0), filesRequest = useRef('')
  const [message, setMessage] = useState<{ sha: string; value: string } | null>(null), [messageLoading, setMessageLoading] = useState(false)
  const messageRequest = useRef('')
  const messageState = useRef(message)
  messageState.current = message
  const labels = { 'checkout-as': 'git.checkoutAs', branch: 'git.graph.branch', merge: 'git.graph.merge', checkout: 'git.graph.checkout', return: 'git.graph.return', tag: 'git.graph.tag', reset: 'git.graph.reset',
    recover: 'git.rebase.recover', rebase: 'git.graph.rebase', revert: 'git.graph.revert', 'cherry-pick': 'git.graph.pick', interactive: 'git.graph.interactive' } as const
  const title = t(labels[dialog.action], { branch: dialog.branch })
  useEffect(() => {
    if (dialog.action !== 'checkout') return
    let alive = true
    void api.gitCheckoutBranches(dialog.root, dialog.commit.sha).then(names => { if (alive) { setCheckoutBranches(names); setName(names.includes(dialog.branch) ? dialog.branch : names[0] ?? '') } }).catch(error => { if (alive) { reportGitError(error, dialog.root, title); onClose() } })
    return () => { alive = false }
  }, [dialog.root, dialog.commit.sha, dialog.action])
  useEffect(() => {
    if (dialog.action !== 'interactive') return
    let alive = true
    void api.gitRebasePlan(dialog.root, dialog.commit.sha, budget.gitRebaseCommits()).then(plan => {
      if (alive) { setPlan(plan); setOriginal(plan.entries.map(entry => ({ ...entry }))) }
    }).catch(error => { if (alive) { reportGitError(error, dialog.root, title); onClose() } })
    return () => { alive = false }
  }, [dialog.root, dialog.commit.sha, dialog.action])
  useEffect(() => {
    const entry = plan?.entries[selected]; setFiles([]); setFile(''); setPatch(''); if (!entry) return;
    let alive = true; const id = `rebase-files:${crypto.randomUUID()}`; fileGeneration.current++; filesOffset.current = 0; setMoreFiles(false); setFilesLoading(false);
    void api.gitGraphFiles(dialog.root, id, entry.sha, entry.parents[0] ?? null, 0, budget.gitGraphPage()).then(page => {
      if (alive) { setFiles(page.files); setMoreFiles(page.hasMore); filesOffset.current = page.files.length; setFile(page.files[0]?.path ?? '') }
    }).catch(error => { if (alive) reportGitError(error, dialog.root, title) });
    return () => { alive = false; fileGeneration.current++; void api.gitCancelRead(id).catch(() => {}); if (filesRequest.current) { void api.gitCancelRead(filesRequest.current).catch(() => {}); filesRequest.current = '' } };
  }, [dialog.root, plan?.entries[selected]?.sha]);
  useEffect(() => {
    const entry = plan?.entries[selected]; setPatch(''); if (!entry || !file) return;
    let alive = true; const id = `rebase-diff:${crypto.randomUUID()}`;
    void api.gitGraphDiff(dialog.root, id, entry.sha, entry.parents[0] ?? null, file).then(diff => { if (alive) { setPatch(diff.patch); setPreviewSkipped(diff.truncated) } })
      .catch(error => { if (alive) reportGitError(error, dialog.root, title) });
    return () => { alive = false; void api.gitCancelRead(id).catch(() => {}) };
  }, [dialog.root, plan?.entries[selected]?.sha, file]);
  useEffect(() => { const handler = (event: KeyboardEvent) => { if (event.key === 'Escape' && !running && !useUi.getState().confirmReq && !useUi.getState().promptReq && !document.querySelector('[data-context-menu]')) { event.preventDefault(); event.stopImmediatePropagation(); if (messageState.current) setMessage(null); else if (messageRequest.current) { void api.gitCancelRead(messageRequest.current).catch(() => {}); messageRequest.current = ''; setMessageLoading(false) } else onClose() } }; window.addEventListener('keydown', handler, true); return () => window.removeEventListener('keydown', handler, true) }, [onClose, running])
  const loadMoreFiles = async () => {
    const entry = plan?.entries[selected]; if (!entry || filesLoading || filesRequest.current) return;
    const version = fileGeneration.current; const id = `rebase-more-files:${crypto.randomUUID()}`; filesRequest.current = id; setFilesLoading(true);
    try { const page = await api.gitGraphFiles(dialog.root, id, entry.sha, entry.parents[0] ?? null, filesOffset.current, budget.gitGraphPage());
      if (version !== fileGeneration.current) return; filesOffset.current += page.files.length;
      setFiles(current => [...current, ...page.files].slice(-budget.gitGraphPage() * budget.gitGraphPages())); setMoreFiles(page.hasMore);
    } catch (error) { if (version === fileGeneration.current) reportGitError(error, dialog.root, title) }
    finally { if (filesRequest.current === id) filesRequest.current = ''; if (version === fileGeneration.current) setFilesLoading(false) }
  };
  useEffect(() => () => { fileGeneration.current++; if (filesRequest.current) void api.gitCancelRead(filesRequest.current).catch(() => {}); if (messageRequest.current) { void api.gitCancelRead(messageRequest.current).catch(() => {}); messageRequest.current = '' } }, []);
  const update = (change: Partial<GitRebaseEntry>) => setPlan(current => current ? { ...current, entries: current.entries.map((entry, index) => index === selected ? { ...entry, ...change, message: change.action && change.action !== 'reword' ? null : change.message ?? entry.message } : entry) } : current)
  const editMessage = async () => {
    const entry = plan?.entries[selected]; if (!entry || messageRequest.current) return
    if (entry.message != null) { setMessage({ sha: entry.sha, value: entry.message }); return }
    const id = `rebase-message:${crypto.randomUUID()}`; messageRequest.current = id; setMessageLoading(true)
    try { const value = await api.gitRebaseMessage(dialog.root, id, entry.sha); if (messageRequest.current === id) setMessage({ sha: entry.sha, value }) }
    catch (error) { if (messageRequest.current === id) reportGitError(error, dialog.root, title) }
    finally { if (messageRequest.current === id) { messageRequest.current = ''; setMessageLoading(false) } }
  }
  const messageFits = (value: string) => Boolean(plan && message && new TextEncoder().encode(value).length <= budget.gitRebaseMessageBytes()
    && new TextEncoder().encode(JSON.stringify({ ...plan, entries: plan.entries.map(entry => entry.sha === message.sha ? { ...entry, action: 'reword', message: value } : entry) })).length <= budget.gitRebasePlanBytes())
  const saveMessage = () => {
    if (!message?.value.trim() || !messageFits(message.value)) return
    const edited = message
    setPlan(current => current ? { ...current, entries: current.entries.map(entry => entry.sha === edited.sha ? { ...entry, action: 'reword', message: edited.value } : entry) } : current)
    setMessage(null)
  }
  const move = (delta: number) => { if (!plan) return; const to = selected + delta; if (to < 0 || to >= plan.entries.length || plan.entries[selected].segment !== plan.entries[to].segment) return
    const entries = [...plan.entries]; [entries[selected], entries[to]] = [entries[to], entries[selected]]; setPlan({ ...plan, entries }); setSelected(to); setSelectedRows([to]); selectionAnchor.current = to }
  const entry = plan?.entries[selected]
  const selectRow = (index: number, event: ReactMouseEvent<HTMLDivElement>) => {
    setSelected(index)
    if (event.shiftKey) {
      const start = Math.min(selectionAnchor.current, index), end = Math.max(selectionAnchor.current, index)
      setSelectedRows(Array.from({ length: end - start + 1 }, (_, offset) => start + offset))
    } else if (event.metaKey || event.ctrlKey) {
      const next = selectedRows.includes(index)
        ? selectedRows.length > 1 ? selectedRows.filter(row => row !== index) : [index]
        : [...selectedRows, index].sort((a, b) => a - b)
      setSelectedRows(next)
      if (!next.includes(index)) setSelected(next[0] ?? index)
      selectionAnchor.current = index
    } else {
      setSelectedRows([index]); selectionAnchor.current = index
    }
  }
  const selectedForSquash = [...selectedRows].sort((a, b) => a - b)
  const squashRangeValid = Boolean(plan && selectedForSquash.length > 1
    && selectedForSquash.every((row, offset) => offset === 0 || row === selectedForSquash[offset - 1] + 1)
    && selectedForSquash.every(row => plan.entries[row]?.segment === plan.entries[selectedForSquash[0]]?.segment && plan.entries[row]?.parents.length <= 1))
  const canSquash = selectedForSquash.length > 1
    ? squashRangeValid
    : Boolean(selectedForSquash.length === 1 && entry && selected > 0 && entry.parents.length <= 1 && entry.segment === plan?.entries[selected - 1]?.segment && plan?.entries[selected - 1]?.action !== 'drop')
  const squash = () => {
    if (!plan) return
    if (selectedForSquash.length === 1) { update({ action: 'squash' }); return }
    if (!squashRangeValid) return
    const first = selectedForSquash[0], selectedSet = new Set(selectedForSquash)
    setPlan(current => current ? { ...current, entries: current.entries.map((item, index) => {
      if (index === first) {
        const action = item.action === 'drop' || item.action === 'squash' ? 'pick' : item.action
        return { ...item, action, message: action === 'reword' ? item.message : null }
      }
      return selectedSet.has(index) ? { ...item, action: 'squash', message: null } : item
    }) } : current)
    setSelected(first); setSelectedRows([first]); selectionAnchor.current = first
  }
  const submit = async () => {
    if (running || messageLoading || message || checkoutBranches === null) return
    if (dialog.action === 'interactive' && !plan) return
    const branchCheckout = dialog.action === 'checkout' && Boolean(checkoutBranches?.length)
    const requiresConfirmation = dialog.action !== 'cherry-pick' && !branchCheckout && dialog.action !== 'checkout-as'
      && !(dialog.action === 'branch' && checkout)
    if (requiresConfirmation && !(await useUi.getState().confirm({ title, message: dialog.action === 'interactive' ? t('git.rebase.warning')
      : dialog.action === 'reset' && mode === 'hard' ? t('git.graph.hardConfirm', { sha: dialog.commit.sha.slice(0, 8) })
      : dialog.action === 'checkout' ? t('git.graph.checkoutConfirm', { sha: dialog.commit.sha.slice(0, 8) })
        : t('git.graph.actionConfirm', { action: title, sha: dialog.commit.sha.slice(0, 8), branch: dialog.branch }), danger: ['reset', 'recover', 'rebase', 'interactive'].includes(dialog.action) }))) return
    setRunning(true)
    const worktree = dialog.action !== 'tag' && !(dialog.action === 'branch' && !checkout) && !(dialog.action === 'reset' && mode !== 'hard')
    const ok = await branchMutation(dialog.root, dialog.action, () => dialog.action === 'interactive'
      ? api.gitExecuteRebase(dialog.root, plan!) : api.gitHistoryAction(dialog.root, { action: dialog.action, sha: dialog.commit.sha,
        expectedHead: dialog.head, checkout, source: dialog.source, noCommit: !commitImmediately, includeSource: commitImmediately && includeSource, name: dialog.action === 'return' ? dialog.branch : name, mode, mainline: parent, identity: commitIdentity(dialog.root) }), worktree)
    setRunning(false); onChanged(); if (ok) onClose()
  }
  return <div className="fixed inset-0 z-[var(--z-popover)] flex items-center justify-center bg-black/35 p-5" data-shortcut-dialog>
    <div role="dialog" aria-modal="true" aria-label={title} inert={message ? true : undefined} className={`${dialogSurface} flex max-h-[88vh] max-w-full flex-col ${dialog.action === 'interactive' ? 'h-[680px] w-[1000px]' : 'w-[520px]'}`}>
      <div className={dialogHeader}><h2 className={dialogTitle}>{title}</h2><button onClick={onClose} disabled={running} aria-label={t('common.close')} className={dialogIconButton}><Icon name="close" size={14} /></button></div>
      {dialog.action === 'interactive' ? <>
        <p className="px-4 py-2 text-xs text-warning">{t('git.rebase.warning')}</p>
        <div className="max-h-[280px] min-h-[160px] overflow-auto border-y border-line">
          <div className="sticky top-0 flex h-7 items-center gap-3 border-b border-line-soft bg-panel px-3 text-xs font-semibold text-muted"><span className="w-20 shrink-0 whitespace-nowrap">{t('git.rebase.selectCommit')}</span><span className="w-20 shrink-0 whitespace-nowrap">{t('git.graph.commitId')}</span><span className="w-[180px] shrink-0 whitespace-nowrap">{t('git.rebase.amend')}</span><span className="min-w-0 flex-1 whitespace-nowrap">{t('git.graph.message')}</span><span className="w-28 shrink-0 whitespace-nowrap text-right">{t('git.graph.date')}</span></div>
          {plan?.entries.map((entry, index) => <div key={entry.sha} role="row" aria-selected={selectedRows.includes(index)} className={`flex h-7 cursor-pointer items-center gap-3 px-3 text-xs ${selectedRows.includes(index) ? 'bg-row-selected' : 'hover:bg-hover'}`} onClick={event => selectRow(index, event)}>
            <span className="flex w-20 shrink-0 items-center"><Checkbox checked={selectedRows.includes(index)} disabled={running} label={t('git.rebase.selectCommit')} onChange={checked => {
              const next = checked ? [...new Set([...selectedRows, index])].sort((a, b) => a - b) : selectedRows.filter(row => row !== index)
              setSelectedRows(next); selectionAnchor.current = index
              if (checked || selected === index) setSelected(checked ? index : next[0] ?? index)
            }} /></span><span className="w-20 shrink-0 font-mono text-muted">{entry.sha.slice(0, 8)}</span><span className="flex w-[180px] shrink-0 items-center"><Checkbox checked={entry.action === 'edit'} disabled={running} label={t('git.rebase.amend')} onChange={checked => { setSelected(index); setSelectedRows([index]); selectionAnchor.current = index; setPlan(current => current ? { ...current, entries: current.entries.map((item, row) => row === index ? { ...item, action: checked ? 'edit' : 'pick', message: null } : item) } : current) }} /></span>
            <span className={`min-w-0 flex-1 truncate ${entry.action === 'drop' ? 'line-through text-muted' : ''}`}>{(entry.message ?? entry.subject).split('\n', 1)[0]}</span><span className={`shrink-0 whitespace-nowrap ${entry.action === 'reword' ? 'text-warning' : 'text-muted'}`}>{t(({ pick: 'git.rebase.pick', edit: 'git.rebase.amend', reword: 'git.rebase.message', squash: 'git.rebase.squash', drop: 'git.rebase.drop' } as const)[entry.action])}</span><span className="w-28 shrink-0 whitespace-nowrap text-right text-muted">{new Date(entry.time * 1000).toLocaleDateString(currentLocale())}</span>
          </div>)}
        </div>
        <div className="flex flex-wrap gap-1 border-b border-line px-3 py-2">
          <button className={dialogSecondaryButton} disabled={running || !plan} onClick={() => { if (plan) setPlan({ ...plan, entries: original.map(entry => ({ ...entry })) }) }}>{t('git.rebase.restore')}</button>
          <button className={`${dialogSecondaryButton} !text-warning hover:!text-warning`} disabled={!entry || running || messageLoading} onClick={() => void editMessage()}>{t('git.rebase.message')}</button>
          <button className={dialogSecondaryButton} disabled={!canSquash || running} onClick={squash}>{t('git.rebase.squash')}</button>
          <button className={dialogSecondaryButton} disabled={!entry || entry.parents.length > 1 || running} onClick={() => update({ action: 'drop' })}>{t('git.rebase.drop')}</button>
          <button className={dialogSecondaryButton} disabled={!entry || selectedRows.length > 1 || selected === 0 || entry.segment !== plan?.entries[selected - 1]?.segment || running} onClick={() => move(-1)} aria-label={t('git.rebase.moveUp')}><Icon name="arrow-up" size={12} /></button>
          <button className={dialogSecondaryButton} disabled={!entry || !plan || selectedRows.length > 1 || selected === plan.entries.length - 1 || entry.segment !== plan.entries[selected + 1]?.segment || running} onClick={() => move(1)} aria-label={t('git.rebase.moveDown')}><Icon name="arrow-down" size={12} /></button>
        </div><div className="flex min-h-0 flex-1"><div className="flex w-[30%] min-w-[200px] flex-col border-r border-line-soft"><div className="select-text border-b border-line-soft p-3 text-xs"><p className="font-semibold">{(entry?.message ?? entry?.subject)?.split('\n', 1)[0]}</p><p className="mt-2 break-all font-mono text-muted">{entry?.sha}</p></div><div className="min-h-0 flex-1 overflow-auto py-1">{files.map(item => <button key={item.path} className={`flex h-6 w-full items-center gap-2 px-3 text-left text-xs ${item.path === file ? 'bg-row-selected' : 'hover:bg-hover'}`} title={item.path} onClick={() => setFile(item.path)}><span className="min-w-0 flex-1 truncate">{item.path}</span><span className="text-muted">{item.status}</span></button>)}{moreFiles ? <button className="px-3 py-1 text-xs text-muted hover:text-fg" disabled={filesLoading} onClick={() => void loadMoreFiles()}>{t('git.graph.more')}</button> : null}</div></div><GitPatchPreview patch={patch} skipped={previewSkipped} /></div>
      </> : <div className="space-y-3 p-4 text-sm"><p className="break-words">{dialog.commit.subject}</p><p className="font-mono text-xs text-muted">{dialog.commit.sha}</p>
        {['tag', 'branch', 'checkout-as'].includes(dialog.action) ? <label className="block text-xs text-muted">{t(dialog.action !== 'tag' ? 'git.graph.branchName' : 'git.graph.tagName')}<input autoFocus value={name} onChange={event => setName(event.target.value)} autoComplete="off" autoCorrect="off" autoCapitalize="none" spellCheck={false} className={`${settingsInput} mt-1`} /></label> : null}
        {dialog.action === 'checkout' && checkoutBranches && checkoutBranches.length > 0 ? <Picker label={t('git.graph.branchName')} value={name} onPick={setName} disabled={running} options={checkoutBranches.map(branch => ({ id: branch, label: branch }))} /> : null}
        {dialog.action === 'branch' ? <label className="flex items-center gap-2 text-xs"><Checkbox label={t('git.graph.checkoutBranch')} checked={checkout} onChange={setCheckout} disabled={running} />{t('git.graph.checkoutBranch')}</label> : null}
        {dialog.action === 'cherry-pick' ? <div className="space-y-2"><label className="flex items-center gap-2 text-xs"><Checkbox label={t('git.pick.includeSource')} checked={includeSource} disabled={running || !commitImmediately} onChange={setIncludeSource} />{t('git.pick.includeSource')}</label><label className="flex items-center gap-2 text-xs"><Checkbox label={t('git.pick.commitImmediately')} checked={commitImmediately} disabled={running} onChange={setCommitImmediately} />{t('git.pick.commitImmediately')}</label></div> : null}
        {dialog.action === 'reset' ? <Picker label={t('git.graph.reset')} hideLabel value={mode} onPick={value => setMode(value as typeof mode)} disabled={running} className={`${settingsPicker} w-full`} options={(['soft', 'mixed', 'hard'] as const).map(id => ({ id, label: t(`git.graph.${id}`) }))} /> : null}
        {dialog.commit.parents.length > 1 && ['revert', 'cherry-pick'].includes(dialog.action) ? <label className="block text-xs text-muted">{t('git.graph.mainline')}<Picker label={t('git.graph.mainline')} hideLabel value={String(parent)} onPick={value => setParent(Number(value))} disabled={running} className={`${settingsPicker} mt-1 w-full`} options={dialog.commit.parents.map((sha, index) => ({ id: String(index + 1), label: `${index + 1}: ${sha.slice(0, 8)}` }))} /></label> : null}
      </div>}
      <div className={dialogFooter}><button className={dialogSecondaryButton} disabled={running} onClick={onClose}>{t('common.cancel')}</button><button className={dialogPrimaryButton} disabled={running || checkoutBranches === null || (['tag', 'branch', 'checkout-as'].includes(dialog.action) && !name.trim()) || (dialog.action === 'interactive' && (!plan || messageLoading))} onClick={() => void submit()}>{dialog.action === 'interactive' ? t('git.rebase.execute') : title}</button></div>
    </div>
    {message ? <div className="absolute inset-0 flex items-center justify-center bg-black/35 p-5">
      <div role="dialog" aria-modal="true" aria-label={t('git.rebase.message')} className={`${dialogSurface} flex w-[640px] max-w-full flex-col`}>
        <div className={dialogHeader}><h2 className={dialogTitle}>{t('git.rebase.message')}</h2></div>
        <div className="p-4"><textarea autoFocus aria-label={t('git.graph.message')} value={message.value} maxLength={budget.gitRebaseMessageBytes()} onChange={event => setMessage({ ...message, value: event.target.value })} className={`${settingsInput} h-[260px] resize-none font-mono`} />
          {!messageFits(message.value) ? <p role="alert" className="mt-2 text-xs text-danger">{t('error.git.outputLimit')}</p> : null}</div>
        <div className={dialogFooter}><button className={dialogSecondaryButton} onClick={() => setMessage(null)}>{t('common.cancel')}</button><button className={dialogPrimaryButton} disabled={!message.value.trim() || !messageFits(message.value)} onClick={saveMessage}>{t('common.save')}</button></div>
      </div>
    </div> : null}
  </div>
}
