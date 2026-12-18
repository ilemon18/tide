import { useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { api, errorCode, errorText, type AgentTurnChanges } from '../lib/ipc'
import { useT } from '../i18n'
import { useAgent } from '../store/agent'
import { dialogHeader, dialogIconButton, dialogSurface, dialogTitle } from './DialogControls'
import { GitPatchPreview } from './GitPatchPreview'
import { Icon } from './Icon'

type Props = {
  root: string
  chatId: string
  messageId: string
  changes: AgentTurnChanges
  initial: number
  onClose: () => void
}

/** One bounded, read-only snapshot diff at a time, independent of the editable worktree tabs. */
export default function AgentTurnChangesPreview({ root, chatId, messageId, changes, initial, onClose }: Props) {
  const t = useT()
  const dialog = useRef<HTMLDialogElement>(null)
  const [index, setIndex] = useState(initial)
  const [result, setResult] = useState<{ index: number; patch?: string; error?: string; truncated?: boolean; binary?: boolean }>()
  const file = changes.files[index]
  const { worktree, afterWorktree } = changes.snapshot
  useEffect(() => {
    const node = dialog.current!
    node.showModal()
    return () => node.close()
  }, [])
  useEffect(() => {
    let active = true
    void api.gitTurnDiff(root, { worktree, afterWorktree }, [file])
      .then(diff => { if (active) setResult({ index, ...diff }) })
      .catch(error => {
        if (!active) return
        if (errorCode(error) === 'git.turnSnapshotMissing') useAgent.getState().markTurnChangesStale(chatId, messageId)
        setResult({ index, error: errorText(error) })
      })
    return () => { active = false }
  }, [root, chatId, messageId, index, file, worktree, afterWorktree])
  const current = result?.index === index ? result : undefined
  const info = !current ? t('diff.loading') : current.error ||
    (current.truncated ? t('agent.changes.tooLarge') : current.binary ? t('diff.binary') : '')
  return createPortal(
    <dialog ref={dialog} data-shortcut-dialog aria-label={t('agent.changes.diff')}
      onCancel={event => { event.preventDefault(); onClose() }}
      onKeyDown={event => event.stopPropagation()}
      className={`${dialogSurface} m-auto h-[80vh] w-[min(1080px,94vw)] flex-col p-0 text-fg open:flex backdrop:bg-black/35`}>
      <div className={dialogHeader}>
        <span className={dialogTitle}>{t('agent.changes.diff')}</span>
        <span className="text-xs tabular-nums text-muted">{index + 1} / {changes.files.length}</span>
        <button type="button" className={dialogIconButton} aria-label={t('common.close')} onClick={onClose}>
          <Icon name="close" size={15} />
        </button>
      </div>
      <div className="flex min-w-0 items-center gap-2 border-b border-line-soft px-3 py-2 text-xs">
        <select className="min-w-0 flex-1 cursor-pointer truncate rounded-[var(--r-control)] bg-agent-block px-2 py-1.5 font-mono"
          value={index} aria-label={t('agent.changes.diffFile')} onChange={event => setIndex(Number(event.target.value))}>
          {changes.files.map((item, i) => (
            <option key={item.path} value={i}>{item.oldPath ? item.oldPath + ' → ' : ''}{item.path}</option>
          ))}
        </select>
        <span className="font-mono text-success">+{file.additions}</span>
        <span className="font-mono text-danger">−{file.deletions}</span>
      </div>
      {info ? <div role="status" className="break-words p-4 text-xs text-muted">{info}</div>
        : current?.patch && /^@@ /m.test(current.patch)
          ? <GitPatchPreview key={file.path} patch={current.patch} />
          : <pre className="min-h-0 overflow-auto p-4 font-mono text-xs">{current?.patch}</pre>}
    </dialog>,
    document.body,
  )
}
