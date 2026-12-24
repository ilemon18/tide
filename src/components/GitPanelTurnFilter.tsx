import { useEffect, useMemo, useRef, useState } from 'react'
import { useShallow } from 'zustand/react/shallow'
import { useT } from '../i18n'
import { latestChangeMessage, turnFileScope, type TurnFilter } from '../lib/agentTurnChanges'
import { api, type GitFile } from '../lib/ipc'
import { useAgent } from '../store/agent'
import { useGit } from '../store/git'
import { useTabs } from '../store/tabs'
import { Icon } from './Icon'

/** Keep only the source IDs in Git. Undo and paging must never leave a frozen copy of a turn. */
function sourceChanges(state: ReturnType<typeof useAgent.getState>, target: TurnFilter) {
  const chat = state.chats[target.chatId]
  if (!chat || chat.root !== target.root || chat.status === 'running' || state.pages[target.chatId]?.hasLater) return
  const owner = latestChangeMessage(chat.messages)
  if (owner?.id === target.messageId && !owner.changes?.revertedAt) return owner.changes
}

export function useGitPanelTurn() {
  const target = useGit(s => s.turnFilter)
  const changes = useAgent(s => target ? sourceChanges(s, target) : undefined)
  const turn = useMemo(() => {
    if (!target || !changes) return
    const scope = turnFileScope(changes)
    if (scope.files.length) return { target, changes, ...scope }
  }, [target, changes])
  useEffect(() => {
    const git = useGit.getState()
    if (target && !turn && git.turnFilter === target) git.setTurnFilter(null)
  }, [target, turn])
  return turn
}

export type PanelTurn = NonNullable<ReturnType<typeof useGitPanelTurn>>

export function isCurrentTurn(turn: PanelTurn) {
  return useGit.getState().turnFilter === turn.target && sourceChanges(useAgent.getState(), turn.target) === turn.changes
}

type Groups = { staged: GitFile[]; changes: GitFile[]; conflicts: GitFile[] }

/** Only read files in the filtered Git list. Coalesce watcher bursts, including edits that keep XY unchanged. */
export function useTurnReview(turn: PanelTurn | undefined, groups: Groups, head?: string) {
  const revision = useGit(s => turn ? s.revisions[turn.target.root] : undefined)
  const dirty = useTabs(useShallow(s => turn ? s.tabs.filter(tab =>
    tab.root === turn.target.root && (tab.kind === 'file' || tab.kind === 'diff') &&
    tab.dirty && turn.paths.has(tab.rel)).map(tab => tab.rel) : []))
  const files = useMemo(() => {
    if (!turn) return []
    const visible = new Set([...groups.staged, ...groups.changes, ...groups.conflicts].map(file => file.path))
    return turn.files.filter(file => visible.has(file.path) || file.oldPath && visible.has(file.oldPath))
  }, [turn, groups])
  const request = useMemo(() => {
    if (!turn || !files.length || turn.changes.stale || !turn.changes.snapshot.afterWorktree) return
    return { root: turn.target.root, snapshot: turn.changes.snapshot, files, head, revision }
  }, [turn, files, head, revision])
  const [result, setResult] = useState<{ request: typeof request; paths?: string[] }>()
  const reading = useRef<Promise<void> | undefined>(undefined)
  useEffect(() => {
    if (!request) {
      setResult(undefined)
      return
    }
    let active = true
    const timer = setTimeout(async () => {
      await reading.current
      if (!active) return
      reading.current = api.gitTurnReviewPaths(request.root, request.snapshot, request.files, Boolean(request.head))
        .then(paths => { if (active) setResult({ request, paths }) })
        .catch(() => { if (active) setResult({ request }) })
    }, 150)
    return () => { active = false; clearTimeout(timer) }
  }, [request])

  return useMemo(() => {
    const paths = new Set<string>()
    let count = 0
    const pending = !!request && result?.request !== request
    const current = request && result?.request === request ? result.paths : undefined
    const unavailable = !!files.length && !pending && !current
    if (files.length) {
      const staged = new Set(groups.staged.map(file => file.path))
      const changed = new Set(groups.changes.map(file => file.path))
      const flagged = new Set([...dirty, ...groups.conflicts.map(file => file.path), ...(current ?? [])])
      for (const file of files) {
        const sides = file.oldPath ? [file.path, file.oldPath] : [file.path]
        if (sides.some(path => flagged.has(path)) ||
          (sides.some(path => staged.has(path)) && sides.some(path => changed.has(path)))) {
          count++
          for (const path of sides) paths.add(path)
        }
      }
    }
    return { paths, count, unavailable, pending, empty: files.length === 0 }
  }, [files, dirty, groups, request, result])
}

export function GitPanelTurnFilter({ turn, outside, review, operation }: {
  turn: PanelTurn
  outside: number
  review: ReturnType<typeof useTurnReview>
  operation: boolean
}) {
  const t = useT()
  return (
    <div className="mx-2 mb-1.5 space-y-1 rounded-[var(--r-row)] border border-line-soft bg-hover px-2 py-1.5 text-2xs">
      <div className="flex flex-wrap items-center gap-x-1 gap-y-0.5">
        {review.pending
          ? <Icon name="spinner" size={12} className="shrink-0 animate-spin text-accent" />
          : <Icon name="filter" size={12} className="shrink-0 text-accent" />}
        <span className="font-semibold text-fg">{t('git.turn.files', { count: turn.files.length })}</span>
        <button type="button" className="ml-auto cursor-pointer text-accent hover:underline"
          onClick={() => useGit.getState().setTurnFilter(null)}>{t(operation ? 'git.turn.showAllToContinue' : 'git.turn.showAll')}</button>
      </div>
      {turn.changes.truncated && <div className="text-warning">{t('git.turn.truncated')}</div>}
      <div className="text-muted">{t(review.empty ? 'git.turn.empty' : 'git.turn.lineHint')}</div>
      <div aria-live="polite" className="space-y-1 text-warning">
        {review.unavailable && <div>{t('git.turn.unavailable')}</div>}
        {review.count > 0 && <div>{t('git.turn.reviewCount', { count: review.count })}</div>}
        {outside > 0 && <div>{t('git.turn.outside', { count: outside })}</div>}
      </div>
    </div>
  )
}
