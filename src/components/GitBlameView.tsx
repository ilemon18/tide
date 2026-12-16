import { useEffect, useMemo, useRef, useState } from 'react'
import { api, errorCode, errorText, type GitFileBlame } from '../lib/ipc'
import { budget, lightMemory } from '../lib/memoryBudget'
import { useT } from '../i18n'
import { useTabs } from '../store/tabs'
import { useSettings } from '../store/settings'
import { jumpToGitCommit } from '../lib/gitGraphState'
import { useRafViewport } from './useRafViewport'

export function GitBlameView({ root, rel, sha = null, staged = false }: { root: string; rel: string; sha?: string | null; staged?: boolean }) {
  const t = useT()
  const fontSize = useSettings(s => s.fontSize) ?? 14
  const rowHeight = Math.max(24, Math.ceil(fontSize * 1.6))
  const [data, setData] = useState<GitFileBlame | null>(null), [error, setError] = useState('')
  const ref = useRef<HTMLDivElement>(null)
  const { viewport } = useRafViewport(ref, [data, rowHeight])
  /** Ranges arrive in line order, but sorting keeps the lookup correct if the backend changes. */
  const ranges = useMemo(
    () => (data ? [...data.ranges].sort((left, right) => left.startLine - right.startLine) : []),
    [data],
  )
  useEffect(() => {
    const id = `blame:${crypto.randomUUID()}`; let alive = true
    setData(null); setError('')
    void api.gitGraphBlame(root, id, sha, rel, lightMemory(), staged).then(data => { if (alive) setData(data) })
      .catch(error => { if (alive && errorCode(error) !== 'git.readCancelled') setError(errorText(error)) })
    return () => { alive = false; void api.gitCancelRead(id).catch(() => {}) }
  }, [root, rel, sha, staged])
  if (error) return <div className="p-4 text-xs text-danger">{error}</div>
  if (!data) return <div className="p-4 text-xs text-muted">{t('diff.loading')}</div>
  const start = Math.max(0, Math.floor(viewport.top / rowHeight) - 10)
  const end = Math.min(data.lines.length, Math.ceil((viewport.top + viewport.height) / rowHeight) + 10)
  /** Last range starting at or before `line`; ranges are sorted and disjoint. */
  const rangeFor = (line: number) => {
    let low = 0
    let high = ranges.length - 1
    let found: (typeof ranges)[number] | null = null
    while (low <= high) {
      const mid = (low + high) >>> 1
      const range = ranges[mid]
      if (range.startLine <= line) {
        found = range
        low = mid + 1
      } else {
        high = mid - 1
      }
    }
    return found && line < found.startLine + found.lineCount ? found : null
  }
  return <div className="flex min-h-0 flex-1 flex-col">{data.truncated ? <p className="px-3 text-xs text-warning">{t('diff.truncated')}</p> : null}
    <div ref={ref} className="min-h-0 flex-1 overflow-auto text-xs">
      <div className="relative w-max min-w-full" style={{ height: data.lines.length * rowHeight }}><div className="absolute inset-x-0" style={{ top: start * rowHeight }}>
        {data.lines.slice(start, end).map((text, local) => { const index = start + local, range = rangeFor(index + 1)
          return <div key={index} className="blame-row flex w-max min-w-full items-center hover:bg-hover" style={{ height: rowHeight }}>
            <div className="code-line-pin flex shrink-0 items-center">
              <button className="flex min-w-0 shrink-0 items-center gap-2 border-r border-line px-2 text-left text-muted hover:text-accent" style={{ width: budget.gitBlameMetaWidth() }} title={range ? range.uncommitted ? t('git.graph.working') : [range.sha, `${range.author}${range.authorEmail ? ` <${range.authorEmail}>` : ''}`, range.summary].filter(Boolean).join('\n') : undefined}
                onClick={() => { if (range) jumpToGitCommit(root, range.uncommitted ? '*' : range.sha); useTabs.getState().openGitGraph(root) }}><span className="shrink-0 font-mono">{range?.uncommitted ? '*' : range?.sha.slice(0, 8)}</span><span className="min-w-0 flex-1 truncate">{range?.uncommitted ? t('git.graph.working') : range?.author}</span></button>
              <span className="w-12 shrink-0 pr-2 text-right text-muted/60">{index + 1}</span>
            </div>
            <span className="diff-selectable whitespace-pre pr-4 font-mono" style={{ fontSize }}>{text}</span>
          </div> })}
      </div></div>
    </div>
  </div>
}
