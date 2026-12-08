import { useCallback, useEffect, useMemo, useState } from 'react'
import type { EditorState } from '@codemirror/state'
import { getSearchQuery } from '@codemirror/search'
import { editorStateKey, useTabs, type TabGroupId } from '../store/tabs'
import { getEditorState } from '../editor/stateCache'
import { getLinkedView } from '../editor/mirror'
import { resolveLang } from '../editor/languages'
import { outlineFor, type OutlineSymbol } from '../editor/outline'
import { signals } from '../editor/signals'
import { subscribeSearchQuery } from '../editor/searchMarks'
import { useT } from '../i18n'

/**
 * Structure and find ticks on the editor's right edge, between the scrollbar strip and the conflict ruler.
 * Symbols come from the same outline as the Structure panel; search ticks read the live
 * SearchQuery from the pane's EditorState. Clicking a tick activates this pane and tab, then jumps.
 *
 * The ruler is deliberately read-only decoration: it never parses by itself beyond the debounced
 * outline pass and stays off preview tabs, which show no editor.
 */

/** A denser ruler reads as a solid bar, so drop the deepest symbols beyond this budget. */
const MAX_SYMBOL_TICKS = 240
const MAX_SEARCH_TICKS = 200
/** Many hits on one line must not turn one keystroke into a whole-document walk. */
const SEARCH_SCAN_STEPS = 4000
/** Same scan guard as the find bar's counter: past this size only typing the query is cheap. */
const SEARCH_SCAN_LIMIT = 1024 * 1024
/** Matches the Structure panel's keystroke debounce. */
const RECOMPUTE_DELAY = 260
/** Keep top-level declarations and their members; deeper keys would fill the column with leaves. */
const MAX_DEPTH = 2

type Props = {
  tabId: string
  groupId: TabGroupId
  /** Path used for language resolution; external tabs pass their file name. */
  path: string
}

type Tick = { line: number; depth: number; name: string }

function flattenSymbols(symbols: OutlineSymbol[], depth = 0, out: Tick[] = []): Tick[] {
  for (const symbol of symbols) {
    if (depth <= MAX_DEPTH) out.push({ line: symbol.line, depth, name: symbol.name })
    flattenSymbols(symbol.children, depth + 1, out)
  }
  return out
}

export function SymbolRuler({ tabId, groupId, path }: Props) {
  const t = useT()
  const langKey = resolveLang(path)?.key ?? null
  const stateEpoch = useTabs((s) => s.stateEpoch)
  const [state, setState] = useState<EditorState | null>(null)
  const [ticks, setTicks] = useState<Tick[]>([])
  const [searchVersion, setSearchVersion] = useState(0)

  const readState = useCallback(() => {
    const snapshot = useTabs.getState()
    const key = editorStateKey(tabId, groupId, snapshot.groups)
    // A split's mirror state lives only in its own view (the cache keeps canonical states).
    // The linked view is authoritative while mounted and empty during a tab switch, so a switch
    // never paints the previous file's ticks; the cache covers the pre-link first mount.
    return getLinkedView(tabId, groupId)?.state ?? getEditorState(key)
  }, [tabId, groupId])

  const recompute = useCallback(() => {
    const next = readState()
    setState(next)
    setTicks(next ? flattenSymbols(outlineFor(next, langKey).symbols) : [])
  }, [readState, langKey])

  // A different file/pane (or a disk reload) recomputes now; keystrokes wait for the debounce below.
  useEffect(() => {
    recompute()
  }, [recompute, stateEpoch])

  useEffect(() => {
    let timer: number | null = null
    const schedule = (id: string) => {
      if (id !== tabId) return
      if (timer !== null) window.clearTimeout(timer)
      timer = window.setTimeout(() => {
        timer = null
        recompute()
      }, RECOMPUTE_DELAY)
    }
    const offDirty = signals.subscribeOutlineDirty(schedule)
    const offReady = signals.subscribeOutlineReady((id) => {
      if (id === tabId) recompute()
    })
    return () => {
      offDirty()
      offReady()
      if (timer !== null) window.clearTimeout(timer)
    }
  }, [tabId, recompute])

  // The find bar changes only the search state: refresh the marks, not the outline.
  useEffect(
    () =>
      subscribeSearchQuery(() => {
        setState(readState())
        setSearchVersion((version) => version + 1)
      }),
    [readState],
  )

  const lines = state?.doc.lines ?? 0

  const searchMatches = useMemo(() => {
    if (!state || state.doc.length > SEARCH_SCAN_LIMIT) return []
    const query = getSearchQuery(state)
    if (!query.search) return []
    const found = new Set<number>()
    let scanned = 0
    try {
      const cursor = query.getCursor(state)
      for (let step = cursor.next(); !step.done; step = cursor.next()) {
        found.add(state.doc.lineAt(step.value.from).number)
        scanned += 1
        if (found.size >= MAX_SEARCH_TICKS || scanned >= SEARCH_SCAN_STEPS) break
      }
    } catch {
      return [] // Invalid regex: the find bar already shows the error state.
    }
    return [...found]
  }, [state, searchVersion])

  // Over budget: keep the shallower declarations first, then draw every tick in line order.
  const shown = useMemo(() => {
    if (ticks.length <= MAX_SYMBOL_TICKS) return ticks
    return [...ticks]
      .sort((a, b) => a.depth - b.depth || a.line - b.line)
      .slice(0, MAX_SYMBOL_TICKS)
      .sort((a, b) => a.line - b.line)
  }, [ticks])

  if (!state || lines < 1 || (shown.length === 0 && searchMatches.length === 0)) return null

  /** Same contract as the diff ruler: activate pane + tab first, because reveal follows the focused pane. */
  const jumpTo = (line: number) => {
    const tabs = useTabs.getState()
    tabs.activate(tabId, groupId)
    tabs.jumpToLine(line)
  }

  const top = (line: number) => `${Math.max(0, Math.min(100, ((line - 1) / lines) * 100))}%`

  return (
    <div className="pointer-events-none absolute inset-y-0 right-[12px] w-[8px] overflow-hidden">
      {shown.map((tick, index) => (
        <button
          key={`${tick.line}:${index}`}
          onClick={() => jumpTo(tick.line)}
          data-tip={tick.name}
          aria-label={tick.name}
          tabIndex={-1}
          className={`pointer-events-auto absolute right-0 h-[2px] cursor-pointer rounded-[1px] transition-colors duration-fast hover:bg-accent ${
            tick.depth === 0 ? 'w-[6px] bg-fg/35' : tick.depth === 1 ? 'w-[4px] bg-fg/25' : 'w-[3px] bg-fg/20'
          }`}
          style={{ top: top(tick.line) }}
        >
          {/* 2px tall is hard to hit: pad the click target above and below */}
          <span className="absolute -top-[2px] -bottom-[2px] left-0 right-0" />
        </button>
      ))}
      {searchMatches.map((line) => (
        <button
          key={`search:${line}`}
          onClick={() => jumpTo(line)}
          data-tip={t('ruler.rangeSingle', { from: line })}
          aria-label={t('ruler.rangeSingle', { from: line })}
          tabIndex={-1}
          className="pointer-events-auto absolute left-0 h-[3px] w-[2px] cursor-pointer rounded-[1px] bg-warning/80 hover:bg-warning"
          style={{ top: top(line) }}
        >
          <span className="absolute -top-[2px] -bottom-[2px] left-0 right-0" />
        </button>
      ))}
    </div>
  )
}
