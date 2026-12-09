import { useEffect, useState } from 'react'
import { api, errorCode, type GitGraphCommit, type GitGraphPage } from '../lib/ipc'
import { budget, lightMemory } from '../lib/memoryBudget'
import { useT } from '../i18n'
import { reportGitError } from '../lib/gitErrors'
import { Icon } from './Icon'
import { settingsInput } from './SettingsControls'
import { dialogFooter, dialogIconButton, dialogSecondaryButton } from './DialogControls'

export function GitCommitPicker({ root, onPick, onClose }: { root: string; onPick: (commit: GitGraphCommit) => void; onClose: () => void }) {
  const t = useT(), [search, setSearch] = useState(''), [offset, setOffset] = useState(0), [page, setPage] = useState<GitGraphPage | null>(null), [loading, setLoading] = useState(false)
  useEffect(() => {
    let alive = true; const id = `commit-picker:${crypto.randomUUID()}`
    setLoading(true)
    const timer = setTimeout(() => void api.gitGraphPage(root, id, { scope: 'all', remote: true, ascending: false, search, offset, limit: budget.gitGraphPage(), snapshot: null, light: lightMemory() }).then(page => { if (alive) setPage(page) }).catch(error => { if (alive && errorCode(error) !== 'git.readCancelled') reportGitError(error, root, t('git.tags.pickCommit')) }).finally(() => { if (alive) setLoading(false) }), 150)
    return () => { alive = false; clearTimeout(timer); void api.gitCancelRead(id).catch(() => {}) }
  }, [root, search, offset])
  useEffect(() => { const key = (event: KeyboardEvent) => { if (event.key === 'Escape') { event.preventDefault(); event.stopImmediatePropagation(); onClose() } }; window.addEventListener('keydown', key, true); return () => window.removeEventListener('keydown', key, true) }, [onClose])
  return <div className="fixed inset-0 z-[var(--z-picker)] flex items-center justify-center bg-black/35 p-5" onMouseDown={onClose} data-shortcut-dialog><div role="dialog" aria-modal="true" aria-label={t('git.tags.pickCommit')} className="flex h-[440px] max-h-[85vh] w-[660px] max-w-full flex-col overflow-hidden rounded-popup border border-line bg-panel shadow-popup" onMouseDown={event => event.stopPropagation()}>
    <div className="flex items-center gap-2 border-b border-line p-3"><input autoFocus className={settingsInput} aria-label={t('git.graph.search')} placeholder={t('git.graph.search')} value={search} onChange={event => { setOffset(0); setSearch(event.target.value) }} /><button className={dialogIconButton} aria-label={t('common.close')} onClick={onClose}><Icon name="close" size={14} /></button></div>
    <div className="min-h-0 flex-1 overflow-auto py-1">{loading ? <p className="p-3 text-xs text-muted">{t('diff.loading')}</p> : page?.commits.map(commit => <button key={commit.sha} className="flex h-7 w-full items-center gap-3 px-3 text-left text-xs hover:bg-hover" title={`${commit.subject}\n${commit.sha}`} onClick={() => onPick(commit)}><span className="w-16 shrink-0 font-mono text-accent">{commit.sha.slice(0, 8)}</span><span className="min-w-0 flex-1 truncate">{commit.subject}</span><span className="max-w-28 truncate text-muted">{commit.author}</span></button>)}</div>
    <div className={dialogFooter}><button className={dialogIconButton} disabled={loading || offset === 0} onClick={() => setOffset(value => Math.max(0, value - budget.gitGraphPage()))}><Icon name="chevron-left" size={12} /></button><button className={dialogSecondaryButton} disabled={loading || !page?.hasMore} onClick={() => setOffset(value => value + budget.gitGraphPage())}>{t('common.loadMore')}</button></div>
  </div></div>
}
