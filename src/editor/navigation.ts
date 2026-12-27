import { EditorState, type Text } from '@codemirror/state'
import { api } from '../lib/ipc'
import { budget } from '../lib/memoryBudget'
import { importTargetAt, parseImports } from './importJump'
import { resolveSpecifier } from './importResolver'
import { loadLanguage, resolveLang } from './languages'
import { flattenOutline, outlineFor } from './outline'
import { findReferences, type CursorSymbol, type SymbolReference } from './references'
import type { NavigationRequest } from './semanticNavigation'

const script = /\.[cm]?[jt]sx?$/i
type Result = { hits: SymbolReference[]; truncated: boolean; text?: boolean }

function analyze(request: NavigationRequest, signal: AbortSignal): Promise<SymbolReference[]> {
  return new Promise((resolve, reject) => {
    const worker = new Worker(new URL('./navigation.worker.ts', import.meta.url), { type: 'module' })
    const finish = (hits?: SymbolReference[]) => {
      clearTimeout(timer)
      signal.removeEventListener('abort', cancel)
      worker.terminate()
      if (hits) resolve(hits)
      else reject(new Error('Navigation worker unavailable'))
    }
    const cancel = () => finish([])
    const timer = setTimeout(() => finish(), 10000)
    signal.addEventListener('abort', cancel, { once: true })
    worker.onmessage = event => finish(event.data)
    worker.onerror = () => finish()
    try { worker.postMessage(request) } catch { finish() }
  })
}

export async function navigateSymbol(
  root: string, rel: string, state: EditorState, symbol: CursorSymbol, definition: boolean,
  buffers: Map<string, Text>, signal: AbortSignal,
): Promise<Result> {
  const { name, from } = symbol
  const empty = { hits: [], truncated: false }
  const fallback = async (): Promise<Result> => {
    if (signal.aborted) return empty
    if (!definition) {
      const live = new Map<string, Text>([[rel, state.doc]])
      for (const [path, doc] of buffers) if (path !== rel) live.set(path, doc)
      return { ...await findReferences(root, name, rel, live), text: true }
    }
    const target = script.test(rel) ? importTargetAt(state.doc, from) : null
    if (target && target.name === name) {
      const line = state.doc.lineAt(target.from)
      return { hits: [{ root, rel, line: line.number, column: target.from - line.from + 1,
        length: name.length, preview: line.text.slice(0, 200) }], truncated: false }
    }
    const lang = resolveLang(rel)?.key
    if (!lang) return empty
    const hits: SymbolReference[] = []
    let partial = false
    const collect = (path: string, source: EditorState) => {
      const outline = outlineFor(source, lang)
      partial ||= outline.truncated
      for (const { symbol } of flattenOutline(outline.symbols)) {
        if (symbol.name !== name) continue
        const { line, column } = symbol
        hits.push({ root, rel: path, line, column, length: name.length,
          preview: source.doc.line(line).text.slice(0, 200).trim() })
      }
      return outline.supported
    }
    if (!collect(rel, state) || hits.length || script.test(rel)) {
      return { hits: hits.slice(0, 200), truncated: partial || hits.length > 200 }
    }
    const candidates = await findReferences(root, name, rel)
    partial ||= candidates.truncated
    const language = await loadLanguage(rel)
    if (!language) return empty
    let left = budget.navigationChars()
    let count = 0
    for (const path of new Set([...buffers.keys(), ...candidates.hits.map(hit => hit.rel)])) {
      if (signal.aborted) return empty
      if (path === rel || resolveLang(path)?.key !== lang) continue
      if (++count > budget.completionFiles() || left <= 0 || hits.length >= 200) { partial = true; break }
      const doc = await readSource(path, Math.min(left, budget.completionFileBytes()))
      if (doc == null) { partial = true; continue }
      left -= doc.length
      collect(path, EditorState.create({ doc, extensions: [language] }))
    }
    return { hits: hits.slice(0, 200), truncated: partial || hits.length > 200 }
  }
  async function readSource(path: string, limit: number) {
    const buffer = buffers.get(path)
    if (buffer) return buffer.length <= limit ? buffer.toString() : null
    try {
      if ((await api.statFile(root, path)).size > limit || signal.aborted) return null
      const payload = await api.readFile(root, path)
      return payload.binary || payload.content.length > limit ? null : payload.content
    } catch { return null }
  }
  if (!script.test(rel) || state.doc.length > budget.largeFileBytes()) return fallback()

  const files = new Map([[rel, state.doc.toString()]])
  const imports = new Map<string, string>()
  let remaining = budget.navigationChars() - state.doc.length
  let truncated = false
  const add = async (path: string) => {
    if (signal.aborted || files.has(path) || !script.test(path)) return
    const limit = Math.min(remaining, budget.completionFileBytes())
    if (files.size >= budget.navigationFiles() || limit <= 0) { truncated = true; return }
    const text = await readSource(path, limit)
    if (text == null) { truncated = true; return }
    files.set(path, text)
    remaining -= text.length
  }

  // Load the binding's module first, even when the local and exported names differ.
  const prefix = state.doc.sliceString(Math.max(0, from - 256), from)
  const owner = /([\w$]+)\s*\??\.\s*$/.exec(prefix)?.[1]
  const binding = owner ?? name
  let original = name
  for (const item of parseImports(state.doc)) {
    const target = [item.defaultName, item.namespace, ...item.names].find(entry => entry?.name === binding)
    if (!target) continue
    if (!owner && target.original && target.original !== '*') original = target.original
    const path = await resolveSpecifier({ root, rel }, item.spec).catch(() => null)
    if (path) {
      imports.set(rel + '\0' + item.spec, path)
      await add(path)
    }
    break
  }
  if (!definition && !signal.aborted) {
    const candidates = await findReferences(root, original, rel)
    truncated ||= candidates.truncated
    const paths = new Set([...buffers.keys(), ...candidates.hits.map(hit => hit.rel)])
    let probes = 0
    for (const path of paths) {
      if (signal.aborted) break
      if (!script.test(path) || files.has(path)) continue
      if (++probes > budget.navigationFiles() * 2) { truncated = true; break }
      await add(path)
    }
  }
  if (signal.aborted) return empty
  try {
    const hits = await analyze({ root, rel, position: from, definition, files, imports }, signal)
    if (hits.length) {
      hits.sort((a, b) => Number(b.rel === rel) - Number(a.rel === rel) ||
        a.rel.localeCompare(b.rel) || a.line - b.line || a.column - b.column)
      return { hits: hits.slice(0, 200), truncated: truncated || hits.length > 200 }
    }
  } catch { /* The outline and text search also work in webviews without workers. */ }
  return fallback()
}
