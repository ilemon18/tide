import { useLayoutEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import type { GitActionTriggerPrompt } from '../lib/gitActionTriggers'
import { useT } from '../i18n'
import { Icon } from './Icon'
import { settingsButton } from './SettingsControls'

const TRIGGER_ARROW_SIZE = 10

export function GitActionTriggerPopover({
  prompt,
  anchor,
  onRun,
  onCancel,
}: {
  prompt: GitActionTriggerPrompt
  anchor: HTMLElement | null
  onRun: () => void
  onCancel: () => void
}) {
  const t = useT()
  const popover = useRef<HTMLDivElement>(null)
  const [position, setPosition] = useState({
    left: 8,
    top: 8,
    arrowLeft: 14,
    side: 'below' as 'above' | 'below',
    anchored: false,
  })

  useLayoutEffect(() => {
    const node = popover.current
    if (!node) return
    const place = () => {
      const bounds = anchor?.isConnected ? anchor.getBoundingClientRect() : null
      const target = bounds && bounds.width > 0 && bounds.height > 0 ? bounds : null
      const width = node.offsetWidth
      const height = node.offsetHeight
      const margin = 8
      const gap = 8
      const maxLeft = Math.max(margin, window.innerWidth - width - margin)
      const maxTop = Math.max(margin, window.innerHeight - height - margin)
      let left = maxLeft
      let top = margin
      let side: 'above' | 'below' = 'below'
      if (target) {
        left = Math.max(margin, Math.min(target.right - width, maxLeft))
        if (window.innerHeight - target.bottom >= height + gap + margin) {
          top = target.bottom + gap
        } else if (target.top >= height + gap + margin) {
          top = target.top - height - gap
          side = 'above'
        } else {
          top = Math.max(margin, Math.min(target.bottom + gap, maxTop))
          side = top >= target.bottom ? 'below' : 'above'
        }
      }
      const arrowLeft = target
        ? Math.max(
            14,
            Math.min(
              target.left + target.width / 2 - left - node.clientLeft - TRIGGER_ARROW_SIZE / 2,
              width - 14,
            ),
          )
        : 14
      setPosition((current) =>
        current.left === left &&
        current.top === top &&
        current.arrowLeft === arrowLeft &&
        current.side === side &&
        current.anchored === Boolean(target)
          ? current
          : { left, top, arrowLeft, side, anchored: Boolean(target) },
      )
    }
    place()
    const observer = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(place)
    observer?.observe(node)
    if (anchor) observer?.observe(anchor)
    window.addEventListener('resize', place)
    document.addEventListener('scroll', place, true)
    return () => {
      observer?.disconnect()
      window.removeEventListener('resize', place)
      document.removeEventListener('scroll', place, true)
    }
  }, [anchor])

  const conditionLabel = t(
    prompt.condition === 'PUSH'
      ? 'git.actions.trigger.conditionPush'
      : prompt.condition === 'PULL'
        ? 'git.actions.trigger.conditionPull'
        : 'git.actions.trigger.conditionFetch',
  )
  const message = t('git.actions.trigger.prompt', {
    condition: conditionLabel,
    branch: prompt.branches.join(', '),
    name: prompt.action.name,
  })

  return createPortal(
    <div
      ref={popover}
      role="dialog"
      aria-modal="false"
      aria-live="polite"
      aria-label={t('git.actions.trigger.promptTitle')}
      aria-describedby="git-action-trigger-message"
      className="fixed z-[var(--z-menu)] w-[340px] max-w-[calc(100vw-16px)] rounded-popup border border-line bg-panel p-3 shadow-popup"
      data-git-action-trigger-prompt
      style={{ left: position.left, top: position.top }}
    >
      {position.anchored ? (
        <span
          aria-hidden="true"
          className={`pointer-events-none absolute h-2.5 w-2.5 rotate-45 border border-line bg-panel ${position.side === 'above' ? 'bottom-[-5px] border-l-0 border-t-0' : 'top-[-5px] border-b-0 border-r-0'}`}
          data-git-action-trigger-arrow
          style={{ left: position.arrowLeft }}
        />
      ) : null}
      <div className="flex items-center gap-2 text-sm font-medium text-fg">
        <Icon name="play" size={14} className="shrink-0 text-accent" />
        <span className="min-w-0 truncate" data-tip={prompt.action.name} title={prompt.action.name}>
          {prompt.action.name}
        </span>
      </div>
      <p
        id="git-action-trigger-message"
        className="mt-2 break-words text-xs text-muted"
        title={message}
      >
        {message}
      </p>
      <div className="mt-3 flex items-center justify-end gap-2">
        <span className="mr-auto text-2xs text-muted">
          {t('git.actions.trigger.promptExpires')}
        </span>
        <button type="button" className={settingsButton + ' cursor-pointer'} onClick={onCancel}>
          {t('git.actions.trigger.cancel')}
        </button>
        <button
          type="button"
          className={settingsButton + ' git-button-primary cursor-pointer'}
          onClick={onRun}
        >
          {t('git.actions.trigger.run')}
        </button>
      </div>
    </div>,
    document.body,
  )
}
