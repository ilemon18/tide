import type { Extension } from '@codemirror/state'
import { ViewPlugin, type EditorView, type ViewUpdate } from '@codemirror/view'
import { useCursorSymbol } from '../store/cursorSymbol'
import { outlineFor, symbolPathAt } from './outline'
import { getGroupOfView } from './viewRef'

type CursorSymbolOptions = {
  tabId: string
  /** Resolve on demand so a file rename recalcs the language against the slot's current rel. */
  langKey: () => string | null
}

/**
 * Publish the symbol path enclosing the pane's primary caret for the status-card breadcrumb. The outline is cached
 * per EditorState, so selection moves only re-walk the tree; scrolling and pointer movement never
 * trigger a layout read. An empty path clears the pane instead of keeping an unrelated symbol.
 */
export function cursorSymbolExtension(options: CursorSymbolOptions): Extension {
  return ViewPlugin.fromClass(
    class {
      private frame = 0

      constructor(private readonly view: EditorView) {
        // The view may not be registered with its pane yet when the state is first mounted.
        if (!this.publish()) {
          this.frame = requestAnimationFrame(() => {
            this.frame = 0
            this.publish()
          })
        }
      }

      update(update: ViewUpdate) {
        // Selection moves the caret; doc changes shift every symbol range.
        if (update.selectionSet || update.docChanged) this.publish()
      }

      private publish(): boolean {
        const groupId = getGroupOfView(this.view)
        if (!groupId) return false
        const head = this.view.state.selection.main.head
        const path = symbolPathAt(
          outlineFor(this.view.state, options.langKey()).symbols,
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
        const groupId = getGroupOfView(this.view)
        if (groupId) useCursorSymbol.getState().clear(groupId, options.tabId)
      }
    },
  )
}
