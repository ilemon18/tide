/**
 * The find bar dispatches its query into the editor state, which is not a document change, so the
 * overview ruler cannot hear about it through the editor update signals. The bar pings this channel
 * after every dispatch; rulers then read the live query from their own EditorState with
 * `getSearchQuery`.
 */
const listeners = new Set<() => void>()

export function notifySearchQuery() {
  for (const listener of [...listeners]) listener()
}

export function subscribeSearchQuery(listener: () => void): () => void {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}
