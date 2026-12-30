import type { Text } from '@codemirror/state'
export type Position = { line: number; character: number }
export type Range = { start: Position; end: Position }
export type Diagnostic = {
  range: Range
  message: string
  severity?: number
  source?: string
  code?: string | number
}
export type Problem = Diagnostic & { rel: string; fresh: boolean }
export type Edit = { range: Range; newText: string }

export function language(rel: string) {
  const names: Record<string, string> = {
    js: 'javascript',
    mjs: 'javascript',
    cjs: 'javascript',
    jsx: 'javascriptreact',
    ts: 'typescript',
    tsx: 'typescriptreact',
    mts: 'typescript',
    cts: 'typescript',
    go: 'go',
    rs: 'rust',
    py: 'python',
  }
  const languageId = names[rel.split('.').pop() ?? '']
  if (!languageId) return null
  const server =
    ({ rust: 'rust-analyzer', go: 'gopls', python: 'pyright-langserver' } as Record<string, string>)[languageId] ??
    'typescript-language-server'
  return { languageId, server }
}
export function uri(root: string, rel = '') {
  const path = root.replaceAll('\\', '/').replace(/\/$/, '') + (rel ? '/' + rel : '')
  return (
    'file://' +
    (path.startsWith('/') ? '' : '/') +
    path
      .split('/')
      .map((part) => (/^[a-zA-Z]:$/.test(part) ? part : encodeURIComponent(part)))
      .join('/')
  )
}
export function relative(root: string, url: string) {
  if (!url.startsWith('file:///')) return null
  try {
    const base = decodeURIComponent(uri(root.replace(/^[a-z]:/, (d) => d.toUpperCase()))).replace(/\/$/, '') + '/'
    const path = decodeURIComponent(url).replace(
      /^file:\/\/\/([A-Za-z]):/,
      (_, drive: string) => 'file:///' + drive.toUpperCase() + ':',
    )
    if (!path.startsWith(base)) return null
    const rel = path.slice(base.length)
    return /[\\:\0]/.test(rel) || rel.split('/').some((p) => !p || p === '.' || p === '..') ? null : rel
  } catch {
    return null
  }
}
export function offset(doc: Text, p: Position) {
  if (
    !Number.isInteger(p.line) ||
    p.line < 0 ||
    p.line >= doc.lines ||
    !Number.isInteger(p.character) ||
    p.character < 0
  )
    return -1
  const line = doc.line(p.line + 1)
  return p.character <= line.length ? line.from + p.character : -1
}
export function position(doc: Text, at: number) {
  const line = doc.lineAt(at)
  return { line: line.number - 1, character: at - line.from }
}
export function edited(doc: Text, edits: Edit[]) {
  let text = doc.toString()
  let limit = text.length
  const changes = edits.map((e) => ({
    from: offset(doc, e.range.start),
    to: offset(doc, e.range.end),
    insert: e.newText,
  }))
  for (const { from, to, insert } of changes.sort((a, b) => b.from - a.from)) {
    if (from < 0 || to < from || to > limit || typeof insert !== 'string') return null
    text = text.slice(0, from) + insert.replaceAll('\r\n', '\n') + text.slice(to)
    limit = from
  }
  return text
}

export function locations(root: string, result: any) {
  return [result].flat().slice(0, 300).flatMap((row) => {
    const item = row?.location ?? row?.from ?? row?.to ?? row
    const url = item?.uri ?? item?.targetUri
    const rel = typeof url === 'string' && relative(root, url)
    const p = (item?.selectionRange ?? item?.targetSelectionRange ?? item?.range)?.start
    if (!rel || !Number.isSafeInteger(p?.line) || !Number.isSafeInteger(p?.character) ||
        p.line < 0 || p.character < 0) return []
    const name = row.name ?? item.name
    const link = row.from || row.to ? { call: item as object } : {}
    return [{ rel, line: p.line + 1, col: p.character + 1, label: typeof name === 'string' ? name : '', ...link }]
  })
}
