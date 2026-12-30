import { Text } from '@codemirror/state'
import { getEditorState, isGitEditLocked } from '../editor/stateCache'
import { api } from '../lib/ipc'
import { fileTabId, replaceDocText, useTabs } from '../store/tabs'
import { edited, offset, relative, type Edit } from './protocol'

export type Preview = { id: string; rel: string; before: string; next: string; originals: string[]; edits: Edit[] }
export async function preview(
  root: string,
  workspace: {
    changes?: Record<string, Edit[]>
    documentChanges?: { textDocument?: { uri: string }; edits: Edit[] }[]
  },
) {
  const files: [string, Edit[]][] = workspace.documentChanges
    ? workspace.documentChanges.map((change) => [change.textDocument?.uri ?? '', change.edits])
    : Object.entries(workspace.changes ?? {})
  if (!files.length || files.length > 30) return null
  const result: Preview[] = []
  let size = 0
  for (const [url, edits] of files) {
    const rel = relative(root, url)
    if (!rel || result.some((item) => item.rel === rel) || !Array.isArray(edits) || edits.length > 500) return null
    const id = fileTabId(root, rel)
    let doc = getEditorState(id)?.doc
    if (!doc) {
      if ((await api.statFile(root, rel)).size > 500000) return null
      const file = await api.readFile(root, rel)
      if (file.binary) return null
      doc = Text.of(file.content.split(/\r?\n/))
    }
    size += doc.length
    if (size > 2000000) return null
    const next = edited(doc, edits)
    if (next === null) return null
    const source = doc
    const originals = edits.map(({ range }) => source.sliceString(offset(source, range.start), offset(source, range.end)))
    result.push({ id, rel, originals, before: doc.toString(), next, edits })
  }
  return result
}
export async function apply(root: string, files: Preview[], allowed: () => boolean) {
  for (const file of files) {
    if (!allowed()) return false
    await useTabs.getState().openFile(root, file.rel, { temporary: false })
    if (useTabs.getState().activeId !== file.id) return false
  }
  if (
    !allowed() ||
    isGitEditLocked(root) ||
    files.some((f) => {
      const tab = useTabs.getState().tabs.find((t) => t.id === f.id)
      return (
        !tab ||
        tab.readOnly ||
        tab.diskChanged ||
        tab.external ||
        tab.tier !== 'full' ||
        getEditorState(f.id)?.doc.toString() !== f.before
      )
    })
  )
    return false
  for (const file of files) {
    replaceDocText(file.id, file.next)
    useTabs.getState().markDirty(file.id)
  }
  return true
}
