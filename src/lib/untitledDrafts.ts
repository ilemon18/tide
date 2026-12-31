/** Scratch text is kept separately from opt-in backups of project files. Only the primary
 * window may read the legacy unscoped list. Each project owns one key across window changes. */
export type UntitledDraft = { seq: number; text: string }

const MAX_DRAFT_CHARS = 200_000
const MAX_DRAFTS = 10
const KEY = 'tide.untitledDrafts'
const SAVE_DELAY = 800
let key: string | null = KEY
let timer: ReturnType<typeof setTimeout> | null = null

export function selectUntitledOwner(root: string | null, primary: boolean, migrate = false) {
  if (timer) clearTimeout(timer)
  timer = null
  key = root ? KEY + ':' + root : primary ? KEY : null
  if (key && root && primary && migrate) {
    try {
      const previous = localStorage.getItem(KEY)
      if (previous && !localStorage.getItem(key)) {
        localStorage.setItem(key, previous)
        localStorage.removeItem(KEY)
      }
    } catch { /* Keep the old list if migration fails. */ }
  }
}

export function loadUntitledDrafts(): UntitledDraft[] {
  if (!key) return []
  try {
    const raw = localStorage.getItem(key)
    if (!raw) return []
    const parsed: unknown = JSON.parse(raw)
    if (!Array.isArray(parsed)) return []
    return parsed.filter((item): item is UntitledDraft =>
      typeof item?.text === 'string' && item.text.length <= MAX_DRAFT_CHARS &&
      Number.isSafeInteger(item.seq) && item.seq > 0).slice(0, MAX_DRAFTS)
  } catch {
    return []
  }
}

function write(drafts: UntitledDraft[]) {
  if (!key) return !drafts.length
  try {
    const kept = drafts.filter(draft => draft.text.length <= MAX_DRAFT_CHARS).slice(-MAX_DRAFTS)
    if (kept.length === 0) localStorage.removeItem(key)
    else localStorage.setItem(key, JSON.stringify(kept))
    return kept.length === drafts.length
  } catch { return false }
}

export function saveUntitledDrafts(drafts: UntitledDraft[]) {
  if (!key) return
  if (timer) clearTimeout(timer)
  timer = setTimeout(() => {
    timer = null
    write(drafts)
  }, SAVE_DELAY)
}

export function flushUntitledDrafts(drafts: UntitledDraft[]) {
  if (timer) clearTimeout(timer)
  timer = null
  return write(drafts)
}
