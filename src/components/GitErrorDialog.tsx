import { useId } from 'react'
import { useUi } from '../store/ui'
import { useT } from '../i18n'
import { copyText } from '../lib/clipboard'
import { Icon } from './Icon'
import { Button } from './Button'
import { DialogBody, DialogFooter, DialogHeader } from './DialogParts'
import { AlertOverlay } from './overlay/Overlay'

export function GitErrorDialog() {
  const t = useT()
  const failure = useUi(s => s.gitFailure)
  const close = useUi(s => s.closeGitFailure)
  const titleId = useId()
  const detailId = useId()
  if (!failure) return null
  const text = [failure.operation, failure.root, failure.command, failure.exitCode ? `${t('git.error.exit')}: ${failure.exitCode}` : '', failure.message].filter(Boolean).join('\n\n')
  return (
    <AlertOverlay
      size="standard"
      labelledBy={titleId}
      describedBy={detailId}
      dismissOnBackdrop
      onClose={close}
    >
      <DialogHeader
        title={t('git.error.title')}
        titleId={titleId}
        icon={<Icon name="alert-circle" size={16} className="text-danger" />}
      />
      <DialogBody>
        <div id={detailId}>
          <pre tabIndex={0} className="select-text whitespace-pre-wrap break-words font-mono text-xs leading-relaxed text-fg">{text}</pre>
          {failure.truncated ? <p className="mt-3 text-sm text-warning">{t('git.error.truncated')}</p> : null}
        </div>
      </DialogBody>
      <DialogFooter>
        <Button variant="secondary" onClick={() => void copyText(text, t('git.error.copy'))}>{t('git.error.copy')}</Button>
        <Button variant="primary" onClick={close}>{t('common.close')}</Button>
      </DialogFooter>
    </AlertOverlay>
  )
}
