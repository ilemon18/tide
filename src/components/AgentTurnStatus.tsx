import { memo, useEffect, useState } from 'react'
import type { AgentMessage } from '../store/agent'
import { useT } from '../i18n'
import { elapsedSeconds, formatAgentDuration } from '../lib/agentDuration'
import { AgentSpinner } from './AgentSpinner'

type Props = {
  completion?: AgentMessage['completion']
  durationMs?: number
  completedAt?: number
  waiting: boolean
  running: boolean
  startedAt?: number
  /** Wall clock of the last turn event; a long gap is silence, not necessarily a hang. */
  lastEventAt?: number
}

/** Seconds without any event that make a running turn look stalled. */
const STALL_SECONDS = 20

/** Local wall-clock label used by the reply footer and the status line. */
export function formatClockTime(value: number): string {
  const date = new Date(value)
  return `${String(date.getHours()).padStart(2, '0')}:${String(date.getMinutes()).padStart(2, '0')}`
}

const shortDateTimeFormatters = new Map<string, Intl.DateTimeFormat>()

/** Local short date/time for user transcript markers, following the active UI locale. */
export function formatMessageDateTime(value: number, locale?: string): string {
  const date = new Date(value)
  if (!Number.isFinite(date.getTime())) return ''
  const key = locale ?? ''
  let formatter = shortDateTimeFormatters.get(key)
  if (!formatter) {
    formatter = new Intl.DateTimeFormat(locale, {
      month: 'short',
      day: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
      hourCycle: 'h23',
    })
    shortDateTimeFormatters.set(key, formatter)
  }
  return formatter.format(date)
}

/** One clock per live turn; completed history never invents a missing duration.
 *
 * Keep the status input primitive. Assistant message objects are replaced for every streamed
 * markdown/tool update; accepting the whole message here would make the footer participate in
 * those renders and can make the live status line flash.
 */
export const AgentTurnStatus = memo(function AgentTurnStatus({
  completion,
  durationMs,
  completedAt: completedAtValue,
  waiting,
  running,
  startedAt,
  lastEventAt,
}: Props) {
  const t = useT()
  const [, tick] = useState(0)
  useEffect(() => {
    if (!running) return
    const timer = setInterval(() => tick(value => value + 1), 1000)
    return () => clearInterval(timer)
  }, [running])
  if (!running && !completion) return null
  const duration = running ? formatAgentDuration(startedAt ? elapsedSeconds(startedAt) : 0)
    : durationMs === undefined ? null : formatAgentDuration(durationMs / 1000)
  // A model that is thinking emits nothing; saying so turns an apparent freeze into a status.
  const silent = running && lastEventAt ? Math.floor((Date.now() - lastEventAt) / 1000) : 0
  const stalled = silent >= STALL_SECONDS
  const completedAt = !running && completedAtValue !== undefined ? new Date(completedAtValue) : null
  const completionTime = completedAt && Number.isFinite(completedAt.getTime())
    ? formatClockTime(completedAt.getTime())
    : null
  const tone = running
    ? waiting || stalled ? 'text-warning' : 'text-fg/85'
    : completion === 'failed' ? 'text-danger' : 'text-muted'
  return <div role="status" className={`flex min-h-5 items-center gap-1.5 text-2xs tabular-nums ${tone}`}>
    {running ? <AgentSpinner /> : null}
    <span>{running
      // A pending approval blocks the turn on the user; that outranks "no output" and must stay visible.
      ? waiting
        ? t('agent.permission.waiting')
        : stalled
          ? t('agent.working.silent', { seconds: silent })
          : t('agent.working')
      : t(`agent.completion.${completion!}`)}{duration ? ` · ${t('agent.completion.duration', { duration })}` : ''}{completionTime ? ` · ${completionTime}` : ''}</span>
  </div>
}, (previous, next) =>
  previous.completion === next.completion &&
  previous.durationMs === next.durationMs &&
  previous.completedAt === next.completedAt &&
  previous.waiting === next.waiting &&
  previous.running === next.running &&
  previous.startedAt === next.startedAt &&
  previous.lastEventAt === next.lastEventAt,
)
