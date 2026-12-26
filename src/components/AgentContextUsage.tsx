import { lazy, Suspense, useEffect, useId, useRef, useState } from 'react'
import { useAgent } from '../store/agent'
import { useT } from '../i18n'
import type { AgentUsage } from '../lib/ipc'
import { agentContextPercent, formatAgentTokens, remainingContextTokens } from '../lib/agentUsage'
import { Icon } from './Icon'

const AgentContextDialog = lazy(() => import('./AgentContextDialog'))

type Props = {
  chatId: string
  continuingPlan?: boolean
}

export function AgentContextUsage({ chatId, continuingPlan }: Props) {
  const t = useT()
  const [manage, setManage] = useState(false)
  const [showDetails, setShowDetails] = useState(false)
  const containerRef = useRef<HTMLDivElement>(null)
  const buttonRef = useRef<HTMLButtonElement>(null)
  const detailsId = useId()
  const sessionUsage = useAgent(s => s.chats[chatId]?.sessionUsage)
  const cumulative = sessionUsage
  const latest = useAgent(s => s.chats[chatId]?.currentContext)
  const running = useAgent(s => s.chats[chatId]?.status === 'running')
  const contextWindow = latest?.contextWindow

  useEffect(() => {
    if (!showDetails) return
    const onPointerDown = (event: PointerEvent) => {
      if (event.target instanceof Node && !containerRef.current?.contains(event.target)) {
        setShowDetails(false)
      }
    }
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return
      event.preventDefault()
      event.stopPropagation()
      setShowDetails(false)
      buttonRef.current?.focus()
    }
    document.addEventListener('pointerdown', onPointerDown)
    document.addEventListener('keydown', onKeyDown, true)
    return () => {
      document.removeEventListener('pointerdown', onPointerDown)
      document.removeEventListener('keydown', onKeyDown, true)
    }
  }, [showDetails])

  const remaining = remainingContextTokens(latest)
  const percent = agentContextPercent(latest)
  const statusClass =
    percent === undefined ? 'empty' : percent < 60 ? 'success' : percent < 85 ? 'warning' : 'danger'
  const summary = `${t('agent.context.label')} ${
    percent === undefined
      ? t('agent.context.unavailable')
      : t('agent.context.percentValue', { percent })
  }`

  return (
    <div ref={containerRef} className="token-budget">
      <button
        ref={buttonRef}
        type="button"
        className={`token-summary ${statusClass}`}
        onClick={() => setShowDetails(open => !open)}
        title={summary}
        aria-label={summary + ' · ' + t('agent.context.tokenDetails')}
        aria-expanded={showDetails}
        aria-controls={showDetails ? detailsId : undefined}
      >
        <svg width="18" height="18" viewBox="0 0 20 20" fill="none" aria-hidden="true">
          <circle
            className="token-progress-track"
            cx="10"
            cy="10"
            r="7"
            strokeWidth="2.5"
          />
          <circle
            className="token-progress-value"
            cx="10"
            cy="10"
            r="7"
            pathLength="100"
            strokeWidth="2.5"
            strokeDasharray={`${percent ?? 0} 100`}
            transform="rotate(-90 10 10)"
          />
        </svg>
      </button>

      {showDetails && (
        <div id={detailsId} className="token-details">
          <div className="details-header">
            <span>{t('agent.usage.title')}</span>
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                aria-label={t('agent.context.compactNow')}
                disabled={running}
                className="text-2xs text-muted transition-colors duration-fast hover:text-accent disabled:cursor-not-allowed disabled:opacity-40"
                onClick={() => {
                  setShowDetails(false)
                  buttonRef.current?.focus()
                  void useAgent.getState().sendMessage(chatId, { text: '/compact', mentions: [] })
                }}
              >
                {t('agent.context.compactNow')}
              </button>
              <button
                type="button"
                aria-label={t('tabs.close')}
                className="close-btn"
                onClick={() => {
                  setShowDetails(false)
                  buttonRef.current?.focus()
                }}
              >
                <Icon name="close" size={12} />
              </button>
            </div>
          </div>
          <div className="usage-section">
            <div className="usage-section-title">{summary}</div>
            <div className="breakdown-list">
              <ContextRow
                label={t('agent.context.used')}
                value={
                  latest?.contextTokens !== undefined ? formatAgentTokens(latest.contextTokens) : t('agent.context.unavailable')
                }
              />
              <ContextRow
                label={t('agent.context.remaining')}
                value={remaining === undefined ? t('agent.context.unavailable') : formatAgentTokens(remaining)}
              />
              <ContextRow
                label={t('agent.context.window')}
                value={
                  contextWindow !== undefined
                    ? formatAgentTokens(contextWindow)
                    : t('agent.context.unavailable')
                }
              />
            </div>
            <button
              type="button"
              className="mx-3 my-2 flex h-7 w-[calc(100%-1.5rem)] items-center justify-center rounded-[var(--r-control)] ui-filled bg-panel-alt text-xs text-fg hover:bg-hover"
              aria-haspopup="dialog"
              onClick={() => {
                setShowDetails(false)
                buttonRef.current?.focus()
                setManage(true)
              }}
            >
              {t('agent.context.manage')}
            </button>
          </div>
          {cumulative ? <UsageSection title={t('agent.usage.cumulative')} usage={cumulative} /> : null}
        </div>
      )}
      {manage && (
        <Suspense fallback={null}>
          <AgentContextDialog key={chatId} chatId={chatId} continuingPlan={continuingPlan} onClose={() => setManage(false)} />
        </Suspense>
      )}
    </div>
  )
}

function ContextRow({ label, value }: { label: string; value: string }) {
  return (
    <div className="breakdown-item">
      <span className="label">{label}</span>
      <span className="tokens">{value}</span>
    </div>
  )
}

function UsageSection({ title, usage }: { title: string; usage: AgentUsage }) {
  const t = useT()
  const rows: Array<[string, string]> = [
    [t('agent.usage.input'), formatAgentTokens(usage.inputTokens)],
    [t('agent.usage.cachedInput'), formatAgentTokens(usage.cachedInputTokens)],
    [t('agent.usage.cacheWrite'), formatAgentTokens(usage.cacheWriteInputTokens)],
    [t('agent.usage.output'), formatAgentTokens(usage.outputTokens)],
    [t('agent.usage.reasoning'), formatAgentTokens(usage.reasoningOutputTokens)],
    [t('agent.usage.total'), formatAgentTokens(usage.totalTokens)],
  ]
  return (
    <div className="usage-section">
      <div className="usage-section-title">
        {title}
      </div>
      <div className="breakdown-list">
        {rows.map(([label, value]) => (
          <div key={label} className="breakdown-item">
            <span className="label">{label}</span>
            <span className="tokens">{value}</span>
          </div>
        ))}
      </div>
    </div>
  )
}
