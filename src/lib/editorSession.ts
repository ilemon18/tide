import { budget } from './memoryBudget'
import { api, type SavedTab, type Session } from './ipc'
import { IS_PRIMARY_WINDOW, useWorkspace } from '../store/workspace'
import { recoveryDocument, useTabs, type Tab } from '../store/tabs'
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

type EditorSessionPayload = {
  root: string | null
  tabs: SavedTab[]
  active: string | null
  external: ExternalTabEntry[]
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
  const docTabs = ordered.filter(tab =>
    (tab.kind === 'file' || tab.kind === 'image') && tab.root && !tab.external)
    .sort((a, b) => Number(b.pinned) - Number(a.pinned))
  const active = docTabs.find(tab => tab.id === state.activeId)
  const root = active?.root ?? docTabs[0]?.root ?? null
  const tabs = keepActive(docTabs.filter(tab => tab.root === root), state.activeId, MAX_SAVE)
    .map((tab) => {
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
  return { root, tabs, active: active?.rel ?? null, external }
}

/** Write now (window hidden / unmounting): cursor positions go along */
export function flushEditorSession() {
  if (!IS_PRIMARY_WINDOW || !armed) return
  flushRecovery()
  writeSession()
}

function writeSession() {
  if (installTimer) {
    clearTimeout(installTimer)
    installTimer = null
  }
  const payload = collect()
  const key = JSON.stringify(payload)
  if (key === lastWritten) return
  lastWritten = key
  saveExternalTabs(payload.external)
  void api.saveOpenTabs(payload.root, payload.tabs, payload.active).catch(() => {
    if (lastWritten === key) lastWritten = ''
  })
}

function schedule() {
  // A timer owns the next checkpoint. Cursor movement does no tab traversal or serialization.
  if (!armed || installTimer !== null) return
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
  if (!armed || !IS_PRIMARY_WINDOW) return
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

/** Subscribe to tab changes (only the primary window saves) */
export function installEditorSession() {
  if (installed || !IS_PRIMARY_WINDOW) return
  installed = true
  useTabs.subscribe((state, previous) => {
    if (!armed) return
    const changed = state.tabs !== previous.tabs
    if (changed || state.groups !== previous.groups || state.activeId !== previous.activeId ||
      state.cursors !== previous.cursors) schedule()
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
    if (state.roots[0]?.id !== previous.roots[0]?.id) syncRecovery()
  })
  useSettings.subscribe((state, previous) => {
    if (state.editorRecovery === previous.editorRecovery) return
    syncRecovery()
    if (!state.editorRecovery && !clearRecovery()) useUi.getState().toast(t('editor.recovery.clearFailed'), 'error')
  })
}

/** Startup (including restore) is done: write from now on */
export function armEditorSession() {
  if (!IS_PRIMARY_WINDOW) return
  armed = true
  syncRecovery()
}

/** Restore on startup: only when the current project equals the recorded one, to avoid mismatches */
export async function restoreEditorSession(session: Session) {
  if (!IS_PRIMARY_WINDOW) return
  const root = session.openRoot
  if (!root) return
  const current = useWorkspace.getState().roots[0]
  if (!current || current.id !== root) return

  // Reopen the folders first, in one commit: otherwise the explorer first draws the root level, then the
  // restored file's chain pops open a moment later
  const expanded = session.expanded?.[root] ?? []
  if (expanded.length > 0) {
    await useWorkspace.getState().expandChain(root, expanded, { silent: true })
  }

  if (!session.tabs || session.tabs.length === 0) return
  await useTabs.getState().restoreOpenTabs(root, session.tabs, session.activeTab ?? null)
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
