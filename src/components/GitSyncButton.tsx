import { useT } from '../i18n'
import type { GitStatus } from '../lib/ipc'
import { useGit } from '../store/git'
import { Icon } from './Icon'

export function GitSyncButton({ root, status, busy }: {
  root: string
  status: GitStatus
  busy: string | null
}) {
  const t = useT()
  const disabled = busy !== null || Boolean(status.operation)
  const syncing = busy === 'pull' || busy === 'push' || busy === 'fetch'
  const attention = status.conflicts.length > 0 || Boolean(status.operation)
  const tip = t(attention ? 'status.syncConflictTip' : 'status.syncTip')

  return (
    <button
      type="button"
      onClick={() => { if (!disabled) void useGit.getState().sync(root) }}
      aria-disabled={disabled}
      aria-label={tip}
      data-tip={tip}
      className="flex h-[22px] min-w-[22px] shrink-0 items-center justify-center gap-1 rounded-[var(--r-row)] px-1 text-muted transition-colors duration-fast hover:bg-hover hover:text-fg aria-disabled:cursor-not-allowed aria-disabled:opacity-40 aria-disabled:hover:bg-transparent aria-disabled:hover:text-muted"
    >
      <Icon name="sync" size={14} className={`${syncing ? 'motion-safe:animate-spin' : ''} ${attention ? 'text-warning' : ''}`} />
      {!attention && (status.ahead > 0 || status.behind > 0) && (
        <span className="whitespace-nowrap text-2xs tabular-nums">{status.behind}↓ {status.ahead}↑</span>
      )}
    </button>
  )
}
