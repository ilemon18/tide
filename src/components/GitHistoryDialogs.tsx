import { useEffect, useRef, useState, type MouseEvent as ReactMouseEvent } from 'react'
import { api, type GitGraphCommit, type GitHistoryAction, type GitRebaseEntry, type GitRebasePlan, type GitFile } from '../lib/ipc'
import { useT } from '../i18n'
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
import { RebaseCommitList } from './RebaseCommitList'
import {
  dropRebaseSelection,
  formatSquashedCommitMessage,
  moveRebaseSelection,
  rebaseGroups,
  rebaseMessageTarget,
  setRebaseEditAction,
  squashRebaseSelection,
} from '../lib/rebaseSelection'

function rebasePlanFits(plan: GitRebasePlan) {
  const encoder = new TextEncoder()
  return (
    encoder.encode(JSON.stringify(plan)).length <= budget.gitRebasePlanBytes() &&
    plan.entries.every(
      entry =>
        entry.message == null ||
        encoder.encode(entry.message).length <= budget.gitRebaseMessageBytes(),
    )
  )
}

export type GitHistoryDialog = { root: string; commit: GitGraphCommit; head: string; branch: string; initialName?: string; source?: GitHistoryAction['source'];
  action: GitHistoryAction['action'] | 'interactive' }
export function GitHistoryDialogs({ dialog, onClose, onChanged }: { dialog: GitHistoryDialog; onClose: () => void; onChanged: () => void }) {
  const t = useT()
  const [checkoutBranches, setCheckoutBranches] = useState<string[] | null>(dialog.action === 'checkout' ? null : [])
  const [name, setName] = useState(dialog.initialName ?? ''), [mode, setMode] = useState<'soft' | 'mixed' | 'hard'>('mixed'), [parent, setParent] = useState(1), [checkout, setCheckout] = useState(false)
  const [commitImmediately, setCommitImmediately] = useState(true), [includeSource, setIncludeSource] = useState(false)
  const [plan, setPlan] = useState<GitRebasePlan | null>(null), [original, setOriginal] = useState<GitRebaseEntry[]>([])
  const [selected, setSelected] = useState(0), [files, setFiles] = useState<GitFile[]>([]), [file, setFile] = useState(''), [patch, setPatch] = useState(''), [previewSkipped, setPreviewSkipped] = useState(false), [running, setRunning] = useState(false), [moreFiles, setMoreFiles] = useState(false), [filesLoading, setFilesLoading] = useState(false)
  const [selectedIndices, setSelectedIndices] = useState<Set<number>>(new Set([0]))
  const selectionAnchor = useRef(0)
  const filesOffset = useRef(0), fileGeneration = useRef(0), filesRequest = useRef('')
  const [message, setMessage] = useState<{ sha: string; value: string; kind: 'commit' | 'squash' } | null>(null), [messageLoading, setMessageLoading] = useState(false)
  const messageRequest = useRef('')
  const messageState = useRef(message)
  messageState.current = message
  const previewGroup = plan ? rebaseGroups(plan.entries).find(group =>
    group.last > group.first &&
    selectedIndices.size === group.last - group.first + 1 &&
    Array.from({ length: group.last - group.first + 1 }, (_, offset) => group.first + offset)
      .every(index => selectedIndices.has(index))) : undefined
  const squashResult = plan ? squashRebaseSelection(plan.entries, selectedIndices) : null
  const canApplySquash = Boolean(plan && squashResult)
  const dropResult = plan ? dropRebaseSelection(plan.entries, selectedIndices) : null
  const canDrop = Boolean(plan && dropResult)
  const messageTarget = plan ? rebaseMessageTarget(plan.entries, selectedIndices) : null
  const moveUp = plan ? moveRebaseSelection(plan.entries, selectedIndices, 'up') : null
  const moveDown = plan ? moveRebaseSelection(plan.entries, selectedIndices, 'down') : null
  const canExecuteRebase = Boolean(plan && rebasePlanFits(plan))
  const preview = plan ? previewGroup
    ? { ...plan.entries[previewGroup.last], parents: plan.entries[previewGroup.first].parents }
    : plan.entries[selected] : undefined
  const previewTitle = previewGroup && plan
    ? plan.entries[previewGroup.last].message ?? formatSquashedCommitMessage(plan.entries, previewGroup)
    : plan?.entries[selected]?.message ?? plan?.entries[selected]?.subject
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
      if (alive) {
        setPlan(plan)
        setOriginal(plan.entries.map(entry => ({ ...entry })))
        const newest = plan.entries.length - 1
        setSelected(newest)
        setSelectedIndices(newest >= 0 ? new Set([newest]) : new Set())
        selectionAnchor.current = newest
      }
    }).catch(error => { if (alive) { reportGitError(error, dialog.root, title); onClose() } })
    return () => { alive = false }
  }, [dialog.root, dialog.commit.sha, dialog.action])
  useEffect(() => {
    const entry = preview; setFiles([]); setFile(''); setPatch(''); if (!entry) return;
    let alive = true; const id = `rebase-files:${crypto.randomUUID()}`; fileGeneration.current++; filesOffset.current = 0; setMoreFiles(false); setFilesLoading(false);
    void api.gitGraphFiles(dialog.root, id, entry.sha, entry.parents[0] ?? null, 0, budget.gitGraphPage()).then(page => {
      if (alive) { setFiles(page.files); setMoreFiles(page.hasMore); filesOffset.current = page.files.length; setFile(page.files[0]?.path ?? '') }
    }).catch(error => { if (alive) reportGitError(error, dialog.root, title) });
    return () => { alive = false; fileGeneration.current++; void api.gitCancelRead(id).catch(() => {}); if (filesRequest.current) { void api.gitCancelRead(filesRequest.current).catch(() => {}); filesRequest.current = '' } };
  }, [dialog.root, preview?.sha, preview?.parents[0]]);
  useEffect(() => {
    const entry = preview; setPatch(''); if (!entry || !file) return;
    let alive = true; const id = `rebase-diff:${crypto.randomUUID()}`;
    void api.gitGraphDiff(dialog.root, id, entry.sha, entry.parents[0] ?? null, file).then(diff => { if (alive) { setPatch(diff.patch); setPreviewSkipped(diff.truncated) } })
      .catch(error => { if (alive) reportGitError(error, dialog.root, title) });
    return () => { alive = false; void api.gitCancelRead(id).catch(() => {}) };
  }, [dialog.root, preview?.sha, preview?.parents[0], file]);
  useEffect(() => { const handler = (event: KeyboardEvent) => { if (event.key === 'Escape' && !running && !useUi.getState().confirmReq && !useUi.getState().promptReq && !document.querySelector('[data-context-menu]')) { event.preventDefault(); event.stopImmediatePropagation(); if (messageState.current) setMessage(null); else if (messageRequest.current) { void api.gitCancelRead(messageRequest.current).catch(() => {}); messageRequest.current = ''; setMessageLoading(false) } else onClose() } }; window.addEventListener('keydown', handler, true); return () => window.removeEventListener('keydown', handler, true) }, [onClose, running])
  const loadMoreFiles = async () => {
    const entry = preview; if (!entry || filesLoading || filesRequest.current) return;
    const version = fileGeneration.current; const id = `rebase-more-files:${crypto.randomUUID()}`; filesRequest.current = id; setFilesLoading(true);
    try { const page = await api.gitGraphFiles(dialog.root, id, entry.sha, entry.parents[0] ?? null, filesOffset.current, budget.gitGraphPage());
      if (version !== fileGeneration.current) return; filesOffset.current += page.files.length;
      setFiles(current => [...current, ...page.files].slice(-budget.gitGraphPage() * budget.gitGraphPages())); setMoreFiles(page.hasMore);
    } catch (error) { if (version === fileGeneration.current) reportGitError(error, dialog.root, title) }
    finally { if (filesRequest.current === id) filesRequest.current = ''; if (version === fileGeneration.current) setFilesLoading(false) }
  };
  useEffect(() => () => { fileGeneration.current++; if (filesRequest.current) void api.gitCancelRead(filesRequest.current).catch(() => {}); if (messageRequest.current) { void api.gitCancelRead(messageRequest.current).catch(() => {}); messageRequest.current = '' } }, []);
  const choose = (index: number, event: Pick<ReactMouseEvent, 'shiftKey' | 'ctrlKey' | 'metaKey'>) => {
    setSelected(index)
    setSelectedIndices(current => {
      const next = event.ctrlKey || event.metaKey ? new Set(current) : new Set<number>()
      if (event.shiftKey) {
        for (let at = Math.min(selectionAnchor.current, index); at <= Math.max(selectionAnchor.current, index); at++) next.add(at)
      } else {
        if (next.has(index)) next.delete(index)
        else next.add(index)
        selectionAnchor.current = index
      }
      return next
    })
  }
  const selectGroup = (indices: number[]) => {
    const newest = indices[0] ?? 0
    setSelected(newest)
    setSelectedIndices(new Set(indices))
    selectionAnchor.current = newest
  }
  const editMessage = async (target = messageTarget) => {
    const entry = target ? plan?.entries[target.index] : undefined
    if (!target || !entry || messageRequest.current) return
    const squashMessage = target.kind === 'squash' && plan
      ? formatSquashedCommitMessage(plan.entries, target.group)
      : null
    if (entry.message != null) {
      setMessage({ sha: entry.sha, value: entry.message, kind: target.kind })
      return
    }
    if (squashMessage != null) {
      setMessage({ sha: entry.sha, value: squashMessage, kind: 'squash' })
      return
    }
    const id = `rebase-message:${crypto.randomUUID()}`
    messageRequest.current = id
    setMessageLoading(true)
    try {
      const value = await api.gitRebaseMessage(dialog.root, id, entry.sha)
      if (messageRequest.current === id) setMessage({ sha: entry.sha, value, kind: 'commit' })
    } catch (error) {
      if (messageRequest.current === id) reportGitError(error, dialog.root, title)
    } finally {
      if (messageRequest.current === id) {
        messageRequest.current = ''
        setMessageLoading(false)
      }
    }
  }
  const messageFits = (value: string) => {
    if (!plan || !message) return false
    return rebasePlanFits({
      ...plan,
      entries: plan.entries.map(entry =>
        entry.sha === message.sha
          ? { ...entry, action: message.kind === 'commit' ? 'reword' : entry.action, message: value }
          : entry,
      ),
    })
  }
  const saveMessage = () => {
    if (!message?.value.trim() || !messageFits(message.value)) return
    const edited = message
    setPlan(current => current ? {
      ...current,
      entries: current.entries.map(entry => entry.sha === edited.sha
        ? { ...entry, action: edited.kind === 'commit' ? 'reword' : entry.action, message: edited.value }
        : entry),
    } : current)
    setMessage(null)
  }
  const squash = () => {
    if (!plan || !squashResult || !canApplySquash) return
    const result = squashResult
    setPlan({ ...plan, entries: result.entries })
    setSelected(result.last)
    setSelectedIndices(new Set(Array.from({ length: result.last - result.first + 1 }, (_, index) => result.first + index)))
    selectionAnchor.current = result.last
  }
  const drop = () => {
    if (!plan || !dropResult || !canDrop) return
    setPlan({ ...plan, entries: dropResult })
  }
  const restorePlan = () => {
    if (!plan) return
    const entries = original.map(entry => ({ ...entry }))
    const newest = entries.length - 1
    setPlan({ ...plan, entries })
    setSelected(newest)
    setSelectedIndices(newest >= 0 ? new Set([newest]) : new Set())
    selectionAnchor.current = newest
  }
  const applyMove = (result: NonNullable<typeof moveUp>) => {
    if (!plan) return
    setPlan({ ...plan, entries: result.entries })
    setSelected(result.last)
    setSelectedIndices(new Set(Array.from({ length: result.last - result.first + 1 }, (_, index) => result.first + index)))
    selectionAnchor.current = result.last
  }
  const submit = async () => {
    if (running || messageLoading || message || checkoutBranches === null) return
    if (dialog.action === 'interactive' && !canExecuteRebase) return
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
          <RebaseCommitList
            entries={plan?.entries ?? []}
            selected={selectedIndices}
            disabled={running || messageLoading}
            onSelect={choose}
            onGroup={selectGroup}
            onEditMessage={indices => {
              if (plan) void editMessage(rebaseMessageTarget(plan.entries, new Set(indices)))
            }}
            onAmend={(index, checked) => {
              setSelected(index)
              setSelectedIndices(new Set([index]))
              selectionAnchor.current = index
              setPlan(current => current ? {
                ...current,
                entries: setRebaseEditAction(current.entries, index, checked ? 'edit' : 'pick'),
              } : current)
            }}
          />
        </div>
        {plan && !canExecuteRebase ? (
          <p role="alert" className="px-4 py-1 text-xs text-danger">{t('error.git.outputLimit')}</p>
        ) : null}
        <div className="flex flex-wrap gap-1 border-b border-line px-3 py-2">
          <button className={dialogSecondaryButton} disabled={running || !plan} onClick={restorePlan} data-tip={t('git.rebase.restore')}>{t('git.rebase.restore')}</button>
          <button className={`${dialogSecondaryButton} !text-warning hover:!text-warning`} disabled={!messageTarget || running || messageLoading} onClick={() => void editMessage()} data-tip={t('git.rebase.message')}>{t('git.rebase.message')}</button>
          <button className={dialogSecondaryButton} disabled={!canApplySquash || running} data-tip={t('git.rebase.selectionBoundary')} onClick={squash}>{t('git.rebase.squash')}</button>
          <button className={dialogSecondaryButton} disabled={!canDrop || running} onClick={drop} data-tip={t('git.rebase.drop')}>{t('git.rebase.drop')}</button>
          <button className={dialogSecondaryButton} disabled={!moveUp || running} onClick={() => moveUp && applyMove(moveUp)} aria-label={t('git.rebase.moveUp')} data-tip={t('git.rebase.moveUp')}><Icon name="arrow-up" size={12} /></button>
          <button className={dialogSecondaryButton} disabled={!moveDown || running} onClick={() => moveDown && applyMove(moveDown)} aria-label={t('git.rebase.moveDown')} data-tip={t('git.rebase.moveDown')}><Icon name="arrow-down" size={12} /></button>
        </div><div className="flex min-h-0 flex-1"><div className="flex w-[30%] min-w-[200px] flex-col border-r border-line-soft"><div className="select-text border-b border-line-soft p-3 text-xs"><p className="font-semibold" data-tip={previewTitle}>{previewTitle?.split('\n', 1)[0]}</p><p className="mt-2 break-all font-mono text-muted">{preview?.sha}</p></div><div className="min-h-0 flex-1 overflow-auto py-1">{files.map(item => <button key={item.path} className={`flex h-6 w-full items-center gap-2 px-3 text-left text-xs ${item.path === file ? 'bg-row-selected' : 'hover:bg-hover'}`} data-tip={item.path} onClick={() => setFile(item.path)}><span className="min-w-0 flex-1 truncate">{item.path}</span><span className="text-muted">{item.status}</span></button>)}{moreFiles ? <button className="px-3 py-1 text-xs text-muted hover:text-fg" disabled={filesLoading} onClick={() => void loadMoreFiles()}>{t('git.graph.more')}</button> : null}</div></div><GitPatchPreview patch={patch} skipped={previewSkipped} /></div>
      </> : <div className="space-y-3 p-4 text-sm"><p className="break-words">{dialog.commit.subject}</p><p className="font-mono text-xs text-muted">{dialog.commit.sha}</p>
        {['tag', 'branch', 'checkout-as'].includes(dialog.action) ? <label className="block text-xs text-muted">{t(dialog.action !== 'tag' ? 'git.graph.branchName' : 'git.graph.tagName')}<input autoFocus value={name} onChange={event => setName(event.target.value)} autoComplete="off" autoCorrect="off" autoCapitalize="none" spellCheck={false} className={`${settingsInput} mt-1`} /></label> : null}
        {dialog.action === 'checkout' && checkoutBranches && checkoutBranches.length > 0 ? <Picker label={t('git.graph.branchName')} value={name} onPick={setName} disabled={running} options={checkoutBranches.map(branch => ({ id: branch, label: branch }))} /> : null}
        {dialog.action === 'branch' ? <label className="flex items-center gap-2 text-xs"><Checkbox label={t('git.graph.checkoutBranch')} checked={checkout} onChange={setCheckout} disabled={running} />{t('git.graph.checkoutBranch')}</label> : null}
        {dialog.action === 'cherry-pick' ? <div className="space-y-2"><label className="flex items-center gap-2 text-xs"><Checkbox label={t('git.pick.includeSource')} checked={includeSource} disabled={running || !commitImmediately} onChange={setIncludeSource} />{t('git.pick.includeSource')}</label><label className="flex items-center gap-2 text-xs"><Checkbox label={t('git.pick.commitImmediately')} checked={commitImmediately} disabled={running} onChange={setCommitImmediately} />{t('git.pick.commitImmediately')}</label></div> : null}
        {dialog.action === 'reset' ? <Picker label={t('git.graph.reset')} hideLabel value={mode} onPick={value => setMode(value as typeof mode)} disabled={running} className={`${settingsPicker} w-full`} options={(['soft', 'mixed', 'hard'] as const).map(id => ({ id, label: t(`git.graph.${id}`) }))} /> : null}
        {dialog.commit.parents.length > 1 && ['revert', 'cherry-pick'].includes(dialog.action) ? <label className="block text-xs text-muted">{t('git.graph.mainline')}<Picker label={t('git.graph.mainline')} hideLabel value={String(parent)} onPick={value => setParent(Number(value))} disabled={running} className={`${settingsPicker} mt-1 w-full`} options={dialog.commit.parents.map((sha, index) => ({ id: String(index + 1), label: `${index + 1}: ${sha.slice(0, 8)}` }))} /></label> : null}
      </div>}
      <div className={dialogFooter}><button className={dialogSecondaryButton} disabled={running} onClick={onClose}>{t('common.cancel')}</button><button className={dialogPrimaryButton} disabled={running || checkoutBranches === null || (['tag', 'branch', 'checkout-as'].includes(dialog.action) && !name.trim()) || (dialog.action === 'interactive' && (!canExecuteRebase || messageLoading))} onClick={() => void submit()}>{dialog.action === 'interactive' ? t('git.rebase.execute') : title}</button></div>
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
