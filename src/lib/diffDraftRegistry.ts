/**
 * Diff tabs own their live worktree draft while mounted. The tab store needs a way to save that draft from
 * the shared unsaved dialog without importing a component or holding React state. Handlers are unregistered
 * on unmount, so a stale saver can never write a closed tab's text.
 */
type DraftSaver = () => Promise<boolean>

const savers = new Map<string, DraftSaver>()

export function registerDiffDraft(tabId: string, save: DraftSaver): () => void {
  savers.set(tabId, save)
  return () => {
    if (savers.get(tabId) === save) savers.delete(tabId)
  }
}

export async function saveDiffDraft(tabId: string): Promise<boolean> {
  const save = savers.get(tabId)
  return save ? save() : false
}
