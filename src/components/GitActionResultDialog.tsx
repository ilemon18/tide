import { useEffect, useId, useRef } from 'react'
import { useT } from '../i18n'
import limits from '../lib/gitActionLimits.json'
import { copyText } from '../lib/clipboard'
import { Icon } from './Icon'
import { Button, IconButton } from './Button'
import { DialogBody, DialogFooter, DialogHeader } from './DialogParts'
import { ModalOverlay } from './overlay/Overlay'

export type GitActionExecution = {
  id: string
  name: string
  status: 'running' | 'success' | 'failed' | 'stopped' | 'timed-out'
  code?: number | null
  output: string
}

export function GitActionResultDialog({
  execution,
  onClose,
}: {
  execution: GitActionExecution
  onClose: () => void
}) {
  const t = useT()
  const outputRef = useRef<HTMLPreElement>(null)
  const outputPinned = useRef(true)
  const titleId = useId()
  const running = execution.status === 'running'

  useEffect(() => {
    const node = outputRef.current
    if (node && outputPinned.current) node.scrollTop = node.scrollHeight
  }, [execution.output])

  const statusLabel = running
    ? t('git.actions.resultRunning')
    : execution.status === 'success'
      ? t('git.actions.resultSuccess')
      : execution.status === 'timed-out'
        ? t('git.actions.resultTimedOut', { seconds: limits.limits.runTimeoutSeconds })
        : execution.status === 'failed'
          ? `${t('git.actions.resultFailed')}${execution.code == null ? '' : ` (${execution.code})`}`
          : t('git.actions.resultStopped')
  const statusClass = execution.status === 'success'
    ? 'text-success'
    : execution.status === 'failed'
      ? 'text-danger'
      : execution.status === 'timed-out'
        ? 'text-danger'
        : execution.status === 'stopped'
          ? 'text-warning'
          : 'text-accent'

  return (
    <ModalOverlay size="standard" labelledBy={titleId} canDismiss={!running} dismissOnBackdrop={!running} onClose={onClose}>
      <DialogHeader title={execution.name} titleId={titleId} />
      <DialogBody className="flex min-h-0 flex-col">
        <div className="flex shrink-0 items-center justify-between gap-3 text-xs">
          <span className="text-muted">{t('git.actions.output')}</span>
          <div className="flex shrink-0 items-center gap-2">
            <IconButton
              label={t('git.actions.copyOutput')}
              size="sm"
              onClick={() => void copyText(execution.output || t('git.actions.resultEmpty'), t('git.actions.copyOutput'))}
            >
              <Icon name="copy" size={12} />
            </IconButton>
            <span className={`flex items-center gap-1.5 ${statusClass}`} role="status" aria-busy={running}>
              {running ? <Icon name="spinner" size={12} className="animate-spin" /> : null}
              {statusLabel}
            </span>
          </div>
        </div>
        <pre
          ref={outputRef}
          tabIndex={0}
          aria-label={t('git.actions.output')}
          className="mt-2 min-h-[120px] flex-1 select-text cursor-text overflow-auto whitespace-pre-wrap break-all rounded-[var(--r-control)] bg-bg p-3 font-mono text-xs text-fg"
          onScroll={(event) => {
            const node = event.currentTarget
            outputPinned.current = node.scrollHeight - node.scrollTop - node.clientHeight < 24
          }}
        >
          {execution.output || t('git.actions.resultEmpty')}
        </pre>
      </DialogBody>
      <DialogFooter>
        <Button variant="primary" disabled={running} onClick={onClose}>{t('common.close')}</Button>
      </DialogFooter>
    </ModalOverlay>
  )
}
