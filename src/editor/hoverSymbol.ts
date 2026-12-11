import type { Extension } from '@codemirror/state'
import { ViewPlugin, type EditorView, type ViewUpdate } from '@codemirror/view'
import { useHoverSymbol } from '../store/hoverSymbol'
import { outlineFor, symbolPathAt } from './outline'
import { getGroupOfView } from './viewRef'

/** Wait for the wheel/trackpad to stop before measuring the symbol under a stationary pointer. */
const SCROLL_SETTLE_MS = 120

type SymbolBreadcrumbOptions = {
  tabId: string
  /** Resolve on demand so a file rename recalcs the language against the slot's current rel. */
  langKey: () => string | null
}

/**
 * Follow the pointer over editor text and publish the symbol path under it for the title bar.
 * One rAF per frame keeps mousemove cheap; outlineFor is cached per EditorState, so the tree is
 * built once and only re-walked for the hovered position. Blank content clears instead of falling
 * back to the estimate posAtCoords returns with `precise: false`.
 */
export function symbolBreadcrumbExtension(options: SymbolBreadcrumbOptions): Extension {
  return ViewPlugin.fromClass(
    class {
      private frame = 0
      private scrollTimer: ReturnType<typeof setTimeout> | null = null
      private inside = false
      private x = 0
      private y = 0

      constructor(private readonly view: EditorView) {
        view.contentDOM.addEventListener('mousemove', this.onMove)
        view.contentDOM.addEventListener('mouseleave', this.onLeave)
        // The pointer may stay still while scrolling moves a different symbol under it.
        view.scrollDOM.addEventListener('scroll', this.onScroll, { passive: true })
      }

      update(update: ViewUpdate) {
        // Editing shifts every symbol range; recompute while the pointer is over the content.
        if (update.docChanged && this.inside) this.schedule()
      }

      private onMove = (event: MouseEvent) => {
        this.inside = true
        this.x = event.clientX
        this.y = event.clientY
        this.schedule()
      }

      private onLeave = () => {
        this.inside = false
        if (this.frame) {
          cancelAnimationFrame(this.frame)
          this.frame = 0
        }
        if (this.scrollTimer !== null) {
          clearTimeout(this.scrollTimer)
          this.scrollTimer = null
        }
        useHoverSymbol.getState().scheduleClear()
      }

      private onScroll = () => {
        if (!this.inside) return
        // Scrolling already moves content under the pointer: defer the layout read until it settles.
        if (this.scrollTimer !== null) clearTimeout(this.scrollTimer)
        this.scrollTimer = setTimeout(() => {
          this.scrollTimer = null
          if (this.inside) this.schedule()
        }, SCROLL_SETTLE_MS)
      }

      private schedule() {
        if (this.frame) return
        this.frame = requestAnimationFrame(() => {
          this.frame = 0
          this.resolve()
        })
      }

      private resolve() {
        if (!this.inside) return
        const groupId = getGroupOfView(this.view)
        if (!groupId) return
        const pos = this.view.posAtCoords({ x: this.x, y: this.y })
        const path =
          pos === null
            ? []
            : symbolPathAt(outlineFor(this.view.state, options.langKey()).symbols, pos)
        if (path.length === 0) {
          useHoverSymbol.getState().clear()
          return
        }
        useHoverSymbol.getState().show({
          tabId: options.tabId,
          groupId,
          path: path.map(({ id, name, kind, line, column }) => ({ id, name, kind, line, column })),
        })
      }

      destroy() {
        if (this.frame) cancelAnimationFrame(this.frame)
        if (this.scrollTimer !== null) {
          clearTimeout(this.scrollTimer)
          this.scrollTimer = null
        }
        this.view.contentDOM.removeEventListener('mousemove', this.onMove)
        this.view.contentDOM.removeEventListener('mouseleave', this.onLeave)
        this.view.scrollDOM.removeEventListener('scroll', this.onScroll)
      }
    },
  )
}
