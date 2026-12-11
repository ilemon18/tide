import { Compartment, Facet, type EditorState, type Extension } from '@codemirror/state'
import { syntaxTree } from '@codemirror/language'
import { NodeProp, type SyntaxNode, type Tree } from '@lezer/common'
import { Decoration, EditorView, ViewPlugin, type DecorationSet, type ViewUpdate } from '@codemirror/view'
import { budget } from '../lib/memoryBudget'
import type { DocTier } from './largeFile'
import { coverageFor, priorityRanges, rangesCovered, type CoverageRange } from './viewportCoverage'

type BracketMark = { from: number; to: number; depth: number }
const OPEN = new Set(['(', '[', '{'])
const CLOSE = new Set([')', ']', '}'])
const supported = Facet.define<boolean, boolean>({ combine: values => values.some(Boolean) })
const compartment = new Compartment()
const marks = Array.from({ length: 6 }, (_, depth) => Decoration.mark({ class: `cm-rainbow-bracket-${depth}` }))

/** Grammar metadata excludes string/comment punctuation and comparison operators. */
function bracket(node: SyntaxNode, state: EditorState): { from: number; opening: boolean } | null {
  if (node.to - node.from > 2 || node.to === node.from) return null
  const text = state.sliceDoc(node.from, node.to)
  const char = text.at(-1)!
  const opening = OPEN.has(char) && Boolean(node.type.prop(NodeProp.closedBy))
  const closing = CLOSE.has(char) && Boolean(node.type.prop(NodeProp.openedBy))
  return opening || closing ? { from: node.to - 1, opening } : null
}

/** Visible ranges only; ancestor groups keep off-screen nesting colors stable without a document scan. */
export function rainbowBracketMarks(state: EditorState, ranges: readonly { from: number; to: number }[]): BracketMark[] {
  const result: BracketMark[] = []
  const tree = syntaxTree(state)
  let visited = 0
  for (const range of ranges) {
    const cursor = tree.cursor()
    cursor.moveTo(range.from, 1)
    do {
      if (cursor.from >= range.to || ++visited > budget.rainbowNodes() || result.length >= budget.rainbowMarks()) break
      const node = cursor.node
      const token = bracket(node, state)
      if (!token || token.from < range.from || node.to > range.to) continue
      let depth = 0
      let steps = 0
      for (let parent = node.parent; parent && steps++ < budget.rainbowDepth(); parent = parent.parent) {
        const first = parent.firstChild
        if (first && bracket(first, state)?.opening) depth++
      }
      result.push({ from: token.from, to: node.to, depth: Math.max(0, depth - 1) % marks.length })
    } while (cursor.next())
    if (visited > budget.rainbowNodes() || result.length >= budget.rainbowMarks()) break
  }
  return result
}

/** Extra covered positions beyond the drawn viewport: at most one drawn viewport on each side. */
const MAX_COVERAGE_PAD = 20_000

function build(view: EditorView): { decorations: DecorationSet; covered: CoverageRange | null; tree: Tree | null } {
  const pad = Math.max(1, Math.min(MAX_COVERAGE_PAD, view.viewport.to - view.viewport.from))
  const covered = coverageFor(view.visibleRanges, pad, view.state.doc.length)
  // Budget-limited: visible ranges are scanned before the look-ahead margins so marks on screen never lose.
  const ranges = priorityRanges(covered, view.visibleRanges)
  return {
    decorations: Decoration.set(
      rainbowBracketMarks(view.state, ranges).map(mark => marks[mark.depth].range(mark.from, mark.to)),
      true,
    ),
    covered,
    tree: syntaxTree(view.state),
  }
}

const plugin = ViewPlugin.fromClass(class {
  decorations: DecorationSet
  private covered: CoverageRange | null = null
  private tree: Tree | null = null

  constructor(view: EditorView) {
    this.decorations = Decoration.none
    this.sync(view)
  }

  private sync(view: EditorView) {
    const next = build(view)
    this.decorations = next.decorations
    this.covered = next.covered
    this.tree = next.tree
  }

  update(update: ViewUpdate) {
    // A small scroll inside the covered look-ahead keeps the previous marks: no tree walk per frame.
    const tree = syntaxTree(update.state)
    if (update.docChanged || tree !== this.tree || !rangesCovered(this.covered, update.view.visibleRanges)) {
      this.sync(update.view)
    }
  }
}, { decorations: value => value.decorations })

export function rainbowBracketsForTier(tier: DocTier): Extension {
  return [supported.of(tier === 'full'), compartment.of(tier === 'full' ? plugin : [])]
}

export function configureRainbowBrackets(view: EditorView, enabled: boolean) {
  view.dispatch({ effects: compartment.reconfigure(enabled && view.state.facet(supported) ? plugin : []) })
}
