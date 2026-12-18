import { useEffect, useRef } from 'react'
import { useT } from '../i18n'
import limits from '../lib/gitActionLimits.json'
import { copyText } from '../lib/clipboard'
import { blockEscapeDismissal } from './dialogBackdrop'
import { Icon } from './Icon'
import { settingsButton } from './SettingsControls'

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
  const running = execution.status === 'running'

  useEffect(() => {
    const key = (event: KeyboardEvent) => {
      if (event.key === 'Escape') blockEscapeDismissal(event)
    }
    window.addEventListener('keydown', key, true)
    return () => window.removeEventListener('keydown', key, true)
  }, [])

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
    <div className="fixed inset-0 z-[60] flex items-center justify-center bg-black/40 p-4" data-shortcut-dialog>
      <section
        role="dialog"
        aria-modal="true"
        aria-label={execution.name}
        className="flex max-h-[75vh] w-[560px] max-w-full flex-col overflow-hidden rounded-popup border border-line bg-panel shadow-popup"
      >
        <header className="flex shrink-0 items-center gap-2 border-b border-line px-3 py-2.5">
          <h2 className="min-w-0 flex-1 truncate text-sm font-semibold" title={execution.name}>
            {execution.name}
          </h2>
          <button
            type="button"
            className="shrink-0 cursor-pointer rounded p-1 hover:bg-hover disabled:cursor-not-allowed"
            disabled={running}
            onClick={onClose}
            aria-label={t('common.close')}
            data-tip={t('common.close')}
            title={t('common.close')}
          >
            <Icon name="close" size={14} />
          </button>
        </header>
        <div className="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden p-3">
          <div className="flex shrink-0 items-center justify-between gap-3 border-b border-line-soft px-2 py-1.5 text-xs">
            <span className="text-muted">{t('git.actions.output')}</span>
            <div className="flex shrink-0 items-center gap-2">
              <button
                type="button"
                className="flex h-6 w-6 cursor-pointer items-center justify-center rounded text-muted hover:bg-hover hover:text-fg focus-visible:outline focus-visible:outline-1 focus-visible:outline-accent"
                aria-label={t('git.actions.copyOutput')}
                data-tip={t('git.actions.copyOutput')}
                title={t('git.actions.copyOutput')}
                onClick={() => void copyText(execution.output || t('git.actions.resultEmpty'), t('git.actions.copyOutput'))}
              >
                <Icon name="copy" size={12} />
              </button>
              <span className={`flex items-center gap-1.5 ${statusClass}`} role="status" aria-busy={running}>
                {running ? <Icon name="spinner" size={12} className="animate-spin" /> : null}
                {statusLabel}
              </span>
            </div>
          </div>
          <pre
            ref={outputRef}
            aria-label={t('git.actions.output')}
            className="max-h-[min(48vh,360px)] min-h-[120px] select-text cursor-text overflow-auto whitespace-pre-wrap break-all rounded-b border border-t-0 border-line-soft bg-bg/40 p-2 font-mono text-xs text-fg"
            onScroll={(event) => {
              const node = event.currentTarget
              outputPinned.current = node.scrollHeight - node.scrollTop - node.clientHeight < 24
            }}
          >
            {execution.output || t('git.actions.resultEmpty')}
          </pre>
        </div>
        <footer className="flex shrink-0 justify-end gap-2 border-t border-line px-3 py-2">
          <button className={`${settingsButton} cursor-pointer`} disabled={running} onClick={onClose}>
            {t('common.close')}
          </button>
        </footer>
      </section>
    </div>
  )
}
