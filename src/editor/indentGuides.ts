import type { Range } from '@codemirror/state'
import {
  Decoration,
  EditorView,
  ViewPlugin,
  type DecorationSet,
  type ViewUpdate,
} from '@codemirror/view'

/**
 * Indent guides (the VSCode vertical bars). CodeMirror has none, so this uses a line decoration plus a
 * background gradient: indented lines get `.cm-indent-guide` with the level in `--cm-indent`. CSS draws one
 * 1px stripe per `--cm-indent-w` step (= measured monospace char width × tabSize, recomputed on font change),
 * with width limited to level × step, so 3 levels of indent give 3 lines.
 */

/** Width of one indent step in pixels */
function indentStep(view: EditorView, tabSize: number): number {
  const charWidth = view.defaultCharacterWidth || 8
  return Math.max(4, charWidth * Math.max(1, tabSize))
}

/** How many columns the leading indent spans (Tab advances to the next tab stop) */
function indentColumns(text: string, tabSize: number): number {
  let cols = 0
  for (const ch of text) {
    if (ch === ' ') {
      cols += 1
    } else if (ch === '\t') {
      cols += tabSize - (cols % tabSize)
    } else {
      break
    }
  }
  return cols
}

/** One decoration per indent level (instances are shared, but they inline the level, so cache per level) */
const guideCache = new Map<number, Decoration>()

function guideFor(levels: number): Decoration {
  let decoration = guideCache.get(levels)
  if (!decoration) {
    decoration = Decoration.line({
      class: 'cm-indent-guide',
      attributes: { style: `--cm-indent:${levels}` },
    })
    // Generated whitespace can contain arbitrarily many distinct indentation depths.
    if (levels <= 128) guideCache.set(levels, decoration)
  }
  return decoration
}

/** Mapping is safe only if every edit stays after the first non-indent character on its line. */
function preservesIndent(update: ViewUpdate): boolean {
  if (update.viewportMoved || update.startState.doc.lines !== update.state.doc.lines) return false
  let safe = true
  update.changes.iterChangedRanges((from, to, start, end) => {
    if (!safe) return
    const line = update.startState.doc.lineAt(from)
    if (to > line.to || end > update.state.doc.lineAt(start).to) {
      safe = false
      return
    }
    const first = line.text.search(/[^ \t]/)
    if (first < 0 || from <= line.from + first) safe = false
  })
  return safe
}

type Guides = Map<number, Range<Decoration> | null>

/** Cache only the previous viewport, including lines that had no guide. */
function buildGuides(view: EditorView, tabSize: number, previous?: Guides) {
  const { doc } = view.state
  const guides: Guides = new Map()
  const ranges: Range<Decoration>[] = []
  for (const visible of view.visibleRanges) {
    const first = doc.lineAt(visible.from)
    const last = doc.lineAt(visible.to).number
    for (let number = first.number; number <= last; number++) {
      if (guides.has(number)) continue
      let range = previous?.get(number)
      if (range === undefined) {
        const line = number === first.number ? first : doc.line(number)
        const levels = Math.floor(indentColumns(line.text, tabSize) / tabSize)
        range = levels > 0 ? guideFor(levels).range(line.from) : null
      }
      guides.set(number, range)
      if (range) ranges.push(range)
    }
  }
  return { guides, decorations: Decoration.set(ranges) }
}

export function indentGuides(tabSize: number) {
  return ViewPlugin.fromClass(
    class {
      decorations: DecorationSet
      private readonly view: EditorView
      private step = -1
      private guides?: Guides

      constructor(view: EditorView) {
        this.view = view
        this.syncStep()
        const initial = buildGuides(view, tabSize)
        this.guides = initial.guides
        this.decorations = initial.decorations
      }

      update(update: ViewUpdate) {
        if (update.docChanged && preservesIndent(update)) {
          this.guides = undefined
          this.decorations = this.decorations.map(update.changes)
        } else if (update.docChanged || update.viewportChanged) {
          const next = buildGuides(update.view, tabSize, update.docChanged ? undefined : this.guides)
          this.guides = next.guides
          this.decorations = next.decorations
        }
        if (update.geometryChanged) this.syncStep()
      }

      /** Step width is written as a CSS variable on the content element and must be recomputed on font / size change */
      private syncStep() {
        const step = indentStep(this.view, tabSize)
        if (Math.abs(step - this.step) < 0.5) return
        this.step = step
        this.view.contentDOM.style.setProperty('--cm-indent-w', `${step}px`)
      }

      destroy() {
        this.view.contentDOM.style.removeProperty('--cm-indent-w')
      }
    },
    { decorations: (value) => value.decorations },
  )
}