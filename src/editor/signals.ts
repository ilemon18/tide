import type { ViewUpdate } from '@codemirror/view'

/**
 * A tiny fan-out channel. Outline events reach the structure panel and every pane's right-edge
 * ruler, so a single callback field would let the last mount silently replace the others.
 */
function channel<Args extends unknown[]>() {
  const listeners = new Set<(...args: Args) => void>()
  return {
    emit: (...args: Args) => {
      // Copy: a listener may unsubscribe while the others are still being notified
      for (const listener of [...listeners]) listener(...args)
    },
    subscribe: (listener: (...args: Args) => void) => {
      listeners.add(listener)
      return () => {
        listeners.delete(listener)
      }
    },
  }
}

const navigation = channel<[definition: boolean, view?: ViewUpdate['view'], position?: number]>()
const outlineDirty = channel<[string]>()
const outlineReady = channel<[string]>()

/** One-way callback bridge between the editor and the store. Its own module avoids a store <-> editor cycle. */
export const signals = {
  navigate: navigation.emit,
  subscribeNavigation: navigation.subscribe,
  onDirty: (_id: string) => {},
  /** The buffer is back to the text on disk (undo): nothing is modified any more */
  onClean: (_id: string) => {},
  onCursor: (_id: string, _line: number, _col: number) => {},
  /** Document edited: the split view mirrors the change into the other panel (received by mirror.ts) */
  onDocChanged: (_id: string, _update: ViewUpdate) => {},
  onSaved: (_root: string, _rel: string) => {},
  /** The document changed: outline consumers (structure panel, pane rulers) recompute after a debounce */
  onOutlineDirty: outlineDirty.emit,
  /** A tab's EditorState was just mounted; refresh outlines without waiting for a keystroke */
  onOutlineReady: outlineReady.emit,
  subscribeOutlineDirty: outlineDirty.subscribe,
  subscribeOutlineReady: outlineReady.subscribe,
  /** ⌘+click on an import path: open the resolved target file */
  onOpenImport: (_root: string, _rel: string) => {},
  /** Snapshot both panes and protected tabs once per cache pass. */
  pinnedEditorTabs: (): ReadonlySet<string> => new Set<string>(),
}
