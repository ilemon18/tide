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

const IDENTIFIER = /^[A-Za-z_$][\w$]*$/

/** Menu searches stay bounded even when a generated file repeats the same name thousands of times. */
const MENU_LIMIT = 200

/** Prefer a deliberate selection; otherwise the identifier under the caret/right-click position. */
export function symbolForMenu(doc: Text, from: number, to: number, at: number | null): CursorSymbol | null {
  if (from !== to) {
    const text = doc.sliceString(from, to)
    if (IDENTIFIER.test(text)) return { name: text, from, to }
  }
  if (at === null) return null
  const line = doc.lineAt(at)
  const offset = at - line.from
  const chain = /[A-Za-z_$][\w$]*(?:\s*\.\s*[A-Za-z_$][\w$]*)*/g
  let match: RegExpExecArray | null
  while ((match = chain.exec(line.text))) {
    const end = match.index + match[0].length
    if (offset < match.index || offset > end) continue
    const identifier = /^[A-Za-z_$][\w$]*/.exec(match[0])
    if (!identifier) return null
    const from = line.from + match.index
    return { name: identifier[0], from, to: from + identifier[0].length }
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

/**
 * Whole-word project search stands in for a language server: it finds real usages without loading or
 * indexing toolchains, and the existing search budget keeps reads bounded. References in the file the
 * reader is already looking at come first, so the nearest hits are at the top of the menu.
 */
export async function findReferences(
  root: string,
  name: string,
  currentRel: string,
): Promise<{ hits: SymbolReference[]; truncated: boolean }> {
  const response = await api.searchFiles(root, name, {
    caseSensitive: true,
    regex: false,
    wholeWord: true,
    scope: null,
    include: null,
    exclude: null,
    maxResults: budget.searchResults(),
  })
  const hits = response.files
    .flatMap(file => file.matches.map(match => toReference(root, file.file, match)))
    .sort((a, b) => {
      const aCurrent = a.rel === currentRel ? 0 : 1
      const bCurrent = b.rel === currentRel ? 0 : 1
      return aCurrent - bCurrent || a.line - b.line || a.column - b.column
    })
  return { hits: hits.slice(0, MENU_LIMIT), truncated: response.truncated || hits.length > MENU_LIMIT }
}
