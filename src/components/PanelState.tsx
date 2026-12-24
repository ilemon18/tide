import { useEffect, useState } from 'react'
import { useT } from '../i18n'
import { Icon } from './Icon'

export function PanelLoading() {
  const t = useT()
  const [visible, setVisible] = useState(false)
  useEffect(() => {
    const timer = setTimeout(() => setVisible(true), 180)
    return () => clearTimeout(timer)
  }, [])
  return visible ? (
    <div role="status" className="flex items-center justify-center gap-2 p-3 text-xs text-muted">
      <Icon name="spinner" size={14} className="motion-safe:animate-spin" />
      {t('common.loading')}
    </div>
  ) : null
}
