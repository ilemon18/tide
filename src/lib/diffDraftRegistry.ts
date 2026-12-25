/**
 * Diff tabs own their live worktree draft while mounted. The tab store needs a way to save that draft from
 * the shared unsaved dialog without importing a component or holding React state. Handlers are unregistered
 * on unmount, so a stale saver can never write a closed tab's text.
 */
type DraftSaver = () => Promise<boolean>

export type DiffDraft = {
  read: () => string | null
  apply: (next: string, disk: string) => void
}

const savers = new Map<string, { save: DraftSaver; draft: DiffDraft }>()

export function registerDiffDraft(tabId: string, save: DraftSaver, draft: DiffDraft): () => void {
  const entry = { save, draft }
  savers.set(tabId, entry)
  return () => {
    if (savers.get(tabId) === entry) savers.delete(tabId)
  }
}

export function getDiffDraft(tabId: string) {
  return savers.get(tabId)?.draft
}

export async function saveDiffDraft(tabId: string): Promise<boolean> {
  const entry = savers.get(tabId)
  return entry ? entry.save() : false
}
