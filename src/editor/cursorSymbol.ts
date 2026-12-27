import type { Extension } from '@codemirror/state'
import { ViewPlugin, type EditorView, type ViewUpdate } from '@codemirror/view'
import { useCursorSymbol } from '../store/cursorSymbol'
import { outlineFor, symbolPathAt } from './outline'
import { getGroupOfView } from './viewRef'
import { isWindows } from '../lib/paths'

const EDIT_DELAY_MS = 80
const SYNC_EDIT_CHARS = 32_000

type CursorSymbolOptions = {
  tabId: string
  /** Resolve on demand so a file rename recalcs the language against the slot's current rel. */
  langKey: () => string | null
}

/**
 * Publish the symbol path enclosing the pane's primary caret for the status-card breadcrumb. The outline is cached
 * across selection moves. Scrolling and pointer movement never trigger a layout read.
 */
export function cursorSymbolExtension(options: CursorSymbolOptions): Extension {
  const windows = isWindows()
  return ViewPlugin.fromClass(
    class {
      private frame = 0
      private pending: ReturnType<typeof setTimeout> | undefined

      constructor(private readonly view: EditorView) {
        // The view may not be registered with its pane yet when the state is first mounted.
        if (!this.publish(true)) {
          this.frame = requestAnimationFrame(() => {
            this.frame = 0
            this.publish(true)
          })
        }
      }

      update(update: ViewUpdate) {
        if (!update.selectionSet && !update.docChanged) return
        // Defer large outlines on all platforms and all edits on WebView2. A fixed deadline updates the
        // breadcrumb even during continuous input, always reading the latest view.
        if (update.docChanged && (windows || update.state.doc.length > SYNC_EDIT_CHARS)) {
          this.pending ??= setTimeout(() => {
            this.pending = undefined
            this.publish(true)
          }, EDIT_DELAY_MS)
          return
        }
        // Explicit caret navigation remains immediate.
        clearTimeout(this.pending)
        this.pending = undefined
        // Caret/selection moves reuse whatever syntax tree exists: forcing a full parse here would
        // spend the parse budget on every drag frame of a long file.
        this.publish(false)
      }

      private publish(force: boolean): boolean {
        const groupId = getGroupOfView(this.view)
        if (!groupId) return false
        const head = this.view.state.selection.main.head
        const path = symbolPathAt(
          outlineFor(this.view.state, options.langKey(), force).symbols,
          head,
        )
        const store = useCursorSymbol.getState()
        if (path.length === 0) {
          store.clear(groupId, options.tabId)
          return true
        }
        store.set(groupId, {
          tabId: options.tabId,
          path: path.map(({ id, name, kind, line, column }) => ({ id, name, kind, line, column })),
        })
        return true
      }

      destroy() {
        if (this.frame) cancelAnimationFrame(this.frame)
        clearTimeout(this.pending)
        const groupId = getGroupOfView(this.view)
        if (groupId) useCursorSymbol.getState().clear(groupId, options.tabId)
      }
    },
  )
}
