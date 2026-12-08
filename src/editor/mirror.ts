import { Annotation, type ChangeSet, type Text, type Transaction, type EditorState } from '@codemirror/state'
import { EditorView, type ViewUpdate } from '@codemirror/view'
import { cacheEditorState, createFileState, getEditorState } from './stateCache'
import { mirrorKey } from './stateKeys'
import { getGroupOfView } from './viewRef'
import { useSettings } from '../store/settings'
import { conflictField } from './conflicts'
import { captureScrollSpot, withPreservedScroll } from './scrollMemory'
import { mapSelectionByLine } from './docText'
import type { Tab } from '../store/tabs'

/**
 * Sync layer for "the same file open in both panes" after a split. An EditorState can only be attached to one
 * EditorView, so the secondary pane gets a **mirror state**: same content, independent history. Either side
 * dispatching an edit forwards the same ChangeSet to the other; the cursor is not forwarded.
 */

/** Forwarded changes carry this mark to avoid an "A dispatches -> B dispatches back to A" echo */
const mirroring = Annotation.define<boolean>()

/** tabId -> groupId -> views currently showing this tab */
const links = new Map<string, Map<string, EditorView>>()

/** A panel starts showing this tab (called after switching in / creating the state) */
export function linkMirror(tabId: string, groupId: string, view: EditorView) {
  let byGroup = links.get(tabId)
  if (!byGroup) {
    byGroup = new Map()
    links.set(tabId, byGroup)
  }
  byGroup.set(groupId, view)
}

/** The view a panel currently shows for this tab, or null while it is switching. */
export function getLinkedView(tabId: string, groupId: string): EditorView | null {
  return links.get(tabId)?.get(groupId) ?? null
}

/** A panel no longer shows this tab (switched away / unmounted) */
export function unlinkMirror(tabId: string, groupId: string) {
  const byGroup = links.get(tabId)
  if (!byGroup) return
  byGroup.delete(groupId)
  if (byGroup.size === 0) links.delete(tabId)
}

/** Drop every registration for a view when it is destroyed (no need to know which tab it showed) */
export function unlinkView(view: EditorView) {
  for (const [tabId, byGroup] of links) {
    for (const [groupId, linked] of byGroup) {
      if (linked === view) byGroup.delete(groupId)
    }
    if (byGroup.size === 0) links.delete(tabId)
  }
}

function sameDoc(a: EditorState, b: EditorState): boolean {
  return a.doc.eq(b.doc)
}

/**
 * A change that deletes the entire starting document (formatting / whitespace tidying / any whole-document
 * replacement). A scroll snapshot mapped through it collapses to the replacement start, so the receiver must
 * anchor on its own visible line instead of trusting the snapshot.
 */
function isWholeDocReplace(changes: ChangeSet, startDoc: Text): boolean {
  let whole = false
  changes.iterChanges((fromA, toA) => {
    if (fromA === 0 && toA === startDoc.length) whole = true
  })
  return whole
}

/** Sync an edit to the other pane. Without a sibling view, at least advance the main state so save / undo see the latest content. */
export function forwardDocChange(tabId: string, update: ViewUpdate) {
  if (!update.docChanged) return
  if (update.transactions.some((tr: Transaction) => tr.annotation(mirroring))) return

  const from = getGroupOfView(update.view)
  const byGroup = links.get(tabId)
  let mirrored = false

  if (byGroup) {
    for (const [groupId, view] of byGroup) {
      if (groupId === from || view === update.view) continue
      mirrored = true
      const annotations = mirroring.of(true)
      const same = sameDoc(view.state, update.startState)
      if (same && !isWholeDocReplace(update.changes, update.startState.doc)) {
        // Regular incremental mirror: keep the receiver's own visible line, within-line offset and scrollLeft.
        withPreservedScroll(view, () => view.dispatch({ changes: update.changes, annotations }))
      } else {
        // The buffers drifted, or the sender replaced the whole document: a snapshot would map into the deleted
        // range and jump to the top, so anchor the receiver on its own top line, then restore its horizontal offset.
        const spot = captureScrollSpot(view)
        const doc = update.state.doc
        const changes: ChangeSet | { from: number; to: number; insert: Text } = same
          ? update.changes
          : { from: 0, to: view.state.doc.length, insert: doc }
        // Keep this pane's own caret on its line as well: a bare whole replacement maps it to the top, and the
        // next keystroke would then jump away from the preserved viewport.
        const selection = mapSelectionByLine(view.state, doc.toString())
        const targetLine = Math.min(Math.max(1, spot.line ?? 1), doc.lines)
        view.dispatch({
          changes,
          selection,
          annotations,
          effects: EditorView.scrollIntoView(doc.line(targetLine).from, { y: 'start' }),
        })
        const left = spot.left
        requestAnimationFrame(() => {
          if (view.dom.isConnected && view.state.doc === doc) view.scrollDOM.scrollLeft = left
        })
      }
    }
  }

  if (mirrored) return

  // The edit came from the mirror while the main pane shows another file: the main state must advance on its own
  const canonical = getEditorState(tabId)
  if (!canonical) return
  if (!sameDoc(canonical, update.startState)) return
  cacheEditorState(
    tabId,
    canonical.update({ changes: update.changes, annotations: mirroring.of(true) }).state,
  )
}

type MirrorOpts = {
  tab: Tab
  canonical: EditorState
}

/** Build a mirror state from the main state's content. Disk content is not usable: the main state may hold unsaved edits. */
export async function createMirrorState({ tab, canonical }: MirrorOpts): Promise<EditorState> {
  const settings = useSettings.getState()
  return createFileState({
    id: mirrorKey(tab.id),
    tabId: tab.id,
    root: tab.root,
    rel: tab.external ? tab.name : tab.rel,
    content: canonical.doc.toString(),
    tier: tab.tier,
    readOnly: tab.readOnly,
    // If the main state carries conflict decorations the mirror needs them too, or the panes' buttons disagree
    conflicted: canonical.field(conflictField, false) !== undefined,
    importLinks: !tab.external,
    tabSize: tab.indentSize ?? settings.tabSize,
    useTabs: tab.useTabs,
    wordWrap: tab.wordWrap ?? settings.wordWrap,
    inlineBlame: settings.inlineBlame,
  })
}