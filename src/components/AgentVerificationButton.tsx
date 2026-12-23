import { lazy, Suspense, useState } from 'react'
import { useT } from '../i18n'
import { sameTurn, verificationLabels, verificationStatus, type VerificationTarget } from '../lib/agentVerification'
import { useVerification } from '../store/agentVerification'
import { Icon } from './Icon'

const Dialog = lazy(() => import('./AgentVerificationDialog'))

export function AgentVerificationButton({ root, chatId, messageId, disabled, onDraft }: VerificationTarget & {
  disabled: boolean
  onDraft?: () => void
}) {
  const t = useT()
  const [open, setOpen] = useState(false)
  const batch = useVerification(state => state.batches[chatId])
  const target = { root, chatId, messageId }
  const status = batch && sameTurn(batch, target) ? verificationStatus(batch) : undefined
  const tone = status === 'passed' ? 'text-success' : status === 'failed' ? 'text-danger'
    : status === 'stale' ? 'text-warning' : status === 'running' ? 'text-accent' : 'text-fg/80'
  return (
    <>
      <button type="button" aria-haspopup="dialog" disabled={disabled} onClick={() => setOpen(true)}
        className={'inline-flex h-6 cursor-pointer items-center gap-1 rounded-[var(--r-control)] border border-line-soft px-2 text-xs hover:bg-hover disabled:opacity-50 ' + tone}>
        <Icon name={status === 'running' ? 'spinner' : status === 'passed' ? 'check-circle' : 'play'} size={12} />
        {t(status ? verificationLabels[status] : 'agent.verify.title')}
      </button>
      {open && <Suspense fallback={<span role="status">{t('agent.verify.reading')}</span>}>
        <Dialog {...target} onClose={() => setOpen(false)} onDraft={() => { setOpen(false); onDraft?.() }} />
      </Suspense>}
    </>
  )
}
