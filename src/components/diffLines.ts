import { StateEffect, StateField, type Extension, type Range, type Text } from '@codemirror/state'
import { Decoration, EditorView, WidgetType, type DecorationSet } from '@codemirror/view'

/**
 * A tint on a worktree line, or space before that line for a run of deleted lines on the left.
 * A spacer past the last worktree line belongs at the end of the document.
 */
export type DiffChangeLine =
  | { line: number; kind: 'add' | 'mod'; from?: number; to?: number }
  | { line: number; kind: 'spacer'; height: number }

class DeletionSpacer extends WidgetType {
  constructor(readonly height: number) { super() }

  get estimatedHeight() { return this.height }

  eq(other: DeletionSpacer) { return this.height === other.height }

  toDOM() {
    const space = document.createElement('div')
    space.setAttribute('aria-hidden', 'true')
    space.style.height = `${this.height}px`
    return space
  }
}

export const setDiffChangeLines = StateEffect.define<readonly DiffChangeLine[]>()

const diffChangeLinesField = StateField.define<readonly DiffChangeLine[]>({
  create: () => [],
  update(value, transaction) {
    for (const effect of transaction.effects) {
      if (effect.is(setDiffChangeLines)) return effect.value
    }
    return value
  },
})

/**
 * The editable pane of an unstaged diff is a plain worktree buffer: without these decorations the right
 * side shows no added / modified lines at all. Lines are re-derived from the current document so an edit
 * that adds or removes rows can never point the tint at a stale offset.
 */
export function buildDiffLineDecorations(doc: Text, lines: readonly DiffChangeLine[]): DecorationSet {
  if (!lines.length || doc.lines === 0) return Decoration.none
  const ranges: Range<Decoration>[] = []
  for (const entry of lines) {
    if (entry.kind === 'spacer') {
      const atEnd = entry.line > doc.lines
      const pos = atEnd ? doc.length : doc.line(entry.line).from
      ranges.push(Decoration.widget({
        widget: new DeletionSpacer(entry.height),
        block: true,
        side: atEnd ? 1 : -1,
      }).range(pos))
      continue
    }
    const lineNo = Math.min(Math.max(1, Math.trunc(entry.line)), doc.lines)
    const line = doc.line(lineNo)
    ranges.push(Decoration.line({ class: entry.kind === 'mod' ? 'cm-diff-line-mod' : 'cm-diff-line-add' }).range(line.from))
    if (entry.from === undefined || entry.to === undefined) continue
    const from = line.from + Math.max(0, Math.min(entry.from, line.length))
    const to = line.from + Math.max(0, Math.min(entry.to, line.length))
    if (to > from) ranges.push(Decoration.mark({ class: 'cm-diff-slice' }).range(from, to))
  }
  return Decoration.set(ranges, true)
}

/** Recomputes when either the patch rows or the document change, without rebuilding the editor view. */
export const diffChangeLinesExtension: Extension = [
  diffChangeLinesField,
  EditorView.decorations.compute([diffChangeLinesField, 'doc'], (state) =>
    buildDiffLineDecorations(state.doc, state.field(diffChangeLinesField)),
  ),
]

export function diffChangeLinesEffect(lines: readonly DiffChangeLine[]) {
  return setDiffChangeLines.of(lines)
}
