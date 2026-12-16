import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { api, errorCode, type GitRepositoryRef, type GitRepositoryRefs } from '../lib/ipc'
import { useT } from '../i18n'
import { branchMutation, useGit } from '../store/git'
import { useTabs } from '../store/tabs'
import { useUi } from '../store/ui'
import { reportGitError } from '../lib/gitErrors'
import { copyText } from '../lib/clipboard'
import { ContextMenu } from './ContextMenu'
import { GitTrackingBadges } from './GitTrackingBadges'
import { jumpToGitCommit } from '../lib/gitGraphState'
import { Checkbox } from './Checkbox'
import { Picker } from './Picker'
import { Icon } from './Icon'
import { SettingsChoices, settingsInput } from './SettingsControls'
import {
  dialogDangerButton,
  dialogFooter,
  dialogHeader,
  dialogIconButton,
  dialogPrimaryButton,
  dialogSecondaryButton,
  dialogSurface,
  dialogTitle,
} from './DialogControls'

type Draft = { selected: boolean; remote: string; track: boolean }
const id = (ref: GitRepositoryRef) => `${ref.kind}:${ref.name}`
/** Push drafts follow the chosen remote; only rows the user edited keep their destinations. */
const buildDrafts = (snapshot: GitRepositoryRefs, remote: string) => {
  const next: Record<string, Draft> = {}
  for (const ref of snapshot.refs.filter(ref => ref.kind === 'local')) {
    const upstream = ref.upstream.startsWith(`${remote}/`) ? ref.upstream.slice(remote.length + 1) : ''
    next[ref.name] = { selected: ref.name === snapshot.current, remote: upstream || ref.name, track: Boolean(upstream) }
  }
  return next
}
const resolveRemote = (snapshot: GitRepositoryRefs, current: string) => snapshot.remotes.some(item => item.name === current) ? current : snapshot.remotes.find(item => item.name === 'origin')?.name ?? snapshot.remotes[0]?.name ?? ''
export function GitRepositoryDialog({ root, mode, onClose, onChanged }: { root: string; mode: 'push' | 'branches'; onClose: () => void; onChanged: () => void }) {
  const t = useT(), busy = useGit(state => Boolean(state.busy))
  const [snapshot, setSnapshot] = useState<GitRepositoryRefs | null>(null), [remote, setRemote] = useState(''), [loading, setLoading] = useState(true), [running, setRunning] = useState(false)
  const [tab, setTab] = useState<'create' | 'delete'>('create'), [name, setName] = useState(''), [checkout, setCheckout] = useState(true)
  const [drafts, setDrafts] = useState<Record<string, Draft>>({}), [selected, setSelected] = useState<Set<string>>(new Set()), [tags, setTags] = useState(false), [force, setForce] = useState(false)
  const [search, setSearch] = useState(''), [viewport, setViewport] = useState({ top: 0, height: 240 })
  const [menu, setMenu] = useState<{ x: number; y: number; branch: GitRepositoryRef } | null>(null)
  const [activeBranch, setActiveBranch] = useState('')
  const request = useRef(''), list = useRef<HTMLDivElement>(null), remoteRef = useRef(''), touched = useRef(new Set<string>())
  const locateClickTimer = useRef<ReturnType<typeof setTimeout> | null>(null)
  const title = t(mode === 'push' ? 'git.push' : 'git.graph.branchLabel'), locked = running || busy
  const load = useCallback(async () => {
    if (request.current) void api.gitCancelRead(request.current).catch(() => {})
    const token = `repo-refs:${crypto.randomUUID()}`; request.current = token; setLoading(true)
    try {
      const value = await api.gitRepositoryRefs(root, token)
      if (request.current === token) {
        // Seed drafts in the same commit as the snapshot: a passive effect would wipe clicks made before it ran.
        const nextRemote = resolveRemote(value, remoteRef.current)
        remoteRef.current = nextRemote
        touched.current.clear()
        setSnapshot(value); setRemote(nextRemote); setDrafts(buildDrafts(value, nextRemote))
        setSelected(current => new Set([...current].filter(key => value.refs.some(ref => id(ref) === key))))
      }
    }
    catch (error) { if (request.current === token && errorCode(error) !== 'git.readCancelled') reportGitError(error, root, title) }
    finally { if (request.current === token) { request.current = ''; setLoading(false) } }
  }, [root, title])
  useEffect(() => { void load(); return () => { if (request.current) { void api.gitCancelRead(request.current).catch(() => {}); request.current = '' } } }, [load])
  useEffect(() => { const node = list.current; if (!node) return; const observer = new ResizeObserver(() => setViewport(current => ({ ...current, height: node.clientHeight }))); observer.observe(node); return () => observer.disconnect() }, [mode, tab, loading])
  useEffect(() => { if (list.current) list.current.scrollTop = 0; setViewport(current => ({ ...current, top: 0 })) }, [search, tab])
  useEffect(() => { const key = (event: KeyboardEvent) => { if (event.key === 'Escape' && !locked && !useUi.getState().confirmReq && !document.querySelector('[data-context-menu]')) { event.preventDefault(); event.stopImmediatePropagation(); onClose() } }; window.addEventListener('keydown', key, true); return () => window.removeEventListener('keydown', key, true) }, [locked, onClose])
  useEffect(() => () => { if (locateClickTimer.current) clearTimeout(locateClickTimer.current) }, [])
  const refs = useMemo(() => (snapshot?.refs ?? []).filter(ref => (mode !== 'push' || ref.kind === 'local') && ref.name.toLowerCase().includes(search.toLowerCase())), [snapshot, mode, search])
  useEffect(() => {
    setActiveBranch(current => {
      if (refs.some(ref => id(ref) === current)) return current
      const preferred = refs.find(ref => ref.kind === 'local' && ref.name === snapshot?.current) ?? refs[0]
      return preferred ? id(preferred) : ''
    })
  }, [refs, snapshot?.current])
  const highlightBranch = (index: number) => {
    const ref = refs[index]
    if (!ref || mode !== 'branches' || tab !== 'delete') return
    setActiveBranch(id(ref))
    const node = list.current
    if (!node) return
    const top = index * 28
    if (top < node.scrollTop) node.scrollTop = top
    else if (top + 28 > node.scrollTop + node.clientHeight)
      node.scrollTop = Math.max(0, top + 28 - node.clientHeight)
    setViewport(current => ({ ...current, top: node.scrollTop }))
  }
  const onSearchKeyDown = (event: React.KeyboardEvent<HTMLInputElement>) => {
    if (mode !== 'branches' || tab !== 'delete' || !refs.length) return
    const current = refs.findIndex(ref => id(ref) === activeBranch)
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault()
      highlightBranch(Math.max(0, Math.min(refs.length - 1, current + (event.key === 'ArrowDown' ? 1 : -1))))
    } else if (event.key === 'Home' || event.key === 'End') {
      event.preventDefault()
      highlightBranch(event.key === 'Home' ? 0 : refs.length - 1)
    } else if (event.key === 'Enter') {
      event.preventDefault()
      const ref = refs[current]
      if (ref) void switchBranch(ref)
    } else if (event.key === 'ArrowRight') {
      event.preventDefault()
      const ref = refs[current]
      if (ref) void locateBranch(ref)
    }
  }
  const eligible = (ref: GitRepositoryRef) => !(ref.kind === 'local' && ref.name === snapshot?.current)
  const locateBranch = (ref: GitRepositoryRef) => {
    if (locked || mode !== 'branches' || tab !== 'delete') return false
    if (!ref.sha) return false
    jumpToGitCommit(root, ref.sha, { ref: { name: ref.name, kind: ref.kind } })
    useTabs.getState().openGitGraph(root)
    return true
  }
  const switchBranch = async (ref: GitRepositoryRef) => {
    if (locateClickTimer.current) clearTimeout(locateClickTimer.current)
    locateClickTimer.current = null
    if (locked || mode !== 'branches' || tab !== 'delete') return
    if (ref.kind === 'local' && ref.name === snapshot?.current) {
      if (locateBranch(ref)) onClose()
      return
    }
    if (
      ref.kind === 'remote' &&
      !(await useUi.getState().confirm({ title: t('git.checkoutBranch'), message: ref.name }))
    )
      return
    setRunning(true)
    const ok = await branchMutation(root, 'checkout', () => api.gitCheckout(root, ref.name, ref.kind), true)
    setRunning(false)
    if (ok) {
      onChanged()
      onClose()
    }
  }
  const all = refs.length > 0 && refs.every(ref => mode === 'push' ? drafts[ref.name]?.selected : !eligible(ref) || selected.has(id(ref)))
  const update = (ref: GitRepositoryRef, change: Partial<Draft>) => {
    if ('remote' in change || 'track' in change) touched.current.add(ref.name)
    setDrafts(current => ({ ...current, [ref.name]: { ...current[ref.name], ...change } }))
  }
  const changeRemote = (next: string) => {
    if (!snapshot || !next || next === remote) return
    const defaults = buildDrafts(snapshot, next)
    remoteRef.current = next
    setRemote(next)
    setDrafts(current => {
      const merged: Record<string, Draft> = {}
      for (const [name, draft] of Object.entries(defaults)) {
        const previous = current[name]
        if (!previous) { merged[name] = draft; continue }
        const edited = touched.current.has(name)
        merged[name] = { selected: previous.selected, remote: edited ? previous.remote : draft.remote, track: edited ? previous.track : draft.track }
      }
      return merged
    })
  }
  const selection = snapshot?.refs.filter(ref => mode === 'push' ? drafts[ref.name]?.selected : selected.has(id(ref))) ?? []
  const submit = async () => {
    if (!snapshot || locked || loading) return
    if (mode === 'push') {
      if (force && !await useUi.getState().confirm({ title: t('git.forcePush'), message: t('git.repo.forcePushConfirm'), danger: true })) return
      setRunning(true)
      const ok = await branchMutation(root, 'push', async () => {
        const result = await api.gitPushSelection(root, { remote, expectedUrl: snapshot.remotes.find(item => item.name === remote)?.url ?? '', branches: selection.map(ref => ({ local: ref.name, remote: drafts[ref.name].remote.trim(), sha: ref.sha, remoteSha: snapshot.refs.find(other => other.kind === 'remote' && other.name === `${remote}/${drafts[ref.name].remote.trim()}`)?.sha ?? null, track: drafts[ref.name].track })), tags, force, tagSnapshot: snapshot.tagSnapshot })
        if (result.trackingError) reportGitError(result.trackingError, root, t('git.repo.trackingFailed'))
        else if (result.output.trim()) useUi.getState().toast(result.output, 'success')
      })
      setRunning(false); onChanged(); if (ok) onClose()
    } else if (tab === 'create') {
      setRunning(true)
      const ok = await branchMutation(root, 'branch', () => api.gitHistoryAction(root, { action: 'branch', sha: snapshot.head, expectedHead: snapshot.head, name: name.trim(), checkout }), checkout)
      setRunning(false); onChanged(); if (ok) onClose()
    } else {
      if (!await useUi.getState().confirm({ title: t('git.repo.deleteBranches'), message: t('git.repo.deleteConfirm', { count: selection.length, names: selection.slice(0, 20).map(ref => ref.name).join('\n') }), danger: true })) return
      setRunning(true)
      let failure = false
      const ok = await branchMutation(root, 'delete-branches', async () => {
        const result = await api.gitDeleteSelection(root, selection, force)
        setSelected(current => new Set([...current].filter(key => !result.completed.includes(key))))
        if (result.error) { failure = true; reportGitError(result.error, root, title) }
      })
      setRunning(false); onChanged(); if (ok && !failure) onClose(); else void load()
    }
  }
  const start = Math.max(0, Math.floor(viewport.top / 28) - 6), end = Math.min(refs.length, Math.ceil((viewport.top + viewport.height) / 28) + 6)
  const url = snapshot?.remotes.find(item => item.name === remote)?.url.replace(/(https?:\/\/)[^/]*@/, '$1') ?? ''
  return <div className="fixed inset-0 z-[var(--z-popover)] flex items-center justify-center bg-black/35 p-5" data-shortcut-dialog>
    <div role="dialog" aria-modal="true" aria-label={title} className={`${dialogSurface} flex h-[580px] max-h-[88vh] w-[760px] max-w-full flex-col`}>
      <div className={dialogHeader}><h2 className={dialogTitle}>{title}</h2><button className={dialogIconButton} disabled={locked} onClick={onClose} aria-label={t('common.close')}><Icon name="close" size={14} /></button></div>
      {mode === 'branches' ? <div className="flex justify-center border-b border-line px-4 py-2"><SettingsChoices value={tab} options={[{ value: 'create', label: t('git.repo.newBranch') }, { value: 'delete', label: t('git.repo.deleteBranches') }]} onChange={value => { setTab(value); setForce(false) }} label={t('git.graph.branchLabel')} disabled={locked} /></div> : null}
      {loading ? <div role="status" className="flex flex-1 items-center justify-center gap-2 p-4 text-xs text-muted"><Icon name="spinner" size={14} className="animate-spin" />{t('diff.loading')}</div> : mode === 'branches' && tab === 'create' ? <div className="flex-1 space-y-4 overflow-auto p-4 text-sm">
        <label className="block text-xs text-muted">{t('git.repo.currentBranch')}<p className="mt-1 rounded border border-line bg-bg px-2 py-2 text-fg">{snapshot?.current || snapshot?.head.slice(0, 8)}</p></label>
        <label className="block text-xs text-muted">{t('git.graph.branchName')}<input autoFocus value={name} disabled={locked} onChange={event => setName(event.target.value)} autoComplete="off" autoCorrect="off" autoCapitalize="none" spellCheck={false} className={`${settingsInput} mt-1`} /></label>
        <label className="flex items-center gap-2"><Checkbox label={t('git.checkoutNewBranch')} checked={checkout} disabled={locked} onChange={setCheckout} />{t('git.checkoutNewBranch')}</label>
      </div> : <div className="flex min-h-0 flex-1 flex-col gap-3 p-4">
        {mode === 'push' ? <div className="flex shrink-0 items-center gap-2"><Picker label={t('git.repo.pushTo')} value={remote} onPick={changeRemote} disabled={locked} options={(snapshot?.remotes ?? []).map(item => ({ id: item.name, label: item.name }))} /><span className="min-w-0 flex-1 truncate text-xs text-muted" title={url}>{url}</span></div> : null}
        {mode === 'push' && !snapshot?.remotes.length ? <p className="text-xs text-muted">{t('error.git.noRemote')}</p> : null}
        <input className={settingsInput} value={search} aria-label={t('branch.searchPlaceholder')} placeholder={t('branch.searchPlaceholder')} disabled={locked} onChange={event => setSearch(event.target.value)} onKeyDown={onSearchKeyDown} autoComplete="off" autoCorrect="off" autoCapitalize="none" spellCheck={false} />
        <div className="relative flex min-h-0 flex-1 flex-col overflow-hidden rounded border border-line" aria-busy={mode === 'push' && running}>
          <div className={`grid h-8 shrink-0 items-center gap-2 border-b border-line bg-panel-alt px-2 text-xs font-semibold text-muted ${mode === 'push' ? 'grid-cols-[22px_minmax(0,1fr)_minmax(0,1fr)_48px]' : 'grid-cols-[22px_minmax(0,1fr)_80px]'}`}><Checkbox label={t('git.repo.selectAll')} checked={all} disabled={locked || !refs.length} onChange={checked => mode === 'push' ? setDrafts(current => { const next = { ...current }; for (const ref of refs) next[ref.name] = { ...next[ref.name], selected: checked }; return next }) : setSelected(current => { const next = new Set(current); for (const ref of refs.filter(eligible)) { if (checked) next.add(id(ref)); else next.delete(id(ref)) }; return next })} /><span>{t(mode === 'push' ? 'git.repo.localBranch' : 'git.graph.branchName')}</span><span>{t(mode === 'push' ? 'git.repo.remoteBranch' : 'git.repo.type')}</span>{mode === 'push' ? <span>{t('git.repo.track')}</span> : null}</div>
          <div ref={list} className="min-h-0 flex-1 overflow-auto" onScroll={event => { const top = event.currentTarget.scrollTop; setViewport(current => ({ ...current, top })) }}><div className="relative" style={{ height: refs.length * 28 }}><div className="absolute inset-x-0" style={{ top: start * 28 }}>{refs.slice(start, end).map(ref => <div
            key={id(ref)}
            data-branch-ref={id(ref)}
            data-active={mode === 'branches' && tab === 'delete' && id(ref) === activeBranch}
            role={mode === 'branches' && tab === 'delete' ? 'group' : undefined}
            aria-label={mode === 'branches' && tab === 'delete' ? `${t('git.graph.viewCommit')}: ${ref.name}` : undefined}
            tabIndex={mode === 'branches' && tab === 'delete' ? 0 : undefined}
            onFocus={() => { if (mode === 'branches' && tab === 'delete') setActiveBranch(id(ref)) }}
            onClick={event => {
              if (mode === 'branches' && tab === 'delete' && !(event.target as Element).closest('button,input')) {
                setActiveBranch(id(ref))
                if (locateClickTimer.current) clearTimeout(locateClickTimer.current)
                locateClickTimer.current = setTimeout(() => {
                  locateClickTimer.current = null
                  void locateBranch(ref)
                }, 220)
              }
            }}
            onDoubleClick={event => {
              if (mode === 'branches' && tab === 'delete' && !(event.target as Element).closest('button,input')) {
                if (locateClickTimer.current) clearTimeout(locateClickTimer.current)
                locateClickTimer.current = null
                void switchBranch(ref)
              }
            }}
            onKeyDown={event => {
              if (mode !== 'branches' || tab !== 'delete' || event.target !== event.currentTarget) return
              if (event.key === 'Enter') {
                event.preventDefault()
                void switchBranch(ref)
              } else if (event.key === 'ArrowRight') {
                event.preventDefault()
                void locateBranch(ref)
              } else if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
                event.preventDefault()
                const current = refs.findIndex(item => id(item) === id(ref))
                const nextIndex = Math.max(0, Math.min(refs.length - 1, current + (event.key === 'ArrowDown' ? 1 : -1)))
                const next = refs[nextIndex]
                if (!next) return
                highlightBranch(nextIndex)
                window.requestAnimationFrame(() => {
                  const row = Array.from(list.current?.querySelectorAll<HTMLElement>('[data-branch-ref]') ?? [])
                    .find(item => item.dataset.branchRef === id(next))
                  row?.focus()
                })
              }
            }}
            onContextMenu={event => {
              event.preventDefault()
              if (locateClickTimer.current) clearTimeout(locateClickTimer.current)
              locateClickTimer.current = null
              setMenu({ x: event.clientX, y: event.clientY, branch: ref })
            }}
            className={`grid h-7 items-center gap-2 px-2 text-xs hover:bg-hover ${mode === 'branches' && tab === 'delete' && id(ref) === activeBranch ? 'bg-active' : ''} ${mode === 'push' ? 'grid-cols-[22px_minmax(0,1fr)_minmax(0,1fr)_48px]' : 'grid-cols-[22px_minmax(0,1fr)_80px]'}`}
          >
            <Checkbox label={ref.name} checked={mode === 'push' ? drafts[ref.name]?.selected ?? false : selected.has(id(ref))} disabled={locked || mode === 'branches' && !eligible(ref)} onChange={checked => mode === 'push' ? update(ref, { selected: checked }) : setSelected(current => { const next = new Set(current); if (checked) next.add(id(ref)); else next.delete(id(ref)); return next })} />
            <span className="flex min-w-0 items-center gap-1"><span className="min-w-0 truncate" title={ref.name}>{ref.name}</span>{mode === 'branches' ? <GitTrackingBadges ahead={ref.ahead} behind={ref.behind} /> : null}</span>{mode === 'push' ? <><input className={settingsInput.replace('h-8', 'h-6').replace('text-sm', 'text-xs')} value={drafts[ref.name]?.remote ?? ref.name} aria-label={t('git.repo.destination', { branch: ref.name })} disabled={locked} onChange={event => update(ref, { remote: event.target.value })} /><Checkbox label={t('git.repo.trackBranch', { branch: ref.name })} checked={drafts[ref.name]?.track ?? false} disabled={locked} onChange={checked => update(ref, { track: checked })} /></> : <span className="text-muted">{t(ref.kind === 'local' ? 'branch.local' : 'branch.remote')}</span>}
          </div>)}</div></div></div>
          {mode === 'push' && running ? <div role="status" className="absolute inset-0 z-10 flex flex-col items-center justify-center gap-2 bg-panel/80 text-xs font-medium text-accent backdrop-blur-[1px]"><Icon name="spinner" size={18} className="animate-spin" />{t('git.pushing')}</div> : null}
        </div>
        {mode === 'push' ? <label className="flex items-center gap-2 text-xs"><Checkbox checked={tags} disabled={locked} label={t('git.repo.pushTags')} onChange={setTags} />{t('git.repo.pushTags')}</label> : null}
        <label className="flex items-center gap-2 text-xs"><Checkbox checked={force} disabled={locked} label={t(mode === 'push' ? 'git.forcePush' : 'git.repo.forceDelete')} onChange={setForce} />{t(mode === 'push' ? 'git.forcePush' : 'git.repo.forceDelete')}</label>
      </div>}
      <div className={dialogFooter}><button className={dialogSecondaryButton} disabled={locked} onClick={onClose}>{t('common.cancel')}</button><button className={(mode === 'push' && force) || (tab === 'delete' && mode === 'branches') ? dialogDangerButton : dialogPrimaryButton} disabled={locked || loading || !snapshot || (mode === 'push' ? !remote || !selection.length && !tags || selection.some(ref => !drafts[ref.name]?.remote.trim()) : tab === 'create' ? !name.trim() || !snapshot.head : !selection.length)} aria-busy={running} onClick={() => void submit()}>{running ? <Icon name="spinner" size={13} className="animate-spin" /> : null}{t(mode === 'push' && running ? 'git.pushing' : mode === 'push' ? 'git.push' : tab === 'create' ? 'git.repo.newBranch' : 'git.repo.deleteBranches')}</button></div>
    </div>
    {menu ? <ContextMenu {...menu} items={[{ label: t('git.copyBranchName'), onClick: () => void copyText(menu.branch.name, t('git.copyBranchName')) }]} onClose={() => setMenu(null)} /> : null}
  </div>
}
