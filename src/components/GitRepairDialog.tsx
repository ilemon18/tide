import { useCallback, useEffect, useState } from 'react'
import { api, type GitLock } from '../lib/ipc'
import { useT } from '../i18n'
import { useUi } from '../store/ui'
import { useGit } from '../store/git'
import { reportGitError } from '../lib/gitErrors'
import { Icon } from './Icon'
import { dialogDangerSecondaryButton, dialogFooter, dialogHeader, dialogIconButton, dialogSecondaryButton, dialogSurface, dialogTitle } from './DialogControls'
import { Checkbox } from './Checkbox'

export function GitRepairDialog({ root, onClose }: { root: string; onClose: () => void }) {
  const t = useT(), [locks, setLocks] = useState<GitLock[]>([]), [selected, setSelected] = useState<Set<string>>(new Set()), [running, setRunning] = useState(false)
  const scan = useCallback(async () => { setRunning(true); try { const locks = await api.gitDiagnose(root); setLocks(locks); setSelected(new Set(locks.filter(lock => lock.eligible).map(lock => lock.fingerprint))) }
    catch (error) { reportGitError(error, root, t('git.repair.title')) } finally { setRunning(false) } }, [root, t])
  useEffect(() => { void scan() }, [root])
  useEffect(() => { const key = (event: KeyboardEvent) => { if (event.key === 'Escape' && !running && !useUi.getState().confirmReq) { event.preventDefault(); event.stopPropagation(); onClose() } }; window.addEventListener('keydown', key, true); return () => window.removeEventListener('keydown', key, true) }, [running, onClose])
  const remove = async () => {
    if (!selected.size || useGit.getState().busy) return
    if (!(await useUi.getState().confirm({ title: t('git.repair.title'), message: t('git.repair.confirm'), danger: true }))) return
    setRunning(true)
    try { await api.gitRemoveStaleLocks(root, locks.filter(lock => selected.has(lock.fingerprint)), true); await useGit.getState().refresh(root, true); await scan() }
    catch (error) { reportGitError(error, root, t('git.repair.title')) } finally { setRunning(false) }
  }
  return <div className="fixed inset-0 z-[var(--z-popover)] flex items-center justify-center bg-black/35 p-5" data-shortcut-dialog><div role="dialog" aria-modal="true" aria-label={t('git.repair.title')} className={`${dialogSurface} flex max-h-[80vh] w-[760px] max-w-full flex-col`}>
    <div className={dialogHeader}><h2 className={dialogTitle}>{t('git.repair.title')}</h2><button autoFocus disabled={running} onClick={onClose} className={dialogIconButton} aria-label={t('common.close')}><Icon name="close" size={14} /></button></div>
    <div className="max-h-[420px] overflow-auto p-4 text-xs">{locks.length ? locks.map(lock => <label key={lock.fingerprint} className="flex items-start gap-3 border-b border-line-soft py-2"><Checkbox label={lock.path} disabled={running || !lock.eligible} checked={selected.has(lock.fingerprint)} onChange={checked => setSelected(current => { const next = new Set(current); if (checked) next.add(lock.fingerprint); else next.delete(lock.fingerprint); return next })} /><span className="min-w-0 flex-1 break-all font-mono">{lock.path}</span>{!lock.eligible ? <span className="shrink-0 text-warning">{t('git.repair.active')}</span> : null}</label>) : <p className="text-muted">{running ? t('diff.loading') : t('git.repair.clean')}</p>}</div>
    <div className={dialogFooter}><button disabled={running} className={dialogSecondaryButton} onClick={() => void scan()}>{t('git.repair.scan')}</button><button disabled={running || !selected.size} className={dialogDangerSecondaryButton} onClick={() => void remove()}>{t('git.repair.remove')}</button><button disabled={running} className={dialogSecondaryButton} onClick={onClose}>{t('common.close')}</button></div>
  </div></div>
}
