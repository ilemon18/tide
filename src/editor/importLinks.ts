import { syntaxTree } from '@codemirror/language'
import { RangeSetBuilder, type Extension } from '@codemirror/state'
import {
  Decoration,
  EditorView,
  ViewPlugin,
  type DecorationSet,
  type ViewUpdate,
} from '@codemirror/view'
import { signals } from './signals'
import { symbolForMenu } from './references'
import { jumpToImport } from './importJump'
import { coverageFor, rangesCovered, type CoverageRange } from './viewportCoverage'
import {
  baseRel,
  candidateRels,
  clearImportResolverCache,
  isLinkableSpecifier,
  resolveSpecifier,
  type ImportLinkContext,
} from './importResolver'

export { baseRel, candidateRels, resolveSpecifier }
export type { ImportLinkContext }

/**
 * Import string literals on a line: only `from '…'` / `import '…'` / `import('…')` / `require('…')` /
 * `@import '…'` count, covering TS / JS / Vue / CSS, so plain strings never become links.
 */
const SPEC_RE =
  /(?:\bfrom\s*|\bimport\s*\(\s*|\bimport\s+|\brequire\s*\(\s*|@import\s+(?:url\()?\s*)(['"])([^'"\n]{1,300})\1/g

type SpecRange = { from: number; to: number; spec: string }

/** Scan one line, returning in-line ranges of all clickable specifiers */
function specRanges(text: string): SpecRange[] {
  const out: SpecRange[] = []
  SPEC_RE.lastIndex = 0
  let match: RegExpExecArray | null
  while ((match = SPEC_RE.exec(text))) {
    const spec = match[2]
    if (!isLinkableSpecifier(spec)) continue
    // match[0] = prefix + quote + spec + quote
    const from = match.index + match[0].length - spec.length - 1
    out.push({ from, to: from + spec.length, spec })
  }
  return out
}

const linkMark = Decoration.mark({ class: 'cm-import-link' })

/** Lines longer than this are not scanned (minified bundles are often one line of hundreds of thousands of chars) */
const MAX_SCAN_LINE = 4000

/** Only these files can hold JS / CSS style import statements */
const LINKABLE_EXT = new Set([
  'ts',
  'tsx',
  'mts',
  'cts',
  'js',
  'jsx',
  'mjs',
  'cjs',
  'vue',
  'svelte',
  'css',
  'scss',
  'less',
  'html',
  'md',
])

export function supportsImportLinks(rel: string): boolean {
  const dot = rel.lastIndexOf('.')
  if (dot < 0) return false
  return LINKABLE_EXT.has(rel.slice(dot + 1).toLowerCase())
}

/** Extra covered positions beyond the drawn viewport: at most one drawn viewport on each side. */
const MAX_COVERAGE_PAD = 20_000

/** Decorate only a viewport window so big files never scan the whole document. */
function buildDecorations(view: EditorView, range: CoverageRange | null): DecorationSet {
  if (!range) return Decoration.none
  const doc = view.state.doc
  const builder = new RangeSetBuilder<Decoration>()
  const first = doc.lineAt(range.from).number
  const last = doc.lineAt(range.to).number
  for (let n = first; n <= last; n += 1) {
    const line = doc.line(n)
    if (line.length > MAX_SCAN_LINE) continue
    for (const item of specRanges(line.text)) {
      builder.add(line.from + item.from, line.from + item.to, linkMark)
    }
  }
  return builder.finish()
}

const decorationPlugin = ViewPlugin.fromClass(
  class {
    decorations: DecorationSet
    private covered: CoverageRange | null = null

    constructor(view: EditorView) {
      this.decorations = Decoration.none
      this.sync(view)
    }

    private sync(view: EditorView) {
      const pad = Math.max(1, Math.min(MAX_COVERAGE_PAD, view.viewport.to - view.viewport.from))
      this.covered = coverageFor(view.visibleRanges, pad, view.state.doc.length)
      this.decorations = buildDecorations(view, this.covered)
    }

    update(update: ViewUpdate) {
      // Re-scan only when the document changed or scrolling left the covered look-ahead window.
      if (update.docChanged || !rangesCovered(this.covered, update.view.visibleRanges)) {
        this.sync(update.view)
      }
    }
  },
  { decorations: (v) => v.decorations },
)

/** Holding ⌘ / Ctrl adds a class to the editor root; CSS gives .cm-import-link an underline and pointer cursor. */
const cmdHintPlugin = ViewPlugin.fromClass(
  class {
    private sync = (event: KeyboardEvent) => {
      this.apply(event.metaKey || event.ctrlKey)
    }
    private blur = () => this.apply(false)

    constructor(private view: EditorView) {
      window.addEventListener('keydown', this.sync, true)
      window.addEventListener('keyup', this.sync, true)
      window.addEventListener('blur', this.blur)
      this.apply(false)
    }

    private apply(on: boolean) {
      this.view.dom.classList.toggle('cm-cmd-hint', on)
    }

    destroy() {
      window.removeEventListener('keydown', this.sync, true)
      window.removeEventListener('keyup', this.sync, true)
      window.removeEventListener('blur', this.blur)
      this.view.dom.classList.remove('cm-cmd-hint')
    }
  },
)

/** Drop the path cache (called when the window hides or loses focus for a while) */
export function clearImportCache() {
  clearImportResolverCache()
}

/** Whether the click position lands on an import specifier */
function specAt(view: EditorView, pos: number): string | null {
  const line = view.state.doc.lineAt(pos)
  if (line.length > MAX_SCAN_LINE) return null
  for (const item of specRanges(line.text)) {
    if (pos >= line.from + item.from && pos <= line.from + item.to) return item.spec
  }
  return null
}

/** ⌘+click inside the editor: resolve the import path and open the target file. The context is passed as a getter so renames still yield the latest path. */
export function importLinkExtension(
  ctx: ImportLinkContext | (() => ImportLinkContext),
): Extension {
  const readCtx = typeof ctx === 'function' ? ctx : () => ctx
  return [
    decorationPlugin,
    cmdHintPlugin,
    EditorView.domEventHandlers({
      mousedown(event, view) {
        if (event.button !== 0) return false
        if (!event.metaKey && !event.ctrlKey) return false
        const pos = view.posAtCoords({ x: event.clientX, y: event.clientY })
        if (pos == null) return false
        const spec = specAt(view, pos)
        if (!spec) {
          const token = symbolForMenu(view.state.doc, pos, pos, pos)
          if (token && /\.[cm]?[jt]sx?$/i.test(readCtx().rel)) {
            const node = syntaxTree(view.state).resolveInner(token.from, 1)
            if (/Comment|String|TemplateString|RegExp/.test(node.name)) return false
            event.preventDefault()
            signals.navigate(true, view, pos)
            return true
          }
          // Anything else falls through to normal editing.
          if (!jumpToImport(view, pos)) return false
          event.preventDefault()
          return true
        }
        // Consume the default so ⌘-click does not also move the cursor
        event.preventDefault()
        const context = readCtx()
        void resolveSpecifier(context, spec).then((rel) => {
          if (rel) signals.onOpenImport(context.root, rel)
        })
        return true
      },
    }),
  ]
}
