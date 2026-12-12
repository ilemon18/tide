import { useEffect, useRef, useState } from 'react'
import { api, errorCode, type GitTag, type GitRemote } from '../lib/ipc'
import { useT } from '../i18n'
import { budget, lightMemory } from '../lib/memoryBudget'
import { branchMutation, useGit } from '../store/git'
import { useUi } from '../store/ui'
import { reportGitError } from '../lib/gitErrors'
import { copyText } from '../lib/clipboard'
import { ContextMenu, type MenuItem } from './ContextMenu'
import { Icon } from './Icon'
import { Picker } from './Picker'
import { Checkbox } from './Checkbox'
import { SettingsChoices, settingsInput, settingsPicker } from './SettingsControls'
import {
  dialogDangerButton,
  dialogFooter,
  dialogFooterStart,
  dialogHeader,
  dialogIconButton,
  dialogPrimaryButton,
  dialogSecondaryButton,
  dialogSurface,
  dialogTitle,
} from './DialogControls'
import { GitCommitPicker } from './GitCommitPicker'
import { GitTagSyncDialog } from './GitTagSyncDialog'
import { jumpToGitCommit } from '../lib/gitGraphState'
import { useSettings } from '../store/settings'
import { useTabs } from '../store/tabs'

export function GitTagsDialog({ root, head, initialTarget, browse = false, onClose, onChanged }: { root: string; head: string; initialTarget?: string; browse?: boolean; onClose: () => void; onChanged: () => void }) {
  const t = useT(), busy = useGit(state => Boolean(state.busy))
  const [tab, setTab] = useState<'add' | 'remove'>(browse ? 'remove' : 'add'), [name, setName] = useState(''), [target, setTarget] = useState(initialTarget ?? head), [push, setPush] = useState(false), [remote, setRemote] = useState(''), [remotes, setRemotes] = useState<GitRemote[]>([]), [picker, setPicker] = useState(false)
  const [tags, setTags] = useState<GitTag[]>([]), [selected, setSelected] = useState<Record<string, GitTag>>({}), [search, setSearch] = useState(''), [more, setMore] = useState(false), [loading, setLoading] = useState(false), [running, setRunning] = useState(false), [reload, setReload] = useState(0), [pushTarget, setPushTarget] = useState<GitTag | null>(null), [menu, setMenu] = useState<{ x: number; y: number; tag: GitTag } | null>(null), [syncOpen, setSyncOpen] = useState(false)
  const offset = useRef(0), request = useRef(''), generation = useRef(0), tagClickTimer = useRef<number | null>(null), locked = busy || running
  const cancelTagClick = () => { if (tagClickTimer.current !== null) { window.clearTimeout(tagClickTimer.current); tagClickTimer.current = null } }
  useEffect(() => cancelTagClick, [])
  useEffect(() => { let alive = true; void api.gitRemotes(root).then(remotes => { if (alive) { setRemotes(remotes); setRemote(remotes.find(item => item.name === 'origin')?.name ?? remotes[0]?.name ?? '') } }).catch(error => { if (alive) reportGitError(error, root) }); return () => { alive = false } }, [root])
  const load = async (next: boolean, version: number) => {
    if (request.current) void api.gitCancelRead(request.current).catch(() => {})
    const id = `tags:${crypto.randomUUID()}`; request.current = id; setLoading(true)
    try { const page = await api.gitTagPage(root, id, next ? offset.current : 0, budget.gitGraphPage(), search, lightMemory()); if (generation.current !== version) return; offset.current = (next ? offset.current : 0) + page.tags.length; setTags(current => (next ? [...current, ...page.tags] : page.tags).slice(-budget.gitGraphPage() * budget.gitGraphPages())); setMore(page.hasMore) }
    catch (error) { if (generation.current === version && errorCode(error) !== 'git.readCancelled') reportGitError(error, root) }
    finally { if (request.current === id) { request.current = ''; setLoading(false) } }
  }
  useEffect(() => { const version = ++generation.current; setTags([]); setSelected({}); setMore(false); const timer = setTimeout(() => { if (tab === 'remove') void load(false, version) }, 150); return () => { generation.current++; clearTimeout(timer); if (request.current) { void api.gitCancelRead(request.current).catch(() => {}); request.current = '' } } }, [root, search, tab, reload])
  useEffect(() => { const key = (event: KeyboardEvent) => { if (event.key === 'Escape' && !locked && !picker && !syncOpen && !useUi.getState().confirmReq && !document.querySelector('[data-context-menu]')) { event.preventDefault(); event.stopImmediatePropagation(); onClose() } }; window.addEventListener('keydown', key, true); return () => window.removeEventListener('keydown', key, true) }, [locked, picker, syncOpen, onClose])
  const changed = () => { setReload(value => value + 1); onChanged() }
  const remove = async (items: GitTag[]) => {
    if (!items.length || locked || !await useUi.getState().confirm({ title: t('git.tags.remove'), message: items.map(item => item.name).join('\n'), danger: true })) return
    setRunning(true); try { if (await branchMutation(root, t('git.tags.remove'), () => api.gitDeleteTags(root, items))) changed() } finally { setRunning(false) }
  }
  const tagAction = async (tag: GitTag, action: 'checkout' | 'push') => {
    if (locked || (action === 'push' && !remote)) return
    if (!await useUi.getState().confirm({ title: t(action === 'checkout' ? 'git.graph.checkout' : 'git.tags.push'), message: `${tag.name}${action === 'push' ? ` → ${remote}` : ''}` })) return
    setRunning(true); try { if (await branchMutation(root, t(action === 'checkout' ? 'git.graph.checkout' : 'git.tags.push'), async () => api.gitTagAction(root, tag, action, action === 'push' ? remote : null, (await api.gitStatus(root)).head), action === 'checkout')) { changed(); setPushTarget(null); if (action === 'checkout') onClose() } } finally { setRunning(false) }
  }
  const locateTag = (tag: GitTag) => {
    const sha = tag.commit || tag.sha
    if (!sha) return
    useSettings.getState().patch({ gitGraphTags: true })
    jumpToGitCommit(root, sha, { showTags: true })
    useTabs.getState().openGitGraph(root)
  }
  const clickTag = (tag: GitTag, detail: number) => {
    if (detail > 1) { cancelTagClick(); return }
    cancelTagClick()
    tagClickTimer.current = window.setTimeout(() => { tagClickTimer.current = null; locateTag(tag) }, 400)
  }
  const doubleClickTag = (tag: GitTag) => { cancelTagClick(); void tagAction(tag, 'checkout') }
  const add = async () => {
    if (locked || !name.trim() || !/^[a-f\d]{7,64}$/i.test(target) || (push && !remote)) return
    setRunning(true); try { const ok = await branchMutation(root, t('git.tags.add'), async () => { const result = await api.gitCreateTag(root, name.trim(), target, push ? remote : null, head); if (result.pushError) reportGitError(result.pushError, root, t('git.tags.createdPushFailed', { name: result.tag.name })) }); if (ok) { changed(); setName(''); setTab('remove') } } finally { setRunning(false) }
  }
  const items: MenuItem[] = menu ? [{ label: t('git.tags.copyName'), onClick: () => void copyText(menu.tag.name, t('git.tags.copyName')) }, { label: t('git.graph.checkout'), disabled: locked || !menu.tag.commit, onClick: () => void tagAction(menu.tag, 'checkout') }, { label: t('git.tags.push'), disabled: locked || !remotes.length, onClick: () => setPushTarget(menu.tag) }, { type: 'separator' }, { label: t('git.tags.remove'), disabled: locked, danger: true, onClick: () => void remove([menu.tag]) }] : []
  return <div className="fixed inset-0 z-[var(--z-dialog)] flex items-center justify-center bg-black/35 p-5" data-shortcut-dialog onMouseDown={() => { if (!locked && !picker && !syncOpen) onClose() }}><div role="dialog" aria-modal="true" aria-label={t('git.tags.title')} inert={picker || syncOpen ? true : undefined} className={`${dialogSurface} flex h-[540px] max-h-[88vh] w-[760px] max-w-full flex-col`} onMouseDown={event => event.stopPropagation()}>
    <div className={dialogHeader}><h2 className={dialogTitle}>{t('git.tags.title')}</h2><button type="button" className={dialogSecondaryButton} disabled={locked} onClick={() => setSyncOpen(true)}>{t('git.tags.sync')}</button><button className={dialogIconButton} disabled={locked} aria-label={t('common.close')} onClick={onClose}><Icon name="close" size={14} /></button></div>
    {!browse ? <div className="flex justify-center border-b border-line p-3"><SettingsChoices label={t('git.tags.title')} value={tab} onChange={setTab} disabled={locked} options={[{ value: 'add', label: t('git.tags.add') }, { value: 'remove', label: t('git.tags.remove') }]} /></div> : null}
    {tab === 'add' ? <div className="min-h-0 flex-1 space-y-4 overflow-auto p-4"><label className="block text-xs text-muted">{t('git.graph.tagName')}<input autoFocus aria-label={t('git.graph.tagName')} className={`${settingsInput} mt-1`} maxLength={1024} value={name} disabled={locked} onChange={event => setName(event.target.value)} /></label><div className="text-xs text-muted"><label htmlFor="git-tag-target">SHA</label><div className="mt-1 flex items-center gap-2"><input id="git-tag-target" aria-label="SHA" className={`${settingsInput} min-w-0 flex-1 font-mono`} value={target} disabled={locked} maxLength={64} onChange={event => setTarget(event.target.value.trim())} /><button aria-label={t('git.tags.pickCommit')} className={dialogSecondaryButton} disabled={locked} onClick={() => setPicker(true)}>{t('git.tags.pickCommit')}</button></div></div><div className="flex items-center gap-3"><label className="flex items-center gap-2 text-xs"><Checkbox label={t('git.tags.push')} checked={push} onChange={setPush} disabled={locked || !remotes.length} />{t('git.tags.push')}</label><Picker label={t('git.settings.remoteName')} hideLabel className={settingsPicker} value={remote} onPick={setRemote} disabled={locked || !push} options={remotes.map(item => ({ id: item.name, label: item.name }))} /></div></div> : <><div className="px-4 py-3"><input className={settingsInput} aria-label={t('git.tags.search')} placeholder={t('git.tags.search')} value={search} onChange={event => setSearch(event.target.value)} /></div><div className="min-h-0 flex-1 overflow-auto">{tags.map(tag => browse ? <button key={tag.name} type="button" aria-label={tag.name} title={tag.name} disabled={locked} className="flex h-7 w-full items-center gap-2 px-4 text-left hover:bg-hover disabled:cursor-default" onContextMenu={event => { event.preventDefault(); setMenu({ x: event.clientX, y: event.clientY, tag }) }} onClick={event => clickTag(tag, event.detail)} onDoubleClick={event => { event.preventDefault(); doubleClickTag(tag) }}><Icon name="git-tag" size={13} className="text-warning" /><span className="min-w-0 flex-1 truncate text-xs">{tag.name}</span><span className="font-mono text-2xs text-muted" title={tag.commit || tag.sha}>{(tag.commit || tag.sha).slice(0, 8)}</span></button> : <div key={tag.name} className="flex h-7 items-center gap-2 px-4 hover:bg-hover" onContextMenu={event => { event.preventDefault(); setMenu({ x: event.clientX, y: event.clientY, tag }) }}><Checkbox label={tag.name} checked={Boolean(selected[tag.name])} disabled={locked} onChange={checked => setSelected(current => { const next = { ...current }; if (checked) next[tag.name] = tag; else delete next[tag.name]; return next })} /><button type="button" disabled={locked} onClick={event => clickTag(tag, event.detail)} onDoubleClick={event => { event.preventDefault(); doubleClickTag(tag) }} className="min-w-0 flex-1 truncate text-left text-xs disabled:cursor-default" title={tag.name}>{tag.name}</button><span className="font-mono text-2xs text-muted" title={tag.commit || tag.sha}>{(tag.commit || tag.sha).slice(0, 8)}</span></div>)}{loading ? <p className="p-4 text-xs text-muted">{t('diff.loading')}</p> : !tags.length ? <p className="p-4 text-xs text-muted">{t('git.tags.empty')}</p> : null}{more ? <button className="px-4 py-2 text-xs text-accent" disabled={loading} onClick={() => void load(true, generation.current)}>{t('common.loadMore')}</button> : null}</div></>}
    {pushTarget ? <div className={dialogFooterStart}><span className="min-w-0 flex-1 truncate text-xs">{pushTarget.name}</span><Picker label={t('git.settings.remoteName')} hideLabel className={settingsPicker} value={remote} onPick={setRemote} disabled={locked} options={remotes.map(item => ({ id: item.name, label: item.name }))} /><button className={dialogSecondaryButton} disabled={locked} onClick={() => setPushTarget(null)}>{t('common.cancel')}</button><button className={dialogPrimaryButton} disabled={locked || !remote} onClick={() => void tagAction(pushTarget, 'push')}>{t('git.tags.push')}</button></div> : null}
    <div className={dialogFooter}><button className={dialogSecondaryButton} disabled={locked} onClick={onClose}>{t('common.close')}</button>{!browse ? <button className={tab === 'remove' ? dialogDangerButton : dialogPrimaryButton} disabled={locked || (tab === 'add' ? !name.trim() || !/^[a-f\d]{7,64}$/i.test(target) || (push && !remote) : !Object.keys(selected).length)} onClick={() => void (tab === 'add' ? add() : remove(Object.values(selected)))}>{t(tab === 'add' ? 'git.tags.add' : 'git.tags.remove')}</button> : null}</div>
  </div>{picker ? <GitCommitPicker root={root} onClose={() => setPicker(false)} onPick={commit => { setTarget(commit.sha); setPicker(false) }} /> : null}{menu ? <ContextMenu {...menu} items={items} onClose={() => setMenu(null)} /> : null}{syncOpen ? <GitTagSyncDialog root={root} onClose={() => setSyncOpen(false)} onChanged={() => changed()} /> : null}</div>
}
