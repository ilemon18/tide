import { budget } from './memoryBudget'
import { api, type ProjectLayout, type SavedTab, type Session } from './ipc'
import { restorePanes, restoredTerminals, savePanes, saveTerminals, sessionPath } from './editorSessionProject'
import { useTerminal } from '../store/terminal'
import { flushUntitledDrafts, selectUntitledOwner } from './untitledDrafts'
import { IS_PRIMARY_WINDOW, useWorkspace } from '../store/workspace'
import { collectUntitledDrafts, recoveryDocument, useTabs, type Tab } from '../store/tabs'
import { useSettings } from '../store/settings'
import { useUi } from '../store/ui'
import { t } from '../i18n'
import { checkpoint, clearRecovery, flushRecovery, noteEditorChange, readRecovery, recoverySource, setRecoveryWriter } from './editorRecovery'
import {
  loadExternalTabs,
  saveExternalTabs,
  type ExternalTabEntry,
} from './externalTabs'

/**
 * Persist "last opened files": restore the editing session on restart (files + active tab +
 * cursor). Kept separate from the workspace saveSession (layout fields): this runs on every cursor
 * move, so it must be debounced and must not overwrite roots / recent.
 */

/** Debounce window: switch a few tabs, browse a few files, then write once */
const SAVE_DELAY = 1200
/** Max files remembered (truncated again on restore) */
const MAX_SAVE = 20
/** External tabs are window-scoped, but their own list is independent of the project root */
const MAX_EXTERNAL_TABS = 20

let installTimer: ReturnType<typeof setTimeout> | null = null
let lastWritten = ''
let installed = false
/** Do not write before startup restore finishes: an empty tab set would wipe the saved session */
let armed = false
let owner: { id: string; lifetime?: symbol } | undefined

function ownsEditor() {
  const current = useWorkspace.getState().roots[0]
  return armed && owner?.id === current?.id && owner?.lifetime === current?.lifetime
}

type EditorSessionPayload = {
  root: string | null
  tabs: SavedTab[]
  active: string | null
  external: ExternalTabEntry[]
  layout: ProjectLayout
}

function keepActive<T extends { id: string }>(tabs: T[], active: string | null, limit: number) {
  const kept = tabs.slice(0, limit)
  const selected = tabs.find(tab => tab.id === active)
  if (selected && !kept.includes(selected)) kept[limit - 1] = selected
  return kept
}

function collect(): EditorSessionPayload {
  const state = useTabs.getState()
  // The tab array tracks creation order. Read the strips to keep dragged tabs and merge mirrors once.
  const remaining = new Map(state.tabs.map(tab => [tab.id, tab]))
  const ordered: Tab[] = []
  for (const group of state.groups) {
    for (const id of group.order) {
      const tab = remaining.get(id)
      if (tab) ordered.push(tab)
      remaining.delete(id)
    }
  }
  for (const tab of remaining.values()) ordered.push(tab)
  const project = useWorkspace.getState().roots[0]
  const root = project?.id ?? null
  const docTabs = ordered.filter(tab =>
    (tab.kind === 'file' || tab.kind === 'image') && tab.root === root && !tab.external)
    .sort((a, b) => Number(b.pinned) - Number(a.pinned))
  const active = docTabs.find(tab => tab.id === state.activeId)
  const visible = new Set(state.groups.map(group => group.activeId))
  const kept = keepActive(docTabs, state.activeId, MAX_SAVE)
  for (const tab of docTabs) {
    if (!visible.has(tab.id) || kept.includes(tab)) continue
    for (let i = kept.length - 1; i >= 0; i--) {
      if (visible.has(kept[i].id)) continue
      kept[i] = tab
      break
    }
  }
  const tabs = kept.map((tab) => {
    const cursor = state.cursors[tab.id]
    return { rel: tab.rel, line: cursor?.line ?? 1, col: cursor?.col ?? 1,
      pinned: tab.pinned, wordWrap: tab.wordWrap }
  })
  const external = keepActive(ordered.filter(tab =>
    tab.external && (tab.kind === 'file' || tab.kind === 'image')), state.activeId, MAX_EXTERNAL_TABS)
    .map((tab) => {
      const cursor = state.cursors[tab.id]
      return {
        path: tab.root,
        line: cursor?.line ?? 1,
        col: cursor?.col ?? 1,
        active: tab.id === state.activeId,
      }
    })
  const terminal = useTerminal.getState()
  const files = new Set(tabs.map(tab => tab.rel))
  const layout: ProjectLayout = {
    panes: savePanes(root ?? '', ordered.filter(tab => files.has(tab.rel) || tab.kind === 'chat' || tab.kind === 'untitled'), state.groups),
    orientation: state.splitOrientation, focus: state.activeGroupId, ratio: state.splitRatio,
    expanded: Object.keys(project?.expanded ?? {}).filter(Boolean).slice(0, budget.treeSavedExpanded()),
    terminalVisible: terminal.visible,
    terminals: root ? saveTerminals(root, terminal.tabs, terminal.activeId) : [],
  }
  return { root, tabs, active: active?.rel ?? null, external, layout }
}

let saving: Promise<boolean> | undefined
let failed = false

/** Every window flushes its own project. The global list of external files remains primary-only. */
export function flushEditorSession() {
  if (!ownsEditor()) return
  flushRecovery()
  const scratch = collectUntitledDrafts()
  if (scratch.length) flushUntitledDrafts(scratch)
  return writeSession()
}

function writeSession() {
  if (installTimer) clearTimeout(installTimer)
  installTimer = null
  if (!ownsEditor()) return
  const payload = collect()
  const key = JSON.stringify(payload)
  if (key === lastWritten) return saving
  lastWritten = key
  if (IS_PRIMARY_WINDOW) saveExternalTabs(payload.external)
  const { root, tabs, active, layout } = payload
  if (!root) return
  // The last checkpoint must finish after any older write for this window.
  const save = () => api.saveOpenTabs(root, tabs, active, layout)
  const result = (saving ? saving.then(save) : save()).then(() => {
    failed = false
    return true
  }).catch(() => {
    if (lastWritten === key) lastWritten = ''
    if (!failed) useUi.getState().toast(t('editor.session.saveFailed'), 'warning')
    failed = true
    return false
  })
  saving = result
  void result.then(() => { if (saving === result) saving = undefined })
  return result
}

function schedule() {
  // A timer owns the next checkpoint. Cursor movement does no tab traversal or serialization.
  if (!ownsEditor() || installTimer !== null) return
  installTimer = setTimeout(writeSession, SAVE_DELAY)
}

let recoveryRoot: string | null = null
let restoring = false
let warned = false

function persistCopies() {
  if (!recoveryRoot || restoring) return
  const state = useTabs.getState()
  const complete = checkpoint(recoveryRoot, state.tabs, state.activeId, recoveryDocument)
  if (!complete && !warned) useUi.getState().toast(t('editor.recovery.incomplete'), 'error')
  warned = !complete
}

/** One owner per project. Restoring a copy never reads or writes the original path. */
function syncRecovery() {
  if (!ownsEditor()) return
  const enabled = useSettings.getState().editorRecovery
  const root = enabled ? useWorkspace.getState().roots[0]?.id ?? null : null
  if (root === recoveryRoot) return
  setRecoveryWriter()
  recoveryRoot = root
  warned = false
  if (!root) return
  const previous = useTabs.getState().activeId
  restoring = true
  try {
    for (const { rel, text } of readRecovery(root)) {
      useTabs.getState().openUntitled({ text, recoveredFrom: { root, rel } })
    }
    if (previous && previous !== useTabs.getState().activeId) useTabs.getState().activate(previous)
  } finally {
    restoring = false
    setRecoveryWriter(persistCopies)
  }
  if (useTabs.getState().tabs.some(tab => !tab.recoveredFrom && recoverySource(tab)?.root === root)) noteEditorChange()
}

/** Install once. A pending checkpoint is always stopped before project teardown. */
export function installEditorSession() {
  if (installed) return
  installed = true
  selectUntitledOwner(null, IS_PRIMARY_WINDOW)
  useTerminal.subscribe((state, previous) => {
    if (state.tabs !== previous.tabs || state.activeId !== previous.activeId || state.visible !== previous.visible) schedule()
  })
  useTabs.subscribe((state, previous) => {
    if (!ownsEditor()) return
    const changed = state.tabs !== previous.tabs
    if (changed || state.groups !== previous.groups || state.activeId !== previous.activeId ||
      state.cursors !== previous.cursors || state.activeGroupId !== previous.activeGroupId ||
      state.splitRatio !== previous.splitRatio) schedule()
    if (!changed || !recoveryRoot || restoring) return
    // Invalidate stale copies on save, discard, undo to clean, close and rename.
    const remaining = new Map<string, string>()
    for (const tab of state.tabs) {
      const source = recoverySource(tab)
      if (source && source.root === recoveryRoot) remaining.set(tab.id, source.rel)
    }
    if (previous.tabs.some(tab => {
      const source = recoverySource(tab)
      return source && source.root === recoveryRoot && remaining.get(tab.id) !== source.rel
    })) flushRecovery()
  })
  useWorkspace.subscribe((state, previous) => {
    if (state.roots[0]?.expanded !== previous.roots[0]?.expanded) schedule()
  })
  useSettings.subscribe((state, previous) => {
    if (state.editorRecovery === previous.editorRecovery) return
    syncRecovery()
    if (!state.editorRecovery && !clearRecovery()) useUi.getState().toast(t('editor.recovery.clearFailed'), 'error')
  })
}

/** Start writing only after the matching snapshot and transcript reads have settled. */
export function armEditorSession() {
  const root = useWorkspace.getState().roots[0]
  owner = root && { id: root.id, lifetime: root.lifetime }
  armed = true
  syncRecovery()
}

export function suspendEditorSession(keepFiles: boolean) {
  armed = false
  owner = undefined
  if (installTimer) clearTimeout(installTimer)
  installTimer = null
  lastWritten = ''
  setRecoveryWriter()
  if (!keepFiles) {
    const dirty = useTabs.getState().tabs.filter(tab => tab.dirty)
    if (recoveryRoot && dirty.some(tab => recoverySource(tab)?.root === recoveryRoot)) {
      checkpoint(recoveryRoot, [], null, recoveryDocument)
    }
    if (dirty.some(tab => tab.kind === 'untitled' && !tab.recoveredFrom)) flushUntitledDrafts([])
  }
  if (IS_PRIMARY_WINDOW) saveExternalTabs([])
  recoveryRoot = null
  selectUntitledOwner(null, false)
}

/** Only skip a discard prompt when every modified buffer has a complete restorable copy. */
export function protectEditors(root: string, dirty: Tab[]) {
  if (!ownsEditor() || !dirty.length) return false
  const named = dirty.filter(tab => tab.kind !== 'untitled' || tab.recoveredFrom)
  if (named.length && (recoveryRoot !== root || !useSettings.getState().editorRecovery ||
    !named.every(tab => recoverySource(tab)?.root === root))) return false
  if (dirty.some(tab => recoveryDocument(tab.id) === undefined)) return false
  if (!flushUntitledDrafts(collectUntitledDrafts())) return false
  return !named.length || checkpoint(root, dirty, useTabs.getState().activeId, recoveryDocument)
}

export async function restoreEditorSession(session: Session) {
  const root = session.openRoot
  const current = useWorkspace.getState().roots[0]
  if (!root || !current || current.id !== root) return
  const saved = session.projectLayout?.expanded ?? session.expanded?.[root]
  const expanded = Array.isArray(saved) ? saved.filter(sessionPath).slice(0, budget.treeSavedExpanded()) : []
  const treeReady = expanded.length
    ? useWorkspace.getState().expandChain(root, expanded, { silent: true })
    : undefined
  if (!session.tabs?.length) return treeReady
  const tabs = session.tabs.filter(tab => sessionPath(tab.rel))
  const panes = session.projectLayout?.panes
  if (Array.isArray(panes)) {
    // Keep both visible files even under the lightweight restore limit. The pane metadata
    // restores the original visual order after loading.
    const active = new Set(panes.slice(0, 2).map(pane => pane?.active))
    tabs.sort((a, b) => Number(active.has('file:' + b.rel)) - Number(active.has('file:' + a.rel)))
  }
  await useTabs.getState().restoreOpenTabs(root, tabs, session.activeTab ?? null, treeReady)
}

export function applyProjectLayout(root: string, layout: ProjectLayout, focusOwned: boolean) {
  const state = useTabs.getState()
  if (focusOwned && state.groups.length === 1) {
    const restored = restorePanes(root, layout, state.tabs, state.groups)
    if (restored) {
      useTabs.setState(restored)
      if (restored.splitOrientation && Number.isFinite(layout.ratio)) state.setSplitRatio(layout.ratio)
    }
  }
  if (!useTerminal.getState().tabs.length && useSettings.getState().terminalEnabled) {
    const terminals = restoredTerminals(root, layout)
    if (terminals) useTerminal.setState({ ...terminals, visible: layout.terminalVisible === true })
  }
}

/**
 * Restore external tabs after the project session. Missing / moved files are skipped silently:
 * they were outside the project, so there is no tree row that could explain the failure.
 */
export async function restoreExternalTabs() {
  if (!IS_PRIMARY_WINDOW) return
  const entries = loadExternalTabs()
  if (entries.length === 0) return
  const previousActive = useTabs.getState().activeId
  let activeId: string | null = null
  const width = budget.restoreConcurrency()
  for (let i = 0; i < entries.length; i += width) {
    const batch = entries.slice(i, i + width)
    let previous: Promise<void> | undefined
    const opens = batch.map(entry => {
      const open = useTabs.getState().openExternalFile(entry.path, { quiet: true, restoreAfter: previous })
      previous = open
      return open
    })
    await Promise.all(opens)
    for (const entry of batch) {
      const tab = useTabs.getState().tabs.find((item) => item.external && item.root === entry.path)
      if (!tab) continue
      useTabs.setState((state) => ({
        cursors: { ...state.cursors, [tab.id]: { line: entry.line, col: entry.col } },
      }))
      if (entry.active) activeId = tab.id
    }
  }
  // Opening each tab activates it, so restore the saved active tab only after the whole list.
  // If no external tab was active, put the startup focus back where it was (project/untitled).
  const restoreId = activeId ?? previousActive
  if (restoreId && useTabs.getState().tabs.some((tab) => tab.id === restoreId)) {
    useTabs.getState().activate(restoreId)
  }
}
