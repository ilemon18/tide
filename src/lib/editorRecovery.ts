import type { Tab } from '../store/tabs'
import { budget } from './memoryBudget'

const PREFIX = 'tide.editor.recovery.v1:'
const CHECKPOINT_MS = 1500
type Copy = { rel: string; text: string }
type Document = string | { length: number; toString(): string }
// Only retain text for immutable editor snapshots selected by the last bounded checkpoint.
let previousTexts = new WeakMap<object, string>()
type Source = { root: string; rel: string }

export function recoverySource(tab: Tab): Source | undefined {
  if (!tab.dirty || tab.readOnly || tab.external) return
  if (tab.kind === 'untitled') return tab.recoveredFrom
  if (tab.kind === 'file' && tab.root && tab.rel) return { root: tab.root, rel: tab.rel }
}

/** Labels are display data only. Never use a stored path as an open or write grant. */
export function readRecovery(root: string): Copy[] {
  if (!root) return []
  try {
    const raw = localStorage.getItem(PREFIX + root)
    if (!raw) return []
    const items: unknown = JSON.parse(raw)
    if (!Array.isArray(items)) return []
    const copies: Copy[] = []
    let remaining = budget.recoveryChars(true)
    for (const item of items) {
      if (copies.length >= budget.recoveryFiles(true)) break
      if (!item || typeof item.rel !== 'string' || !item.rel || typeof item.text !== 'string') continue
      if (item.text.length > budget.recoveryFileChars(true) || item.text.length > remaining) continue
      copies.push({ rel: item.rel, text: item.text })
      remaining -= item.text.length
    }
    return copies
  } catch { return [] }
}

/** Keep exactly one checkpoint. Never truncate source text or write an unmounted tab as empty. */
export function checkpoint(root: string, tabs: readonly Tab[], activeId: string | null,
  documentFor: (id: string) => Document | undefined): boolean {
  if (!root) return true
  const copies: Copy[] = []
  const texts = new WeakMap<object, string>()
  const candidates = tabs.filter(tab => recoverySource(tab)?.root === root)
  // Recovered buffers have no other backing file. Preserve them across profile changes.
  const priority = (tab: Tab) => (tab.recoveredFrom ? 2 : 0) + Number(tab.id === activeId)
  candidates.sort((a, b) => priority(b) - priority(a))
  let used = 0
  for (const tab of candidates) {
    const existing = !!tab.recoveredFrom
    if (copies.length >= budget.recoveryFiles(existing)) break
    const doc = documentFor(tab.id)
    if (doc === undefined) return false
    if (doc.length > budget.recoveryFileChars(existing) || used + doc.length > budget.recoveryChars(existing)) continue
    const text = typeof doc === 'string' ? doc : previousTexts.get(doc) ?? doc.toString()
    if (typeof doc !== 'string') texts.set(doc, text)
    copies.push({ rel: recoverySource(tab)!.rel, text })
    used += doc.length
  }
  try {
    if (copies.length) localStorage.setItem(PREFIX + root, JSON.stringify(copies))
    else localStorage.removeItem(PREFIX + root)
    previousTexts = texts
    return candidates.length === copies.length
  } catch { return false }
}

export function clearRecovery(): boolean {
  previousTexts = new WeakMap()
  try {
    for (let i = localStorage.length - 1; i >= 0; i--) {
      const key = localStorage.key(i)
      if (key?.startsWith(PREFIX)) localStorage.removeItem(key)
    }
    return true
  } catch { return false }
}

// A fixed deadline also covers continuous typing. The writer follows the current project grant.
let timer: ReturnType<typeof setTimeout> | undefined
let writer: (() => void) | undefined

export function setRecoveryWriter(next?: () => void) {
  if (timer !== undefined) clearTimeout(timer)
  timer = undefined
  previousTexts = new WeakMap()
  writer = next
}

export function noteEditorChange() {
  if (!writer || timer !== undefined) return
  timer = setTimeout(() => {
    timer = undefined
    writer?.()
  }, CHECKPOINT_MS)
}

export function flushRecovery() {
  if (timer !== undefined) clearTimeout(timer)
  timer = undefined
  writer?.()
}
