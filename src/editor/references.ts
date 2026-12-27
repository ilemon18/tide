import type { Text } from '@codemirror/state'
import { api, type SearchMatch } from '../lib/ipc'
import { budget } from '../lib/memoryBudget'

/** A symbol the editor menu can search for. Offsets are absolute document positions. */
export type CursorSymbol = { name: string; from: number; to: number }

export type SymbolReference = {
  root: string
  rel: string
  line: number
  /** 1-based character column, matching the search IPC and `openAt` */
  column: number
  length: number
  preview: string
}

const IDENTIFIER = /^[$_\p{ID_Start}][$\p{ID_Continue}]*$/u

/** Menu searches stay bounded even when a generated file repeats the same name thousands of times. */
const MENU_LIMIT = 200

/** Prefer a deliberate selection; otherwise the identifier under the caret/right-click position. */
export function symbolForMenu(doc: Text, from: number, to: number, at: number | null): CursorSymbol | null {
  if (from !== to && to - from <= 512) {
    const text = doc.sliceString(from, to)
    if (IDENTIFIER.test(text)) return { name: text, from, to }
  }
  if (at === null) return null
  const line = doc.lineAt(at)
  if (line.length > 16_384) return null
  const offset = at - line.from
  for (const match of line.text.matchAll(/[$_\p{ID_Start}][$\p{ID_Continue}]*/gu)) {
    const index = match.index!
    if (offset < index || offset > index + match[0].length) continue
    const start = line.from + index
    return { name: match[0], from: start, to: start + match[0].length }
  }
  return null
}

function toReference(root: string, rel: string, match: SearchMatch): SymbolReference {
  return {
    root,
    rel,
    line: match.line,
    column: match.column,
    length: match.length,
    preview: match.preview.trim(),
  }
}

// Supply candidate files for semantic lookup or labeled text matches for other languages.
export async function findReferences(
  root: string,
  name: string,
  currentRel: string,
  buffers?: Map<string, Text>,
): Promise<{ hits: SymbolReference[]; truncated: boolean }> {
  const response = await api.searchFiles(root, name, {
    caseSensitive: true,
    regex: false,
    wholeWord: !name.includes('$'),
    include: null,
    exclude: null,
    maxResults: budget.searchResults(),
  })
  const hits = response.files
    .filter(file => !buffers?.has(file.file))
    .flatMap(file => file.matches.map(match => toReference(root, file.file, match)))
  let truncated = response.truncated
  if (buffers) {
    let left = budget.navigationChars()
    let count = 0
    for (const [rel, doc] of buffers) {
      if (count >= MENU_LIMIT) { truncated = true; break }
      if (doc.length > left) { truncated = true; continue }
      left -= doc.length
      const text = doc.toString()
      for (const token of text.matchAll(/[$_\p{ID_Start}][$\p{ID_Continue}]*/gu)) {
        if (token[0] !== name) continue
        if (++count > MENU_LIMIT) { truncated = true; break }
        const at = token.index!
        const line = doc.lineAt(at)
        hits.push({ root, rel, line: line.number, column: at - line.from + 1, length: name.length,
          preview: doc.sliceString(Math.max(line.from, at - 80), Math.min(line.to, at + 120)).trim() })
      }
    }
  }
  hits.sort((a, b) => Number(b.rel === currentRel) - Number(a.rel === currentRel) ||
    a.rel.localeCompare(b.rel) || a.line - b.line || a.column - b.column)
  return { hits: hits.slice(0, MENU_LIMIT), truncated: truncated || hits.length > MENU_LIMIT }
}
