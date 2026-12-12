import { useT } from '../i18n'

export function GitTrackingBadges({ ahead = 0, behind = 0 }: { ahead?: number; behind?: number }) {
  const t = useT()
  if (!ahead && !behind) return null
  const tracking = [
    ahead ? t('git.graph.aheadCount', { count: ahead }) : '',
    behind ? t('git.graph.behindCount', { count: behind }) : '',
  ].filter(Boolean).join(', ')
  return <span className="inline-flex shrink-0 items-center gap-1" aria-label={tracking} title={tracking}>
    {ahead ? <span data-tracking="ahead" title={t('git.graph.aheadCount', { count: ahead })} className="inline-flex items-center gap-0.5 rounded border border-success/35 bg-success/10 px-1 text-2xs font-semibold tabular-nums text-success">↑{ahead}</span> : null}
    {behind ? <span data-tracking="behind" title={t('git.graph.behindCount', { count: behind })} className="inline-flex items-center gap-0.5 rounded border border-warning/40 bg-warning/10 px-1 text-2xs font-semibold tabular-nums text-warning">↓{behind}</span> : null}
  </span>
}
