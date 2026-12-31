import { dragFrame } from '../lib/dragFrame'
import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type ReactNode,
  type RefObject,
} from 'react'
import { flushSync } from 'react-dom'
import { EditorState } from '@codemirror/state'
import { foldedRanges } from '@codemirror/language'
import { EditorView, keymap } from '@codemirror/view'
import { api, errorText } from '../lib/ipc'
import type { Tab } from '../store/tabs'
import { useTabs } from '../store/tabs'
import { useGit } from '../store/git'
import { useSettings } from '../store/settings'
import { basename } from '../lib/paths'
import type { SyntaxColors } from '../theme/palettes'
import { LINE_NUMBER_FONT_SIZE } from '../theme/cmTheme'
import { diffTokenStyle } from '../theme/syntax'
import { Icon } from './Icon'
import { useT } from '../i18n'
import { FileIcon } from './FileIcon'
import { HIGHLIGHT_MAX_LINES, highlightSide, type LineTokens, type Token } from './diffHighlight'
import { budget } from '../lib/memoryBudget'
import { useMemoryProfile } from '../lib/useMemoryProfile'
import { createDiffScroll } from './diffScroll'
import {
  buildRowOffsets,
  DIFF_CHROME_ROW_HEIGHT,
  diffLineHeight,
  firstChangeTop,
  nearestLineAtOffset,
  sliceForViewport,
  textDisplayColumns,
} from './virtualRows'
import { useRafViewport } from './useRafViewport'
import { loadLanguage } from '../editor/languages'
import { buildBaseExtensions } from '../editor/setup'
import { captureScrollSpot } from '../editor/scrollMemory'
import { lineStartAt } from '../editor/docText'
import { currentThemeExtension, EDITOR_LINE_HEIGHT, reconfigureTheme, themeCompartment } from '../editor/stateCache'
import { GitPatchPreview } from './GitPatchPreview'
import { GitBlameView } from './GitBlameView'
import { selectDiffRows, type GitLineSelection } from '../lib/gitLineSelection'
import { useUi } from '../store/ui'
import { getDiffDraft, registerDiffDraft } from '../lib/diffDraftRegistry'
import { editorText } from '../lib/diskComparison'
import { detectEol } from '../lib/textMeta'
import { Picker } from './Picker'
import { diffChangeLinesEffect, diffChangeLinesExtension, type DiffChangeLine } from './diffLines'

/** Use the same line box as the virtual rows, even when the browser rounds fractional line heights. */
const diffEditorChrome = EditorView.theme({
  '.cm-scroller': { overflowAnchor: 'none' },
  '.cm-scroller .cm-content': { paddingTop: '0', paddingBottom: '0', lineHeight: 'var(--diff-line-height)' },
  '.cm-scroller .cm-line': { height: 'var(--diff-line-height)' },
  '.cm-scroller .cm-lineNumbers .cm-gutterElement': { lineHeight: 'var(--diff-line-height)' },
})

/**
 * Side-by-side diff view (VSCode style). Data comes from git's full-context patch (-U100000): each
 * hunk already carries line numbers for both sides, so splitting on +/-/space yields aligned rows and
 * no diff algorithm is needed in the frontend.
 *
 * Both panes are `flex-1`, so they structurally cannot stack vertically; each pane scrolls horizontally
 * on its own, so a very long line only adds a scrollbar to its own pane (an earlier `minmax(<longest
 * line>ch, 1fr)` squeezed the other side); both panes sync their scroll positions.
 */

type Side = { no: number; text: string } | null

/** One parsed patch row: both sides of an aligned line, or a skipped-run marker. */
export type Row =
  | { kind: 'context' | 'change'; left: Side; right: Side }
  | { kind: 'gap'; count: number }

type Parsed = {
  rows: Row[]
  adds: number
  dels: number
  overLimit: boolean
}

/** One row actually rendered after folding (both panes share it, so row heights stay aligned) */
type DisplayRow =
  | { kind: 'gap'; id: number; count: number }
  | { kind: 'fold'; id: number; count: number; folded: boolean }
  | { kind: 'line'; id: number; left: Side; right: Side; changed: boolean; inline: Inline | null }

const HUNK = /^@@ -(\d+)(?:,\d+)? \+(\d+)(?:,\d+)? @@/
const META =
  /^(diff --git |index |--- |\+\+\+ |new file mode|deleted file mode|old mode |new mode |similarity index|dissimilarity index|rename from |rename to |copy from |copy to )/
/** New file name from the patch header: more accurate than tab.rel for renames / untracked files, used to pick a language pack */
const PATCH_PATH = /^\+\+\+ b\/(.+)$/m
/** Only runs of at least this many unchanged lines offer folding */
const FOLD_MIN = 10
/** Lines longer than this skip inline diff highlighting: the char compare degrades to O(n) and looks meaningless */
const MAX_INTRALINE = 2000

function parsePatch(patch: string, maxRows: number): Parsed {
  const lines = patch.split('\n')
  const rows: Row[] = []
  let oldLine = 0
  let newLine = 0
  let adds = 0
  let dels = 0
  let started = false
  let pendingDel: { no: number; text: string }[] = []
  let pendingAdd: { no: number; text: string }[] = []

  const flush = () => {
    const count = Math.max(pendingDel.length, pendingAdd.length)
    for (let i = 0; i < count; i += 1) {
      rows.push({
        kind: 'change',
        left: pendingDel[i] ?? null,
        right: pendingAdd[i] ?? null,
      })
    }
    pendingDel = []
    pendingAdd = []
  }

  for (const raw of lines) {
    // Large patches are common on generated files: stop before building tens of thousands of rows.
    if (rows.length >= maxRows) {
      return { rows, adds, dels, overLimit: true }
    }
    if (HUNK.test(raw)) {
      flush()
      const match = HUNK.exec(raw)!
      const nextOld = Number(match[1])
      const nextNew = Number(match[2])
      // In the -U3 fallback some lines between blocks are skipped: show a hint so it is not read as continuous content
      if (started && nextOld > oldLine) {
        rows.push({ kind: 'gap', count: nextOld - oldLine })
      }
      oldLine = nextOld
      newLine = nextNew
      started = true
      continue
    }

    // The patch header only appears before the first hunk; inside a hunk, lines starting with + / - are real code
    if (!started && (META.test(raw) || raw.startsWith('\\ '))) {
      flush()
      continue
    }

    if (raw.startsWith('+')) {
      pendingAdd.push({ no: newLine, text: raw.slice(1) })
      newLine += 1
      adds += 1
      if (pendingAdd.length >= maxRows) {
        flush()
        return { rows: rows.slice(0, maxRows), adds, dels, overLimit: true }
      }
      continue
    }

    if (raw.startsWith('-')) {
      pendingDel.push({ no: oldLine, text: raw.slice(1) })
      oldLine += 1
      dels += 1
      if (pendingDel.length >= maxRows) {
        flush()
        return { rows: rows.slice(0, maxRows), adds, dels, overLimit: true }
      }
      continue
    }

    if (raw.startsWith(' ')) {
      flush()
      rows.push({
        kind: 'context',
        left: { no: oldLine, text: raw.slice(1) },
        right: { no: newLine, text: raw.slice(1) },
      })
      oldLine += 1
      newLine += 1
      continue
    }

    if (raw.startsWith('\\')) continue
    if (raw === '') flush()
  }
  flush()
  if (rows.length > maxRows) {
    return { rows: rows.slice(0, maxRows), adds, dels, overLimit: true }
  }

  return { rows, adds, dels, overLimit: false }
}

/** Start -> end (inclusive) of each unchanged run; only long enough runs, so files do not grow a pile of fold bars */
function foldRuns(rows: Row[]): Map<number, number> {
  const runs = new Map<number, number>()
  for (let i = 0; i < rows.length; i += 1) {
    if (rows[i].kind !== 'context') continue
    let end = i
    while (end + 1 < rows.length && rows[end + 1].kind === 'context') end += 1
    if (end - i + 1 >= FOLD_MIN) runs.set(i, end)
    i = end
  }
  return runs
}

/** Common prefix / suffix length of the two sides: only deepen what really changed, closer to VSCode */
type Inline = { prefix: number; suffix: number }

function inlineDiff(left: string, right: string): Inline | null {
  if (!left || !right) return null
  if (left.length > MAX_INTRALINE || right.length > MAX_INTRALINE) return null
  const max = Math.min(left.length, right.length)
  let prefix = 0
  while (prefix < max && left.charCodeAt(prefix) === right.charCodeAt(prefix)) prefix += 1
  let suffix = 0
  // Do not compare the suffix once the prefix covers the whole line, or both sides degenerate to empty pieces
  while (
    suffix < max - prefix &&
    left.charCodeAt(left.length - 1 - suffix) === right.charCodeAt(right.length - 1 - suffix)
  ) {
    suffix += 1
  }
  if (prefix === 0 && suffix === 0) return null
  return { prefix, suffix }
}

/**
 * Build one "whole text" array for syntax parsing: an index is real line number - 1.
 * The -U3 patch skips lines in between, so unknown lines get empty strings (they are not rendered,
 * so tokens never shift).
 */
function sideText(rows: Row[], side: 'left' | 'right'): string[] | null {
  let max = 0
  for (const row of rows) {
    if (row.kind === 'gap') continue
    const cell = row[side]
    if (cell && cell.no > max) max = cell.no
  }
  if (max === 0 || max > HIGHLIGHT_MAX_LINES) return null
  const lines = new Array<string>(max).fill('')
  for (const row of rows) {
    if (row.kind === 'gap') continue
    const cell = row[side]
    if (cell && cell.no >= 1 && cell.no <= max) lines[cell.no - 1] = cell.text
  }
  return lines
}

/** The line the file view should reveal when opening the source from a diff: the first changed row. */
export function firstChangeLine(rows: readonly Row[]): number {
  for (let i = 0; i < rows.length; i += 1) {
    const row = rows[i]
    if (row.kind !== 'change') continue
    if (row.right) return row.right.no
    // A pure deletion has no row of its own on the "after" side: land on the next surviving line, else
    // on the line above the removed block.
    for (let j = i + 1; j < rows.length; j += 1) {
      const next = rows[j]
      if (next.kind !== 'gap' && next.right) return next.right.no
    }
    for (let j = i - 1; j >= 0; j -= 1) {
      const prev = rows[j]
      if (prev.kind === 'gap') continue
      if (prev.right) return prev.right.no
      if (prev.left) return prev.left.no
    }
  }
  return 1
}

/** Added / replaced lines of the worktree file, with the intraline slice of a replaced line. */
export function worktreeDiffLines(rows: readonly Row[]): DiffChangeLine[] {
  const out: DiffChangeLine[] = []
  for (const row of rows) {
    if (row.kind !== 'change' || !row.right) continue
    if (!row.left) {
      out.push({ line: row.right.no, kind: 'add' })
      continue
    }
    const inline = inlineDiff(row.left.text, row.right.text)
    out.push(
      inline
        ? { line: row.right.no, kind: 'mod', from: inline.prefix, to: Math.max(inline.prefix, row.right.text.length - inline.suffix) }
        : { line: row.right.no, kind: 'mod', from: 0, to: row.right.text.length },
    )
  }
  return out
}

type LineFold = { from: number; to: number }

/** A fold keeps its first line. Deleted rows take space before the next surviving worktree line. */
export function worktreeAlignment(rows: readonly Row[], lineHeight: number, folds: readonly LineFold[]) {
  const hidden = new Set<Row>()
  const spacers: DiffChangeLine[] = []
  let nextLine = 1
  let index = 0
  for (const row of rows) {
    if (row.kind === 'gap') continue
    const line = row.right?.no ?? nextLine
    if (row.right) nextLine = line + 1
    while (index < folds.length && folds[index].to < line) index++
    if (index < folds.length && line > folds[index].from) {
      hidden.add(row)
    } else if (!row.right) {
      const last = spacers.at(-1)
      if (last?.kind === 'spacer' && last.line === line) last.height += lineHeight
      else spacers.push({ kind: 'spacer', line, height: lineHeight })
    }
  }
  return { hidden, spacers }
}

type Props = { tab: Tab }

export function DiffView({ tab }: Props) {
  useMemoryProfile()
  const t = useT()
  const maxRows = budget.diffRows()
  const [patch, setPatch] = useState<string | null>(null)
  const [binary, setBinary] = useState(false)
  const [truncated, setTruncated] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [loading, setLoading] = useState(true)
  const [view, setView] = useState<'split' | 'unified' | 'blame'>('split')
  const [selection, setSelection] = useState<GitLineSelection[]>([])
  const [selectedRows, setSelectedRows] = useState<Set<number>>(new Set())
  /** The "after" pane of an unstaged diff is a live worktree buffer, not a read-only patch. */
  const [worktreeText, setText] = useState<string | null>(null)
  const liveText = useRef<string | null>(null)
  const worktreeEol = useRef<'lf' | 'crlf'>('lf')
  const writing = useRef(false)
  const setWorktreeText = useCallback((text: string | null) => {
    liveText.current = text
    setText(text)
  }, [])
  const [savedWorktreeText, setSavedWorktreeText] = useState('')
  const [editError, setEditError] = useState<string | null>(null)
  const [savingWorktree, setSavingWorktree] = useState(false)
  const worktreeLoadedEpoch = useRef<string | null>(null)
  const selectionAnchor = useRef<number | null>(null)
  const busy = useGit(s => s.busy !== null || Boolean(s.indexPending[tab.root]))
  useEffect(() => { setSelection([]); setSelectedRows(new Set()); selectionAnchor.current = null }, [patch, view, tab.id])
  /** Start (row index) of each folded unchanged region */
  const [collapsed, setCollapsed] = useState<Set<number>>(new Set())
  const [worktreeFolds, setWorktreeFolds] = useState<LineFold[]>([])
  /** Syntax segments for both sides: plain text first, colors after parsing */
  const [tokens, setTokens] = useState<{ left: LineTokens | null; right: LineTokens | null }>({
    left: null,
    right: null,
  })

  const fontSize = useSettings(s => s.fontSize) ?? 14
  const fontFamily = useSettings(s => s.fontFamily) ?? ''
  const syntax = useSettings((s) => s.palette.syntax)
  const leftRef = useRef<HTMLDivElement | null>(null)
  const rightRef = useRef<HTMLDivElement | null>(null)
  /** Top worktree line reported by the unified preview, read synchronously when Open File is clicked. */
  const unifiedLine = useRef<number | null>(null)
  const rememberUnifiedLine = useCallback((line: number | null) => {
    unifiedLine.current = line
  }, [])
  /** Scroll ratio captured before an in-place refresh, applied once the next view has laid out */
  const pendingScroll = useRef<number | null>(null)
  /** Freshly loaded content still has to land on its first change; in-place refreshes keep the reader's position */
  const pendingLocate = useRef(true)
  // Real input owns the reading position: a refresh must not replay a ratio or a reveal captured before the user moved.
  const setViewportTop = useRef<(top: number) => void>(() => {})
  const scroll = useMemo(() => createDiffScroll({
    onInput: () => {
      pendingScroll.current = null
      pendingLocate.current = false
      // The other pane was already mirrored synchronously; commit its window before paint so a fast scroll
      // over the right pane never leaves the left pane with a one-frame blank slice.
      const pane = leftRef.current ?? rightRef.current
      if (pane) flushSync(() => setViewportTop.current(pane.scrollTop))
    },
    onWrite: (el) => {
      // A CodeMirror scroller written by the sync only re-measures on its own scroll event, which arrives
      // after this frame was painted; ask it to measure in this frame's animation step so the new offset is
      // painted with its tinted lines instead of CodeMirror's blank viewport gap.
      EditorView.findFromDOM(el)?.requestMeasure()
    },
  }), [])
  /** Which tab the current content belongs to: only a tab change clears the view, same-tab refreshes replace in place */
  const loadedFor = useRef<string | null>(null)
  /** Explicit open requests (Git rows, agent changes) re-anchor even for an already loaded tab */
  const reveal = useTabs((s) => (s.diffReveal?.[tab.id] ?? 0))
  const lastReveal = useRef(reveal)
  /** Scroll progress captured before a refresh: handed to the file tab when the diff turns out empty */
  const switchRatio = useRef(0)
  /** The file view was already requested for this tab, so one refresh cannot ask twice */
  const requestedFile = useRef(false)
  /** Incremented on external edits / staging changes: keeps the tab open, just refetches and re-diffs */
  const epoch = useTabs((s) => (s.diffEpoch[tab.root] ?? 0) + (s.diffEpoch[tab.id] ?? 0))
  /** An unsaved file tab owns the live buffer: writing a different copy here would silently lose edits. */
  const dirtyFileOpen = useTabs((s) => s.tabs.some((t) =>
    t.kind === 'file' && t.root === tab.root && t.rel === tab.rel && t.dirty,
  ))

  const leftPaneRef = useCallback((el: HTMLDivElement | null) => {
    leftRef.current = el
    scroll.setPane('left', el)
  }, [scroll])
  const rightPaneRef = useCallback((el: HTMLDivElement | null) => {
    rightRef.current = el
    scroll.setPane('right', el)
  }, [scroll])
  /** The worktree editor's CodeMirror scroller replaces the right patch pane while it is mounted. */
  const editorScroller = useRef<HTMLDivElement | null>(null)
  const changeEditorScroller = useCallback((el: HTMLDivElement | null) => {
    if (el) {
      editorScroller.current = el
      // The editor replaces the patch pane after the open anchor. Its first measure scrolls itself; let that
      // initial layout follow the left pane instead of dragging the reader away from the first change.
      scroll.setPane('right', el, { follow: true })
      return
    }
    const previous = editorScroller.current
    editorScroller.current = null
    // Release only what this editor registered: another pane may already own the right side.
    if (previous) scroll.detachPane('right', previous)
  }, [scroll])
  useEffect(() => () => scroll.destroy(), [scroll])

  useLayoutEffect(() => {
    scroll.reset()
    pendingLocate.current = true
    pendingScroll.current = null
    requestedFile.current = false
    setWorktreeText(null)
    setSavedWorktreeText('')
    setEditError(null)
    unifiedLine.current = null
    worktreeLoadedEpoch.current = null
    return scroll.cancel
  }, [scroll, tab.id])

  /** Apply the captured ratio to the diff panes that are mounted now; an explicit reveal wins over it */
  const restorePendingScroll = useCallback(() => {
    const ratio = pendingScroll.current
    if (ratio === null) return
    // The reveal owns the position: drop the captured ratio instead of replaying it after the reveal ends.
    if (pendingLocate.current) {
      pendingScroll.current = null
      return
    }
    const el = leftRef.current
    if (!el) return
    if (el.scrollHeight <= el.clientHeight) {
      pendingScroll.current = null
      return
    }
    const top = Math.min(el.scrollHeight - el.clientHeight, ratio * el.scrollHeight)
    scroll.jumpTo(top)
    setViewportTop.current(top)
    pendingScroll.current = null
  }, [scroll])

  useEffect(() => {
    let alive = true
    let restoreFrame: number | null = null
    // An in-place refresh of the same tab (external edit / staging change) does not clear existing content:
    // fetch the new patch in the background, then swap it in whole to avoid flashing "loading diff"
    // and jumping scrollbars
    const sameTab = loadedFor.current === tab.id
    if (!sameTab) {
      pendingLocate.current = true
      pendingScroll.current = null
      setLoading(true)
      setError(null)
      setPatch(null)
      setBinary(false)
      setTruncated(false)
      setCollapsed(new Set())
    }

    void api
      .gitDiffFull(tab.root, tab.rel, Boolean(tab.staged))
      .then((res) => {
        if (!alive) return
        // Capture at application time: input during the background request owns the reading position.
        if (sameTab) {
          scroll.flush()
          const pane = leftRef.current
          if (pane) {
            const max = Math.max(0, pane.scrollHeight - pane.clientHeight)
            switchRatio.current = max > 0 ? pane.scrollTop / max : 0
            pendingScroll.current = pane.scrollHeight > 0 ? pane.scrollTop / pane.scrollHeight : null
          }
        }
        loadedFor.current = tab.id
        setBinary(res.binary)
        setTruncated(res.truncated)
        setPatch(res.patch)
        setLoading(false)
        // Also covers a refresh whose patch did not change: no re-render, so the layout effect never runs
        restoreFrame = requestAnimationFrame(() => {
          if (alive) restorePendingScroll()
        })
      })
      .catch((e) => {
        if (!alive) return
        if (sameTab) {
          // In-place refresh failed (file just deleted / that diff is gone): keep the current content;
          // the tab is closed by git status, so do not toast an error here
          console.warn('[Tide] 刷新差异失败', errorText(e))
          pendingScroll.current = null
          setLoading(false)
          return
        }
        setError(errorText(e))
        setLoading(false)
      })

    return () => {
      alive = false
      if (restoreFrame !== null) cancelAnimationFrame(restoreFrame)
    }
  }, [tab.id, tab.root, tab.rel, tab.staged, epoch, restorePendingScroll, scroll])

  // null = not fetched yet; an empty string is a fetched, unchanged file and must parse to zero rows
  const parsed = useMemo(
    () => (patch !== null ? parsePatch(patch, maxRows) : null),
    [patch, maxRows],
  )
  const goneInWorktree = useGit((s) =>
    Boolean(s.statuses[tab.root]?.changes.some((f) => f.path === tab.rel && f.status.includes('D'))),
  )
  const canEditWorktree = !tab.staged && !binary && !truncated && !error &&
    !parsed?.overLimit && !goneInWorktree && !dirtyFileOpen
  // Use the final layout while the worktree read is pending so a late editor joins the same anchor.
  const worktreeLayout = canEditWorktree && (worktreeText !== null || !editError)
  const lineHeight = diffLineHeight(fontSize, EDITOR_LINE_HEIGHT, worktreeLayout)
  const alignment = useMemo(() => parsed && worktreeLayout
    ? worktreeAlignment(parsed.rows, lineHeight, worktreeFolds)
    : null, [parsed, worktreeLayout, lineHeight, worktreeFolds])
  const worktreeLines = useMemo(() => parsed && alignment
    ? worktreeDiffLines(parsed.rows).concat(alignment.spacers)
    : [], [parsed, alignment])
  const langPath = useMemo(
    () => (patch ? (PATCH_PATH.exec(patch)?.[1] ?? tab.rel) : tab.rel),
    [patch, tab.rel],
  )

  /** Flattened render sequence after folding: left and right panes read the same list, so heights align naturally */
  const display = useMemo(() => {
    if (!parsed) return []
    const out: DisplayRow[] = []
    const rows = parsed.rows
    // Only two patch panes share the fold bars. An editable pane owns folding in its gutter.
    const runs = alignment ? null : foldRuns(rows)
    for (let i = 0; i < rows.length; i += 1) {
      const row = rows[i]
      if (alignment?.hidden.has(row)) continue
      if (row.kind === 'gap') {
        out.push({ kind: 'gap', id: i, count: row.count })
        continue
      }

      const runEnd = runs?.get(i)
      if (runEnd !== undefined) {
        const count = runEnd - i + 1
        const folded = collapsed.has(i)
        out.push({ kind: 'fold', id: i, count, folded })
        if (folded) {
          i = runEnd
          continue
        }
      }

      const changed = row.kind === 'change'
      out.push({
        kind: 'line',
        id: i,
        left: row.left,
        right: row.right,
        changed,
        inline:
          changed && row.left && row.right ? inlineDiff(row.left.text, row.right.text) : null,
      })
    }
    return out
  }, [parsed, alignment, collapsed])

  /** One fixed-height model drives the rendered window and the first-change anchor. */
  const offsets = useMemo(() => buildRowOffsets(display, lineHeight), [display, lineHeight])
  // Git omits the final empty caret line. Match the editor's scroll limit without drawing a patch row.
  const trailingHeight = worktreeLayout && (worktreeText === '' || worktreeText?.endsWith('\n')) ? lineHeight : 0
  const { viewport, setTop } = useRafViewport(leftRef, [display, offsets, view])
  useLayoutEffect(() => { setViewportTop.current = setTop }, [setTop])
  const { start, end } = useMemo(
    () => sliceForViewport(offsets, viewport.top, viewport.height),
    [offsets, viewport.top, viewport.height],
  )

  /** Widest line per side, used for the hidden width probe so horizontal scrolling never resizes. */
  const longestLines = useMemo(() => {
    const text = { left: '', right: '' }
    const columns = { left: -1, right: -1 }
    const consider = (side: 'left' | 'right', value: string | undefined) => {
      if (!value) return
      // Diff rows do not set a CSS tab-size, so the browser lays tabs out at its 8-column default.
      const width = textDisplayColumns(value, 8)
      if (width > columns[side]) {
        columns[side] = width
        text[side] = value
      }
    }
    for (const row of display) {
      if (row.kind !== 'line') continue
      consider('left', row.left?.text)
      consider('right', row.right?.text)
    }
    return text
  }, [display])
  const [leftProbeRef, leftProbeWidth] = useProbeWidth(longestLines.left, [fontSize, fontFamily, view])
  const [rightProbeRef, rightProbeWidth] = useProbeWidth(longestLines.right, [fontSize, fontFamily, view])
  const paneWidth = (side: 'left' | 'right') => {
    const measured = side === 'left' ? leftProbeWidth : rightProbeWidth
    if (measured !== null) return measured
    return `calc(${Math.max(1, textDisplayColumns(longestLines[side], 8))}ch + 64px)`
  }

  // A replaced/folded layout must not receive a queued position from the previous layout.
  useLayoutEffect(() => {
    scroll.reset()
    scroll.refreshMetrics()
  }, [display, offsets, scroll, trailingHeight])

  /** Opening the same tab again from Git lists asks for a fresh anchor, even if it kept its old position */
  useLayoutEffect(() => {
    if (reveal === lastReveal.current) return
    lastReveal.current = reveal
    pendingLocate.current = true
    pendingScroll.current = null
  }, [reveal])

  /**
   * Opening a diff (a file in the staged / changes / untracked list) starts at the first change instead of
   * line 1, so the edit itself is on screen. Runs whenever content lands, the tab is opened explicitly
   * (reveal nonce) or the split view returns; in-place refreshes keep the reader's ratio instead.
   */
  useLayoutEffect(() => {
    if (!pendingLocate.current || loadedFor.current !== tab.id) return
    // Unified mode anchors inside GitPatchPreview; stay armed so returning to split still lands correctly.
    if (view !== 'split') return
    const top = firstChangeTop(display, offsets)
    if (top === null) return
    let appliedTop: number | null = null
    let appliedLimit: number | null = null
    const locate = (force: boolean) => {
      const container = leftRef.current
      if (!container) return false
      const limit = Math.max(0, container.scrollHeight - container.clientHeight)
      // Later passes only correct a layout that actually moved. A user scroll leaves the measurement
      // unchanged, so it is never pulled back to the anchor.
      if (!force && appliedTop !== null && Math.abs(top - appliedTop) < 0.5 && limit === appliedLimit) return true
      appliedTop = top
      appliedLimit = limit
      const target = Math.min(limit, top)
      scroll.jumpTo(target)
      setTop(target)
      return true
    }
    if (!locate(true)) return
    // One post-paint pass absorbs the terminal panel, scrollbars and font metrics settling in. A later
    // unconditional jump would fight real input, so only an actually moved layout is corrected.
    let frame: number | null = requestAnimationFrame(() => {
      frame = null
      if (!pendingLocate.current) return
      locate(false)
      pendingLocate.current = false
    })
    return () => {
      if (frame !== null) cancelAnimationFrame(frame)
    }
  }, [display, offsets, reveal, setTop, view, scroll, tab.id])

  /** Marks for the right-hand ruler: add / delete / modify placed by rendered-row ratio (folds and skips included) */
  const rulerMarks = useMemo(() => {
    const total = display.length
    if (total === 0) return []
    const marks: RulerMark[] = []
    // Merge adjacent same-kind marks (including consecutive mods): a fully rewritten file still yields few nodes
    const push = (kind: RulerMark['kind'], from: number, to: number) => {
      const last = marks[marks.length - 1]
      const index = from / total
      const size = (to - from) / total
      if (last && last.kind === kind && Math.abs(last.top + last.height - index) < 1e-9) {
        last.height = size + last.height
        return
      }
      marks.push({ top: index, height: size, kind })
    }
    let runKind: RulerMark['kind'] | null = null
    let runStart = 0
    const flush = (end: number) => {
      if (runKind) push(runKind, runStart, end)
      runKind = null
    }
    display.forEach((row, index) => {
      const kind: RulerMark['kind'] | null =
        row.kind !== 'line' || !row.changed
          ? null
          : row.left && row.right
            ? 'mod'
            : row.left
              ? 'del'
              : 'add'
      if (kind === runKind) return
      flush(index)
      if (kind) {
        runKind = kind
        runStart = index
      }
    })
    flush(total)
    return marks
  }, [display])

  // Syntax highlighting goes into the next macrotask: let the text paint first, do not stall the first frame on parsing
  useEffect(() => {
    setTokens((current) =>
      current.left === null && current.right === null ? current : { left: null, right: null },
    )
    if (!parsed) return
    if (parsed.overLimit || truncated) return
    const left = sideText(parsed.rows, 'left')
    const right = sideText(parsed.rows, 'right')
    if (!left && !right) return

    let alive = true
    const timer = setTimeout(() => {
      void Promise.all([
        left ? highlightSide(langPath, left) : Promise.resolve(null),
        right ? highlightSide(langPath, right) : Promise.resolve(null),
      ]).then(([leftTokens, rightTokens]) => {
        if (!alive) return
        setTokens({ left: leftTokens, right: rightTokens })
      })
    }, 0)

    return () => {
      alive = false
      clearTimeout(timer)
    }
  }, [parsed, langPath, truncated])

  /**
   * An empty diff means the file already matches its index side: just added to the staging area, committed,
   * or the change was unstaged. The diff has nothing left to say, so the tab is replaced by the normal file
   * view, which continues at the reader's relative position (switchRatio was captured before the refetch).
   */
  const emptyDiff = parsed !== null && parsed.rows.length === 0
  const handOver = emptyDiff && !binary && !error

  useEffect(() => {
    if (!handOver || requestedFile.current) return
    // An unsaved worktree draft must not be discarded just because the underlying diff emptied.
    if (useTabs.getState().tabs.find((candidate) => candidate.id === tab.id)?.dirty) return
    requestedFile.current = true
    void useTabs.getState().switchDiffToFile(tab.id, switchRatio.current)
  }, [handOver, tab.id])

  // Restore after a same-tab refresh: wait until the new rows have laid out
  useLayoutEffect(() => {
    // No scrollable content (loading / binary / error): drop the saved ratio instead of replaying it later
    if (error || binary) {
      pendingScroll.current = null
      return
    }
    restorePendingScroll()
  }, [display, error, binary, restorePendingScroll])

  const toggleRun = (index: number) => {
    // Settle either side's latest input before folding changes the scrollable height.
    pendingScroll.current = null
    pendingLocate.current = false
    scroll.flush()
    setCollapsed((current) => {
      const next = new Set(current)
      if (next.has(index)) next.delete(index)
      else next.add(index)
      return next
    })
  }

  /** Click the right-hand ruler: scroll the hit position to the middle of the viewport (both panes) */
  const jumpToRatio = (ratio: number) => {
    pendingScroll.current = null
    pendingLocate.current = false
    const el = leftRef.current ?? rightRef.current
    if (!el) return
    const max = Math.max(0, el.scrollHeight - el.clientHeight)
    const top = Math.min(max, Math.max(0, ratio * el.scrollHeight - el.clientHeight / 2))
    scroll.jumpTo(top)
    setTop(top)
  }

  /** Left side is "before", right side is "after" */
  const before = tab.staged ? 'HEAD' : t('diff.index')
  const after = tab.staged ? t('diff.index') : t('diff.worktree')

  const isWorktreeDirty = worktreeText !== null && worktreeText !== savedWorktreeText

  /** The right pane is the worktree file itself: load it once per tab/epoch, never over live edits. */
  useEffect(() => {
    const key = `${tab.id}:${epoch}`
    if (!canEditWorktree || isWorktreeDirty || worktreeLoadedEpoch.current === key) return
    let alive = true
    void api
      .readFile(tab.root, tab.rel)
      .then((payload) => {
        if (!alive) return
        worktreeEol.current = detectEol(payload.content)
        const text = editorText(payload.content)
        setWorktreeText(text)
        setSavedWorktreeText(text)
        setEditError(null)
        worktreeLoadedEpoch.current = key
        // Keep the conflict baseline on the tab so a later external edit can be detected while this
        // worktree buffer is dirty. Do not touch dirty content: this effect only runs when it is clean.
        useTabs.setState((state) => ({
          tabs: state.tabs.map((candidate) =>
            candidate.id === tab.id && candidate.kind === 'diff' &&
            (candidate.mtime !== payload.mtime || candidate.size !== payload.size)
              ? { ...candidate, mtime: payload.mtime, size: payload.size }
              : candidate,
          ),
        }))
      })
      .catch((e) => {
        if (!alive) return
        setWorktreeText(null)
        setEditError(errorText(e))
      })
    return () => { alive = false }
  }, [canEditWorktree, epoch, isWorktreeDirty, tab.id, tab.root, tab.rel])

  /** Reuse the tab store's existing unsaved-close guard for the inline worktree buffer. */
  useEffect(() => {
    useTabs.setState((state) => ({
      tabs: state.tabs.map((candidate) =>
        candidate.id === tab.id && candidate.kind === 'diff'
          ? { ...candidate, dirty: isWorktreeDirty }
          : candidate,
      ),
    }))
  }, [isWorktreeDirty, tab.id])

  const saveWorktreeEdit = async (): Promise<boolean> => {
    if (worktreeText === null || worktreeText === savedWorktreeText) return true
    const owner = getDiffDraft(tab.id)
    if (!owner || savingWorktree || !canEditWorktree || writing.current) return false
    let startedWrite = false
    setSavingWorktree(true)
    setEditError(null)
    try {
      if (await useTabs.getState().checkDiskChanged(tab.id)) {
        const overwrite = await useUi.getState().confirm({
          title: t('dialog.diskChanged.title'),
          message: t('dialog.diskChanged.message', { name: tab.name }),
          confirmText: t('dialog.diskChanged.confirm'),
          compareTabId: tab.id,
          danger: true,
        })
        if (!overwrite) return false
      }
      if (getDiffDraft(tab.id) !== owner || owner.read() !== worktreeText) return false
      writing.current = true
      startedWrite = true
      const content = worktreeEol.current === 'crlf' ? worktreeText.replace(/\n/g, '\r\n') : worktreeText
      const saved = await api.writeFile(tab.root, tab.rel, content)
      if (getDiffDraft(tab.id) !== owner) return false
      const dirty = liveText.current !== worktreeText
      setSavedWorktreeText(worktreeText)
      // A pending close must still see edits made while the write was in progress.
      useTabs.setState((state) => ({
        tabs: state.tabs.map((candidate) =>
          candidate.id === tab.id && candidate.kind === 'diff'
            ? { ...candidate, dirty, diskChanged: false, mtime: saved.mtime, size: saved.size }
            : candidate,
        ),
        diffEpoch: {
          ...state.diffEpoch,
          [tab.root]: (state.diffEpoch[tab.root] ?? 0) + 1,
        },
      }))
      const git = useGit.getState()
      if (git.preferences && !(git.projectPreferences?.[tab.root] ?? git.preferences).autoRefresh) {
        void git.refresh(tab.root, false, true)
      } else {
        void git.refresh(tab.root)
      }
      useUi.getState().toast(t('diff.saved'), 'success')
      return !dirty
    } catch (e) {
      setEditError(errorText(e))
      useUi.getState().toast(errorText(e), 'error')
      return false
    } finally {
      if (startedWrite) writing.current = false
      setSavingWorktree(false)
    }
  }

  /** The tab store calls this when the shared unsaved dialog's Save button is chosen. */
  const saveRef = useRef(saveWorktreeEdit)
  saveRef.current = saveWorktreeEdit
  useLayoutEffect(() => registerDiffDraft(tab.id, () => saveRef.current(), {
    read: () => canEditWorktree && !writing.current ? liveText.current : null,
    apply: (next, disk) => {
      worktreeEol.current = detectEol(disk)
      setSavedWorktreeText(editorText(disk))
      setWorktreeText(next)
      setEditError(null)
    },
  }), [tab.id, canEditWorktree, setWorktreeText])

  const openWorkingFile = () => {
    // Land on the code currently at the top of the diff. Before a fresh view settles, or when no
    // split/unified pane owns a position, fall back to the first change instead of line 1.
    const pane = view === 'split' ? leftRef.current : null
    const visible = pane && !pendingLocate.current
      ? nearestLineAtOffset(
          display,
          offsets,
          pane.scrollTop,
          (row) => row.kind === 'line' ? (row.right?.no ?? null) : null,
        )
      : view === 'unified'
        ? unifiedLine.current
        : null
    const line = visible ?? firstChangeLine(parsed?.rows ?? [])
    // Caret mode keeps the target line selected text-free so the next keystroke types there.
    const proceed = () => void useTabs.getState().openAt(
      tab.root,
      tab.rel,
      line,
      1,
      undefined,
      { caret: true, temporary: false },
    )
    if (!isWorktreeDirty) {
      proceed()
      return
    }
    void useUi.getState().confirmUnsaved({
      title: t('dialog.unsaved.title'),
      message: t('dialog.unsaved.message', { name: basename(tab.rel) }),
    }).then((choice) => {
      if (choice === 'discard') proceed()
      if (choice === 'save') void saveWorktreeEdit().then((ok) => { if (ok) proceed() })
    })
  }

  const placeholder = (content: ReactNode) => (
    <div className="flex min-h-0 flex-1 items-center justify-center px-6 text-center text-xs text-muted">
      {content}
    </div>
  )

  const stateBody = (): ReactNode => {
    if (loading) {
      return placeholder(
        <span className="inline-flex items-center gap-1.5">
          <Icon name="refresh" size={12} className="animate-spin" />
          {t('diff.loading')}
        </span>,
      )
    }
    if (error) return placeholder(<span className="text-danger">{error}</span>)
    if (binary) return placeholder(t('diff.binary'))
    // 空差异：标签页马上换成文件视图，这里只留一个过渡，不再放提示文案
    if (handOver) {
      return placeholder(
        <span className="inline-flex items-center gap-1.5">
          <Icon name="refresh" size={12} className="animate-spin" />
          {t('diff.loadingFile')}
        </span>,
      )
    }
    return null
  }

  const renderRow = (row: DisplayRow, side: 'left' | 'right') => {
    if (row.kind === 'gap') {
      return (
        <div
          key={`gap-${row.id}`}
          data-diff-row="gap"
          className="flex w-full items-center justify-center border-y border-line/40 bg-panel-alt/40 text-2xs text-muted"
          style={{ height: DIFF_CHROME_ROW_HEIGHT }}
        >
          {t('diff.skipped', { count: row.count })}
        </div>
      )
    }

    if (row.kind === 'fold') {
      return (
        <button
          key={`fold-${row.id}`}
          type="button"
          data-diff-row="fold"
          onClick={() => toggleRun(row.id)}
          className="flex w-full items-center justify-center gap-1 border-y border-line/40 bg-panel-alt/40 text-2xs text-muted hover:text-fg"
          style={{ height: DIFF_CHROME_ROW_HEIGHT }}
        >
          <Icon name={row.folded ? 'chevron-right' : 'chevron-down'} size={11} />
          {row.folded ? t('diff.expandLines', { count: row.count }) : t('diff.foldLines', { count: row.count })}
        </button>
      )
    }

    const cell = side === 'left' ? row.left : row.right
    const tone: Tone = row.changed ? (cell ? (side === 'left' ? 'del' : 'add') : 'void') : 'none'
    const sideTokens = side === 'left' ? tokens.left : tokens.right
    const lineTokens = cell && sideTokens ? (sideTokens.get(cell.no) ?? null) : null

    return (
      <div
        key={`row-${row.id}`}
        data-diff-row="line"
        data-diff-change={row.changed ? '1' : undefined}
        role="row" aria-selected={selectedRows.has(row.id)}
        style={{ height: lineHeight }}
        className={`flex w-full ${selectedRows.has(row.id) ? 'bg-row-selected' : 'hover:bg-hover'}`}
        onMouseDown={event => { if (event.ctrlKey || event.metaKey || event.shiftKey) event.preventDefault() }}
        onClick={event => {
          if (!parsed) return
          const next = selectDiffRows(selectedRows, selectionAnchor.current, row.id, event, index => parsed.rows[index]?.kind === 'change')
          setSelectedRows(next.selected); selectionAnchor.current = next.anchor
          setSelection([...next.selected].map(index => { const selected = parsed.rows[index]; return selected.kind === 'gap' ? { oldLine: null, newLine: null } : { oldLine: selected.left?.no ?? null, newLine: selected.right?.no ?? null } }))
        }}
      >
        <LineNo no={cell?.no ?? null} tone={tone} lineHeight={lineHeight} />
        <Cell
          text={cell?.text ?? ''}
          tone={tone}
          inline={row.inline}
          tokens={lineTokens}
          syntax={syntax}
        />
      </div>
    )
  }

  const renderPane = (side: 'left' | 'right', editor?: ReactNode) => {
    const isLeft = side === 'left'
    return (
      <div className="flex min-w-0 flex-1 flex-col">
        {/* Pane header: does not scroll with the content, so it survives narrow windows */}
        <div className="flex h-7 shrink-0 items-center gap-1.5 overflow-x-auto whitespace-nowrap border-b border-line/60 bg-panel px-2 text-2xs">
          <span
            className={`shrink-0 rounded-inline px-1 font-semibold ${
              isLeft ? 'bg-danger/15 text-danger' : 'bg-success/15 text-success'
            }`}
          >
            {isLeft ? '−' : '+'}
          </span>
          <span className="shrink-0 font-semibold text-fg/85">
            {isLeft ? t('diff.before') : t('diff.after')}
          </span>
          <span className="ui-badge shrink-0">
            {isLeft ? before : after}
          </span>
          {editor ? (
            <span className="ui-badge shrink-0">
              {t('diff.editWorktree')}
            </span>
          ) : null}
          <FileIcon name={basename(tab.rel)} size={13} className="shrink-0" />
          <span className="min-w-0 truncate text-muted/80">{basename(tab.rel)}</span>
        </div>
        <div className="flex min-h-0 flex-1">
          {editor ?? (
            <div
              ref={isLeft ? leftPaneRef : rightPaneRef}
              className="diff-selectable min-h-0 min-w-0 flex-1 overflow-auto font-mono"
              style={{ fontSize, lineHeight: `${lineHeight}px` }}
            >
              {/* Windowed rows over a fixed-height model: only the visible slice exists in the DOM.
                  The probe keeps the horizontal scroll width at the pane's longest line. */}
              <div
                data-diff-virtual-total
                className="relative"
                style={{ height: offsets[display.length] + trailingHeight, minWidth: paneWidth(side) }}
              >
                <span
                  ref={isLeft ? leftProbeRef : rightProbeRef}
                  aria-hidden="true"
                  className="invisible pointer-events-none absolute left-0 top-0 whitespace-pre"
                  style={{ fontSize, lineHeight: `${lineHeight}px` }}
                >
                  {isLeft ? longestLines.left : longestLines.right}
                </span>
                <div style={{ position: 'absolute', top: offsets[start], left: 0, right: 0 }}>
                  {display.slice(start, end).map((row) => renderRow(row, side))}
                </div>
              </div>
            </div>
          )}
          {rulerMarks.length > 0 && !editor ? (
            <DiffRuler marks={rulerMarks} scrollRef={isLeft ? leftRef : rightRef} onJump={jumpToRatio} />
          ) : null}
        </div>
      </div>
    )
  }

  const body = stateBody()

  return (
    <div className="absolute inset-0 flex flex-col bg-bg">
      <div className="flex h-8 shrink-0 items-center gap-2 overflow-x-auto whitespace-nowrap border-b border-line/60 px-3 text-2xs text-muted">
        <Icon name="git" size={12} className="shrink-0" />
        <span data-tip={tab.rel} className="min-w-12 truncate text-fg/80">{tab.rel}</span>
        {parsed && !canEditWorktree && !truncated && !parsed.overLimit && (
          <span className="shrink-0 text-muted">{t('editor.formatReadOnly')}</span>
        )}
        {tab.diskChanged ? (
          <button type="button" className="flex shrink-0 items-center gap-1 text-2xs text-danger hover:underline"
            data-tip={t('diskCompare.title')} onClick={() => useUi.getState().compareDisk(tab.id)}>
            <Icon name="warning" size={11} />
            {t('diff.diskChanged')}
          </button>
        ) : null}
        {tab.staged ? (
          <span className="shrink-0 rounded bg-panel-alt px-1 text-2xs text-muted">
            {t('git.section.staged')}
          </span>
        ) : null}
        {parsed && parsed.rows.length > 0 && !parsed.overLimit && !truncated ? (
          <span className="shrink-0 tabular-nums">
            <span className="text-success">+{parsed.adds}</span>{' '}
            <span className="text-danger">−{parsed.dels}</span>
          </span>
        ) : null}
        {parsed?.overLimit ? (
          <span className="shrink-0 text-warning">{t('diff.overLimit', { count: maxRows })}</span>
        ) : truncated ? (
          <span className="shrink-0 text-warning">{t('diff.truncated')}</span>
        ) : null}

        <div className="ml-auto flex shrink-0 items-center gap-1">
          {isWorktreeDirty ? (
            <>
              <span className="flex h-5 items-center rounded-[var(--r-control)] px-1.5 text-2xs text-warning">
                {t('diff.unsaved')}
              </span>
              <button
                onClick={() => void saveWorktreeEdit()}
                disabled={savingWorktree}
                data-tip={t('diff.saveWorktree')}
                className="flex h-5 items-center gap-1 rounded-[var(--r-control)] px-1.5 text-2xs text-accent transition-colors duration-fast hover:bg-hover disabled:cursor-not-allowed disabled:opacity-40"
              >
                <Icon name="check" size={11} />
                {t('diff.saveWorktree')}
              </button>
            </>
          ) : dirtyFileOpen && !tab.staged && !canEditWorktree ? (
            <span data-tip={t('diff.editDirtyHint')} className="flex h-5 items-center rounded-[var(--r-control)] px-1.5 text-2xs text-muted/70">
              {t('diff.editDirtyHint')}
            </span>
          ) : null}
          {/* Open the worktree file as a normal tab; confirm first if the inline draft is dirty. */}
          {goneInWorktree ? null : (
            <button
              onClick={openWorkingFile}
              data-tip={t('diff.openWorkingTip')}
              className="flex h-5 items-center gap-1 rounded-[var(--r-control)] px-1.5 text-2xs text-muted transition-colors duration-fast hover:bg-hover hover:text-fg"
            >
              <Icon name="pen" size={11} />
              {t('diff.openFile')}
            </button>
          )}
        </div>
      </div>

      <div className="flex min-h-8 shrink-0 flex-wrap items-center gap-x-1 gap-y-0.5 border-b border-line-soft bg-panel px-2 py-1 text-xs">
        <Picker label={t('diff.view')} hideLabel value={view} onPick={value => setView(value as typeof view)}
          options={[{ id: 'split', label: t('diff.split') }, { id: 'unified', label: t('diff.unified') }, { id: 'blame', label: t('diff.blame') }]}
          className="flex h-6 shrink-0 cursor-pointer items-center gap-2 rounded-[var(--r-control)] border border-line-soft bg-panel px-2 text-xs text-muted transition-colors hover:bg-hover hover:text-fg" />
        <div className="flex-1" />
        {view !== 'blame' ? <><button disabled={busy || (canEditWorktree && worktreeText !== null) || !selection.length || binary || truncated || Boolean(parsed?.overLimit)} className="min-h-6 max-w-full rounded px-2 [overflow-wrap:anywhere] text-muted hover:bg-hover hover:text-fg disabled:cursor-not-allowed disabled:opacity-40"
          onClick={() => { if (patch) void useGit.getState().applyLines(tab.root, tab.rel, Boolean(tab.staged), tab.staged ? 'unstage' : 'stage', patch, selection) }}>
          {t(tab.staged ? 'diff.unstageLines' : 'diff.stageLines')}
        </button>
        <button disabled={busy || (canEditWorktree && worktreeText !== null) || !selection.length || binary || truncated || Boolean(parsed?.overLimit)} className="min-h-6 max-w-full rounded px-2 [overflow-wrap:anywhere] text-danger hover:bg-danger/10 disabled:cursor-not-allowed disabled:opacity-40"
          onClick={() => void useUi.getState().confirm({ title: t('diff.discardLines'), message: t('diff.discardConfirm', { count: selection.length, path: tab.rel }), danger: true }).then(ok => { if (ok && patch) void useGit.getState().applyLines(tab.root, tab.rel, Boolean(tab.staged), 'discard', patch, selection) })}>{t('diff.discardLines')}</button>
        </> : null}
      </div>
      {view === 'blame' ? <GitBlameView root={tab.root} rel={tab.rel} staged={Boolean(tab.staged)} /> : view === 'unified' && !body ? <GitPatchPreview small={false} patch={patch ?? ''} onSelection={setSelection} onViewportLine={rememberUnifiedLine} reveal={reveal} /> : body ?? (
        <div className="flex min-h-0 flex-1">
          {renderPane('left')}
          <div className="w-px shrink-0 bg-line" />
          {canEditWorktree && worktreeText !== null ? renderPane('right', (
            <WorktreeEditor
              tab={tab}
              lineHeight={lineHeight}
              onFolds={setWorktreeFolds}
              diffLines={worktreeLines}
              value={worktreeText ?? ''}
              onChange={(text) => setWorktreeText(text)}
              onSave={() => void saveWorktreeEdit()}
              error={editError}
              onScrollerChange={changeEditorScroller}
            />
          )) : renderPane('right')}
        </div>
      )}
    </div>
  )
}

/** Full worktree text in the "after" pane: editing a whole file is clearer than editing patch lines. */
function WorktreeEditor({
  tab,
  lineHeight,
  onFolds,
  diffLines,
  value,
  onChange,
  onSave,
  error,
  onScrollerChange,
}: {
  tab: Tab
  lineHeight: number
  onFolds: (folds: LineFold[]) => void
  diffLines: readonly DiffChangeLine[]
  value: string
  onChange: (text: string) => void
  onSave: () => void
  error: string | null
  /** Registers the CodeMirror scroller (or clears it) so the sync module can follow this pane. */
  onScrollerChange: (el: HTMLDivElement | null) => void
}) {
  const t = useT()
  const hostRef = useRef<HTMLDivElement>(null)
  const viewRef = useRef<EditorView | null>(null)
  const palette = useSettings(s => s.palette)
  const fontFamily = useSettings(s => s.fontFamily)
  const fontSize = useSettings(s => s.fontSize)
  const fontWeight = useSettings(s => s.fontWeight)
  const fontItalic = useSettings(s => s.fontItalic)
  useEffect(() => {
    if (viewRef.current) reconfigureTheme(viewRef.current)
  }, [palette, fontFamily, fontSize, fontWeight, fontItalic])

  const valueRef = useRef(value)
  const syncingRef = useRef(false)
  const onChangeRef = useRef(onChange)
  const onSaveRef = useRef(onSave)
  const onScrollerChangeRef = useRef(onScrollerChange)
  const scrollerRef = useRef<HTMLDivElement | null>(null)
  const diffLinesRef = useRef(diffLines)
  valueRef.current = value
  diffLinesRef.current = diffLines
  onChangeRef.current = onChange
  onSaveRef.current = onSave
  onScrollerChangeRef.current = onScrollerChange

  useEffect(() => {
    let alive = true
    let view: EditorView | null = null
    void (async () => {
      const lang = await loadLanguage(tab.rel)
      if (!alive || !hostRef.current) return
      const settings = useSettings.getState()
      const state = EditorState.create({
        doc: valueRef.current,
        extensions: [
          ...buildBaseExtensions({
            tabSize: settings.tabSize,
            indentGuides: settings.indentGuides,
            tier: 'large',
            includeSearchState: false,
            smartCompletion: false,
          }),
          ...(lang ? [lang] : []),
          themeCompartment.of(currentThemeExtension()),
          diffEditorChrome,
          EditorView.contentAttributes.of({ 'aria-label': t('diff.editWorktree') }),
          EditorView.updateListener.of((update) => {
            if (update.docChanged && !syncingRef.current) onChangeRef.current(update.state.doc.toString())
            const folds = foldedRanges(update.state)
            if (folds !== foldedRanges(update.startState)) {
              const ranges: LineFold[] = []
              const doc = update.state.doc
              for (const cursor = folds.iter(); cursor.value; cursor.next()) {
                ranges.push({ from: doc.lineAt(cursor.from).number, to: doc.lineAt(cursor.to).number })
              }
              onFolds(ranges)
            }
          }),
          keymap.of([{ key: 'Mod-s', run: () => { onSaveRef.current(); return true } }]),
          diffChangeLinesExtension,
        ],
      })
      view = new EditorView({ state, parent: hostRef.current })
      viewRef.current = view
      // The view is created after an async language load, so the first tint has to be applied here rather
      // than by the update effect below (which already ran while the host was empty).
      if (diffLinesRef.current.length) view.dispatch({ effects: diffChangeLinesEffect(diffLinesRef.current) })
      const scroller = view.scrollDOM as HTMLDivElement
      scrollerRef.current = scroller
      onScrollerChangeRef.current(scroller)
    })()
    return () => {
      alive = false
      if (view) {
        if (foldedRanges(view.state).size) onFolds([])
        view.destroy()
        view = null
        viewRef.current = null
      }
      // Only this editor's own scroller is released; a newer one may already own the pane.
      const scroller = scrollerRef.current
      scrollerRef.current = null
      if (scroller) onScrollerChangeRef.current(null)
    }
    // The document is the initial seed; later edits live in the view. Recreate only when the target file changes.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tab.id, tab.root, tab.rel, onFolds])

  // A refetch (staging, external edit, save) replaces the patch: redraw the line tints in place.
  useLayoutEffect(() => {
    const view = viewRef.current
    if (!view) return
    view.dispatch({ effects: diffChangeLinesEffect(diffLines) })
  }, [diffLines])

  // Sync external disk reloads (when the buffer is clean) into the mounted editor without stealing focus.
  useEffect(() => {
    const view = viewRef.current
    if (!view) return
    const current = view.state.doc.toString()
    if (current === value) return
    const { from, to } = view.state.selection.main
    const clamp = (pos: number) => Math.min(pos, value.length)
    // A whole-document replacement would map the viewport anchor into the deleted range and jump to the top;
    // anchor the scroll target at the receiver's current top line instead, then restore the horizontal offset.
    const spot = captureScrollSpot(view)
    const lineStart = lineStartAt(value, spot.line ?? 1)
    syncingRef.current = true
    try {
      view.dispatch({
        changes: { from: 0, to: current.length, insert: value },
        selection: { anchor: clamp(from), head: clamp(to) },
        effects: EditorView.scrollIntoView(lineStart, { y: 'start' }),
      })
    } finally {
      syncingRef.current = false
    }
    const left = spot.left
    requestAnimationFrame(() => {
      if (view.dom.isConnected) view.scrollDOM.scrollLeft = left
    })
  }, [value])

  return (
    <div className="flex h-full min-h-0 w-full flex-col bg-bg">
      {/* No inner header: the shared pane header already labels the after side, so both content boxes start
          at the same height and the synced scroll positions describe the same line. */}
      <div ref={hostRef} className="min-h-0 flex-1 overflow-hidden"
        style={{ '--diff-line-height': `${lineHeight}px` } as CSSProperties} />
      {error ? <div className="shrink-0 px-2 py-1 text-2xs text-danger">{error}</div> : null}
    </div>
  )
}

type Tone = 'add' | 'del' | 'none' | 'void'

/** One mark on the right-hand ruler: top / height are ratios in 0..1 */
type RulerMark = { top: number; height: number; kind: 'add' | 'del' | 'mod' }

/**
 * Change overview bar on the scroll container's right edge: green = add, red = delete, two colors = modify;
 * click / drag to jump. Only the viewport slider subscribes to scroll; marks stay static while scrolling.
 */
function DiffRuler({
  marks,
  scrollRef,
  onJump,
}: {
  marks: RulerMark[]
  scrollRef: RefObject<HTMLDivElement | null>
  onJump: (ratio: number) => void
}) {
  const ref = useRef<HTMLDivElement | null>(null)
  const t = useT()

  const jump = (clientY: number) => {
    const el = ref.current
    if (!el) return
    const rect = el.getBoundingClientRect()
    if (!rect.height) return
    onJump(Math.min(1, Math.max(0, (clientY - rect.top) / rect.height)))
  }

  const jumpRef = useRef(jump)
  useLayoutEffect(() => { jumpRef.current = jump })
  const movement = useMemo(() => dragFrame((y: number) => jumpRef.current(y)), [marks])
  useLayoutEffect(() => movement.cancel, [movement])

  return (
    <div
      ref={ref}
      title={t('diff.overviewTitle')}
      onPointerDown={(event) => {
        event.preventDefault()
        event.currentTarget.setPointerCapture(event.pointerId)
        jump(event.clientY)
      }}
      onPointerMove={(event) => {
        if (event.buttons !== 1) return
        movement.request(event.clientY)
      }}
      onPointerUp={movement.flush}
      onPointerCancel={movement.cancel}
      onLostPointerCapture={movement.cancel}
      className="relative w-[10px] shrink-0 cursor-pointer border-l border-line/40 bg-panel/40"
    >
      {/* Current viewport, a reference for "where am I in the file" */}
      <DiffViewport scrollRef={scrollRef} marks={marks} />
      {marks.map((mark, index) => (
        <span
          key={index}
          className="pointer-events-none absolute inset-x-[1px] rounded-[1px]"
          style={{
            top: `${mark.top * 100}%`,
            height: `max(2px, ${mark.height * 100}%)`,
          }}
        >
          {mark.kind === 'mod' ? (
            <span className="flex h-full w-full">
              <span className="h-full w-1/2 bg-danger/80" />
              <span className="h-full w-1/2 bg-success/80" />
            </span>
          ) : (
            <span
              className={`block h-full w-full ${
                mark.kind === 'add' ? 'bg-success/80' : 'bg-danger/80'
              }`}
            />
          )}
        </span>
      ))}
    </div>
  )
}

function DiffViewport({
  scrollRef,
  marks,
}: {
  scrollRef: RefObject<HTMLDivElement | null>
  marks: RulerMark[]
}) {
  const [viewport, setViewport] = useState({ top: 0, height: 1 })

  useLayoutEffect(() => {
    const el = scrollRef.current
    if (!el) return
    let frame: number | null = null
    const measure = () => {
      frame = null
      if (!el.scrollHeight) return
      const height = Math.min(1, el.clientHeight / el.scrollHeight)
      const top = Math.min(1 - height, Math.max(0, el.scrollTop / el.scrollHeight))
      setViewport((current) =>
        Math.abs(current.top - top) < 0.0005 && Math.abs(current.height - height) < 0.0005
          ? current
          : { top, height },
      )
    }
    const schedule = () => {
      if (frame === null) frame = requestAnimationFrame(measure)
    }
    measure()
    el.addEventListener('scroll', schedule, { passive: true })
    const observer = new ResizeObserver(schedule)
    observer.observe(el)
    return () => {
      el.removeEventListener('scroll', schedule)
      observer.disconnect()
      if (frame !== null) cancelAnimationFrame(frame)
    }
  }, [scrollRef, marks])

  return (
    <div
      className="pointer-events-none absolute inset-x-0 rounded-[1px] bg-fg/10"
      style={{ top: `${viewport.top * 100}%`, height: `${viewport.height * 100}%` }}
    />
  )
}

/**
 * Measure the widest rendered line once per font/pane change. The probe sits inside the pane, so it inherits
 * the same mono font, tab stops and font size as the rows; 64px covers the pinned line-number column and cell padding.
 */
function useProbeWidth(
  text: string,
  deps: readonly unknown[],
): [RefObject<HTMLSpanElement | null>, number | null] {
  const ref = useRef<HTMLSpanElement | null>(null)
  const [width, setWidth] = useState<number | null>(null)
  useLayoutEffect(() => {
    let alive = true
    const measure = () => {
      if (!alive) return
      const el = ref.current
      if (!el) {
        setWidth(null)
        return
      }
      const measured = el.getBoundingClientRect().width
      if (el.isConnected) setWidth(measured > 0 ? Math.ceil(measured + 64) : null)
    }
    measure()
    // A bundled mono font can finish loading after first paint; re-measure once it does.
    if (typeof document !== 'undefined' && document.fonts && document.fonts.status !== 'loaded') {
      void document.fonts.ready.then(measure)
    }
    return () => { alive = false }
  }, [text, ...deps])
  return [ref, width]
}

function LineNo({ no, tone, lineHeight }: { no: number | null; tone: Tone; lineHeight: number }) {
  const color =
    tone === 'del' ? 'text-danger/70' : tone === 'add' ? 'text-success/70' : 'text-muted/50'
  const bg = tone === 'del' ? 'bg-diff-del' : tone === 'add' ? 'bg-diff-add' : ''
  return (
    <span
      className={`diff-line-no code-line-pin w-11 shrink-0 pr-2 text-right tabular-nums ${color} ${bg}`}
      style={{ fontSize: LINE_NUMBER_FONT_SIZE, lineHeight: `${lineHeight}px` }}
    >
      {no ?? ''}
    </span>
  )
}

/** A piece of text to render: syntax cls (null = default foreground) and whether it falls inside the inline diff range */
type Piece = { text: string; cls: string | null; marked: boolean }

/**
 * Cut "syntax segments" and "inline diff ranges" at the union of their boundaries into non-overlapping
 * pieces, so colors (tokens) and backgrounds (inline diff) can stack.
 */
function buildPieces(text: string, tokens: Token[] | null, inline: Inline | null): Piece[] {
  if (!text) return []
  const markFrom = inline ? inline.prefix : 0
  const markTo = inline ? text.length - inline.suffix : text.length

  const cuts = new Set<number>([0, text.length])
  if (inline) {
    cuts.add(markFrom)
    cuts.add(markTo)
  }
  if (tokens) {
    for (const token of tokens) {
      cuts.add(Math.max(0, Math.min(text.length, token.from)))
      cuts.add(Math.max(0, Math.min(text.length, token.to)))
    }
  }

  const points = Array.from(cuts).sort((a, b) => a - b)
  const out: Piece[] = []
  let cursor = 0
  for (let i = 0; i < points.length - 1; i += 1) {
    const from = points[i]
    const to = points[i + 1]
    if (to <= from) continue

    let cls: string | null = null
    if (tokens) {
      while (cursor < tokens.length && tokens[cursor].to <= from) cursor += 1
      const token = tokens[cursor]
      if (token && token.from <= from && token.to >= to) cls = token.cls
    }

    const marked = inline !== null && from >= markFrom && to <= markTo
    const last = out[out.length - 1]
    if (last && last.cls === cls && last.marked === marked) last.text += text.slice(from, to)
    else out.push({ text: text.slice(from, to), cls, marked })
  }
  return out
}

/** One code line: tone sets the row background, inline deepens only the changed slice, tokens pick syntax colors. */
function Cell({
  text,
  tone,
  inline,
  tokens,
  syntax,
}: {
  text: string
  tone: Tone
  inline?: Inline | null
  tokens: Token[] | null
  syntax: SyntaxColors
}) {
  const bg =
    tone === 'add'
      ? 'bg-diff-add'
      : tone === 'del'
        ? 'bg-diff-del'
        : tone === 'void'
          ? 'bg-panel-alt/40'
          : ''
  const markBg = tone === 'add' ? 'bg-diff-add-strong' : tone === 'del' ? 'bg-diff-del-strong' : ''

  if (!text) {
    return <span className={`flex-1 whitespace-pre pr-3 ${bg}`}>{' '}</span>
  }

  const pieces = buildPieces(text, tokens, inline ?? null)
  return (
    <span className={`flex-1 whitespace-pre pr-3 text-fg/90 ${bg}`}>
      {pieces.map((piece, index) => {
        const style = piece.cls ? diffTokenStyle(piece.cls, syntax) : null
        if (!style && !piece.marked) return piece.text
        return (
          <span
            key={index}
            style={style ?? undefined}
            className={piece.marked ? `rounded-[2px] ${markBg}` : undefined}
          >
            {piece.text}
          </span>
        )
      })}
    </span>
  )
}
