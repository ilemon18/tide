import { useEffect, useId, useState } from 'react'
import { api, errorCode, errorText, type AgentTurnChanges } from '../lib/ipc'
import { useT } from '../i18n'
import { useAgent } from '../store/agent'
import { DialogBody, DialogHeader } from './DialogParts'
import { ModalOverlay } from './overlay/Overlay'
import { GitPatchPreview } from './GitPatchPreview'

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
  const titleId = useId()
  const [index, setIndex] = useState(initial)
  const [result, setResult] = useState<{ index: number; patch?: string; error?: string; truncated?: boolean; binary?: boolean }>()
  const file = changes.files[index]
  const { worktree, afterWorktree } = changes.snapshot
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
  return (
    <ModalOverlay size="workspace" height="workspace" labelledBy={titleId} dismissOnBackdrop onClose={onClose}>
      <DialogHeader
        title={t('agent.changes.diff')}
        titleId={titleId}
        actions={<span className="text-xs tabular-nums text-muted">{index + 1} / {changes.files.length}</span>}
        onClose={onClose}
        closeLabel={t('common.close')}
      />
      <DialogBody padded={false} className="flex min-h-0 flex-col">
        <div className="flex min-w-0 shrink-0 items-center gap-2 px-5 py-2 text-xs">
          <select
            className="min-w-0 flex-1 cursor-pointer truncate rounded-[var(--r-control)] bg-agent-block px-2 py-1.5 font-mono"
            value={index}
            aria-label={t('agent.changes.diffFile')}
            onChange={event => setIndex(Number(event.target.value))}
          >
            {changes.files.map((item, i) => (
              <option key={item.path} value={i}>{item.oldPath ? item.oldPath + ' → ' : ''}{item.path}</option>
            ))}
          </select>
          <span className="font-mono text-success">+{file.additions}</span>
          <span className="font-mono text-danger">−{file.deletions}</span>
        </div>
        {info ? <div role="status" className="break-words p-5 text-xs text-muted">{info}</div>
          : current?.patch && /^@@ /m.test(current.patch)
            ? <GitPatchPreview key={file.path} patch={current.patch} />
            : <pre className="min-h-0 flex-1 overflow-auto p-5 font-mono text-xs">{current?.patch}</pre>}
      </DialogBody>
    </ModalOverlay>
  )
}
