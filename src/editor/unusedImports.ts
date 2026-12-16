import { Compartment, Facet, type EditorState, type Extension } from '@codemirror/state'
import { syntaxTree } from '@codemirror/language'
import {
  Decoration,
  EditorView,
  ViewPlugin,
  type DecorationSet,
  type ViewUpdate,
} from '@codemirror/view'
import type { Tree } from '@lezer/common'
import { importScan, type ImportBindingLang } from './importBindings'
import type { DocTier } from './largeFile'
import { hasLocaleEffect, watchLocale } from './locale'
import { t } from '../i18n'

export type UnusedImportRange = { from: number; to: number }

/** Same bound as importJump: larger files keep their imports unmarked instead of risking a false gray. */
const MAX_SCAN_CHARS = 256_000
/**
 * Below this size a rescan is a sub-millisecond word scan, so it runs synchronously and the gray follows
 * each keystroke. Above it, typing only remaps the existing marks and one rescan lands after input pauses
 * (the full-document scan is the only non-trivial cost this feature has).
 */
const SYNC_SCAN_CHARS = 32_000
/** Quiet window for the deferred rescan on large documents. */
const RESCAN_DELAY_MS = 120

const JS_LANGS = new Set(['js', 'jsx', 'mjs', 'cjs', 'ts', 'tsx'])
const ASCII_IDENT = /^[A-Za-z_$][\w$]*$/
const TOKEN_RE = /[A-Za-z_$][\w$]*/g

const supported = Facet.define<boolean, boolean>({ combine: (values) => values.some(Boolean) })
const active = Facet.define<boolean, boolean>({ combine: (values) => values.some(Boolean) })
const language = Facet.define<string | null, string | null>({ combine: (values) => values[0] ?? null })
const compartment = new Compartment()

function bindingLang(langKey: string | null | undefined): ImportBindingLang | null {
  if (!langKey) return null
  if (JS_LANGS.has(langKey)) return 'js'
  if (langKey === 'py') return 'python'
  if (langKey === 'rs') return 'rust'
  if (langKey === 'java') return 'java'
  return null
}

export function supportsUnusedImports(langKey: string | null | undefined): boolean {
  return bindingLang(langKey) !== null
}

/**
 * Range of every imported local name that never appears outside an import statement.
 *
 * The language tree owns import discovery, so comments and strings cannot create fake declarations.
 * Usage is a conservative word scan: any mention elsewhere (including comments, strings and property
 * keys) keeps the import "used". That may miss a dim, but it does not gray a name the user still uses.
 */
export function unusedImportRanges(
  state: EditorState,
  langKey: string | null | undefined,
): readonly UnusedImportRange[] {
  const lang = bindingLang(langKey)
  if (!lang || state.doc.length > MAX_SCAN_CHARS) return []

  const scan = importScan(syntaxTree(state), state.doc, lang)
  if (!scan.bindings.length) return []

  const names = new Set<string>()
  for (const binding of scan.bindings) {
    // Unicode identifiers cannot be matched by the cheap ASCII word scan; skip them rather than
    // reporting a name used in code as unused.
    if (ASCII_IDENT.test(binding.name)) names.add(binding.name)
  }
  if (!names.size) return []

  scan.statements.sort((a, b) => a.from - b.from)
  const text = state.doc.toString()
  const used = new Set<string>()
  let statement = 0
  TOKEN_RE.lastIndex = 0
  let match: RegExpExecArray | null
  while ((match = TOKEN_RE.exec(text))) {
    const at = match.index
    while (statement < scan.statements.length && scan.statements[statement].to <= at) statement += 1
    // The whole import statement is skipped: a module path like './Button' must not count as use.
    if (statement < scan.statements.length && scan.statements[statement].from <= at) continue
    if (!names.has(match[0])) continue
    used.add(match[0])
    // Every bound name is already known to be used; there is nothing left to look for.
    if (used.size === names.size) break
  }

  const out: UnusedImportRange[] = []
  for (const binding of scan.bindings) {
    if (!names.has(binding.name) || used.has(binding.name)) continue
    out.push({ from: binding.from, to: binding.to })
  }
  return out
}

function sameRanges(a: readonly UnusedImportRange[], b: readonly UnusedImportRange[]): boolean {
  if (a.length !== b.length) return false
  for (let i = 0; i < a.length; i++) {
    if (a[i].from !== b[i].from || a[i].to !== b[i].to) return false
  }
  return true
}

function decorate(ranges: readonly UnusedImportRange[]): DecorationSet {
  if (!ranges.length) return Decoration.none
  const mark = Decoration.mark({
    class: 'cm-unused-import',
    attributes: { 'data-tip': t('editor.unusedImportTip') },
  })
  const sorted = [...ranges].sort((a, b) => a.from - b.from)
  return Decoration.set(
    sorted.map((range) => mark.range(range.from, range.to)),
    true,
  )
}

function unusedImportsPlugin(langKey: string): Extension {
  return ViewPlugin.fromClass(
    class {
      decorations: DecorationSet = Decoration.none
      private ranges: readonly UnusedImportRange[] = []
      private tree: Tree
      private timer: ReturnType<typeof setTimeout> | null = null
      private stopLocale: () => void

      constructor(private view: EditorView) {
        this.tree = syntaxTree(view.state)
        this.ranges = unusedImportRanges(view.state, langKey)
        this.decorations = decorate(this.ranges)
        this.stopLocale = watchLocale(view)
      }

      update(update: ViewUpdate) {
        const tree = syntaxTree(update.state)
        if (hasLocaleEffect(update)) {
          this.tree = tree
          this.compute()
          return
        }
        const deferred = update.state.doc.length > SYNC_SCAN_CHARS
        if (update.docChanged) {
          this.tree = tree
          if (!deferred) {
            this.compute()
            return
          }
          // Keep the current marks aligned with the edit while typing; the rescan lands on pause.
          this.decorations = this.decorations.map(update.changes)
          this.schedule(true)
          return
        }
        if (tree !== this.tree) {
          // Background parsing advanced the tree without a document change. Repaint then, so imports
          // dim as soon as the language tree reaches them.
          this.tree = tree
          if (!deferred) this.compute()
          else this.schedule(false)
        }
      }

      /** Runs inside `update`, where a dispatch would be illegal: assigning marks is enough for this pass. */
      private compute(): boolean {
        const ranges = unusedImportRanges(this.view.state, langKey)
        if (sameRanges(ranges, this.ranges)) return false
        this.ranges = ranges
        this.decorations = decorate(ranges)
        return true
      }

      /**
       * Coalesce rescans: a keystroke restarts the quiet window, while a parse advance only arms it when
       * nothing is pending, so a long background parse cannot postpone the repaint forever.
       */
      private schedule(restart: boolean) {
        if (this.timer !== null) {
          if (!restart) return
          clearTimeout(this.timer)
        }
        this.timer = setTimeout(() => {
          this.timer = null
          this.tree = syntaxTree(this.view.state)
          // Outside `update`, an empty transaction asks the view to re-read this plugin's decorations.
          if (this.compute()) this.view.dispatch({})
        }, RESCAN_DELAY_MS)
      }

      destroy() {
        if (this.timer !== null) clearTimeout(this.timer)
        this.stopLocale()
      }
    },
    { decorations: (value) => value.decorations },
  )
}

/** Full-tier files only; DiffView and other previews never pass a language key. */
export function unusedImportsForTier(
  tier: DocTier,
  langKey: string | null | undefined,
): Extension {
  const on = tier === 'full' && langKey !== null && langKey !== undefined && supportsUnusedImports(langKey)
  return [
    language.of(langKey ?? null),
    supported.of(on),
    compartment.of(on ? [active.of(true), unusedImportsPlugin(langKey!)] : []),
  ]
}

/** Toggle the feature on a mounted view without rebuilding the state (undo survives). */
export function configureUnusedImports(view: EditorView, enabled: boolean): void {
  // Not a full-tier supported document (large/preview, diff, other languages): nothing was mounted.
  if (!view.state.facet(supported)) return
  const langKey = view.state.facet(language)
  if (langKey === null) return
  // Already in the requested state: skip the rebuild (and its decoration work) entirely.
  if (view.state.facet(active) === enabled) return
  view.dispatch({
    effects: compartment.reconfigure(
      enabled ? [active.of(true), unusedImportsPlugin(langKey)] : [],
    ),
  })
}
