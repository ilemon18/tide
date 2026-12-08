/**
 * Pure helpers for whole-document replacements (format-on-save, whitespace tidying, formatters).
 *
 * A full replacement (`{from: 0, to: doc.length, insert}`) is the bluntest possible edit: CodeMirror maps any
 * viewport anchor inside the removed range to the replacement start, so the reader jumps to the top and the
 * caret collapses to the document boundary. Mapping the selection by logical line/column keeps the caret (and
 * every multi-cursor) on the text it was on, and `lineStartAt` lets the caller scroll back to the same line.
 */
import { EditorSelection, type EditorState } from '@codemirror/state'

/** Offset of the start of a 1-based line in `text`, clamped to the document end. */
export function lineStartAt(text: string, line: number): number {
  if (!Number.isFinite(line) || line <= 1) return 0
  const target = Math.floor(line)
  let pos = 0
  let current = 1
  while (current < target) {
    const next = text.indexOf('\n', pos)
    if (next < 0) return text.length
    pos = next + 1
    current += 1
  }
  return Math.min(pos, text.length)
}

/** Offset of a 1-based line/column pair in `text`; both are clamped into range. */
export function textPosition(text: string, line: number, col: number): number {
  const start = lineStartAt(text, Math.max(1, line))
  if (start >= text.length) return text.length
  const newline = text.indexOf('\n', start)
  const end = newline < 0 ? text.length : newline
  const column = Math.max(1, Number.isFinite(col) ? Math.floor(col) : 1)
  return Math.min(end, start + (column - 1))
}

/**
 * Map the current selection (the main range plus every alt caret) onto a wholesale replacement `text` by
 * line/column, so the caret stays on the same logical spot instead of being pulled to the document boundary.
 */
export function mapSelectionByLine(state: EditorState, text: string): EditorSelection {
  const doc = state.doc
  const mapPos = (pos: number) => {
    const line = doc.lineAt(pos)
    return textPosition(text, line.number, pos - line.from + 1)
  }
  const ranges = state.selection.ranges.map((range) =>
    EditorSelection.range(mapPos(range.anchor), mapPos(range.head)),
  )
  return EditorSelection.create(ranges, state.selection.mainIndex)
}
