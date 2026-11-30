export type GitLineSelection = { oldLine: number | null; newLine: number | null }
export type SelectionGesture = { ctrlKey: boolean; metaKey: boolean; shiftKey: boolean }

/** The same Ctrl/Command/Shift rules apply on every platform and in both diff layouts. */
export function selectDiffRows(current: ReadonlySet<number>, anchor: number | null, index: number,
  gesture: SelectionGesture, selectable: (index: number) => boolean): { selected: Set<number>; anchor: number } {
  if (gesture.shiftKey && anchor !== null) {
    const selected = gesture.ctrlKey || gesture.metaKey ? new Set(current) : new Set<number>()
    for (let row = Math.min(anchor, index); row <= Math.max(anchor, index); row++) if (selectable(row)) selected.add(row)
    return { selected, anchor }
  }
  const selected = gesture.ctrlKey || gesture.metaKey ? new Set(current) : new Set<number>()
  if (selectable(index)) { if (selected.has(index)) selected.delete(index); else selected.add(index) }
  return { selected, anchor: index }
}

export type PatchRow = GitLineSelection & { oldText: string | null; newText: string | null; changed: boolean; header?: string }
/** Bounded rows; paired replacements make a selected after-line replace the matching before-line. */
export function patchRows(patch: string, limit: number): PatchRow[] {
  const rows: PatchRow[] = []
  let oldLine = 0, newLine = 0, started = false
  let removed: { line: number; text: string }[] = [], added: { line: number; text: string }[] = []
  const flush = () => {
    for (let i = 0; i < Math.max(removed.length, added.length) && rows.length < limit; i++) rows.push({
      oldLine: removed[i]?.line ?? null, newLine: added[i]?.line ?? null,
      oldText: removed[i]?.text ?? null, newText: added[i]?.text ?? null, changed: true })
    removed = []; added = []
  }
  for (const raw of patchLines(patch)) {
    if (rows.length >= limit) break
    const hunk = /^@@ -(\d+)(?:,\d+)? \+(\d+)(?:,\d+)? @@/.exec(raw)
    if (hunk) { flush(); oldLine = Number(hunk[1]); newLine = Number(hunk[2]); started = true
      rows.push({ oldLine: null, newLine: null, oldText: null, newText: null, changed: false, header: raw }); continue }
    if (!started) continue
    if (raw.startsWith('-')) removed.push({ line: oldLine++, text: raw.slice(1) })
    else if (raw.startsWith('+')) added.push({ line: newLine++, text: raw.slice(1) })
    else if (raw.startsWith(' ')) { flush(); rows.push({ oldLine: oldLine++, newLine: newLine++, oldText: raw.slice(1), newText: raw.slice(1), changed: false }) }
    if (Math.max(removed.length, added.length) >= limit) { flush(); break }
  }
  flush(); return rows.slice(0, limit)
}

function* patchLines(patch: string) {
  let start = 0;
  while (start < patch.length) { const end = patch.indexOf('\n', start); yield patch.slice(start, end < 0 ? patch.length : end); if (end < 0) return; start = end + 1; }
}
