import { useState } from 'react'
import { copyText } from '../lib/clipboard'
import { useT } from '../i18n'
import { Icon } from './Icon'

type Props = {
  text?: string
  /** Built on click: a transcript copy must not be serialized again on every render. */
  getText?: () => string
  label: string
  tip: string
  className?: string
  iconOnly?: boolean
  iconSize?: number
}

/** Compact copy control shared by transcript cards, code fences and Git hover cards. */
export function CopyButton({ text, getText, label, tip, className = '', iconOnly = false, iconSize = 11 }: Props) {
  const t = useT()
  const [copied, setCopied] = useState(false)
  return (
    <button
      type="button"
      aria-label={tip}
      data-tip={tip}
      title={tip}
      onClick={(event) => {
        event.preventDefault()
        event.stopPropagation()
        void copyText(getText ? getText() : text ?? '', label).then((ok) => {
          if (!ok) return
          setCopied(true)
          window.setTimeout(() => setCopied(false), 1200)
        })
      }}
      className={`flex shrink-0 items-center justify-center rounded-[4px] text-muted hover:bg-hover hover:text-fg focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-accent ${className}`}
    >
      <Icon name={copied ? 'check' : 'copy'} size={iconSize} />
      {iconOnly ? null : <span>{copied ? t('agent.copied') : t('agent.copy')}</span>}
    </button>
  )
}
