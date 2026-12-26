import { useEffect, useState } from 'react'
import { useT } from '../i18n'
import { Icon } from './Icon'

export function PanelLoading({ label }: { label?: string } = {}) {
  const t = useT()
  const [visible, setVisible] = useState(false)
  useEffect(() => {
    const timer = setTimeout(() => setVisible(true), 180)
    return () => clearTimeout(timer)
  }, [])
  return visible ? (
    <div role="status" className="flex items-center justify-center gap-2 p-3 text-xs text-muted">
      <Icon name="spinner" size={14} className="motion-safe:animate-spin" />
      {label ?? t('common.loading')}
    </div>
  ) : null
}

export function PanelError({ message, onRetry }: { message: string; onRetry: () => void }) {
  const t = useT()
  return (
    <div role="alert" className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs">
      <span className="min-w-0 select-text break-words text-danger [overflow-wrap:anywhere]">{message}</span>
      <button type="button" className="flex h-6 items-center gap-1 rounded-inline px-1 text-accent hover:bg-hover"
        onClick={onRetry}>
        <Icon name="refresh" size={12} />{t('common.retry')}
      </button>
    </div>
  )
}
