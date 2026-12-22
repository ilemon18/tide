import { useCallback, useEffect, useId, useState } from 'react'
import { api, type GitLock } from '../lib/ipc'
import { useT } from '../i18n'
import { useUi } from '../store/ui'
import { useGit } from '../store/git'
import { reportGitError } from '../lib/gitErrors'
import { Button } from './Button'
import { DialogBody, DialogFooter, DialogHeader } from './DialogParts'
import { ModalOverlay } from './overlay/Overlay'
import { Checkbox } from './Checkbox'

export function GitRepairDialog({ root, onClose }: { root: string; onClose: () => void }) {
  const t = useT(), [locks, setLocks] = useState<GitLock[]>([]), [selected, setSelected] = useState<Set<string>>(new Set()), [running, setRunning] = useState(false)
  const titleId = useId()
  const scan = useCallback(async () => { setRunning(true); try { const locks = await api.gitDiagnose(root); setLocks(locks); setSelected(new Set(locks.filter(lock => lock.eligible).map(lock => lock.fingerprint))) }
    catch (error) { reportGitError(error, root, t('git.repair.title')) } finally { setRunning(false) } }, [root, t])
  useEffect(() => { void scan() }, [root])
  const remove = async () => {
    if (!selected.size || useGit.getState().busy) return
    if (!(await useUi.getState().confirm({ title: t('git.repair.title'), message: t('git.repair.confirm'), danger: true }))) return
    setRunning(true)
    try { await api.gitRemoveStaleLocks(root, locks.filter(lock => selected.has(lock.fingerprint)), true); await useGit.getState().refresh(root, true); await scan() }
    catch (error) { reportGitError(error, root, t('git.repair.title')) } finally { setRunning(false) }
  }
  return (
    <ModalOverlay size="wide" labelledBy={titleId} canDismiss={!running} dismissOnBackdrop={!running} onClose={onClose}>
      <DialogHeader title={t('git.repair.title')} titleId={titleId} onClose={onClose} closeLabel={t('common.close')} closeDisabled={running} />
      <DialogBody className="text-xs">
        {locks.length ? locks.map(lock => <label key={lock.fingerprint} className="flex items-start gap-3 border-b border-line-soft py-2 last:border-b-0"><Checkbox label={lock.path} disabled={running || !lock.eligible} checked={selected.has(lock.fingerprint)} onChange={checked => setSelected(current => { const next = new Set(current); if (checked) next.add(lock.fingerprint); else next.delete(lock.fingerprint); return next })} /><span className="min-w-0 flex-1 break-all font-mono">{lock.path}</span>{!lock.eligible ? <span className="shrink-0 text-warning">{t('git.repair.active')}</span> : null}</label>) : <p className="text-muted">{running ? t('diff.loading') : t('git.repair.clean')}</p>}
      </DialogBody>
      <DialogFooter leading={<Button variant="secondary" loading={running} onClick={() => void scan()}>{t('git.repair.scan')}</Button>}>
        <Button variant="quiet" disabled={running} onClick={onClose}>{t('common.close')}</Button>
        <Button variant="danger" disabled={!selected.size} onClick={() => void remove()}>{t('git.repair.remove')}</Button>
      </DialogFooter>
    </ModalOverlay>
  )
}
