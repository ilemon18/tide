import { useEffect } from 'react'
import { useUi } from '../store/ui'
import { useT } from '../i18n'
import { copyText } from '../lib/clipboard'
import { Icon } from './Icon'
import { settingsButton } from './SettingsControls'

export function GitErrorDialog() {
  const t = useT()
  const failure = useUi(s => s.gitFailure)
  const close = useUi(s => s.closeGitFailure)
  useEffect(() => {
    if (!failure) return
    const key = (event: KeyboardEvent) => { if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); close() } }
    window.addEventListener('keydown', key, true)
    return () => window.removeEventListener('keydown', key, true)
  }, [failure, close])
  if (!failure) return null
  const text = [failure.operation, failure.root, failure.command, failure.exitCode ? `${t('git.error.exit')}: ${failure.exitCode}` : '', failure.message].filter(Boolean).join('\n\n')
  return <div className="fixed inset-0 z-[var(--z-critical)] flex items-center justify-center bg-black/35 p-6" data-shortcut-dialog onMouseDown={event => { if (event.target === event.currentTarget) close() }}>
    <div role="dialog" aria-modal="true" aria-label={t('git.error.title')} className="flex max-h-[80vh] w-[680px] max-w-full flex-col overflow-hidden rounded-popup border border-line bg-panel shadow-popup">
      <div className="flex items-center gap-2 border-b border-line px-4 py-3"><Icon name="alert-circle" size={16} className="text-danger" /><h2 className="flex-1 font-semibold">{t('git.error.title')}</h2>
        <button autoFocus onClick={close} aria-label={t('common.close')} className="rounded p-1 hover:bg-hover"><Icon name="close" size={14} /></button></div>
      <pre tabIndex={0} className="min-h-0 flex-1 select-text overflow-auto whitespace-pre-wrap break-words p-4 font-mono text-xs text-fg">{text}</pre>
      {failure.truncated ? <p className="px-4 pb-2 text-xs text-warning">{t('git.error.truncated')}</p> : null}
      <div className="flex justify-end gap-2 border-t border-line px-4 py-3"><button className={settingsButton} onClick={() => void copyText(text, t('git.error.copy'))}>{t('git.error.copy')}</button><button className={settingsButton} onClick={close}>{t('common.close')}</button></div>
    </div>
  </div>
}
