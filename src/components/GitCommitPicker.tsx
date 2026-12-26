import { SearchField } from './Fields'
import { useEffect, useState, useId } from 'react'
import { api, errorCode, type GitGraphCommit, type GitGraphPage } from '../lib/ipc'
import { budget, lightMemory } from '../lib/memoryBudget'
import { useT } from '../i18n'
import { reportGitError } from '../lib/gitErrors'
import { Icon } from './Icon'
import { Button, IconButton } from './Button'
import { DialogBody, DialogFooter, DialogHeader } from './DialogParts'
import { ModalOverlay } from './overlay/Overlay'

export function GitCommitPicker({ root, onPick, onClose }: { root: string; onPick: (commit: GitGraphCommit) => void; onClose: () => void }) {
  const t = useT(), [search, setSearch] = useState(''), [offset, setOffset] = useState(0), [page, setPage] = useState<GitGraphPage | null>(null), [loading, setLoading] = useState(false)
  const titleId = useId()
  useEffect(() => {
    let alive = true; const id = `commit-picker:${crypto.randomUUID()}`
    setLoading(true)
    const timer = setTimeout(() => void api.gitGraphPage(root, id, { scope: 'all', remote: true, ascending: false, search, offset, limit: budget.gitGraphPage(), snapshot: null, light: lightMemory() }).then(page => { if (alive) setPage(page) }).catch(error => { if (alive && errorCode(error) !== 'git.readCancelled') reportGitError(error, root, t('git.tags.pickCommit')) }).finally(() => { if (alive) setLoading(false) }), 150)
    return () => { alive = false; clearTimeout(timer); void api.gitCancelRead(id).catch(() => {}) }
  }, [root, search, offset])
  return (
    <ModalOverlay size="form" height="list" labelledBy={titleId} dismissOnBackdrop onClose={onClose}>
      <DialogHeader
        title={t('git.tags.pickCommit')}
        titleId={titleId}
        actions={<IconButton size="sm" label={t('common.close')} onClick={onClose}><Icon name="close" size={14} /></IconButton>}
      />
      <DialogBody padded={false} className="flex min-h-0 flex-col">
        <div className="px-5 pb-2"><SearchField type="text" density="standard" data-dialog-initial-focus className="px-2.5" aria-label={t('git.graph.search')} placeholder={t('git.graph.search')} value={search} onChange={event => { setOffset(0); setSearch(event.target.value) }} /></div>
        <div className="min-h-0 flex-1 overflow-auto py-1">{loading ? <p className="p-3 text-xs text-muted">{t('diff.loading')}</p> : page?.commits.map(commit => <button key={commit.sha} className="flex h-8 w-full items-center gap-3 px-5 text-left text-xs hover:bg-hover" title={`${commit.subject}\n${commit.sha}`} onClick={() => onPick(commit)}><span className="w-16 shrink-0 font-mono text-accent">{commit.sha.slice(0, 8)}</span><span className="min-w-0 flex-1 truncate">{commit.subject}</span><span className="max-w-28 truncate text-muted">{commit.author}</span></button>)}</div>
      </DialogBody>
      <DialogFooter>
        <IconButton label={t('git.graph.previous')} disabled={loading || offset === 0} onClick={() => setOffset(value => Math.max(0, value - budget.gitGraphPage()))}><Icon name="chevron-left" size={12} /></IconButton>
        <Button variant="secondary" disabled={loading || !page?.hasMore} onClick={() => setOffset(value => value + budget.gitGraphPage())}>{t('common.loadMore')}</Button>
      </DialogFooter>
    </ModalOverlay>
  )
}
