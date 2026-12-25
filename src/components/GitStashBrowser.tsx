import { useEffect, useId, useRef, useState } from 'react'
import { api, errorCode, type GitFile, type GitStashEntry } from '../lib/ipc'
import { budget } from '../lib/memoryBudget'
import { branchMutation, useGit } from '../store/git'
import { useUi } from '../store/ui'
import { useT } from '../i18n'
import { reportGitError } from '../lib/gitErrors'
import { relativeTime } from '../lib/format'
import { ContextMenu, type MenuItem } from './ContextMenu'
import { GitGraphFiles } from './GitGraphFiles'
import { usePreviewExpansion } from './GitPreviewExpansion'
import { GitPatchPreview } from './GitPatchPreview'
import { Button } from './Button'
import { DialogBody, DialogFooter, DialogHeader } from './DialogParts'
import { ModalOverlay } from './overlay/Overlay'

type Source = { sha: string; parent: string | null }
type StashFile = { file: GitFile; source: Source }
export function GitStashBrowser({ root, onClose }: { root: string; onClose: () => void }) {
  const t = useT(), busy = useGit(state => Boolean(state.busy))
  const titleId = useId()
  const [entries, setEntries] = useState<GitStashEntry[]>([]), [selected, setSelected] = useState(''), [more, setMore] = useState(false), [loading, setLoading] = useState(false), [running, setRunning] = useState(false), [reload, setReload] = useState(0), [files, setFiles] = useState<StashFile[]>([]), [file, setFile] = useState(''), [patch, setPatch] = useState(''), [skipped, setSkipped] = useState(false), [moreFiles, setMoreFiles] = useState(false), [filesLoading, setFilesLoading] = useState(false), [menu, setMenu] = useState<{ x: number; y: number; entry: GitStashEntry } | null>(null)
  const stashOffset = useRef(0), stashVersion = useRef(0), fileVersion = useRef(0), sources = useRef<Source[]>([]), cursor = useRef({ stage: 0, offset: 0 }), reads = useRef(new Set<string>()), locked = busy || running
  const read = async <T,>(call: (id: string) => Promise<T>) => { const id = `stash-preview:${crypto.randomUUID()}`; reads.current.add(id); try { return await call(id) } finally { reads.current.delete(id) } }
  const cancel = () => { for (const id of reads.current) void api.gitCancelRead(id).catch(() => {}); reads.current.clear() }
  const loadStashes = async (next: boolean, version: number) => {
    setLoading(true); try { const page = await api.gitStashList(root, next ? stashOffset.current : 0); if (stashVersion.current !== version) return; stashOffset.current = (next ? stashOffset.current : 0) + page.entries.length; setEntries(current => (next ? [...current, ...page.entries] : page.entries).slice(-budget.gitGraphPage() * budget.gitGraphPages())); setMore(page.hasMore); if (!next) setSelected(page.entries[0]?.sha ?? '') }
    catch (error) { if (stashVersion.current === version) reportGitError(error, root) } finally { if (stashVersion.current === version) setLoading(false) }
  }
  useEffect(() => { const version = ++stashVersion.current; void loadStashes(false, version); return () => { stashVersion.current++ } }, [root, reload])
  const loadFiles = async (version: number) => {
    setFilesLoading(true)
    try {
      const at = cursor.current, source = sources.current[at.stage]; if (!source) return
      const page = await read(id => api.gitGraphFiles(root, id, source.sha, source.parent, at.offset, budget.gitGraphPage())); if (version !== fileVersion.current) return
      cursor.current = page.hasMore ? { stage: at.stage, offset: at.offset + page.files.length } : { stage: at.stage + 1, offset: 0 }
      const next = page.files.map(file => ({ file, source })); setFiles(current => [...current, ...next].slice(-budget.gitGraphPage() * budget.gitGraphPages())); setFile(current => current || next[0]?.file.path || ''); setMoreFiles(page.hasMore || cursor.current.stage < sources.current.length)
      if (!page.files.length && !page.hasMore && cursor.current.stage < sources.current.length) await loadFiles(version)
    } catch (error) { if (version === fileVersion.current && errorCode(error) !== 'git.readCancelled') reportGitError(error, root) }
    finally { if (version === fileVersion.current) setFilesLoading(false) }
  }
  useEffect(() => {
    const version = ++fileVersion.current; cancel(); setFiles([]); setFile(''); setPatch(''); setSkipped(false); setMoreFiles(false); cursor.current = { stage: 0, offset: 0 }; sources.current = []
    if (selected) void read(id => api.gitGraphDetail(root, id, selected)).then(detail => { if (version !== fileVersion.current) return; sources.current = [{ sha: selected, parent: detail.parents[0] ?? null }, ...(detail.parents[2] ? [{ sha: detail.parents[2], parent: null }] : [])]; void loadFiles(version) }).catch(error => { if (version === fileVersion.current && errorCode(error) !== 'git.readCancelled') reportGitError(error, root) })
    return () => { fileVersion.current++; cancel() }
  }, [root, selected, reload])
  const chosen = files.find(item => item.file.path === file)
  const expansion = usePreviewExpansion(JSON.stringify([root, chosen?.source.sha, chosen?.source.parent, chosen?.file.path]))
  useEffect(() => { let alive = true; setPatch(''); setSkipped(false); if (!chosen) return; const id = `stash-diff:${crypto.randomUUID()}`; reads.current.add(id); void api.gitGraphDiff(root, id, chosen.source.sha, chosen.source.parent, chosen.file.path, ...expansion.args).then(diff => { if (alive) { setPatch(diff.patch); setSkipped(diff.truncated) } }).catch(error => { if (alive && errorCode(error) !== 'git.readCancelled') reportGitError(error, root) }).finally(() => reads.current.delete(id)); return () => { alive = false; reads.current.delete(id); void api.gitCancelRead(id).catch(() => {}) } }, [root, chosen?.source.sha, chosen?.source.parent, chosen?.file.path, expansion.expanded])
  const action = async (entry: GitStashEntry, kind: 'apply' | 'delete' | 'pop') => {
    if (locked) return
    if (kind === 'delete' && !await useUi.getState().confirm({ title: t('git.stash.delete'), message: `${entry.selector}\n${entry.message}`, danger: true })) return
    setRunning(true); try { if (kind === 'pop') { if (await useGit.getState().popStash(root, entry.sha)) { onClose(); return } } else await branchMutation(root, t(kind === 'apply' ? 'git.stash.apply' : 'git.stash.delete'), () => api.gitStashAction(root, entry.sha, kind), kind === 'apply'); setReload(value => value + 1) } finally { setRunning(false) }
  }
  const clearAll = async () => {
    if (locked || !entries.length) return
    if (!await useUi.getState().confirm({ title: t('git.clearStash'), message: t('git.clearStashConfirm'), danger: true })) return
    setRunning(true)
    try {
      if (await useGit.getState().clearStash(root)) {
        stashOffset.current = 0
        setEntries([]); setSelected(''); setMore(false)
        setFiles([]); setFile(''); setPatch(''); setSkipped(false); setMoreFiles(false)
        setReload(value => value + 1)
      }
    } finally { setRunning(false) }
  }
  const entry = entries.find(entry => entry.sha === selected)
  const items: MenuItem[] = menu ? [{ label: t('git.stash.apply'), disabled: locked, onClick: () => void action(menu.entry, 'apply') }, { label: t('git.stash.delete'), disabled: locked, danger: true, onClick: () => void action(menu.entry, 'delete') }] : []
  return (
    <ModalOverlay size="workspace" height="workspace" labelledBy={titleId} canDismiss={!locked} dismissOnBackdrop={!locked} onClose={onClose}>
      <DialogHeader title={t('git.popStash')} titleId={titleId} onClose={onClose} closeLabel={t('common.close')} closeDisabled={locked} />
      <DialogBody padded={false} className="flex min-h-0">
    <div className="flex min-h-0 flex-1"><div className="flex w-[300px] shrink-0 flex-col border-r border-line"><div className="max-h-[45%] min-h-[100px] overflow-auto border-b border-line py-1">{entries.map(entry => <button key={entry.sha} role="radio" aria-checked={entry.sha === selected} className={`flex w-full flex-col gap-1 px-3 py-2 text-left ${entry.sha === selected ? 'bg-row-selected' : 'hover:bg-hover'}`} disabled={locked} title={entry.message} onClick={() => setSelected(entry.sha)} onContextMenu={event => { event.preventDefault(); setMenu({ x: event.clientX, y: event.clientY, entry }) }}><span className="text-2xs text-muted">{entry.selector} · {relativeTime(entry.time)}</span><span className="w-full truncate text-xs">{entry.message}</span></button>)}{!entries.length ? <p className="p-3 text-xs text-muted">{t(loading ? 'diff.loading' : 'git.noStashes')}</p> : null}{more ? <button className="px-3 py-2 text-xs text-accent" disabled={loading} onClick={() => void loadStashes(true, stashVersion.current)}>{t('common.loadMore')}</button> : null}</div><GitGraphFiles root={root} files={files.map(item => item.file)} tree={false} selected={file} onSelect={setFile} />{moreFiles ? <button className="p-2 text-xs text-accent" disabled={filesLoading} onClick={() => void loadFiles(fileVersion.current)}>{t('common.loadMore')}</button> : null}</div><GitPatchPreview patch={patch} expansion={expansion} skipped={skipped} /></div>
      </DialogBody>
      <DialogFooter leading={<Button variant="dangerQuiet" size="sm" disabled={locked || entries.length === 0} onClick={() => void clearAll()}>{t('git.clearStash')}</Button>}>
        <Button variant="secondary" disabled={locked} onClick={onClose}>{t('common.close')}</Button>
        <Button variant="primary" disabled={locked || !entry} onClick={() => { if (entry) void action(entry, 'pop') }}>{t('git.popStash')}</Button>
      </DialogFooter>
      {menu ? <ContextMenu {...menu} items={items} onClose={() => setMenu(null)} /> : null}
    </ModalOverlay>
  )
}
