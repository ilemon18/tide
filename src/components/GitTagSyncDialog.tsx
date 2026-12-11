import { useEffect, useRef, useState } from 'react'
import { api, errorCode, type GitRemote, type GitTagSyncPreview } from '../lib/ipc'
import { useT } from '../i18n'
import { branchMutation, useGit } from '../store/git'
import { useUi } from '../store/ui'
import { reportGitError } from '../lib/gitErrors'
import { Icon } from './Icon'
import { Picker } from './Picker'
import { settingsPicker } from './SettingsControls'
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

export function GitTagSyncDialog({ root, onClose, onChanged }: { root: string; onClose: () => void; onChanged?: () => void }) {
  const t = useT()
  const busy = useGit(state => Boolean(state.busy))
  const status = useGit(state => state.statuses[root])
  const [remotes, setRemotes] = useState<GitRemote[]>([])
  const [remote, setRemote] = useState('')
  const [loadingRemotes, setLoadingRemotes] = useState(true)
  const [loadingPreview, setLoadingPreview] = useState(false)
  const [preview, setPreview] = useState<GitTagSyncPreview | null>(null)
  const [previewRevision, setPreviewRevision] = useState(0)
  const [running, setRunning] = useState(false)
  const runningRef = useRef(false)
  const selectedRemote = remotes.find(item => item.name === remote)
  const locked = busy || running

  useEffect(() => {
    let alive = true
    setRemotes([])
    setRemote('')
    setLoadingRemotes(true)
    void Promise.all([api.gitRemotes(root), api.gitBranches(root)])
      .then(([items, branches]) => {
        if (!alive) return
        setRemotes(items)
        const upstream = branches.branches.find(branch => branch.kind === 'local' && branch.name === status?.branch)?.upstream ?? ''
        const matched = [...items].sort((left, right) => right.name.length - left.name.length).find(item => upstream.startsWith(`${item.name}/`))
        setRemote(matched?.name ?? (items.length === 1 ? items[0].name : ''))
      })
      .catch(error => { if (alive) reportGitError(error, root, t('git.tags.sync')) })
      .finally(() => { if (alive) setLoadingRemotes(false) })
    return () => { alive = false }
  }, [root, status?.branch, t])

  useEffect(() => {
    if (!remote || !selectedRemote) {
      setPreview(null)
      setLoadingPreview(false)
      return
    }
    let alive = true
    const requestId = `tag-sync:${crypto.randomUUID()}`
    setPreview(null)
    setLoadingPreview(true)
    void api.gitTagSyncPreview(root, remote, selectedRemote.url, requestId)
      .then(value => { if (alive) setPreview(value) })
      .catch(error => { if (alive && errorCode(error) !== 'git.readCancelled') reportGitError(error, root, t('git.tags.sync')) })
      .finally(() => { if (alive) setLoadingPreview(false) })
    return () => {
      alive = false
      void api.gitCancelRead(requestId).catch(() => {})
    }
  }, [root, remote, selectedRemote?.url, previewRevision, t])

  const execute = async () => {
    if (runningRef.current || !preview || !selectedRemote || loadingPreview || locked) return
    if (preview.added + preview.updated + preview.removed === 0 && !preview.cacheChanged) return
    if (preview.removed > 0) {
      const removedNames = [...preview.changes, ...preview.omitted].filter(change => change.action === 'removed').map(change => change.name)
      const message = [t('git.tags.syncConfirm', { count: preview.removed }), ...removedNames.slice(0, 30)].join('\n')
      if (!await useUi.getState().confirm({ title: t('git.tags.sync'), message, confirmText: t('git.tags.syncConfirmButton'), danger: true })) return
    }
    runningRef.current = true
    setRunning(true)
    let previewExpired = false
    const ok = await branchMutation(root, t('git.tags.sync'), async () => {
      try {
        return await api.gitTagSyncExecute(root, remote, selectedRemote.url, preview.fingerprint)
      } catch (error) {
        previewExpired = errorCode(error) === 'git.tagSyncChanged'
        throw error
      }
    })
    runningRef.current = false
    setRunning(false)
    if (ok) {
      onChanged?.()
      onClose()
    } else if (previewExpired) {
      setPreviewRevision(value => value + 1)
    }
  }

  const count = preview ? preview.added + preview.updated + preview.removed + Number(preview.cacheChanged) : 0
  const localChangeCount = preview ? preview.added + preview.updated + preview.removed : 0
  const renderChange = (change: GitTagSyncPreview['changes'][number], index: number) => (
    <div key={`${change.action}:${change.name}:${index}`} className={`flex min-h-7 items-center gap-2 border-b border-line-soft px-3 py-1.5 text-xs ${change.action === 'removed' ? 'text-danger' : 'text-fg/85'}`}>
      <span className="min-w-0 truncate font-mono" title={change.name}>{t(change.action === 'added' ? 'git.tags.syncAdded' : change.action === 'updated' ? 'git.tags.syncUpdated' : 'git.tags.syncRemoved', { name: change.name })}</span>
    </div>
  )

  return <div className="fixed inset-0 z-[var(--z-dialog)] flex items-center justify-center bg-black/35 p-5" data-shortcut-dialog onMouseDown={() => { if (!locked) onClose() }}>
    <div role="dialog" aria-modal="true" aria-label={t('git.tags.sync')} className={`${dialogSurface} flex h-[560px] max-h-[88vh] w-[680px] max-w-full flex-col`} onMouseDown={event => event.stopPropagation()}>
      <div className={dialogHeader}>
        <h2 className={dialogTitle}>{t('git.tags.sync')}</h2>
        <button type="button" className={dialogIconButton} disabled={locked} aria-label={t('common.close')} onClick={onClose}><Icon name="close" size={14} /></button>
      </div>
      <div className="flex min-h-0 flex-1 flex-col gap-3 overflow-hidden p-4 text-sm">
        <div className="flex items-center justify-between gap-3">
          <span className="text-xs text-muted">{t('git.tags.syncRemote')}</span>
          <Picker label={t('git.tags.syncRemote')} hideLabel className={`${settingsPicker} w-56`} value={remote} disabled={locked || loadingRemotes || remotes.length < 2} onPick={setRemote} options={remotes.map(item => ({ id: item.name, label: item.name }))} />
        </div>
        <p className="rounded border border-accent/25 bg-accent/5 px-3 py-2 text-xs leading-relaxed text-fg">{t('git.tags.syncLocalOnly')}</p>
        {preview?.removed ? <p className="rounded border border-danger/35 bg-danger/5 px-3 py-2 text-xs leading-relaxed text-danger">{t('git.tags.syncDeletesLocal', { count: preview.removed })}</p> : null}
        {loadingRemotes || loadingPreview ? <p role="status" className="flex items-center gap-2 text-xs text-muted"><Icon name="spinner" size={13} className="animate-spin" />{t('diff.loading')}</p>
          : !remotes.length ? <p role="status" className="text-xs text-muted">{t('error.git.noRemote')}</p>
            : preview ? <>
              <p className="text-xs leading-relaxed text-fg/85">{t('git.tags.syncSummary', { remote: preview.remote, remoteCount: preview.remoteCount, added: preview.added, updated: preview.updated, removed: preview.removed })}</p>
              {preview.cacheChanged ? <p role="status" className="rounded border border-accent/25 bg-accent/5 px-3 py-2 text-xs text-fg">{t('git.tags.syncCacheChanged')}</p> : null}
              {localChangeCount ? <div role="list" aria-label={t('git.tags.sync')} className="min-h-0 flex-1 overflow-auto rounded border border-line-soft">
                {[...preview.changes, ...preview.omitted].map(renderChange)}
                {preview.omittedCount ? <p className="px-3 py-2 text-xs text-muted">{t('git.tags.syncMore', { count: preview.omittedCount })}</p> : null}
              </div> : !preview.cacheChanged ? <p role="status" className="text-xs text-muted">{t('git.tags.syncNoChanges')}</p> : null}
            </> : null}
      </div>
      <div className={dialogFooter}>
        <button type="button" className={dialogSecondaryButton} disabled={locked} onClick={onClose}>{t('common.cancel')}</button>
        <button type="button" className={preview?.removed ? dialogDangerButton : dialogPrimaryButton} disabled={locked || loadingRemotes || loadingPreview || !selectedRemote || !count} onClick={() => void execute()} aria-busy={running}>
          {running ? <Icon name="spinner" size={13} className="mr-1.5 animate-spin" /> : null}{t('git.tags.sync')}
        </button>
      </div>
    </div>
  </div>
}
