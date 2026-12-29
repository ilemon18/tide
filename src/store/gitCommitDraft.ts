import { create } from 'zustand'

// Keep keystrokes local to the composer, without waking Git status and history subscribers.
// Each edit gets its own identity so a late commit cannot clear a newer draft with identical text.
type Drafts = Record<string, { message: string } | undefined>
export const useGitCommitDraft = create<Drafts>(() => ({}))

export function setGitCommitDraft(root: string, message: string) {
  useGitCommitDraft.setState(current => {
    if (message) return { ...current, [root]: { message } }
    if (!current[root]) return current
    const next = { ...current }
    delete next[root]
    return next
  }, true)
}
