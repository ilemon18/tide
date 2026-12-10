import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { patchRows, selectDiffRows, type GitLineSelection } from '../lib/gitLineSelection'
import { budget } from '../lib/memoryBudget'
import { useT } from '../i18n'
import { gitPreviewTooLarge } from '../lib/gitPreview'
import { useSettings } from '../store/settings'
import { FIRST_CHANGE_CONTEXT_ROWS } from './diffScroll'

/** A single bounded diff model and a viewport of DOM rows; no CodeMirror state for history. */
export function GitPatchPreview({ patch, split = false, onSelection, skipped = false, small = true, reveal }: {
  patch: string; skipped?: boolean; small?: boolean; split?: boolean; onSelection?: (lines: GitLineSelection[]) => void
  /** Bumped when an explicit open asks to land on the first change; ordinary refreshes keep the position. */
  reveal?: number
}) {
  const fontSize = useSettings(s => s.fontSize), rowHeight = Math.max(22, Math.ceil(fontSize * 1.6))
  const t = useT(), limitKey = useSettings(s => `${s.gitDiffPreviewBytes}:${s.gitDiffPreviewLines}:${s.lightweightMode}`)
  const limited = useMemo(() => skipped || small && gitPreviewTooLarge(patch, budget.gitPreviewBytes(), budget.gitPreviewLines()), [patch, skipped, small, limitKey])
  const rows = useMemo(() => limited ? [] : patchRows(patch, budget.diffRows()), [patch, limited])
  const offsets = useMemo(() => { const offsets = [0]; for (const row of rows) offsets.push(offsets[offsets.length - 1] + (!split && row.changed && row.oldText !== null && row.newText !== null ? rowHeight * 2 : rowHeight)); return offsets }, [rows, split, rowHeight])
  const ref = useRef<HTMLDivElement>(null)
  const [viewport, setViewport] = useState({ top: 0, height: 400 })
  const [selected, setSelected] = useState<Set<number>>(new Set())
  const anchor = useRef<number | null>(null)
  useEffect(() => { setSelected(new Set()); anchor.current = null; onSelection?.([]) }, [patch, onSelection])
  // Rows above the first change, from the same offset table the viewport slices with: no layout read needed.
  const revealed = useRef(0)
  useLayoutEffect(() => {
    const node = ref.current
    if (!reveal || !node || reveal === revealed.current || rows.length === 0) return
    revealed.current = reveal
    const first = rows.findIndex(row => row.changed)
    if (first < 0) return
    // Walk back over real code rows: a hunk header is a rendered row but not context above the change.
    let contextTop = 0
    let remaining = FIRST_CHANGE_CONTEXT_ROWS
    for (let index = first - 1; index >= 0 && remaining > 0; index -= 1) {
      if (rows[index].header) continue
      contextTop = offsets[index]
      remaining -= 1
    }
    if (remaining > 0) contextTop = 0
    const top = Math.min(offsets[rows.length], contextTop)
    node.scrollTop = Math.max(0, Math.min(top, offsets[rows.length] - node.clientHeight))
    setViewport(current => (current.top === node.scrollTop ? current : { ...current, top: node.scrollTop }))
  }, [reveal, rows, offsets])
  useEffect(() => {
    const node = ref.current; if (!node) return
    const observe = new ResizeObserver(() => setViewport(current => ({ ...current, height: node.clientHeight })))
    observe.observe(node); return () => observe.disconnect()
  }, [])
  const choose = (index: number, gesture: { ctrlKey: boolean; metaKey: boolean; shiftKey: boolean }) => {
    if (!onSelection) return
    const next = selectDiffRows(selected, anchor.current, index, gesture, row => Boolean(rows[row]?.changed))
    anchor.current = next.anchor; setSelected(next.selected)
    onSelection([...next.selected].sort((a, b) => a - b).map(index => ({ oldLine: rows[index].oldLine, newLine: rows[index].newLine })))
  }
  const at = (y: number) => { let lo = 0, hi = rows.length; while (lo < hi) { const mid = (lo + hi) >>> 1; if (offsets[mid] < y) lo = mid + 1; else hi = mid } return lo }
  const start = Math.max(0, at(viewport.top) - 12)
  const end = Math.min(rows.length, at(viewport.top + viewport.height) + 12)
  const cell = (index: number, side: 'old' | 'new') => {
    const row = rows[index]; const old = side === 'old'
    const text = old ? row.oldText : row.newText, line = old ? row.oldLine : row.newLine
    const tone = row.changed ? old ? 'bg-diff-del text-danger' : 'bg-diff-add text-success' : 'text-fg/90'
    const pinBg = selected.has(index) ? 'bg-row-selected' : text === null ? 'bg-bg' : row.changed ? old ? 'bg-diff-del' : 'bg-diff-add' : 'bg-bg'
    return <div className={`flex min-w-0 flex-1 ${selected.has(index) ? 'bg-row-selected text-fg' : text === null ? 'bg-panel-alt/40' : tone}`}>
      <span className={`code-line-pin w-12 shrink-0 select-none pr-2 text-right text-muted/65 ${pinBg}`}>{line ?? ''}</span>
      <span className="whitespace-pre pr-4">{text ?? ''}</span>
    </div>
  }
  if (limited) return <div className="min-h-0 flex-1 p-4 text-xs text-muted">{t('diff.previewTooLarge')}</div>
  return <div ref={ref} className="diff-selectable min-h-0 min-w-0 flex-1 overflow-auto font-mono" style={{ fontSize }} onScroll={event => { const top = event.currentTarget.scrollTop; setViewport(current => ({ ...current, top })) }}>
    <div className="w-max min-w-full" style={{ height: offsets[rows.length], position: 'relative' }}>
      <div style={{ position: 'absolute', top: offsets[start], left: 0, right: 0 }}>
        {rows.slice(start, end).map((row, local) => { const index = start + local
          return <div key={index} role="row" aria-selected={onSelection ? selected.has(index) : undefined}
            tabIndex={onSelection && row.changed ? 0 : undefined} style={{ minHeight: rowHeight, lineHeight: `${rowHeight}px` }}
            className={`flex ${onSelection && row.changed ? 'cursor-text' : ''}`}
            onMouseDown={event => { if (onSelection && (event.ctrlKey || event.metaKey || event.shiftKey)) event.preventDefault() }}
            onClick={event => choose(index, event)} onKeyDown={event => { if (event.key === ' ' || event.key === 'Enter') { event.preventDefault(); choose(index, event) } }}>
            {row.header ? <span className="w-full select-none bg-panel-alt/60 px-3 text-muted">{row.header}</span>
              : split ? <>{cell(index, 'old')}<div className="w-px shrink-0 bg-line" />{cell(index, 'new')}</>
                : <div className={`w-full ${selected.has(index) ? 'bg-row-selected text-fg' : ''}`}>
                    {row.changed && row.oldText !== null ? <div className={`flex ${selected.has(index) ? '' : 'bg-diff-del text-danger'}`}>
                      <span className={`code-line-pin flex shrink-0 ${selected.has(index) ? 'bg-row-selected' : 'bg-diff-del'}`}>
                        <span className="w-10 shrink-0 select-none pr-1 text-right text-muted/65">{row.oldLine}</span>
                        <span className="w-10 shrink-0" />
                        <span className="w-5 select-none">−</span>
                      </span>
                      <span className="whitespace-pre pr-4">{row.oldText}</span>
                    </div> : null}
                    {row.newText !== null ? <div className={`flex ${row.changed && !selected.has(index) ? 'bg-diff-add text-success' : 'text-fg/90'}`}>
                      <span className={`code-line-pin flex shrink-0 ${selected.has(index) ? 'bg-row-selected' : row.changed ? 'bg-diff-add' : 'bg-bg'}`}>
                        <span className="w-10 shrink-0 select-none pr-1 text-right text-muted/65">{row.changed ? '' : row.oldLine}</span>
                        <span className="w-10 shrink-0 select-none pr-1 text-right text-muted/65">{row.newLine}</span>
                        <span className="w-5 select-none">{row.changed ? '+' : ' '}</span>
                      </span>
                      <span className="whitespace-pre pr-4">{row.newText}</span>
                    </div> : null}
                  </div>}
          </div> })}
      </div>
    </div>
  </div>
}
