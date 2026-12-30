import { showViewer } from '../dev/viewerState'
import { invalidateMarkdownImages } from '../editor/markdownDocs'
import { resolveFileOpenDestination } from '../lib/fileOpen'
import type { EditorState } from '@codemirror/state'
import { EditorView } from '@codemirror/view'
import { save as saveDialog } from '@tauri-apps/plugin-dialog'
import { create } from 'zustand'
import { api, errorCode, errorText, type ExternalFileInfo, type FilePayload, type GitStatus, type SavedTab } from '../lib/ipc'
import { basename, dirname, isUnder } from '../lib/paths'
import {
  cacheEditorState,
  clearEditorStates,
  createFileState,
  dropEditorState,
  enforceEditorBudget,
  getEditorState,
  markCleanDoc,
  reconfigureTheme,
  rekeyEditorState,
  setEditorRel,
  setWordWrap,
} from '../editor/stateCache'
import { getEditorView } from '../editor/viewRef'
import { createMirrorState, forwardDocChange, getLinkedView } from '../editor/mirror'
import { mirrorKey } from '../editor/stateKeys'
import {
  captureScrollSpot,
  dropScrollRatio,
  forgetScrollForTab,
  handOffScrollRatio,
  rekeyScroll,
  restoreScrollSpot,
  type ScrollSpot,
} from '../editor/scrollMemory'
import { lineStartAt, mapSelectionByLine } from '../editor/docText'
import { tierFor, type DocTier } from '../editor/largeFile'
import { signals } from '../editor/signals'
import { setVoiceDraft, useVoiceDrafts } from '../lib/agentVoiceDraft'
import { useSettings } from './settings'
import { isImagePath, isSvgPath } from '../lib/media'
import { isConflictedFile } from '../lib/conflictFiles'
import { detectEol, detectTextMeta, tidyText, type Eol } from '../lib/textMeta'
import { isMarkdownPath } from '../lib/markdown'
import { formatWithSelectedTool } from '../lib/formatting'
import { resolveTool, sourceLabel } from '../lib/formatters'
import { conflictField } from '../editor/conflicts'
import { useUi } from './ui'
import { getDiffDraft, saveDiffDraft } from '../lib/diffDraftRegistry'
import { compareDiskText, editorText, type DiskComparison } from '../lib/diskComparison'
import { useWorkspace, activeRoot } from './workspace'
import { useGit } from './git'
import { useBlame } from './blame'
import { t, tp } from '../i18n'
import { tabTitle, untitledName } from '../lib/tabTitle'
import { budget } from '../lib/memoryBudget'
import { noteEditorChange } from '../lib/editorRecovery'
import { useFileIndex } from './fileIndex'
import { chatActive, locationOf, mapLocations, visit, type Direction, type Location, type Navigation } from './tabNavigation'
import { agentBridge } from '../lib/agentBridge'
import { captureAgentClose, isUnmodifiedCloseTarget } from '../lib/agentSessionClose'
import {
  flushUntitledDrafts,
  loadUntitledDrafts,
  saveUntitledDrafts,
  type UntitledDraft,
} from '../lib/untitledDrafts'

/** Above this size, no format-on-save: the formatter reads the whole file and big files stall the save */
const FORMAT_MAX_CHARS = 500_000

export type TabGroupId = 'primary' | 'secondary'
export type SplitOrientation = 'row' | 'column'

/** One editor panel: its tabs (in display order) + the active one */
export type TabGroup = {
  id: TabGroupId
  activeId: string | null
  /** Tab ids in tab-bar order. A split file appears in both groups */
  order: string[]
  /** Per-tab Markdown preview width ratio. Key presence means this pane has the preview open. */
  graphReturnId?: string
  markdownPreview?: Record<string, number>
}

/** Metadata a restored tab only learns when its content is read (see `applyRestoredMeta`) */
export type RestoredMeta = {
  size: number
  mtime: number
  eol: Eol
  indentSize?: number
  useTabs: boolean
  tier: DocTier
}

export type Tab = {
  id: string
  root: string
  /**
   * image / welcome / settings / chat are virtual tabs: no EditorState. Chat keeps a root, but no rel.
   * Chat tabs are restored by lib/agentSession, not the file session.
   * untitled is a new buffer that has no file on disk yet (⌘N): it does get an EditorState, and ⌘S asks for a path.
   */
  kind: 'file' | 'diff' | 'image' | 'welcome' | 'settings' | 'untitled' | 'chat' | 'git-graph'
  rel: string
  name: string
  dirty: boolean
  /** Disk content changed while the buffer has edits. Pause auto-save until resolved. */
  diskChanged?: boolean
  readOnly: boolean
  tier: DocTier
  /** Pinned tabs sort first, show icon only, and are skipped by bulk close */
  pinned: boolean
  /** Preview tab: a later ordinary file open in the same pane replaces it until it is promoted */
  temporary: boolean
  /** Per-file word wrap override (⌥Z); undefined follows the global setting */
  wordWrap?: boolean
  /** Display ordinal for the title and save dialog. The first buffer has no suffix. */
  seq?: number
  /** Recovery copies have no write target. The project path is only a label and storage scope. */
  recoveredFrom?: { root: string; rel: string }
  /** SVG preview of a text tab: kind stays file, editor and saving still work */
  preview?: boolean
  staged?: boolean
  size?: number
  mtime: number
  /** File's original line ending: restored on save, so CRLF files are not rewritten as LF */
  eol?: Eol
  /** Indent width detected from the content (overrides the global setting) */
  indentSize?: number
  /** Source uses tab indentation */
  useTabs?: boolean
  /**
   * A file opened outside every workspace root. `root` is then the normalized absolute file path
   * and `rel` is empty; the backend grants exactly this file, not its parent directory. External
   * tabs do not reveal in the tree, load blame, or participate in project search/git.
   */
  external?: boolean
}

/** Closed tab: ⌘⇧T restores them one by one */
export type ClosedTab = { tab: Tab; groupId: TabGroupId; cursor?: CursorInfo }

/** Max closed tabs remembered; files restored at startup come from lib/memoryBudget */
const CLOSED_LIMIT = 20
/** Files above this size are skipped on restore (no memory blowup just to restore state) */
const RESTORE_MAX_BYTES = 2 * 1024 * 1024
/** Restored tabs are stat'ed in parallel: sequential round-trips made them appear one after another */
const RESTORE_CONCURRENCY = 6
const SPLIT_RATIO_MIN = 0.2
const SPLIT_RATIO_MAX = 0.8
const SPLIT_RATIO_DEFAULT = 0.5
const MARKDOWN_PREVIEW_RATIO_MIN = 0.2
const MARKDOWN_PREVIEW_RATIO_MAX = 0.8
const MARKDOWN_PREVIEW_RATIO_DEFAULT = 0.5
/** First chat split leaves most of the editor available for code beside the conversation */
const CHAT_SPLIT_RATIO = 0.6

function pushClosed(
  list: ClosedTab[],
  tab: Tab,
  groupId: TabGroupId,
  cursor?: CursorInfo,
): ClosedTab[] {
  // No need to restore diffs or the welcome page: the first changes, the second is always there
  if (tab.kind !== 'file' && tab.kind !== 'image') return list
  const next = [...list, { tab: { ...tab, dirty: false, pinned: false }, groupId, cursor }]
  return next.slice(-CLOSED_LIMIT)
}

export type CursorInfo = { line: number; col: number }

/** refreshFromDisk options: legacy calls pass a boolean meaning force */
export type RefreshFromDiskOptions = {
  force?: boolean
  /** Refresh only tabs matching these rels; omitted means all under that root */
  paths?: string[]
}

export type RevealRequest = {
  tabId: string
  line: number
  col: number
  /** Navigation restores the actual reading position even when the caret is offscreen. */
  spot?: ScrollSpot
  /** Length of the matched text: select it, otherwise select the whole line */
  length?: number
  /** Place the caret only, no line selection (restore / go-to-line, so the next keystroke does not wipe it) */
  caret?: boolean
  nonce: number
  /** false = background refresh restores the caret only: no focus grab, no scroll, no flash */
  focus?: boolean
}

export function fileTabId(root: string, rel: string) {
  return `file:${root}::${rel}`
}

export function diffTabId(root: string, rel: string, staged: boolean) {
  return `diff:${root}::${staged ? 's' : 'w'}:${rel}`
}

/** The welcome page is a normal tab: only one per window */
export const WELCOME_TAB_ID = 'welcome:home'

/** App settings have an empty root. Git settings use one settings tab per repository. */
export const SETTINGS_TAB_ID = 'settings:prefs'

/** After open / switch, make the explorer expand and select the file (reveal only, no view switch) */
function revealInTree(tab: Tab) {
  if (tab.kind === 'diff' || tab.kind === 'git-graph' || tab.kind === 'welcome' || tab.kind === 'settings' || tab.external || !tab.root) return
  useWorkspace.getState().requestTreeReveal({ root: tab.root, rel: tab.rel, isDir: false })
}

/** Formatter/language hint: external tabs keep the file name although `rel` is empty. */
function tabFileRel(tab: Tab) {
  return tab.external ? tab.name : tab.rel
}

/**
 * Swap a view to a new state while keeping its caret and scroll position. The viewport is remembered as a
 * visible-line anchor (not just a pixel offset) so a reload whose line count or heights changed still lands on
 * the same line.
 */
function swapViewState(view: EditorView, state: EditorState) {
  // Capture before setState: after the swap the old document is gone, so its top line cannot be recovered.
  const spot = captureScrollSpot(view)
  // A new state puts the caret at the start: map the old line/col back,
  // else a reload after auto-save makes the caret jump back while typing
  const head = view.state.selection.main.head
  const current = view.state.doc.lineAt(head)
  const col = head - current.from
  const nextLine = state.doc.line(Math.min(current.number, state.doc.lines))
  const anchor = Math.min(nextLine.to, nextLine.from + col)

  view.setState(state)
  reconfigureTheme(view)
  // Set the caret via dispatch: that runs updateListener, so the cached state picks up the caret
  view.dispatch({ selection: { anchor } })
  restoreScrollSpot(view, spot, view.state)
}

/** Swap the state now if the tab is mounted, without waiting for a React effect (and no focus grab). Both views swap after a split. */
function applyActiveState(id: string, state: EditorState) {
  const snapshot = useTabs.getState()
  if (!snapshot.tabs.some((t) => t.id === id)) return
  let rebuildMirror = false
  for (const groupId of groupsWith(snapshot.groups, id)) {
    const group = snapshot.groups.find((g) => g.id === groupId)
    if (!group) continue
    if (editorStateKey(id, groupId, snapshot.groups) !== id) {
      // The other pane holds the mirror state: drop it, EditorHost rebuilds from the new primary state
      dropEditorState(mirrorKey(id))
      if (group.activeId === id) rebuildMirror = true
      continue
    }
    if (group.activeId !== id) continue
    const view = getEditorView(groupId)
    if (view) swapViewState(view, state)
  }
  if (rebuildMirror) {
    useTabs.setState((s) => ({ stateEpoch: s.stateEpoch + 1 }))
  }
}

/**
 * With one file in both panes the secondary uses a mirror state (an EditorState mounts one view; mirror.ts
 * forwards edits). A file only in the secondary still uses the primary key.
 */
export function editorStateKey(tabId: string, groupId: TabGroupId, groups: TabGroup[]): string {
  const inPrimary = groups.find((g) => g.id === 'primary')?.order.includes(tabId) ?? false
  return groupId === 'secondary' && inPrimary ? mirrorKey(tabId) : tabId
}

/**
 * Write whole-document text back to the buffer (formatting, save-time whitespace tidying). A full replacement
 * would otherwise map the caret and the viewport anchor into the deleted range, jumping to the top. Map the
 * selection line/column first so the caret keeps its place, and scroll back to the same visible line.
 *
 * A mounted view gets a transaction (undo history and caret mapping work); an unmounted one (background save)
 * replaces the cached EditorState, and each pane restores its viewport from the line anchor on remount.
 */
export function replaceDocText(id: string, next: string, previous?: string) {
  const state = getEditorState(id)
  if (!state || (previous ?? state.doc.toString()) === next) return
  const changes = { from: 0, to: state.doc.length, insert: next }
  const selection = mapSelectionByLine(state, next)
  const view = getEditorView()
  if (view && view.state === state) {
    const spot = captureScrollSpot(view)
    const targetLine = Math.min(Math.max(1, spot.line ?? 1), state.doc.lines)
    const lineStart = lineStartAt(next, targetLine)
    view.dispatch({
      changes,
      selection,
      // Anchor the scroll target at the target line so CodeMirror never maps the old viewport into the
      // replaced range; restoreScrollSpot then refines the within-line offset and horizontal position.
      effects: EditorView.scrollIntoView(lineStart, { y: 'start' }),
    })
    restoreScrollSpot(view, spot, view.state)
    return
  }
  // Background or mirrored tab: replace the cached state, then remount each pane on the new one
  const nextState = state.update({ changes, selection }).state
  cacheEditorState(id, nextState)
  applyActiveState(id, nextState)
}

type NavigationRequest = { direction: Direction; target: Location; source: string | null }

type TabsStore = {
  tabs: Tab[]
  /** Active tab of the current panel (same as activeGroup.activeId, kept for existing call sites) */
  activeId: string | null
  /** At least one; two after a split */
  groups: TabGroup[]
  activeGroupId: TabGroupId
  /** null = not split */
  splitOrientation: SplitOrientation | null
  /** Primary pane share of a split; drag clamps it to 20%-80% */
  splitRatio: number
  cursors: Record<string, CursorInfo>
  navigation: Navigation
  canNavigate: (direction: Direction) => boolean
  navigate: (direction: Direction) => Promise<void>
  forgetNavigation: (root: string) => void
  reveal: RevealRequest | null
  opening: boolean
  /** Recently closed tabs (max 20), used by ⌘⇧T */
  closedTabs: ClosedTab[]
  /** Bumped when content is reloaded from disk; EditorHost uses it to remount the new EditorState */
  stateEpoch: number
  /** Bumped per root or tab: diff views refetch without closing unrelated tabs */
  diffEpoch: Record<string, number>
  /** Bumped per tab on an explicit open: diff views re-anchor to the first change, even if already loaded */
  diffReveal: Record<string, number>
  /** Manually formatting the current file (status bar spinner) */
  formatting: boolean

  /** Open a file outside every workspace; the backend grants exactly this path. */
  openExternalFile: (
    path: string,
    options?: { groupId?: TabGroupId; index?: number; quiet?: boolean; restoreAfter?: Promise<void> },
  ) => Promise<void>
  openFile: (
    root: string,
    rel: string,
    options?: {
      groupId?: TabGroupId
      index?: number
      /** Automated opens (empty diff → file view) must not toast when the file cannot be opened */
      quiet?: boolean
      /** Keep the other diff of the same file: a staged / unstaged pair stays readable */
      keepDiffs?: boolean
      /** Ordinary opens are preview tabs; explicit preserves (drag, save as, reopen) pass false */
      temporary?: boolean
      /** Quick Open owns one centred reveal and suppresses this implicit ordinary reveal */
      revealInTree?: boolean
      /** Internal replay of a displaced preview. Superseded reads must not change history. */
      navigation?: NavigationRequest
    },
  ) => Promise<void>
  /** Open (or switch to) a file in the given panel at an optional index; used by drag to panel / tab */
  openFileInGroup: (root: string, rel: string, groupId: TabGroupId, index?: number) => Promise<void>
  /** Open (or switch to) the welcome tab */
  openWelcome: () => void
  /** Open (or switch to) the settings tab */
  openSettings: () => void
  openGitSettings: (root: string) => void
  /** One lazy commit graph per project; no editor state or startup history query. */
  openGitGraph: (root: string) => void
  /** Activate the most recently opened ordinary file tab for a project; excludes comparison tabs. */
  openRecentFile: (root: string) => boolean
  /** Agent chat tabs: one per conversation; an already open id is activated */
  openChat: (chatId: string, root: string, title: string, background?: boolean) => void
  /** Open a chat in the active layout: fill an empty editor, otherwise keep files in primary and split */
  openChatInRight: (chatId: string, root: string, title: string) => void
  /** Restore a history chat into the pane that already hosts chats, preserving split and existing tabs. */
  openChatForHistory: (chatId: string, root: string, title: string) => void
  /** Replace an empty chat's reference without closing its pane or changing tab attributes. */
  replaceChatTab: (previousChatId: string, chatId: string, root: string, title: string) => boolean
  /** Rename a tab without touching its content (agent title follows the first prompt) */
  setTabName: (id: string, name: string) => void
  /**
   * New unsaved buffer (⌘N). No file on disk: ⌘S opens a save dialog. Optional text restores a draft
   * left behind by a previous run (see lib/untitledDrafts).
   */
  openUntitled: (options?: { text?: string; seq?: number; groupId?: TabGroupId; recoveredFrom?: Tab['recoveredFrom'] }) => string
  /** ⌘S on an untitled buffer: pick any path, write it, then reopen as a project or external file */
  saveAs: (id: string) => Promise<boolean>
  /** Reopen untitled buffers saved for hot exit by a previous run (main window only) */
  restoreUntitledDrafts: () => void
  /**
   * Fill in what a lazily restored tab does not know until its content is read: line ending, indent, size.
   * Called from `editor/openState` right after the file is read for a tab that had no eol yet.
   */
  applyRestoredMeta: (id: string, meta: RestoredMeta) => void
  /** ⌥Z / command palette: flip this file's word wrap (full-tier files only) */
  toggleWordWrap: (id?: string) => void
  /**
   * Open a file and reveal a position in it. `length` selects the matched text (search hits); `options.caret`
   * only places the caret and centers the line (jump-to-line, opening the source from a diff).
   * `options.temporary: false` keeps the tab permanent, as an explicit open from a diff expects.
   */
  openAt: (
    root: string,
    rel: string,
    line: number,
    col: number,
    length?: number,
    options?: { caret?: boolean; temporary?: boolean },
  ) => Promise<void>
  openDiff: (root: string, rel: string, staged: boolean) => Promise<void>
  /**
   * The viewed diff turned empty (file added / committed / unstaged): replace that diff tab with the
   * file tab, handing over the reader's relative scroll position. If the file cannot be opened as a
   * text file (deleted, folder, too large) only the now useless diff tab is closed.
   */
  switchDiffToFile: (diffTabId: string, scrollRatio: number) => Promise<void>
  reload: (root: string, rel: string, options?: { silent?: boolean }) => Promise<void>
  /** Compare a dirty tab's baseline with disk and mark it when the file changed underneath the buffer. */
  checkDiskChanged: (id: string) => Promise<boolean>
  /** Mark an externally changed dirty tab and pause its auto-save. Returns true when newly marked. */
  flagDiskChanged: (id: string) => boolean
  activate: (id: string, groupId?: TabGroupId, direction?: Direction) => void
  activateOffset: (delta: number) => void
  setActiveGroup: (id: TabGroupId) => void
  setSplitRatio: (ratio: number) => void
  /** Split: move=false puts the current file in both panes (synced), move=true moves the tab over */
  split: (orientation: SplitOrientation, move: boolean) => Promise<void>
  /** Toggle the in-pane Markdown source + rendered preview split */
  toggleMarkdownPreview: (groupId: TabGroupId, tabId: string) => void
  /** Persist this pane/tab Markdown preview width; clamped to 20%-80% */
  setMarkdownPreviewRatio: (groupId: TabGroupId, tabId: string, ratio: number) => void
  /** Unsplit: merge the secondary pane's tabs back into the primary */
  unsplit: () => void
  moveTab: (groupId: TabGroupId, from: number, to: number) => void
  /** Drag to another group: remove from its pane and insert at the target index */
  moveTabToGroup: (id: string, target: TabGroupId, index?: number) => void
  close: (id: string, force?: boolean) => Promise<void>
  /** Close from one pane only (the other pane, still showing the file, is unaffected) */
  closeIn: (id: string, groupId: TabGroupId) => Promise<void>
  closeActive: () => Promise<void>
  /** Close all tabs of the current panel */
  closeAll: (options?: { force?: boolean }) => Promise<void>
  /**
   * Close tabs in all panes and clear the reopen stack.
   * Used on project switch / close: closeAll only covers the current panel, so a split would keep the old
   * project's tabs in the other pane.
   */
  closeEverything: (options?: { force?: boolean }) => Promise<void>
  /** Close a batch by id (e.g. tabs of a removed project) */
  closeTabs: (ids: string[], options?: { force?: boolean }) => Promise<void>
  /** Close all other tabs in the panel (pinned kept) */
  closeOthers: (id: string, options?: { force?: boolean }) => Promise<void>
  /** Close all tabs to the right (pinned kept) */
  closeRight: (id: string, options?: { force?: boolean }) => Promise<void>
  /** Close all tabs to the left (pinned kept) */
  closeLeft: (id: string, options?: { force?: boolean }) => Promise<void>
  /** Close all unmodified tabs in the panel (pinned kept) */
  closeUnmodified: (options?: { force?: boolean }) => Promise<void>
  /** Reopen the most recently closed tab (⌘⇧T) */
  reopenClosed: () => Promise<void>
  /** A preview tab becomes permanent after a deliberate action / the first document change */
  promoteTab: (id: string) => void
  /** Go to a line in the current file (⌃G / `:42` in quick open; `col` is used by the structure view) */
  jumpToLine: (line: number, col?: number) => void
  /** Restore last session's files at startup (skips deleted / oversized files) */
  restoreOpenTabs: (root: string, tabs: SavedTab[], activeRel: string | null, treeReady?: Promise<void>) => Promise<void>
  pinTab: (id: string, pinned: boolean) => void
  /** Toggle source vs image preview (SVG only for now); display only, editor state and file untouched */
  togglePreview: (id: string) => void
  /** Reload on demand after branch switch / external change: untouched mtime means no reload, keeping caret and undo history */
  /** force: drop unsaved edits too and reread from disk (after aborting merge / cherry-pick) */
  refreshFromDisk: (root: string, options?: RefreshFromDiskOptions | boolean) => Promise<void>
  /** Handle "file really gone" only: close diff tabs when the file vanished from disk. Content / commit / unstage changes refetch via diffEpoch. */
  syncDiffTabs: (root: string, status: GitStatus | undefined, paths?: string[]) => Promise<void>
  markDirty: (id: string) => void
  /** The buffer went back to the text on disk (undo): drop the dot and the queued auto-save */
  markClean: (id: string) => void
  markCursor: (id: string, line: number, col: number) => void
  /** quiet = auto-save: skip git blame; skipFormatting also bypasses formatter and save-time text tidying. */
  save: (id: string, opts?: { quiet?: boolean; skipFormatting?: boolean }) => Promise<boolean>
  saveAll: () => Promise<void>
  saveActive: () => Promise<void>
  saveAndFormat: (id: string) => Promise<boolean>
  /** Format the current file manually (⇧⌥F / status bar badge): edits the buffer (undoable), marks dirty for auto-save. */
  formatActive: (tabId?: string) => Promise<boolean>
  reset: () => void
  onRenamed: (root: string, from: string, to: string) => void
  onDeleted: (root: string, rel: string) => void
}

const autoSaveTimers = new Map<string, ReturnType<typeof setTimeout>>()
const suspendedSaves = new Set<string>()
const diskReads = new WeakMap<Tab, symbol>()
const DISK_CONCURRENCY = 6

async function forEachDiskTab(tabs: Tab[], visit: (tab: Tab) => Promise<void>) {
  const active = new Set(useTabs.getState().groups.map(group => group.activeId))
  tabs.sort((a, b) => Number(active.has(b.id)) - Number(active.has(a.id)))
  let cursor = 0
  const worker = async () => {
    while (cursor < tabs.length) await visit(tabs[cursor++])
  }
  await Promise.all(Array.from({ length: Math.min(DISK_CONCURRENCY, tabs.length) }, worker))
}

function diskPathMatcher(paths: string[] | undefined, force: boolean): (rel: string) => boolean {
  if (!paths) return () => true
  const exact = new Set(paths)
  if (force) return (rel: string) => exact.has(rel)
  // Keep parents separate so a change to src/a never matches its sibling src/b.
  const parents = new Set<string>()
  for (const path of exact) {
    for (let dir = dirname(path); dir && !parents.has(dir); dir = dirname(dir)) parents.add(dir)
  }
  return (rel: string) => {
    if (parents.has(rel) || exact.has(rel)) return true
    for (let dir = dirname(rel); dir; dir = dirname(dir)) {
      if (exact.has(dir)) return true
    }
    return false
  }
}

const saveVersions = new Map<string, number>()
const pendingWrites = new Map<string, Set<Promise<unknown>>>()

function fileSaveKey(root: string, rel: string) {
  return JSON.stringify([root, rel])
}

export type DiskSnapshot = {
  comparison: DiskComparison
  name: string
  file: boolean
  apply: (text: string) => Promise<boolean>
}

/** A comparison lives only in its dialog. Recheck both owners after every asynchronous read. */
export async function loadDiskComparison(id: string): Promise<DiskSnapshot | {
  error: 'diskCompare.stale' | 'diskCompare.large' | 'diff.binary'
}> {
  const tab = useTabs.getState().tabs.find(item => item.id === id)
  if (!tab?.diskChanged || (tab.kind !== 'file' && tab.kind !== 'diff') ||
      (tab.kind === 'file' ? tab.readOnly : tab.staged)) return { error: 'diskCompare.stale' } as const
  const { root, rel, kind } = tab
  const key = fileSaveKey(root, rel)
  const version = saveVersions.get(key) ?? 0
  const source = tab.kind === 'file' ? getEditorState(id) : null
  const draft = tab.kind === 'diff' ? getDiffDraft(id) : undefined
  if (source && (source.doc.length > budget.largeFileBytes() || source.doc.lines > budget.diffRows() + 1)) {
    return { error: 'diskCompare.large' }
  }
  const local = source?.doc.toString() ?? draft?.read()
  if (local == null) return { error: 'diskCompare.stale' } as const
  function current() {
    const live = useTabs.getState().tabs.find(item => item.id === id)
    return live?.diskChanged && live.root === root && live.rel === rel && live.kind === kind &&
      !suspendedSaves.has(key) && !pendingWrites.has(key) && (saveVersions.get(key) ?? 0) === version &&
      (source ? !live.readOnly && getEditorState(id)?.doc === source.doc
        : draft && getDiffDraft(id) === draft && draft.read() === local)
  }
  if (!current()) return { error: 'diskCompare.stale' } as const
  const stat = await api.statFile(root, rel)
  if (stat.size > budget.largeFileBytes()) return { error: 'diskCompare.large' } as const
  if (!current()) return { error: 'diskCompare.stale' } as const
  const disk = await api.readFile(root, rel)
  if (!current()) return { error: 'diskCompare.stale' } as const
  if (disk.binary) return { error: 'diff.binary' } as const
  const baseline = editorText(disk.content)
  const comparison = compareDiskText(local, baseline)
  if (!comparison) return { error: 'diskCompare.large' } as const

  const apply = async (next: string) => {
    if (!current()) return false
    const metadata = await api.statFile(root, rel)
    if (!current() || metadata.mtime !== disk.mtime || metadata.size !== disk.size) return false
    const latest = await api.readFile(root, rel)
    if (!current() || latest.binary || latest.mtime !== disk.mtime ||
        latest.size !== disk.size || latest.content !== disk.content) return false
    // Accept the reviewed baseline, never a newer disk version. Preserve undo and linked panes.
    saveVersions.set(key, version + 1)
    cancelAutoSave(id)
    if (source) {
      replaceDocText(id, next)
      markCleanDoc(id, source.toText(baseline))
    } else if (draft) draft.apply(next, disk.content)
    const dirty = next !== baseline
    useTabs.setState(state => ({
      tabs: state.tabs.map(item => item.id === id ? {
        ...item, mtime: disk.mtime, size: disk.size, diskChanged: false, dirty, eol: detectEol(disk.content),
      } : item),
    }))
    if (source) {
      if (dirty) useTabs.getState().markDirty(id)
      else if (!tab.external) {
        useBlame.getState().invalidate(id)
        const updated = useTabs.getState().tabs.find(item => item.id === id)
        if (updated) useBlame.getState().scheduleFetch(updated)
      }
    }
    return true
  }
  return { comparison, apply, name: rel || tab.name, file: !!source } as const
}

export async function suspendFileSaves(
  root: string,
  paths: string[],
): Promise<(reschedule?: boolean | readonly string[]) => void> {
  const keys = paths.map((rel) => fileSaveKey(root, rel))
  for (const key of keys) {
    suspendedSaves.add(key)
    saveVersions.set(key, (saveVersions.get(key) ?? 0) + 1)
  }
  for (const tab of useTabs.getState().tabs) {
    if (tab.root === root && paths.includes(tab.rel)) cancelAutoSave(tab.id)
  }
  await Promise.allSettled(keys.flatMap((key) => [...(pendingWrites.get(key) ?? [])]))
  return (reschedule: boolean | readonly string[] = true) => {
    for (const key of keys) suspendedSaves.delete(key)
    if (!reschedule) return
    const retryPaths = reschedule === true ? paths : reschedule
    for (const tab of useTabs.getState().tabs) {
      if (tab.root === root && retryPaths.includes(tab.rel) && tab.dirty) scheduleAutoSave(tab.id)
    }
  }
}
/** Last manual format time: a double-click fires twice, the second must not toast "already formatted" */
let lastManualFormat = 0
/** In-flight mirror-state prewarm before a split, so repeated clicks do not create it twice */
const mirrorPreheat = new Map<string, Promise<void>>()
/** Never reuse editor IDs, even when a closed buffer releases its display ordinal. */
let untitledCounter = 0

/**
 * Initial text of an untitled buffer that is not in the state cache yet (draft restored from disk, or a
 * ⌘N). Taken by the first EditorState build, so the text lands in the doc without a second state.
 */
const untitledSeed = new Map<string, string>()

/** Dirty background tabs may still be waiting for their editor to mount. */
export function recoveryDocument(id: string) {
  return getEditorState(id)?.doc ?? untitledSeed.get(id)
}

/** Keep the seed until the asynchronous state build has actually populated the cache. */
export function releaseUntitledSeed(id: string) {
  untitledSeed.delete(id)
}

/**
 * Word wrap lives in a Compartment, so flipping it only reconfigures the state. A file shown in both panes
 * has two states (main + mirror), each with its own compartment, so every pane showing it is dispatched to.
 */
function applyWordWrap(id: string, enabled: boolean) {
  const snapshot = useTabs.getState()
  for (const group of snapshot.groups) {
    if (group.activeId !== id) continue
    const view = getEditorView(group.id)
    if (view) setWordWrap(view, enabled)
  }
}

/** Untitled buffers as they are in memory right now (hot exit drafts) */
function collectUntitledDrafts(): UntitledDraft[] {
  return useTabs
    .getState()
    .tabs.filter((tab) => tab.kind === 'untitled' && !tab.recoveredFrom)
    // A freshly restored tab may not have its EditorState yet: the seed still holds the text, and writing
    // an empty draft over a good one would lose it
    .map((tab) => ({
      seq: tab.seq ?? 1,
      text: getEditorState(tab.id)?.doc.toString() ?? untitledSeed.get(tab.id) ?? '',
    }))
}

/**
 * Splitting (copying) one file mounts a mirror state in the secondary. Creating it waits on the language
 * pack, so building it after mount wastes a frame; build it before touching the store so the first render
 * hits the cache.
 */
async function prewarmMirrorState(tab: Tab): Promise<void> {
  if (getEditorState(mirrorKey(tab.id))) return
  const inflight = mirrorPreheat.get(tab.id)
  if (inflight) return inflight

  const task = (async () => {
    try {
      let canonical = getEditorState(tab.id)
      if (!canonical) {
        const payload = await api.readFile(tab.root, tab.rel)
        if (payload.binary) return
        const settings = useSettings.getState()
        const tier = tierFor(payload.size)
        canonical = await createFileState({
          id: tab.id,
          root: tab.root,
          rel: tabFileRel(tab),
          content: payload.content,
          tier,
          readOnly: tier === 'preview' || tab.readOnly,
          conflicted:
            !tab.external && (await isConflictedFile(tab.root, tab.rel, payload.content)),
          importLinks: !tab.external,
          tabSize: tab.indentSize ?? settings.tabSize,
          useTabs: tab.useTabs,
          wordWrap: tab.wordWrap ?? settings.wordWrap,
          inlineBlame: settings.inlineBlame,
        })
      }
      await createMirrorState({ tab, canonical })
    } catch (e) {
      // A failed prewarm must not block the split: the secondary falls back to its own async path
      useUi.getState().toast(errorText(e), 'error')
    } finally {
      mirrorPreheat.delete(tab.id)
    }
  })()
  mirrorPreheat.set(tab.id, task)
  return task
}

/** Remember only the tab replaced by the graph in this pane. */
function selectInGroup(group: TabGroup, activeId: string | null): TabGroup {
  if (group.activeId === activeId) return group
  const graphReturnId = activeId?.startsWith('git-graph:')
    ? (group.activeId?.startsWith('git-graph:') ? group.graphReturnId : group.activeId ?? undefined)
    : undefined
  return { ...group, activeId, graphReturnId }
}

function patchGroup(groups: TabGroup[], id: TabGroupId, activeId: string | null): TabGroup[] {
  return groups.map((g) => (g.id === id ? selectInGroup(g, activeId) : g))
}

function deriveActiveId(groups: TabGroup[], activeGroupId: TabGroupId): string | null {
  return groups.find((g) => g.id === activeGroupId)?.activeId ?? null
}

/** Tabs of a group, in group order */
export function groupTabs(tabs: Tab[], group: TabGroup | undefined): Tab[] {
  if (!group || group.order.length === 0) return []
  const byId = new Map(tabs.map((t) => [t.id, t]))
  const list: Tab[] = []
  for (const id of group.order) {
    const tab = byId.get(id)
    if (tab) list.push(tab)
  }
  return list
}

/** Which panes show this tab */
function groupsWith(groups: TabGroup[], id: string): TabGroupId[] {
  return groups.filter((g) => g.order.includes(id)).map((g) => g.id)
}

function withoutMarkdownPreview(group: TabGroup, id: string): TabGroup {
  if (!group.markdownPreview || !Object.hasOwn(group.markdownPreview, id)) return group
  const markdownPreview = { ...group.markdownPreview }
  delete markdownPreview[id]
  return { ...group, markdownPreview: Object.keys(markdownPreview).length > 0 ? markdownPreview : undefined }
}

/** Keep the tab under the close button selected, falling back to its left neighbour at the end. */
function remainingGroup(group: TabGroup, removed: Set<string>): TabGroup {
  const order = group.order.filter(id => !removed.has(id))
  let activeId = group.activeId
  if (!activeId || removed.has(activeId)) {
    const index = group.order.indexOf(activeId ?? '')
    activeId = group.graphReturnId && order.includes(group.graphReturnId)
      ? group.graphReturnId
      : group.order.find((id, i) => i > index && !removed.has(id)) ?? order.at(-1) ?? null
  }
  let next = { ...selectInGroup(group, activeId), order }
  for (const id of removed) next = withoutMarkdownPreview(next, id)
  return next
}

function settleGroups(groups: TabGroup[], removed: Set<string>, groupId?: TabGroupId): TabGroup[] {
  return groups.map(group => groupId && group.id !== groupId ? group : remainingGroup(group, removed))
}

/** Merge panes: secondary-only tabs join the primary, shared ones once; primary preview state wins. */
function mergeGroups(groups: TabGroup[]): TabGroup[] {
  const primary = groups.find((g) => g.id === 'primary')
  const secondary = groups.find((g) => g.id === 'secondary')
  const merged = [...(primary?.order ?? [])]
  for (const id of secondary?.order ?? []) {
    if (!merged.includes(id)) merged.push(id)
    dropEditorState(mirrorKey(id))
  }
  const activeId = primary?.activeId ?? secondary?.activeId ?? null
  const markdownPreview = {
    ...(secondary?.markdownPreview ?? {}),
    ...(primary?.markdownPreview ?? {}),
  }
  return [
    {
      id: 'primary',
      activeId,
      order: merged,
      markdownPreview: Object.keys(markdownPreview).length > 0 ? markdownPreview : undefined,
    },
  ]
}

/** Closing or dragging away the last tab collapses either pane, including Agent splits. */
function settleLayout(
  groups: TabGroup[],
  activeGroupId: TabGroupId,
  split: SplitOrientation | null,
): { groups: TabGroup[]; activeGroupId: TabGroupId; split: SplitOrientation | null } {
  if (!split || groups.length < 2) return { groups, activeGroupId, split }
  if (groups.every(group => group.activeId)) return { groups, activeGroupId, split }
  const merged = mergeGroups(groups)
  merged[0].activeId ??= merged[0].order.at(-1) ?? null
  return { groups: merged, activeGroupId: 'primary', split: null }
}

/** Remove a tab from one group (registry untouched) */
function removeFromGroup(groups: TabGroup[], groupId: TabGroupId, id: string): TabGroup[] {
  return groups.map((g) => (g.id === groupId ? { ...g, order: g.order.filter((x) => x !== id) } : g))
}

/** Append a tab to a group and activate it (already there: just activate) */
function openInGroup(groups: TabGroup[], groupId: TabGroupId, id: string): TabGroup[] {
  return groups.map((g) => {
    if (g.id !== groupId) return g
    const order = g.order.includes(id) ? g.order : [...g.order, id]
    return { ...selectInGroup(g, id), order }
  })
}

function chatTab(chatId: string, root: string, title: string): Tab {
  return {
    id: `chat:${chatId}`,
    root,
    kind: 'chat',
    rel: '',
    name: title,
    dirty: false,
    readOnly: true,
    tier: 'full',
    pinned: false,
    temporary: false,
    mtime: 0,
  }
}

/** Insert a tab into a group at an index and activate it (out of range goes to the end) */
function insertInGroup(groups: TabGroup[], groupId: TabGroupId, id: string, index: number): TabGroup[] {
  return groups.map((g) => {
    if (g.id !== groupId) return g
    const order = g.order.filter((x) => x !== id)
    const at = Math.max(0, Math.min(index, order.length))
    order.splice(at, 0, id)
    return { ...selectInGroup(g, id), order }
  })
}

/** Which pane to act on for this tab: the focused one first, else the first showing it */
function groupOfTab(
  groups: TabGroup[],
  activeGroupId: TabGroupId,
  id: string,
): TabGroup | undefined {
  const active = groups.find((g) => g.id === activeGroupId)
  if (active?.order.includes(id)) return active
  return groups.find((g) => g.order.includes(id))
}

function cancelAutoSave(id: string) {
  const timer = autoSaveTimers.get(id)
  if (timer) {
    clearTimeout(timer)
    autoSaveTimers.delete(id)
  }
}

/**
 * The target pane must exist: after unsplit, a ⌘⇧T restore / drop index may still point at the collapsed
 * secondary, and without a fallback the tab lands in a hidden group.
 */
function resolveGroupId(groupId: TabGroupId | undefined): TabGroupId {
  const { groups, tabs, activeGroupId } = useTabs.getState()
  if (groupId && groups.some((g) => g.id === groupId)) return groupId
  // With a focused chat on the right, ordinary opens go to the code pane so the conversation stays
  // visible for comparison. Drops and other explicit group targets above keep their chosen pane.
  const active = groups.find((g) => g.id === activeGroupId)
  const activeTab = tabs.find((tab) => tab.id === active?.activeId)
  if (groups.length > 1 && activeGroupId === 'secondary' && activeTab?.kind === 'chat') {
    return 'primary'
  }
  return activeGroupId
}

type OpenRequest = {
  groupId: TabGroupId
  tabId: string
  token: number
  preview: boolean
}

/** Only requests that can still activate a tab should block Back/Forward. */
const currentOpens = new Map<TabGroupId, OpenRequest>()
/** The newest request for a file id owns any cache created for that id while requests overlap. */
const latestOpenTokenByTab = new Map<string, number>()
/** Requests still reading a tab id: an older request must not release a newer request's cache. */
const pendingOpenTokensByTab = new Map<string, Set<number>>()
let openRequestToken = 0
/** External grants and ordered restore reads may start before an open request is registered. */
let openRequestEpoch = 0

function beginOpenRequest(groupId: TabGroupId, tabId: string, preview = false): OpenRequest {
  const token = ++openRequestToken
  const request = { groupId, tabId, token, preview }
  currentOpens.set(groupId, request)
  latestOpenTokenByTab.set(tabId, token)
  const pendingForTab = pendingOpenTokensByTab.get(tabId) ?? new Set<number>()
  pendingForTab.add(token)
  pendingOpenTokensByTab.set(tabId, pendingForTab)
  return request
}

function isCurrentOpenRequest(request: OpenRequest): boolean {
  return currentOpens.get(request.groupId) === request
}

// Only the editor size limit should take the same path as a binary payload.
const pagedText = /\.(log|txt|jsonl?|ndjson|csv|tsv|xml|sql|md|out|trace)$/i

function handleOpenReadError(error: unknown): null {
  if (errorCode(error) === 'fs.tooLarge') return null
  throw error
}

function finishOpenRequest(request: OpenRequest) {
  if (isCurrentOpenRequest(request)) currentOpens.delete(request.groupId)
  const pendingForTab = pendingOpenTokensByTab.get(request.tabId)
  pendingForTab?.delete(request.token)
  if (pendingForTab?.size === 0) pendingOpenTokensByTab.delete(request.tabId)
  // A reset invalidates every in-flight request but leaves these per-tab sets intact. Once the final
  // same-file request finishes, release any cache that never reached the tab registry and retire the map entry.
  if (!pendingForTab || pendingForTab.size === 0) {
    discardPreparedTab(request.tabId)
    latestOpenTokenByTab.delete(request.tabId)
  }
  if (currentOpens.size === 0 && useTabs.getState().opening) {
    useTabs.setState({ opening: false })
  }
}

/**
 * Release everything that belongs to a tab which never made it into the store. A newer request for the same
 * file owns the cache while it is pending (or after it completed), so a stale request must leave it alone.
 */
function discardPreparedTab(id: string, requestToken?: number) {
  if (requestToken !== undefined && latestOpenTokenByTab.get(id) !== requestToken) return
  const pendingForTab = pendingOpenTokensByTab.get(id)
  if (pendingForTab && [...pendingForTab].some((token) => token !== requestToken)) return
  if (useTabs.getState().tabs.some((tab) => tab.id === id)) return
  cancelAutoSave(id)
  dropEditorState(id)
  forgetScrollForTab(id)
  dropScrollRatio(id)
  useBlame.getState().invalidate(id)
}

/** At most one replaceable preview belongs to a pane; two candidates mean an old race, so keep both. */
function temporaryTabInGroup(tabs: Tab[], groups: TabGroup[], groupId: TabGroupId): Tab | undefined {
  const group = groups.find((g) => g.id === groupId)
  if (!group) return undefined
  const candidates = groupTabs(tabs, group).filter(
    (tab) =>
      tab.temporary &&
      !tab.dirty &&
      !tab.pinned &&
      (tab.kind === 'file' || tab.kind === 'image'),
  )
  return candidates.length === 1 ? candidates[0] : undefined
}

/** Replace a preview in place, leaving both its pane position and active id on the new tab. */
function replaceInGroup(
  groups: TabGroup[],
  groupId: TabGroupId,
  oldId: string,
  newId: string,
): TabGroup[] {
  return groups.map((group) => {
    if (group.id !== groupId) return group
    return withoutMarkdownPreview(
      {
        ...group,
        order: group.order.map((id) => (id === oldId ? newId : id)),
        activeId: newId,
      },
      oldId,
    )
  })
}

function isCurrentNavigation(state: TabsStore, replay: NavigationRequest) {
  return state.activeId === replay.source && state.navigation[replay.direction].at(-1) === replay.target
}

/**
 * Commit a successfully read tab. Preview replacement removes only the pane's ownership while the old tab is
 * still visible elsewhere; a fully replaced preview is discarded without entering the reopen stack.
 */
function commitOpenedTab(
  tab: Tab,
  groupId: TabGroupId,
  index: number | undefined,
  temporary: boolean,
  requestToken: number,
  replay?: NavigationRequest,
): boolean {
  const state = useTabs.getState()
  const target = state.groups.find((group) => group.id === groupId)
  if (!target || (replay && !isCurrentNavigation(state, replay))) {
    discardPreparedTab(tab.id, requestToken)
    return false
  }

  const existing = state.tabs.find((current) => current.id === tab.id)
  const alreadyOwned = target.order.includes(tab.id)
  // Opening an already-owned tab activates it; it must not consume another preview in the same pane.
  const replaced =
    temporary && !alreadyOwned
      ? temporaryTabInGroup(state.tabs, state.groups, groupId)
      : undefined
  const groups = replaced
    ? replaceInGroup(state.groups, groupId, replaced.id, tab.id)
    : index === undefined
      ? openInGroup(state.groups, groupId, tab.id)
      : insertInGroup(state.groups, groupId, tab.id, index)
  const replacedStillShown =
    replaced !== undefined && groups.some((group) => group.order.includes(replaced.id))
  // Keep one registry entry per file id. Two panes can finish reading the same file concurrently; the later
  // commit must join the pane instead of appending a duplicate registry entry. Do not downgrade a permanent
  // tab just because a later ordinary open requested a preview.
  let tabs = existing
    ? state.tabs.map((current) =>
        current.id === tab.id
          ? { ...current, temporary: temporary ? current.temporary : false }
          : current,
      )
    : [...state.tabs, tab]
  if (replaced && !replacedStillShown) {
    tabs = tabs.filter((current) => current.id !== replaced.id)
  }
  const cursors = existing
    ? { ...state.cursors }
    : { ...state.cursors, [tab.id]: { line: 1, col: 1 } }
  if (replaced && !replacedStillShown) delete cursors[replaced.id]

  changeLayout({ tabs, groups, activeId: tab.id, activeGroupId: groupId, cursors }, replay?.direction)

  if (replaced && !replacedStillShown) discardPreparedTab(replaced.id)
  return true
}

function revealLocation(request: RevealRequest, record: boolean) {
  const state = useTabs.getState()
  if (state.activeId !== request.tabId) return
  const from = record ? currentLocation(state) : undefined
  const moved = from?.cursor && (from.cursor.line !== request.line || from.cursor.col !== request.col)
  useTabs.setState({
    reveal: request,
    cursors: { ...state.cursors, [request.tabId]: { line: request.line, col: request.col } },
    ...(moved ? { navigation: visit(state.navigation, from) } : {}),
  })
}

function currentLocation(state: TabsStore): Location | undefined {
  const tab = state.tabs.find(item => item.id === state.activeId)
  if (!tab || tab.kind === 'chat') return undefined
  const entry = locationOf(tab, state.activeGroupId, state.cursors[tab.id])
  if (entry.cursor) {
    const view = getLinkedView(tab.id, state.activeGroupId)
    if (view) {
      const head = view.state.selection.main.head
      const line = view.state.doc.lineAt(head)
      entry.cursor = { line: line.number, col: head - line.from + 1 }
      entry.spot = captureScrollSpot(view)
    }
  }
  return entry
}

/** Commit pane, focus, history and reveal together, including async preview replacements. */
function changeLayout(patch: Partial<TabsStore> & { activeId: string | null }, action?: Direction | 'close') {
  const state = useTabs.getState()
  const next = { ...state, ...patch }
  const moved = next.activeId !== state.activeId || next.activeGroupId !== state.activeGroupId
  // Selecting an existing tab or opening a tool supersedes a slow preview. Parallel file opens
  // in separate panes still commit independently, and explicit opens (drops, Save As) are preserved.
  if (currentOpens.size && (moved || action !== 'close') && currentOpens.get(next.activeGroupId)?.tabId !== next.activeId) {
    for (const [groupId, request] of currentOpens) {
      if (request.preview) currentOpens.delete(groupId)
    }
    next.opening = currentOpens.size > 0
  }
  if (moved) next.reveal = null
  if (action === 'close') {
    const live = new Set(next.tabs.map(tab => tab.id))
    const closed = new Set(state.tabs.filter(tab => !live.has(tab.id)).map(tab => tab.id))
    next.navigation = mapLocations(next.navigation, entry => closed.has(entry.id) ? null : entry)
    // Closing a tab often returns to the preceding place without a history command.
    if (moved && !chatActive(state) && next.navigation.back.at(-1)?.id === next.activeId) {
      next.navigation.back.pop()
    }
    if (!chatActive(next)) delete next.navigation.beforeChat
  } else if (moved && chatActive(next)) {
    const source = currentLocation(state)
    if (source) next.navigation = { ...state.navigation, beforeChat: source }
  } else if (moved && chatActive(state)) {
    const { beforeChat, ...history } = state.navigation
    const returning = beforeChat?.id === next.activeId && beforeChat?.groupId === next.activeGroupId
    next.navigation = beforeChat && !returning ? visit(history, beforeChat) : history
  } else if (moved || action) {
    const destination = action && state.navigation[action].at(-1)
    const source = currentLocation(state)
    const previous = source && (source.file || next.tabs.some(tab => tab.id === source.id)) ? source : undefined
    next.navigation = visit(state.navigation, previous, action)
    // The graph did not move either editor's caret. Keep its selection and scroll memory intact.
    if (destination?.cursor && destination.id === next.activeId && !state.activeId?.startsWith('git-graph:')) {
      next.reveal = { tabId: destination.id, ...destination.cursor, spot: destination.spot, caret: true, nonce: Date.now() }
      next.cursors = { ...next.cursors, [destination.id]: destination.cursor }
    }
  }
  useTabs.setState(next)
}

export const useTabs = create<TabsStore>((set, get) => ({
  tabs: [],
  activeId: null,
  groups: [{ id: 'primary', activeId: null, order: [] }],
  activeGroupId: 'primary',
  splitOrientation: null,
  splitRatio: SPLIT_RATIO_DEFAULT,
  navigation: { back: [], forward: [] },
  canNavigate: direction => {
    const state = get()
    return !state.opening && state.navigation[direction].length > 0 && !chatActive(state)
  },
  navigate: async direction => {
    const state = get()
    if (!state.canNavigate(direction)) return
    const target = state.navigation[direction].at(-1)
    if (!target) return
    if (state.tabs.some(tab => tab.id === target.id)) {
      state.activate(target.id, target.groupId, direction)
      return
    }
    const file = target.file
    if (!file || !useWorkspace.getState().roots.some(root => root.id === file.root)) {
      set({ navigation: mapLocations(state.navigation, entry => entry.id === target.id ? null : entry) })
      return
    }
    await get().openFile(file.root, file.rel, {
      groupId: target.groupId, keepDiffs: true, revealInTree: !isUnder(file.rel, 'node_modules'),
      navigation: { direction, target, source: state.activeId },
    })
  },
  forgetNavigation: root => set(state => ({
    navigation: mapLocations(state.navigation, entry => entry.file?.root === root ? null : entry),
  })),
  cursors: {},
  reveal: null,
  opening: false,
  closedTabs: [],
  stateEpoch: 0,
  diffEpoch: {},
  diffReveal: {},
  formatting: false,

  openExternalFile: async (path, options) => {
    const epoch = openRequestEpoch
    let prepared: FilePayload | undefined
    let info: ExternalFileInfo
    try {
      info = await api.grantFile(path)
      if (epoch !== openRequestEpoch) return
      if (options?.restoreAfter) {
        // Read a small document ahead, but serialize request tokens, cache ownership and activation.
        if (info.exists && info.size <= budget.largeFileBytes() && !isImagePath(info.path) &&
            !get().tabs.some(tab => tab.id === fileTabId(info.path, ''))) {
          prepared = await api.readFile(info.path, '')
        }
        await options.restoreAfter
        if (epoch !== openRequestEpoch) return
      }
    } catch (e) {
      if (!options?.quiet) useUi.getState().toast(errorText(e), 'error')
      return
    }
    const id = fileTabId(info.path, '')
    const groupId = resolveGroupId(options?.groupId)
    const request = beginOpenRequest(groupId, id)
    set({ opening: true })
    try {
      const existing = get().tabs.find((t) => t.id === id)
      if (existing) {
        // External files are explicit opens, never preview replacements.
        if (existing.temporary) get().promoteTab(id)
        const groups =
          options?.index === undefined
            ? openInGroup(get().groups, groupId, id)
            : insertInGroup(get().groups, groupId, id, options.index)
        changeLayout({ activeId: id, activeGroupId: groupId, groups })
        return
      }

      forgetScrollForTab(id)
      const name = basename(info.path)
      if (isImagePath(name)) {
        const tab: Tab = {
          id,
          root: info.path,
          kind: 'image',
          rel: '',
          name,
          dirty: false,
          readOnly: true,
          tier: 'preview',
          pinned: false,
          temporary: false,
          external: true,
          size: info.size,
          mtime: info.mtime,
        }
        commitOpenedTab(tab, groupId, options?.index, false, request.token)
        return
      }

      const payload = prepared ?? (await api.readFile(info.path, '').catch(handleOpenReadError))
      if (!isCurrentOpenRequest(request)) return
      if (!payload || payload.binary) {
        if (!payload && !options?.quiet && pagedText.test(info.path))
          showViewer({ kind: 'log', root: info.path, rel: '' })
        else if (!options?.quiet) await api.revealInFinder(info.path, '')
        return
      }
      const tier = tierFor(payload.size)
      const settings = useSettings.getState()
      const readOnly = tier === 'preview'
      const meta = detectTextMeta(payload.content)
      // `rel` is only the language hint here: the tab's real rel stays empty so the backend keeps
      // resolving `root` as the exact file, never parent/child paths.
      await createFileState({
        id,
        root: info.path,
        rel: name,
        content: payload.content,
        tier,
        readOnly,
        conflicted: false,
        importLinks: false,
        tabSize: meta.indentSize ?? settings.tabSize,
        useTabs: meta.useTabs,
        wordWrap: settings.wordWrap,
        inlineBlame: false,
      }, () => isCurrentOpenRequest(request) && !get().tabs.some(tab => tab.id === id))
      if (!isCurrentOpenRequest(request)) {
        discardPreparedTab(id, request.token)
        return
      }
      const tab: Tab = {
        id,
        root: info.path,
        kind: 'file',
        rel: '',
        name,
        dirty: false,
        readOnly,
        tier,
        pinned: false,
        temporary: false,
        external: true,
        size: payload.size,
        mtime: payload.mtime,
        eol: meta.eol,
        indentSize: meta.indentSize,
        useTabs: meta.useTabs,
      }
      if (!commitOpenedTab(tab, groupId, options?.index, false, request.token)) return
      // Deliberately no setActiveRoot / revealInTree / blame: the file is outside every project.
    } catch (e) {
      if (!get().tabs.some((tab) => tab.id === id)) discardPreparedTab(id, request.token)
      if (!options?.quiet && isCurrentOpenRequest(request)) {
        useUi.getState().toast(errorText(e), 'error')
      }
    } finally {
      finishOpenRequest(request)
    }
  },

  openFile: async (root, rel, options) => {
    const id = fileTabId(root, rel)
    const groupId = resolveGroupId(options?.groupId)
    const temporary = options?.temporary ?? true
    const request = beginOpenRequest(groupId, id, temporary)
    const skipFailedPreview = () => {
      const replay = options?.navigation
      const state = get()
      if (!replay || !isCurrentOpenRequest(request) || !isCurrentNavigation(state, replay)) return
      // An unreadable or now-binary preview must not block every earlier location.
      set({ navigation: mapLocations(state.navigation, entry => entry.id === id ? null : entry) })
    }
    const revealOpened = (tab: Tab) => {
      // Quick Open sends its own centred reveal: two concurrent revealPath calls for the same target can
      // otherwise race and report a false not-found after the file has already opened.
      if (options?.revealInTree !== false) revealInTree(tab)
    }
    set({ opening: true })
    try {
      const existing = get().tabs.find((t) => t.id === id)
      if (existing) {
        // A drop / save-as / reopen is an explicit preserve: promote an already-open preview rather than
        // silently keeping it temporary just because the fast path did not need to read the file again.
        if (options?.temporary === false && existing.temporary) get().promoteTab(id)
        // Already open in another pane: it must exist in the target pane too (VSCode-like synced panes)
        const groups =
          options?.index === undefined
            ? openInGroup(get().groups, groupId, id)
            : insertInGroup(get().groups, groupId, id, options.index)
        changeLayout({ activeId: id, activeGroupId: groupId, groups })
        useWorkspace.getState().setActiveRoot(root)
        revealOpened(existing)
        // A conflicted file lands on its first conflict again when switched back, to keep working on it
        const blocks = getEditorState(id)?.field(conflictField, false)
        if (blocks && blocks.length > 0) {
          set({
            reveal: { tabId: id, line: blocks[0].startLine, col: 1, nonce: Date.now() },
          })
        }
        // 打开文件就关掉同一文件的差异标签页：差异只是预览，编辑时不再并排留着
        if (!options?.keepDiffs) await closeDiffsFor(root, rel)
        return
      }

      // A new tab starts at line 1: any remembered scroll position for this id is void
      forgetScrollForTab(id)

      // Images go to preview: never read as text (binary detection would reject them), no EditorState either
      if (isImagePath(rel)) {
        const stat = await api.statFile(root, rel)
        if (!isCurrentOpenRequest(request)) return
        const tab: Tab = {
          id,
          root,
          kind: 'image',
          rel,
          name: basename(rel),
          dirty: false,
          readOnly: true,
          tier: 'preview',
          pinned: false,
          temporary,
          size: stat.size,
          mtime: stat.mtime,
        }
        if (!commitOpenedTab(tab, groupId, options?.index, temporary, request.token, options?.navigation)) return
        useWorkspace.getState().setActiveRoot(root)
        revealOpened(tab)
        if (!options?.keepDiffs) await closeDiffsFor(root, rel)
        return
      }

      const payload = await api.readFile(root, rel).catch(handleOpenReadError)
      if (!isCurrentOpenRequest(request)) return
      if (!payload && !options?.quiet && !options?.navigation && pagedText.test(rel)) {
        skipFailedPreview()
        showViewer({ kind: 'log', root, rel })
        return
      }
      if (!payload || payload.binary) {
        skipFailedPreview()
        if (!options?.quiet && !options?.navigation) await api.revealInFinder(root, rel)
        return
      }
      const tier = tierFor(payload.size)
      const settings = useSettings.getState()
      const readOnly = tier === 'preview'
      const meta = detectTextMeta(payload.content)
      const conflicted = await isConflictedFile(root, rel, payload.content)
      if (!isCurrentOpenRequest(request)) return
      const state = await createFileState({
        id,
        root,
        rel,
        content: payload.content,
        tier,
        readOnly,
        conflicted,
        tabSize: meta.indentSize ?? settings.tabSize,
        useTabs: meta.useTabs,
        wordWrap: settings.wordWrap,
        inlineBlame: settings.inlineBlame,
      }, () => isCurrentOpenRequest(request) && !get().tabs.some(tab => tab.id === id))
      if (!isCurrentOpenRequest(request)) {
        discardPreparedTab(id, request.token)
        return
      }
      const tab: Tab = {
        id,
        root,
        kind: 'file',
        rel,
        name: basename(rel),
        dirty: false,
        readOnly,
        tier,
        pinned: false,
        temporary,
        size: payload.size,
        mtime: payload.mtime,
        eol: meta.eol,
        indentSize: meta.indentSize,
        useTabs: meta.useTabs,
      }
      if (!commitOpenedTab(tab, groupId, options?.index, temporary, request.token, options?.navigation)) return
      useWorkspace.getState().setActiveRoot(root)
      revealOpened(tab)
      useBlame.getState().scheduleFetch(tab)
      // 打开文件就关掉同一文件的差异标签页：差异只是预览，编辑时不再并排留着
      if (!options?.keepDiffs) await closeDiffsFor(root, rel)
      // Unmerged file: land on the first conflict after opening, the gutter marks the rest
      if (!options?.navigation && conflicted && isCurrentOpenRequest(request) && get().activeId === id) {
        const blocks = state?.field(conflictField, false)
        if (blocks && blocks.length > 0) {
          set({
            reveal: { tabId: id, line: blocks[0].startLine, col: 1, nonce: Date.now() },
          })
        }
      }
    } catch (e) {
      if (!get().tabs.some((tab) => tab.id === id)) discardPreparedTab(id, request.token)
      skipFailedPreview()
      if (!options?.quiet && isCurrentOpenRequest(request)) {
        useUi.getState().toast(errorText(e), 'error')
      }
    } finally {
      finishOpenRequest(request)
    }
  },

  openFileInGroup: async (root, rel, groupId, index) => {
    await get().openFile(root, rel, { groupId, index, temporary: false })
    // Opening may be async (read + build EditorState) and the active pane can change meanwhile;
    // a drop means "open in the pane it landed in", so pin the target pane once more here.
    const state = get()
    const id = fileTabId(root, rel)
    if (!state.tabs.some((t) => t.id === id)) return
    const group = state.groups.find((g) => g.id === groupId)
    if (!group) return
    if (!group.order.includes(id)) {
      changeLayout({
        groups: openInGroup(state.groups, groupId, id),
        activeGroupId: groupId,
        activeId: id,
      })
      return
    }
    if (state.activeGroupId !== groupId || group.activeId !== id) {
      changeLayout({ groups: patchGroup(state.groups, groupId, id), activeGroupId: groupId, activeId: id })
    }
  },

  openWelcome: () => {
    const id = WELCOME_TAB_ID
    const existing = get().tabs.find((t) => t.id === id)
    if (existing) {
      get().activate(id)
      return
    }
    const groupId = get().activeGroupId
    const tab: Tab = {
      id,
      root: '',
      kind: 'welcome',
      rel: '',
      // Titles stay out of state: welcome / settings / diff names are resolved from the current language at render
      name: '',
      dirty: false,
      readOnly: true,
      tier: 'full',
      pinned: false,
      temporary: false,
      mtime: 0,
    }
    changeLayout({
      tabs: [...get().tabs, tab],
      activeId: id,
      groups: openInGroup(get().groups, groupId, id),
    })
  },

  openSettings: () => {
    const id = SETTINGS_TAB_ID
    const existing = get().tabs.find((t) => t.id === id)
    if (existing) {
      get().activate(id)
      return
    }
    const groupId = get().activeGroupId
    const tab: Tab = {
      id,
      root: '',
      kind: 'settings',
      rel: '',
      name: '',
      dirty: false,
      readOnly: true,
      tier: 'full',
      pinned: false,
      temporary: false,
      mtime: 0,
    }
    changeLayout({
      tabs: [...get().tabs, tab],
      activeId: id,
      groups: openInGroup(get().groups, groupId, id),
    })
  },

  openGitSettings: (root) => {
    if (!useWorkspace.getState().roots.some(item => item.id === root && item.isGitRepo)) return
    const id = `git-settings:${root}`
    if (get().tabs.some(tab => tab.id === id)) { get().activate(id); return }
    const groupId = resolveGroupId(undefined)
    const tab: Tab = { id, root, kind: 'settings', rel: '', name: '', dirty: false, readOnly: true,
      tier: 'full', pinned: false, temporary: false, mtime: 0 }
    changeLayout({ tabs: [...get().tabs, tab], activeId: id, activeGroupId: groupId, groups: openInGroup(get().groups, groupId, id) })
  },

  openGitGraph: (root) => {
    if (!useWorkspace.getState().roots.some(item => item.id === root && item.isGitRepo)) return
    const id = `git-graph:${root}`
    if (get().tabs.some(tab => tab.id === id)) { get().activate(id); return }
    const groups = get().groups
    const groupId = resolveGroupId(undefined)
    const tab: Tab = { id, root, kind: 'git-graph', rel: '', name: '', dirty: false, readOnly: true,
      tier: 'preview', pinned: false, temporary: false, mtime: 0 }
    changeLayout({ tabs: [...get().tabs, tab], activeId: id, activeGroupId: groupId, groups: openInGroup(groups, groupId, id) })
  },

  openRecentFile: (root) => {
    const { activeId, groups, activeGroupId } = get()
    if (activeId === `git-graph:${root}`) {
      const group = groups.find(item => item.id === activeGroupId)
      if (!group) return false
      const previous = group.graphReturnId && group.order.includes(group.graphReturnId)
        ? group.graphReturnId
        : [...get().tabs].reverse().find(tab =>
            tab.root === root && tab.kind === 'file' && !tab.external && group.order.includes(tab.id))?.id
      if (!previous) return false
      get().activate(previous, group.id)
      return true
    }
    const tab = [...get().tabs].reverse().find(item => item.root === root && item.kind === 'file' && !item.external)
    if (!tab) return false
    get().activate(tab.id)
    return true
  },

  openChat: (chatId, root, title, background = false) => {
    const tab = chatTab(chatId, root, title)
    const { id } = tab
    const state = get()
    const existing = state.tabs.find((t) => t.id === id)
    if (existing) {
      if (!background) get().activate(id)
      if (existing.name !== title) get().setTabName(id, title)
      return
    }
    const groupId = state.activeGroupId
    if (background && state.activeId) {
      set({
        tabs: [...state.tabs, tab],
        groups: state.groups.map(group => group.id === groupId
          ? { ...group, order: [...group.order, id] } : group),
      })
      return
    }
    changeLayout({
      tabs: [...get().tabs, tab],
      activeId: id,
      groups: openInGroup(get().groups, groupId, id),
    })
    if (root) useWorkspace.getState().setActiveRoot(root)
  },

  openChatInRight: (chatId, root, title) => {
    const id = `chat:${chatId}`
    const state = get()
    const existing = state.tabs.find((tab) => tab.id === id)
    const tab: Tab = existing ?? {
      id,
      root,
      kind: 'chat',
      rel: '',
      name: title,
      dirty: false,
      readOnly: true,
      tier: 'full',
      pinned: false,
      temporary: false,
      mtime: 0,
    }
    const tabs = existing
      ? state.tabs.map((current) =>
          current.id === id && current.name !== title ? { ...current, name: title } : current,
        )
      : [...state.tabs, tab]
    if (state.tabs.length === 0) {
      const primary: TabGroup =
        state.groups.find((group) => group.id === 'primary') ??
        ({ id: 'primary', activeId: null, order: [] } satisfies TabGroup)
      changeLayout({
        tabs,
        groups: [{ ...primary, activeId: id, order: [id] }],
        activeId: id,
        activeGroupId: 'primary',
        splitOrientation: null,
      })
      if (root) useWorkspace.getState().setActiveRoot(root)
      return
    }
    const isNewSplit = state.groups.length < 2
    const primary = state.groups.find((group) => group.id === 'primary') ?? state.groups[0]
    const groups = isNewSplit
      ? [primary, { id: 'secondary', activeId: id, order: [id] } satisfies TabGroup]
      : openInGroup(state.groups, 'secondary', id)
    changeLayout({
      tabs,
      groups,
      activeId: id,
      activeGroupId: 'secondary',
      splitOrientation: 'row',
      // A first chat split favors code; an existing split keeps the user's current draggable width.
      ...(isNewSplit ? { splitRatio: CHAT_SPLIT_RATIO } : {}),
    })
    if (root) useWorkspace.getState().setActiveRoot(root)
  },

  openChatForHistory: (chatId, root, title) => {
    const id = `chat:${chatId}`
    const state = get()
    const existing = state.tabs.find((tab) => tab.id === id)
    if (existing) {
      get().activate(id)
      if (existing.name !== title) get().setTabName(id, title)
      if (root) useWorkspace.getState().setActiveRoot(root)
      return
    }
    // A normal first open keeps the familiar file-left/chat-right split. Once a split exists, a
    // history chat belongs beside other chats instead of replacing the focused pane's arrangement.
    if (state.groups.length < 2) {
      get().openChatInRight(chatId, root, title)
      return
    }
    const hasChat = (group: TabGroup) => group.order.some((tabId) =>
      state.tabs.find((tab) => tab.id === tabId)?.kind === 'chat')
    const primary = state.groups.find((group) => group.id === 'primary') ?? state.groups[0]
    const secondary = state.groups.find((group) => group.id === 'secondary')
    const target = hasChat(primary) ? primary : secondary && hasChat(secondary) ? secondary : primary
    changeLayout({
      tabs: [...state.tabs, chatTab(chatId, root, title)],
      groups: openInGroup(state.groups, target.id, id),
      activeId: id,
      activeGroupId: target.id,
    })
    if (root) useWorkspace.getState().setActiveRoot(root)
  },

  replaceChatTab: (previousChatId, chatId, root, title) => {
    const previousId = `chat:${previousChatId}`
    const id = `chat:${chatId}`
    const state = get()
    const previous = state.tabs.find(tab => tab.id === previousId && tab.kind === 'chat' && tab.root === root)
    if (!previous || state.tabs.some(tab => tab.id === id) || agentBridge.isChatRunning(previousChatId)) return false
    const group = state.groups.find(group => group.id === state.activeGroupId && group.order.includes(previousId)) ??
      state.groups.find(group => group.order.includes(previousId))
    if (!group) return false
    changeLayout({
      tabs: state.tabs.map(tab => tab.id === previousId ? { ...tab, id, name: title } : tab),
      groups: state.groups.map(current => ({ ...current,
        order: current.order.map(tabId => tabId === previousId ? id : tabId),
        activeId: current.id === group.id || current.activeId === previousId ? id : current.activeId,
      })),
      activeId: id,
      activeGroupId: group.id,
    })
    useWorkspace.getState().setActiveRoot(root)
    return true
  },

  setTabName: (id, name) => {
    set({ tabs: get().tabs.map((tab) => (tab.id === id ? { ...tab, name } : tab)) })
  },

  openUntitled: (options) => {
    const groupId = resolveGroupId(options?.groupId)
    const used = new Set(get().tabs.filter(tab => tab.kind === 'untitled' && !tab.recoveredFrom).map(tab => tab.seq))
    let seq = options?.seq ?? 1
    if (!Number.isSafeInteger(seq) || seq < 1 || used.has(seq)) seq = 1
    while (used.has(seq)) seq++
    const id = `untitled:${++untitledCounter}`
    const text = options?.text ?? ''
    const tab: Tab = {
      id,
      root: '',
      kind: 'untitled',
      rel: '',
      // The title is resolved at render time (tabTitle), so switching language renames it
      name: '',
      dirty: false,
      readOnly: false,
      tier: 'full',
      pinned: false,
      temporary: false,
      seq,
      recoveredFrom: options?.recoveredFrom,
      size: text.length,
      mtime: 0,
    }
    // The EditorState is built by EditorHost on mount (editor/openState): creating one here too would race
    // with it and could mount the empty draft. The seed text waits for that first build instead.
    if (text || options?.recoveredFrom) untitledSeed.set(id, text)
    changeLayout({
      tabs: [...get().tabs, tab],
      activeId: id,
      activeGroupId: groupId,
      groups: openInGroup(get().groups, groupId, id),
      cursors: { ...get().cursors, [id]: { line: 1, col: 1 } },
    })
    if (text || options?.recoveredFrom) get().markDirty(id)
    return id
  },

  saveAs: async (id) => {
    const tab = get().tabs.find((t) => t.id === id)
    if (!tab || tab.kind !== 'untitled') return false
    const document = recoveryDocument(id)
    if (tab.recoveredFrom && document === undefined) return false
    const text = document?.toString() ?? ''
    // The dialog and disk write can outlive the snapshot. Never discard newer edits.
    const unchanged = () => get().tabs.some(item => item.id === id)
      && (recoveryDocument(id)?.toString() ?? '') === text
    const suggested = untitledName(tab.seq)
    const current = activeRoot()
    let picked: string | null = null
    try {
      picked = await saveDialog({
        // No project: let the native dialog start at its own last location.
        ...(current ? { defaultPath: `${current.id}/${suggested}` } : {}),
        title: t('dialog.saveAs.title'),
      })
    } catch (e) {
      useUi.getState().toast(errorText(e), 'error')
      return false
    }
    if (!picked || !unchanged()) return false

    const inside = resolveFileOpenDestination(picked, useWorkspace.getState().roots)
    if (inside.kind === 'workspace') {
      try {
        const dir = dirname(inside.rel)
        // Nested target folder: create_dir_all, and an existing folder is not an error
        if (dir) await api.createEntry(inside.root, dir, 'dir').catch(() => {})
        await api.writeFile(inside.root, inside.rel, text)
      } catch (e) {
        useUi.getState().toast(errorText(e), 'error')
        return false
      }
      if (!unchanged()) return false
      // The buffer becomes a normal file: close it and open the file from disk (language pack, EOL, blame)
      await get().close(id, true)
      await useWorkspace.getState().refreshDir(inside.root, dirname(inside.rel)).catch(() => {})
      useFileIndex.getState().invalidate(inside.root)
      signals.onSaved(inside.root, inside.rel)
      await get().openFile(inside.root, inside.rel, { temporary: false })
      useUi.getState().toast(t('toast.savedAs', { name: inside.rel }), 'success')
      return true
    }

    // Outside every project: grant exactly this file, write through the same root/rel contract,
    // then keep it open as an external tab that saves in place from now on.
    let externalPath: string
    try {
      const granted = await api.grantFile(picked)
      await api.writeFile(granted.path, '', text)
      externalPath = granted.path
    } catch (e) {
      useUi.getState().toast(errorText(e), 'error')
      return false
    }
    if (!unchanged()) return false
    await get().close(id, true)
    await get().openExternalFile(externalPath)
    useUi.getState().toast(t('toast.savedAs', { name: basename(externalPath) }), 'success')
    return true
  },

  restoreUntitledDrafts: () => {
    for (const draft of loadUntitledDrafts()) {
      if (!draft.text.trim()) continue
      get().openUntitled({ text: draft.text, seq: draft.seq })
    }
  },

  applyRestoredMeta: (id, meta) => {
    const tab = get().tabs.find((t) => t.id === id)
    // Only a tab that was never read needs it, and only while it is still clean: an edited tab's meta must not
    // be replaced by what the disk happens to hold
    if (!tab || tab.kind !== 'file' || tab.eol !== undefined || tab.dirty) return
    set({
      tabs: get().tabs.map((t) =>
        t.id === id
          ? {
              ...t,
              size: meta.size,
              mtime: meta.mtime,
              eol: meta.eol,
              indentSize: meta.indentSize,
              useTabs: meta.useTabs,
              tier: meta.tier,
              readOnly: t.readOnly || meta.tier === 'preview',
            }
          : t,
      ),
    })
  },

  toggleWordWrap: (id) => {
    const state = get()
    const tabId = id ?? state.activeId
    if (!tabId) return
    const tab = state.tabs.find((t) => t.id === tabId)
    if (!tab) return
    if (tab.kind !== 'file' && tab.kind !== 'untitled') return
    // Large files never wrap (see wrapCompartment): flipping it would write a setting that does nothing
    if (tab.tier !== 'full') {
      useUi.getState().toast(t('toast.wordWrapUnavailable'), 'info')
      return
    }
    const next = !(tab.wordWrap ?? useSettings.getState().wordWrap)
    set({ tabs: state.tabs.map((t) => (t.id === tabId ? { ...t, wordWrap: next } : t)) })
    applyWordWrap(tabId, next)
  },

  openAt: async (root, rel, line, col, length, options) => {
    const id = fileTabId(root, rel)
    const sameFile = get().activeId === id
    await get().openFile(root, rel, options?.temporary === false ? { temporary: false } : undefined)
    // A cross-file open already recorded its source. Don't add a spurious stop at line one.
    revealLocation({ tabId: id, line, col, length, caret: options?.caret, nonce: Date.now() }, sameFile)
  },

  openDiff: async (root, rel, staged) => {
    const id = diffTabId(root, rel, staged)
    // Every explicit open is a request to land on the first change, including a tab that is already open.
    const reveal = { ...(get().diffReveal ?? {}) }
    reveal[id] = (reveal[id] ?? 0) + 1
    const existing = get().tabs.find((t) => t.id === id)
    if (existing) {
      const groupId = resolveGroupId(undefined)
      changeLayout({ activeId: id, activeGroupId: groupId, groups: openInGroup(get().groups, groupId, id), diffReveal: reveal })
      return
    }
    const groupId = resolveGroupId(undefined)
    // DiffView fetches the patch itself (full-context diff) on demand; here we only create the tab
    const tab: Tab = {
      id,
      root,
      kind: 'diff',
      rel,
      name: basename(rel),
      dirty: false,
      readOnly: true,
      tier: 'preview',
      pinned: false,
      temporary: false,
      staged,
      mtime: 0,
    }
    changeLayout({
      tabs: [...get().tabs, tab],
      activeId: id,
      activeGroupId: groupId,
      groups: openInGroup(get().groups, groupId, id),
      diffReveal: reveal,
    })
  },

  switchDiffToFile: async (diffTabId, scrollRatio) => {
    const state = get()
    const tab = state.tabs.find((t) => t.id === diffTabId)
    if (!tab || tab.kind !== 'diff') return
    const fileId = fileTabId(tab.root, tab.rel)
    // Hand the position over before opening: the editor's mount effect (which applies it) may run
    // before this await resolves. A failed open drops it again below.
    handOffScrollRatio(fileId, scrollRatio)
    // Take the diff's slot in the same pane: the file view replaces it instead of hopping to another tab
    const owner = state.groups.find((g) => g.order.includes(diffTabId))
    const index = owner ? owner.order.indexOf(diffTabId) : undefined
    // keepDiffs: another diff of the same file (staged vs unstaged) is still worth reading
    await get().openFile(tab.root, tab.rel, {
      quiet: true,
      keepDiffs: true,
      groupId: owner?.id,
      index,
      temporary: false,
    })
    if (!get().tabs.some((t) => t.id === fileId)) dropScrollRatio(fileId)
    // No file view to replace it with (deleted / folder / too large): the tab has nothing left to show
    await get().close(diffTabId)
  },

  /** Only a confirmed manual reload may replace a dirty buffer. Search replacement is disk-only. */
  reload: async (root, rel, options) => {
    const id = fileTabId(root, rel)
    const tab = get().tabs.find((t) => t.id === id)
    if (!tab || tab.kind !== 'file') return
    const read = Symbol()
    const original = getEditorState(id)?.doc
    const key = fileSaveKey(root, rel)
    diskReads.set(tab, read)
    const owns = () => diskReads.get(tab) === read && get().tabs.includes(tab) &&
      !suspendedSaves.has(key) && !pendingWrites.has(key)
    const unchanged = () => owns() && getEditorState(id)?.doc === original
    try {
      if ((options?.silent && tab.dirty) || !owns()) return
      const payload = await api.readFile(root, rel)
      if (!unchanged() || payload.binary) return
      const settings = useSettings.getState()
      const tier = tierFor(payload.size)
      const meta = detectTextMeta(payload.content)
      const state = await createFileState({
        id,
        root,
        rel: tabFileRel(tab),
        content: payload.content,
        tier,
        readOnly: tier === 'preview',
        conflicted: !tab.external && await isConflictedFile(root, rel, payload.content),
        importLinks: !tab.external,
        tabSize: meta.indentSize ?? settings.tabSize,
        useTabs: meta.useTabs,
        wordWrap: tab.wordWrap ?? settings.wordWrap,
        inlineBlame: settings.inlineBlame,
        // A background reload never mounts the view, so the rebuilt state must carry the remembered caret
        // itself or the tab snaps back to line 1 before it is next opened.
        cursor: get().cursors[id],
      }, unchanged)
      if (!state || !owns() || getEditorState(id)?.doc !== state.doc) return
      applyActiveState(id, state)
      set({
        tabs: get().tabs.map((t) =>
          t.id === id
            ? {
                ...t,
                dirty: false,
                diskChanged: false,
                mtime: payload.mtime,
                size: payload.size,
                tier,
                readOnly: tier === 'preview',
                eol: meta.eol,
                indentSize: meta.indentSize,
                useTabs: meta.useTabs,
              }
            : t,
        ),
        stateEpoch: get().stateEpoch + 1,
      })
      // A manual "Reload from disk" keeps the reader's position: the state swap restores the visible line.
      if (!tab.external) {
        useBlame.getState().invalidate(id)
        useBlame.getState().scheduleFetch({ ...tab, mtime: payload.mtime })
      }
    } catch (e) {
      if (owns()) useUi.getState().toast(errorText(e), 'error')
    } finally {
      // A replacement can finish while typing. Pause auto-save before it can undo the disk edit.
      const live = get().tabs.find(item => item.id === id)
      if (diskReads.get(tab) === read && live?.dirty && live.mtime === tab.mtime) {
        if (options?.silent && get().flagDiskChanged(id)) useUi.getState().toast(t('toast.diskChanged'), 'warning')
        else if (!options?.silent && live === tab && getEditorState(id)?.doc !== original) {
          useUi.getState().toast(t('diskCompare.stale'), 'warning')
        }
      }
    }
  },

  activate: (id, groupId, direction) => {
    const tab = get().tabs.find((t) => t.id === id)
    if (!tab) return
    const state = get()
    const { groups, activeGroupId } = state
    // Activate in the pane that was clicked; without one, prefer the focused pane (a file can be in both)
    const target =
      groupId && groups.some((g) => g.id === groupId && g.order.includes(id))
        ? groupId
        : groups.some((g) => g.id === activeGroupId && g.order.includes(id))
          ? activeGroupId
          : groups.find((g) => g.order.includes(id))?.id
    if (!target) return
    changeLayout({ activeId: id, activeGroupId: target, groups: patchGroup(groups, target, id) }, direction)
    // A chat belongs to the project it was started in: follow its root, but never reveal a tree row
    if (tab.kind === 'chat') {
      if (tab.root) useWorkspace.getState().setActiveRoot(tab.root)
      return
    }
    // Welcome / settings / untitled have no file to reveal: do not touch the project or tree.
    if (
      tab.kind === 'welcome' ||
      tab.kind === 'settings' ||
      tab.kind === 'untitled'
    )
      return
    // External files belong to no project either (their root is a file path, not a workspace).
    // Restored external tabs already receive their saved cursor in createFileState (openState.ts);
    // emitting a reveal on every activation would overwrite the user's scroll position.
    if (tab.external) return
    useWorkspace.getState().setActiveRoot(tab.root)
    revealInTree(tab)
    // A cache hit is a no-op; a tab whose blame was invalidated by a background reload refetches when activated
    if (tab.kind === 'file') useBlame.getState().scheduleFetch(tab)
  },

  activateOffset: (delta) => {
    const { groups, activeGroupId, tabs } = get()
    const group = groups.find((g) => g.id === activeGroupId)
    const list = groupTabs(tabs, group)
    if (list.length === 0) return
    const index = list.findIndex((t) => t.id === group?.activeId)
    const next = list[(index + delta + list.length) % list.length]
    if (next) get().activate(next.id, activeGroupId)
  },

  setActiveGroup: (id) => {
    const state = get()
    if (!state.groups.some((g) => g.id === id)) return
    if (state.activeGroupId === id) return
    changeLayout({ activeGroupId: id, activeId: deriveActiveId(state.groups, id) })
  },

  setSplitRatio: (ratio) => {
    set({ splitRatio: Math.min(SPLIT_RATIO_MAX, Math.max(SPLIT_RATIO_MIN, ratio)) })
  },

  toggleMarkdownPreview: (groupId, tabId) => {
    const state = get()
    const group = state.groups.find((g) => g.id === groupId)
    const tab = state.tabs.find((t) => t.id === tabId)
    if (!group?.order.includes(tabId) || tab?.kind !== 'file' || !isMarkdownPath(tab.rel)) return
    const markdownPreview = { ...(group.markdownPreview ?? {}) }
    if (Object.hasOwn(markdownPreview, tabId)) delete markdownPreview[tabId]
    else markdownPreview[tabId] = MARKDOWN_PREVIEW_RATIO_DEFAULT
    set({
      groups: state.groups.map((g) =>
        g.id === groupId
          ? {
              ...g,
              markdownPreview:
                Object.keys(markdownPreview).length > 0 ? markdownPreview : undefined,
            }
          : g,
      ),
    })
  },

  setMarkdownPreviewRatio: (groupId, tabId, ratio) => {
    const state = get()
    const group = state.groups.find((g) => g.id === groupId)
    if (!group?.markdownPreview || !Object.hasOwn(group.markdownPreview, tabId)) return
    const next = Math.min(
      MARKDOWN_PREVIEW_RATIO_MAX,
      Math.max(MARKDOWN_PREVIEW_RATIO_MIN, ratio),
    )
    if (group.markdownPreview[tabId] === next) return
    set({
      groups: state.groups.map((g) =>
        g.id === groupId
          ? { ...g, markdownPreview: { ...(g.markdownPreview ?? {}), [tabId]: next } }
          : g,
      ),
    })
  },

  split: async (orientation, move) => {
    const state = get()
    const primary = state.groups[0]
    // There is a focused-pane concept: split / move acts on the pane the user is looking at
    const activeId =
      state.groups.find((g) => g.id === state.activeGroupId)?.activeId ?? primary.activeId
    if (state.tabs.some(tab => tab.id === activeId && tab.kind === 'git-graph')) return
    if (activeId) get().promoteTab(activeId)

    if (state.groups.length > 1) {
      // Already split: just change orientation; "split and move" moves the current tab to the opposite pane (max two)
      set({ splitOrientation: orientation })
      if (move && activeId) {
        const targetGroup: TabGroupId = state.activeGroupId === 'secondary' ? 'primary' : 'secondary'
        get().moveTabToGroup(activeId, targetGroup)
      }
      return
    }

    // ⌘\ default: the current file fills both panes with live sync. The mirror state waits on the language pack,
    // so build it before switching layout or the secondary's first frame is blank (and stays blank on error).
    if (!move && activeId) {
      const tab = state.tabs.find((t) => t.id === activeId)
      if (tab?.kind === 'file') await prewarmMirrorState(tab)
    }

    // Prewarm is async: another file may have opened / the tab may have closed, so re-snapshot
    const latest = get()
    if (latest.groups.length > 1 || latest.activeId?.startsWith('git-graph:')) return
    const latestPrimary = latest.groups[0]
    const targetId =
      latest.groups.find((g) => g.id === latest.activeGroupId)?.activeId ?? latestPrimary.activeId

    const secondary: TabGroup = { id: 'secondary', activeId: null, order: [] }
    let nextPrimary = latestPrimary

    if (move) {
      if (!targetId) return
      nextPrimary = remainingGroup(latestPrimary, new Set([targetId]))
      secondary.order = [targetId]
      secondary.activeId = targetId
    } else if (targetId) {
      secondary.order = [targetId]
      secondary.activeId = targetId
      nextPrimary = { ...latestPrimary, activeId: targetId }
    }

    set({
      groups: [nextPrimary, secondary],
      activeGroupId: 'secondary',
      splitOrientation: orientation,
      activeId: secondary.activeId,
    })
  },

  unsplit: () => {
    const { groups } = get()
    if (groups.length < 2) return
    const merged = mergeGroups(groups)
    set({
      groups: merged,
      activeGroupId: 'primary',
      splitOrientation: null,
      activeId: merged[0].activeId,
    })
  },

  moveTab: (groupId, from, to) => {
    const state = get()
    const group = state.groups.find((g) => g.id === groupId)
    if (!group) return
    const order = [...group.order]
    if (from === to || from < 0 || to < 0 || from >= order.length || to >= order.length) return
    const byId = new Map(state.tabs.map((t) => [t.id, t]))
    const pinnedCount = order.filter((id) => byId.get(id)?.pinned).length
    const isPinned = Boolean(byId.get(order[from])?.pinned)
    const minTo = isPinned ? 0 : pinnedCount
    const maxTo = isPinned ? pinnedCount - 1 : order.length - 1
    const clampedTo = Math.max(minTo, Math.min(maxTo, to))
    if (clampedTo === from) return
    const [moved] = order.splice(from, 1)
    order.splice(clampedTo, 0, moved)
    set({ groups: state.groups.map((g) => (g.id === groupId ? { ...g, order } : g)) })
  },

  moveTabToGroup: (id, target, index) => {
    const state = get()
    if (state.groups.length < 2) return
    const tab = state.tabs.find((t) => t.id === id)
    if (!tab || tab.kind === 'git-graph') return
    const source = state.groups.find((g) => g.id !== target)
    const dest = state.groups.find((g) => g.id === target)
    if (!source || !dest) return
    if (dest.order.includes(id) && !source.order.includes(id)) return
    get().promoteTab(id)

    const destOrder = dest.order.filter((x) => x !== id)
    const at = Math.max(0, Math.min(index ?? destOrder.length, destOrder.length))
    destOrder.splice(at, 0, id)

    const movedPreviewRatio = source.markdownPreview?.[id]
    const groups = state.groups.map((g) => {
      if (g.id === target) {
        const markdownPreview =
          movedPreviewRatio !== undefined && !Object.hasOwn(g.markdownPreview ?? {}, id)
            ? { ...(g.markdownPreview ?? {}), [id]: movedPreviewRatio }
            : g.markdownPreview
        return { ...g, order: destOrder, activeId: id, markdownPreview }
      }
      if (g.id === source.id) return remainingGroup(g, new Set([id]))
      return g
    })
    // After the move the mirror state is dead if only one pane shows it
    if (groups.filter((g) => g.order.includes(id)).length <= 1) dropEditorState(mirrorKey(id))
    // Dragging the last tab out of a pane empties it: collapse that pane too
    const layout = settleLayout(groups, target, get().splitOrientation)
    set({
      groups: layout.groups,
      activeGroupId: layout.activeGroupId,
      splitOrientation: layout.split,
      activeId: deriveActiveId(layout.groups, layout.activeGroupId),
    })
  },

  close: async (id, force = false) => {
    const tab = get().tabs.find((t) => t.id === id)
    if (!tab) return
    if (tab.kind === 'chat') {
      await closeMany([id], force)
      return
    }
    if (tab.dirty && !force) {
      const choice = await useUi.getState().confirmUnsaved({
        title: t('dialog.unsaved.title'),
        message: t('dialog.unsaved.message', { name: tabTitle(tab) }),
      })
      if (choice === 'cancel') return
      if (choice === 'save') {
        if (tab.kind === 'diff') await saveDiffDraft(tab.id)
        else await get().save(tab.id)
        // A failed write must keep the tab open; Discard is the explicit way to lose changes.
        if (get().tabs.find((candidate) => candidate.id === id)?.dirty) return
      }
    }
    cancelAutoSave(id)
    untitledSeed.delete(id)
    dropEditorState(id)
    forgetScrollForTab(id)
    useBlame.getState().invalidate(id)
    const tabs = get().tabs.filter((t) => t.id !== id)
    // When split, an emptied pane is collapsed right away
    const layout = settleLayout(
      settleGroups(get().groups, new Set([id])),
      get().activeGroupId,
      get().splitOrientation,
    )
    const cursors = { ...get().cursors }
    delete cursors[id]
    const diffReveal = { ...(get().diffReveal ?? {}) }
    delete diffReveal[id]
    const groupId =
      groupOfTab(get().groups, get().activeGroupId, id)?.id ?? get().activeGroupId
    changeLayout({
      tabs,
      groups: layout.groups,
      activeGroupId: layout.activeGroupId,
      splitOrientation: layout.split,
      activeId: deriveActiveId(layout.groups, layout.activeGroupId),
      cursors,
      diffReveal,
      // Remember it for ⌘⇧T one-by-one restore (including caret position)
      closedTabs: pushClosed(get().closedTabs, tab, groupId, get().cursors[id]),
    }, 'close')
    // The buffer is gone (closed, or saved to disk by saveAs): its hot-exit draft must not come back
    if (tab.kind === 'untitled') flushUntitledDrafts(collectUntitledDrafts())
  },

  closeIn: async (id, groupId) => {
    const state = get()
    const tab = state.tabs.find((t) => t.id === id)
    if (!tab) return
    if (tab.kind === 'chat' && agentBridge.isChatRunning(tab.id.slice('chat:'.length))) return
    const owners = groupsWith(state.groups, id)
    if (!owners.includes(groupId)) return
    // Still open in the other pane: remove only from this one, unsaved content and the other pane untouched
    if (owners.length > 1) {
      const groups = settleGroups(state.groups, new Set([id]), groupId)
      // Only one pane shows it now, so the mirror state is unneeded (the other pane uses the primary state)
      if (groups.filter((g) => g.order.includes(id)).length <= 1) {
        dropEditorState(mirrorKey(id))
      }
      const layout = settleLayout(groups, state.activeGroupId, state.splitOrientation)
      changeLayout({
        groups: layout.groups,
        activeGroupId: layout.activeGroupId,
        splitOrientation: layout.split,
        activeId: deriveActiveId(layout.groups, layout.activeGroupId),
      }, 'close')
      return
    }
    if (tab.kind === 'chat') await closeMany([id], false, groupId)
    else await get().close(id)
  },

  closeActive: async () => {
    const state = get()
    const group = state.groups.find((g) => g.id === state.activeGroupId)
    const id = group?.activeId ?? null
    if (id) await get().closeIn(id, state.activeGroupId)
  },

  closeAll: async (options) => {
    const state = get()
    const ids = groupTabs(state.tabs, state.groups.find((g) => g.id === state.activeGroupId)).map(
      (t) => t.id,
    )
    if (ids.length === 0) return
    await closeMany(ids, options?.force, state.activeGroupId)
  },

  closeTabs: async (ids, options) => {
    await closeMany(ids, options?.force)
  },

  closeEverything: async (options) => {
    const ids = get().tabs.map((t) => t.id)
    // Close without a groupId: remove from every pane, so a split is cleaned too
    if (ids.length > 0 && !(await closeMany(ids, options?.force))) return
    // Tabs in the reopen stack belong to the previous project: ⌘⇧T must not bring them back
    set({ closedTabs: [], navigation: { back: [], forward: [] } })
  },

  closeOthers: async (id, options) => {
    const state = get()
    const group = groupOfTab(state.groups, state.activeGroupId, id)
    if (!group) return
    const ids = groupTabs(state.tabs, group)
      .filter((t) => t.id !== id && !t.pinned)
      .map((t) => t.id)
    if (ids.length === 0) return
    const closed = await closeMany(ids, options?.force, group.id)
    // After closing the others, bring the clicked one to front (cancel leaves the active tab alone)
    if (closed) get().activate(id, group.id)
  },

  closeRight: async (id, options) => {
    const state = get()
    const group = groupOfTab(state.groups, state.activeGroupId, id)
    if (!group) return
    const list = groupTabs(state.tabs, group)
    const index = list.findIndex((t) => t.id === id)
    if (index < 0) return
    const ids = list
      .slice(index + 1)
      .filter((t) => !t.pinned)
      .map((t) => t.id)
    if (ids.length === 0) return
    await closeMany(ids, options?.force, group.id)
  },

  closeLeft: async (id, options) => {
    const state = get()
    const group = groupOfTab(state.groups, state.activeGroupId, id)
    if (!group) return
    const list = groupTabs(state.tabs, group)
    const index = list.findIndex((t) => t.id === id)
    if (index <= 0) return
    const ids = list
      .slice(0, index)
      .filter((t) => !t.pinned)
      .map((t) => t.id)
    if (ids.length === 0) return
    await closeMany(ids, options?.force, group.id)
  },

  closeUnmodified: async (options) => {
    const state = get()
    const group = state.groups.find((g) => g.id === state.activeGroupId)
    const ids = groupTabs(state.tabs, group)
      .filter(isUnmodifiedCloseTarget)
      .map((t) => t.id)
    if (ids.length === 0) return
    await closeMany(ids, options?.force, state.activeGroupId)
  },

  reopenClosed: async () => {
    const closed = get().closedTabs
    const last = closed[closed.length - 1]
    if (!last) return
    set({ closedTabs: closed.slice(0, -1) })
    const { tab } = last
    if (tab.external) {
      try {
        // Re-grant after a restart / window recreation; a moved or deleted file stays closed.
        const info = await api.grantFile(tab.root)
        await get().openExternalFile(info.path, { groupId: last.groupId })
        const reopened = get().tabs.find((t) => t.id === fileTabId(info.path, ''))
        if (reopened && last.cursor) {
          set({
            reveal: {
              tabId: reopened.id,
              line: last.cursor.line,
              col: last.cursor.col,
              nonce: Date.now(),
              caret: true,
            },
          })
        }
      } catch (e) {
        useUi.getState().toast(errorText(e), 'error')
      }
      return
    }
    try {
      await api.statFile(tab.root, tab.rel)
    } catch {
      useUi.getState().toast(t('toast.fileGone', { name: tab.rel }), 'error')
      return
    }
    await get().openFile(tab.root, tab.rel, { groupId: last.groupId, temporary: false })
    const reopened = get().tabs.find((t) => t.root === tab.root && t.rel === tab.rel)
    if (reopened && last.cursor) {
      // Restore the caret from before close (EditorHost clamps it if the file got shorter)
      set({
        reveal: {
          tabId: reopened.id,
          line: last.cursor.line,
          col: last.cursor.col,
          nonce: Date.now(),
          caret: true,
        },
      })
    }
  },

  promoteTab: (id) => {
    const tab = get().tabs.find((t) => t.id === id)
    if (!tab?.temporary) return
    set({
      tabs: get().tabs.map((t) => (t.id === id ? { ...t, temporary: false } : t)),
    })
  },

  jumpToLine: (line, col = 1) => {
    const state = get()
    const tab = state.tabs.find((t) => t.id === state.activeId)
    if (!tab || (tab.kind !== 'file' && tab.kind !== 'untitled')) return
    const editor = getEditorState(tab.id)
    const target = Math.max(1, editor ? Math.min(line, editor.doc.lines) : line)
    revealLocation({
      tabId: tab.id, line: target, col: Math.max(1, col), nonce: Date.now(), caret: true,
    }, true)
  },

  restoreOpenTabs: async (root, saved, activeRel, treeReady) => {
    const owner = useWorkspace.getState().roots.find(node => node.id === root)
    // Saved order, duplicates dropped, bounded by the restore budget (lightweight mode restores fewer)
    const limit = budget.restoredTabs()
    const seen = new Set<string>()
    const list: SavedTab[] = []
    for (const item of saved) {
      if (!item.rel || seen.has(item.rel) || list.length >= limit) continue
      seen.add(item.rel)
      list.push(item)
    }
    if (list.length === 0) return treeReady
    // The active file can fall outside the restore limit, particularly in lightweight mode.
    if (activeRel && !seen.has(activeRel)) {
      const active = saved.find(item => item.rel === activeRel)
      if (active) list[list.length - 1] = active
    }

    /**
     * Only the file paths come back — no content is read for any tab.
     *
     * The old path opened them one by one through `openFile`, and each open read the file, built an
     * EditorState, activated its tab and revealed it in the tree: the tabs appeared one after another, the
     * explorer expanded once per file, and a restart with a dozen tabs read a dozen files nobody looked at.
     *
     * Now a restored tab is just an entry: a `stat` decides whether it still exists and how big it is, and the
     * content is read the moment the tab is actually activated (EditorHost → `ensureEditorState`). The active
     * file is prewarmed by the caller, so it is on screen at first paint.
     */
    const slots: (Tab | null)[] = new Array(list.length).fill(null)
    let cursor = 0
    const worker = async () => {
      while (cursor < list.length) {
        const index = cursor
        cursor += 1
        const item = list[index]
        const id = fileTabId(root, item.rel)
        try {
          // Silent restore: deleted / oversized files are skipped without a toast
          const stat = await api.statFile(root, item.rel)
          if (stat.size > RESTORE_MAX_BYTES) continue
          if (get().tabs.some((tab) => tab.id === id)) continue

          if (isImagePath(item.rel)) {
            slots[index] = {
              id,
              root,
              kind: 'image',
              rel: item.rel,
              name: basename(item.rel),
              dirty: false,
              readOnly: true,
              tier: 'preview',
              pinned: item.pinned === true,
              temporary: false,
              size: stat.size,
              mtime: stat.mtime,
            }
            continue
          }

          const tier = tierFor(stat.size)
          slots[index] = {
            id,
            root,
            kind: 'file',
            rel: item.rel,
            name: basename(item.rel),
            dirty: false,
            readOnly: tier === 'preview',
            tier,
            pinned: item.pinned === true,
            wordWrap: item.wordWrap ?? undefined,
            temporary: false,
            size: stat.size,
            mtime: stat.mtime,
            // eol / indent are unknown until the file is read: buildFromDisk fills them in on first open, and
            // a tab that was never opened cannot be saved (no EditorState), so no write can use a wrong eol
          }
        } catch {
          /* One file failing does not affect the others */
        }
      }
    }
    await Promise.all([
      treeReady,
      ...Array.from({ length: Math.min(RESTORE_CONCURRENCY, list.length) }, () => worker()),
    ])
    if (owner && !useWorkspace.getState().roots.some(node => node.id === root && node.lifetime === owner.lifetime)) return
    const live = get()
    const restored = slots.filter((tab): tab is Tab => tab !== null && !live.tabs.some(item => item.id === tab.id))
    if (restored.length === 0) return

    const targetRel =
      activeRel && restored.some((tab) => tab.rel === activeRel)
        ? activeRel
        : restored[restored.length - 1].rel
    const targetId = live.activeId ?? fileTabId(root, targetRel)

    // One commit: the whole set of tabs is in the group before React paints, so they never appear one by one
    set((state) => {
      const groupId = state.activeGroupId
      const groups = state.groups.map((group) => {
        if (group.id !== groupId) return group
        const order = [...group.order]
        for (const tab of restored) if (!order.includes(tab.id)) order.push(tab.id)
        return { ...group, order, activeId: targetId }
      })
      const cursors = { ...state.cursors }
      // Keep the saved caret, not 1:1: a lazily restored tab that is never opened must still be written back to
      // the session at its old position, and the editor seeds its selection from this when it is opened
      for (const tab of restored) {
        const saved = list.find((item) => item.rel === tab.rel)
        cursors[tab.id] = { line: Math.max(1, saved?.line ?? 1), col: Math.max(1, saved?.col ?? 1) }
      }
      return { tabs: [...state.tabs, ...restored], groups, activeId: targetId, cursors }
    })

    if (live.activeId) return
    // One reveal for the file being restored, not one per tab: that repeated scroll / expand is what made the
    // explorer look like it was animating
    useWorkspace.getState().setActiveRoot(root)
    const target = restored.find((tab) => tab.id === targetId)
    if (target) revealInTree(target)
    if (target?.kind === 'file') useBlame.getState().scheduleFetch(target)

    const savedTarget = list.find((item) => item.rel === targetRel)
    if (savedTarget && (savedTarget.line > 1 || savedTarget.col > 1)) {
      set({
        reveal: {
          tabId: targetId,
          line: savedTarget.line,
          col: savedTarget.col,
          nonce: Date.now(),
          caret: true,
        },
      })
    }
  },

  pinTab: (id, pinned) => {
    const state = get()
    const tab = state.tabs.find((t) => t.id === id)
    if (!tab) return
    if (tab.pinned === pinned) {
      if (pinned && tab.temporary) get().promoteTab(id)
      return
    }
    const tabs = state.tabs.map((t) =>
      t.id === id ? { ...t, pinned, temporary: false } : t,
    )
    const byId = new Map(tabs.map((t) => [t.id, t]))
    // Pinned tabs come first in the group, keeping their relative order
    const groups = state.groups.map((g) => {
      if (!g.order.includes(id)) return g
      const order = [...g.order]
      order.sort((a, b) => Number(byId.get(b)?.pinned) - Number(byId.get(a)?.pinned))
      return { ...g, order }
    })
    set({ tabs, groups })
  },

  togglePreview: (id) => {
    const tab = get().tabs.find((t) => t.id === id)
    // Only an SVG still opened as text has a preview to toggle
    if (!tab || tab.kind !== 'file' || !isSvgPath(tab.rel)) return
    set({
      tabs: get().tabs.map((t) => (t.id === id ? { ...t, preview: !t.preview } : t)),
    })
  },

  syncDiffTabs: async (root, status, paths) => {
    // No status yet / git errored: leave tabs alone
    if (!status || status.error) return

    const diffs = get().tabs.filter(tab => tab.root === root && tab.kind === 'diff')
    if (!diffs.length) return
    const touched = paths && new Set(paths)
    const missing = new Set(diffs.filter(tab => !touched || touched.has(tab.rel)).map(tab => tab.rel))
    for (const files of [status.staged, status.changes, status.untracked, status.conflicts]) {
      for (const file of files) {
        if (!missing.size) return
        missing.delete(file.path)
      }
    }
    if (!missing.size) return
    const suspects = diffs.filter(tab => missing.has(tab.rel))

    // Content change / commit / unstage only make the diff empty and must not close a tab the user is
    // reading; close only when the file really vanished from disk (deleted / renamed)
    await forEachDiskTab(suspects, async tab => {
      try {
        await api.statFile(tab.root, tab.rel)
      } catch {
        if (get().tabs.includes(tab)) void get().close(tab.id)
      }
    })
  },

  flagDiskChanged: (id) => {
    const tabs = get().tabs
    const tab = tabs.find((candidate) => candidate.id === id)
    if (!tab || tab.diskChanged) return false
    cancelAutoSave(id)
    set({ tabs: tabs.map((candidate) => candidate.id === id ? { ...candidate, diskChanged: true } : candidate) })
    return true
  },

  checkDiskChanged: async (id) => {
    const tab = get().tabs.find((candidate) => candidate.id === id)
    if (!tab || tab.diskChanged) return Boolean(tab?.diskChanged)
    if ((tab.kind !== 'file' && tab.kind !== 'diff') || (!tab.rel && !tab.external) || !tab.mtime) return false
    let differs = false
    try {
      const stat = await api.statFile(tab.root, tab.rel)
      differs = stat.mtime !== tab.mtime || (tab.size !== undefined && stat.size !== tab.size)
    } catch {
      // Missing/unreadable on disk is still an external change; never let a later save clobber it silently.
      differs = true
    }
    const live = get().tabs.find(candidate => candidate.id === id)
    if (!live || live.mtime !== tab.mtime || live.size !== tab.size) return Boolean(live?.diskChanged)
    if (!differs) return !!live.diskChanged
    get().flagDiskChanged(id)
    return true
  },

  refreshFromDisk: async (root, options) => {
    const { force = false, paths } =
      typeof options === 'boolean' ? { force: options, paths: undefined } : (options ?? {})
    const matchesPath = diskPathMatcher(paths, force)
    if (force) invalidateMarkdownImages(root, paths)
    const read = Symbol()
    const initial = get().tabs.filter(tab => tab.root === root && matchesPath(tab.rel) &&
      (force || !suspendedSaves.has(fileSaveKey(tab.root, tab.rel))))
    const drafts = new Map<Tab, EditorState['doc']>()
    for (const tab of initial) {
      if (tab.kind !== 'file' && tab.kind !== 'image') continue
      // A metadata check on a dirty buffer must not cancel its confirmed manual reload.
      if (!force && tab.dirty) continue
      diskReads.set(tab, read)
      if (force && tab.dirty) {
        const doc = getEditorState(tab.id)?.doc
        if (doc) drafts.set(tab, doc)
      }
    }
    let snapshot = get().tabs
    let liveTabs = new Set(snapshot)
    const owns = (tab: Tab) => {
      if (snapshot !== get().tabs) {
        snapshot = get().tabs
        liveTabs = new Set(snapshot)
      }
      return diskReads.get(tab) === read && liveTabs.has(tab) &&
        (force || !suspendedSaves.has(fileSaveKey(tab.root, tab.rel))) &&
        (!drafts.has(tab) || drafts.get(tab) === getEditorState(tab.id)?.doc)
    }
    if (force) {
      for (const tab of initial) cancelAutoSave(tab.id)
    } else {
      // A dirty buffer must win until the user decides: mark the external change and stop auto-save.
      const dirtyTargets = initial.filter(tab =>
        (tab.kind === 'file' || tab.kind === 'diff') && tab.dirty && !tab.diskChanged)
      if (dirtyTargets.length) {
        let newlyChanged = false
        await forEachDiskTab(dirtyTargets, async tab => {
          if (await get().checkDiskChanged(tab.id)) newlyChanged = true
        })
        if (newlyChanged) useUi.getState().toast(t('toast.diskChanged'), 'error')
      }
    }

    // Diff / file / git-graph tabs survive external changes: bump diffEpoch so DiffView, DiffRuler,
    // and GitGraphView refetch. Only touched files match when paths are provided.
    if (paths ? initial.length > 0 : initial.some(tab =>
      tab.kind === 'diff' || tab.kind === 'file' || tab.kind === 'git-graph')) {
      const diffEpoch = { ...get().diffEpoch }
      if (paths) {
        for (const tab of initial) diffEpoch[tab.id] = (diffEpoch[tab.id] ?? 0) + 1
      } else {
        diffEpoch[root] = (diffEpoch[root] ?? 0) + 1
      }
      set({ diffEpoch })
    }

    // Close only diff tabs whose file is gone; content changes go through diffEpoch above.
    // The watcher's git refresh (350ms) lands before this (400ms), so the status is basically current.
    await get().syncDiffTabs(
      root,
      useGit.getState().statuses[root],
      initial.map((tab) => tab.rel),
    )

    const visible = (tab: Tab) => get().groups.some(group => group.activeId === tab.id)
    const targets = initial.filter(tab => tab.kind === 'image' || (tab.kind === 'file' &&
      (force || !tab.dirty) && (!tab.readOnly || (force && paths !== undefined))))
    targets.sort((a, b) => Number(visible(b)) - Number(visible(a)))
    const background = new Map<Tab, Partial<Tab>>()

    // Compare mtime / size with a cheap stat first: unchanged means no work (git add / own save keeps undo
    // history). Only the current file rereads and rebuilds now; background files drop their cache and reread
    // on activation, so a checkout does not pull every big file into memory.
    let cursor = 0
    const worker = async () => {
      while (cursor < targets.length) {
        const tab = targets[cursor++]
        if (!owns(tab)) continue
        const original = tab.kind === 'file' && visible(tab) ? getEditorState(tab.id)?.doc : undefined
        const unchanged = () => owns(tab) && (!original || original === getEditorState(tab.id)?.doc)
        try {
          const stat = await api.statFile(tab.root, tab.rel)
          if (!unchanged()) continue
          if (tab.kind === 'image') {
            if (tab.mtime !== stat.mtime || tab.size !== stat.size) background.set(tab, stat)
            continue
          }
          const current = tab
          if (!force && current.mtime === stat.mtime && current.size === stat.size) continue
          if (force) cancelAutoSave(current.id)

          const tier = tierFor(stat.size)
          const meta = {
            mtime: stat.mtime,
            size: stat.size,
            tier,
            readOnly: tier === 'preview',
            diskChanged: false,
            // Force refresh means the old editor content is already void
            ...(force ? { dirty: false } : {}),
          }
          useBlame.getState().invalidate(current.id)

          if (!visible(current)) {
            background.set(current, meta)
            continue
          }

          const payload = await api.readFile(current.root, current.rel)
          if (!unchanged()) continue
          if (payload.binary) {
            if (force && paths) await closeMany([current.id], true)
            continue
          }
          const settings = useSettings.getState()
          // Disk content changed: line ending / indent may have changed too, detect again
          const textMeta = detectTextMeta(payload.content)
          const state = await createFileState({
            id: current.id,
            root: current.root,
            rel: current.rel,
            content: payload.content,
            tier,
            readOnly: tier === 'preview',
            conflicted: await isConflictedFile(current.root, current.rel, payload.content),
            tabSize: textMeta.indentSize ?? settings.tabSize,
            useTabs: textMeta.useTabs,
            wordWrap: current.wordWrap ?? settings.wordWrap,
            inlineBlame: settings.inlineBlame,
          }, unchanged)
          if (!state) continue
          drafts.delete(current)
          if (!owns(current) || getEditorState(current.id)?.doc !== state.doc) continue
          // The file being viewed swaps to the new content at once
          applyActiveState(current.id, state)
          set({
            tabs: get().tabs.map((t) =>
              t.id === current.id
                ? {
                    ...t,
                    ...meta,
                    mtime: payload.mtime,
                    size: payload.size,
                    eol: textMeta.eol,
                    indentSize: textMeta.indentSize,
                    useTabs: textMeta.useTabs,
                  }
                : t,
            ),
            stateEpoch: get().stateEpoch + 1,
          })
          const updated = get().tabs.find((t) => t.id === current.id)
          if (updated) useBlame.getState().scheduleFetch(updated)
        } catch (error) {
          if (force && paths && tab.kind === 'file' && unchanged()) {
            // Discard already succeeded on disk: an unreadable replacement must never leave
            // the obsolete editor buffer available to a later manual save or autosave.
            await closeMany([tab.id], true)
            useUi.getState().toast(errorText(error), 'error')
          }
          /* One file failing does not affect the others */
        }
      }
    }
    // A background tab may have become visible during another read. Requeue it
    // through the same bounded workers instead of dropping the mounted editor.
    while (cursor < targets.length) {
      await Promise.all(Array.from({ length: Math.min(DISK_CONCURRENCY, targets.length - cursor) }, worker))
      const updates = new Map<Tab, Partial<Tab>>()
      for (const [tab, meta] of background) {
        if (!owns(tab)) continue
        if (tab.kind === 'file') {
          if (visible(tab)) {
            targets.push(tab)
            continue
          }
          dropEditorState(tab.id)
        }
        updates.set(tab, meta)
      }
      background.clear()
      if (updates.size) set({ tabs: get().tabs.map(tab => updates.has(tab) ? { ...tab, ...updates.get(tab) } : tab) })
    }

    // Deliberately no reveal here: applyActiveState already keeps the caret when swapping state, and
    // dispatching from an early snapshot would overwrite what the user typed meanwhile (a caret jump)
  },

  markDirty: (id) => {
    const tab = get().tabs.find((t) => t.id === id)
    if (!tab) return
    if (!tab.dirty) {
      set({
        tabs: get().tabs.map((t) =>
          t.id === id ? { ...t, dirty: true, temporary: false } : t,
        ),
      })
    } else if (tab.temporary) {
      get().promoteTab(id)
    }
    // Untitled buffers are not auto-saved (no path): mirror them into localStorage instead, so quitting,
    // crashing or a cache eviction does not lose the text
    if (tab.kind === 'untitled' && !tab.recoveredFrom) saveUntitledDrafts(collectUntitledDrafts())
    if (tab.recoveredFrom || (tab.kind === 'file' && !tab.external)) noteEditorChange()
    scheduleAutoSave(id)
  },

  markClean: (id) => {
    const tab = get().tabs.find((t) => t.id === id)
    if (!tab || !tab.dirty) return
    // Nothing differs from disk any more, so a queued auto-save would only rewrite the same bytes (and bump the
    // mtime, which every other window / the watch cache would have to process)
    cancelAutoSave(id)
    set({ tabs: get().tabs.map((t) => (t.id === id ? { ...t, dirty: false } : t)) })
  },

  markCursor: (id, line, col) => {
    const current = get().cursors[id]
    if (current && current.line === line && current.col === col) return
    set({ cursors: { ...get().cursors, [id]: { line, col } } })
  },

  save: async (id, opts) => {
    const tab = get().tabs.find((t) => t.id === id)
    // An untitled buffer has no path yet: ⌘S means "save as"
    if (tab?.kind === 'untitled') return get().saveAs(id)
    if (!tab || tab.kind !== 'file' || tab.readOnly) return false
    if (opts?.quiet && tab.diskChanged) return false
    const saveKey = fileSaveKey(tab.root, tab.rel)
    const saveVersion = saveVersions.get(saveKey) ?? 0
    const saveCancelled = () =>
      suspendedSaves.has(saveKey) || (saveVersions.get(saveKey) ?? 0) !== saveVersion
    if (saveCancelled()) return false
    const state = getEditorState(id)
    if (!state) return false
    const settings = useSettings.getState()
    // A conflict comparison must show the untouched draft, even with format-on-save enabled.
    const mayEdit = settings.formatMode === 'onSave' || settings.trimTrailingWhitespace || settings.insertFinalNewline
    const prepare = !opts?.skipFormatting && !tab.diskChanged && !(tab.dirty && mayEdit && await get().checkDiskChanged(id))
    if (saveCancelled()) return false

    let snapshot = state.doc
    let serialized: string | undefined
    const textOf = (doc: EditorState['doc']) => {
      if (snapshot !== doc) {
        snapshot = doc
        serialized = undefined
      }
      return serialized ??= doc.toString()
    }

    // Format on save: only for files with a formatter, not too big, not read-only. The backend picks a tool by
    // extension and pipes text through stdin → stdout; a failure just means unformatted. Manual-only mode
    // never rewrites files here.
    if (
      prepare &&
      settings.formatMode === 'onSave' &&
      !tab.readOnly &&
      state.doc.length <= FORMAT_MAX_CHARS
    ) {
      try {
        const result = await formatWithSelectedTool(tab.root, tabFileRel(tab), textOf(state.doc))
        if (saveCancelled()) return false
        if (result.error && !opts?.quiet) useUi.getState().toast(result.error, 'error')
        // If typing continued while the formatter ran, save the live text unformatted rather
        // than replacing it with a result computed from an older document.
        const live = getEditorState(id)
        if (result.changed && result.text !== null && live?.doc === state.doc &&
            !get().tabs.find(item => item.id === id)?.diskChanged) {
          replaceDocText(id, result.text, textOf(state.doc))
        }
      } catch {
        /* Formatting is a bonus: any error must not block the save */
      }
    }

    // Tidy before save (optional in settings): edits the buffer itself,
    // else the trimmed whitespace stays in the editor and the next save writes it back
    if (saveCancelled()) return false
    if (prepare && (settings.trimTrailingWhitespace || settings.insertFinalNewline) &&
        !get().tabs.find(item => item.id === id)?.diskChanged) {
      const before = textOf((getEditorState(id) ?? state).doc)
      replaceDocText(id, tidyText(before, {
        trim: settings.trimTrailingWhitespace,
        finalNewline: settings.insertFinalNewline,
      }), before)
    }
    const written = (getEditorState(id) ?? state).doc
    const text = textOf(written)
    const content = tab.eol === 'crlf' ? text.replace(/\n/g, '\r\n') : text
    // Re-check immediately before writing: the stat narrows the watcher/auto-save race.
    if ((tab.dirty || tab.diskChanged) && await get().checkDiskChanged(id)) {
      if (opts?.quiet) {
        if (!tab.diskChanged) useUi.getState().toast(t('toast.diskChanged'), 'error')
        return false
      }
      const overwrite = await useUi.getState().confirm({
        title: t('dialog.diskChanged.title'),
        message: t('dialog.diskChanged.message', { name: tab.name }),
        confirmText: t('dialog.diskChanged.confirm'),
        compareTabId: id,
        danger: true,
      })
      const liveDoc = getEditorState(id)?.doc
      if (!overwrite || (liveDoc !== written && liveDoc?.toString() !== text)) return false
    }
    if (saveCancelled()) return false
    try {
      const write = opts?.quiet ? api.writeFile(tab.root, tab.rel, content, true) : api.writeFile(tab.root, tab.rel, content)
      const writes = pendingWrites.get(saveKey) ?? new Set<Promise<unknown>>()
      writes.add(write)
      pendingWrites.set(saveKey, writes)
      const saved = await write.finally(() => {
        writes.delete(write)
        if (writes.size === 0) pendingWrites.delete(saveKey)
      })
      // Typing may continue during the write: clean only if the document still equals what was written,
      // otherwise keep dirty so the next auto-save saves the new text (else that input is silently lost)
      const live = getEditorState(id)
      const unchanged = !live || live.doc === written || live.doc.toString() === text
      // What is on disk now is the baseline: undoing back to it clears the modification
      if (unchanged && live) markCleanDoc(id, live.doc)
      set({
        tabs: get().tabs.map((t) =>
          t.id === id
            ? {
                ...t,
                dirty: unchanged ? false : true,
                mtime: saved.mtime,
                size: saved.size,
                diskChanged: false,
              }
            : t,
        ),
      })
      if (unchanged && tab.dirty) enforceEditorBudget()
      signals.onSaved(tab.root, tab.rel)
      // Auto-save skips blame: the content is not committed yet and results barely change,
      // but each run costs a new cache entry + a git subprocess
      if (!opts?.quiet && !tab.external) {
        useBlame.getState().invalidate(id)
        const updated = get().tabs.find((t) => t.id === id)
        if (updated) useBlame.getState().scheduleFetch(updated)
      }
      return true
    } catch (e) {
      useUi.getState().toast(errorText(e), 'error')
      return false
    }
  },

  formatActive: async (tabId) => {
    // Already formatting / just formatted (second half of a double click): ignore
    if (get().formatting || Date.now() - lastManualFormat < 400) return false
    const snapshot = get()
    const targetId = tabId ?? snapshot.activeId
    const tab = snapshot.tabs.find((t) => t.id === targetId)
    if (!tab || tab.kind !== 'file' || tab.readOnly) return false
    const state = getEditorState(tab.id)
    if (!state) return false
    const sourceDoc = state.doc
    const rel = tabFileRel(tab)

    const ui = useUi.getState()
    set({ formatting: true })
    try {
      const result = await formatWithSelectedTool(tab.root, rel, sourceDoc.toString())
      if (result.source === 'none') {
        ui.toast(t('toast.formatDisabled'), 'info')
        return false
      }
      const ext = rel.slice(rel.lastIndexOf('.') + 1)
      if (result.source === 'unsupported') {
        ui.toast(t('toast.formatNoTool', { ext }), 'info')
        return false
      }
      if (result.error) {
        ui.toast(result.error, 'error')
        return false
      }
      if (result.text === null) return false
      // Formatting may take a moment. Never overwrite text typed while waiting for the tool.
      const live = getEditorState(tab.id)
      if (!live || live.doc !== sourceDoc) {
        ui.toast(t('toast.formatChanged'), 'info')
        return false
      }
      if (!result.changed) {
        ui.toast(t('toast.formatUnchanged'), 'info')
        return false
      }
      replaceDocText(tab.id, result.text)
      lastManualFormat = Date.now()
      // Formatting edits the buffer: mark dirty and let auto-save / ⌘S write it
      get().markDirty(tab.id)
      const tool = resolveTool(rel, useSettings.getState().formatTool)
      ui.toast(
        t('toast.formatted', {
          tool: tool?.label ?? t('settings.editor.formatTool'),
          source: sourceLabel(result.source),
        }),
        'success',
      )
      return true
    } catch (e) {
      ui.toast(errorText(e), 'error')
      return false
    } finally {
      set({ formatting: false })
    }
  },

  saveAll: async () => {
    for (const tab of get().tabs) {
      if (useUi.getState().diskCompareId) return
      if (tab.dirty) await get().save(tab.id)
    }
  },

  saveActive: async () => {
    const id = get().activeId
    if (id) await get().save(id)
  },

  saveAndFormat: async (id) => {
    await get().formatActive(id)
    return get().save(id)
  },

  reset: () => {
    for (const id of [...autoSaveTimers.keys()]) cancelAutoSave(id)
    for (const tab of get().tabs) forgetScrollForTab(tab.id)
    clearEditorStates()
    untitledSeed.clear()
    useBlame.getState().clear()
    // Pending reads belong to the old workspace: invalidate their pane requests, but keep the per-tab request
    // tracking so the final stale request can release any EditorState it builds after clearEditorStates().
    openRequestEpoch += 1
    currentOpens.clear()
    set({
      tabs: [],
      activeId: null,
      groups: [{ id: 'primary', activeId: null, order: [] }],
      activeGroupId: 'primary',
      splitOrientation: null,
      cursors: {},
      reveal: null,
      opening: false,
      stateEpoch: 0,
      diffEpoch: {},
      diffReveal: {},
      closedTabs: [],
      navigation: { back: [], forward: [] },
    })
    // No untitled buffer is left open: drop the drafts so they are not "restored" on the next start
    flushUntitledDrafts([])
  },

  onRenamed: (root, from, to) => {
    const state = get()
    const tabs = state.tabs
    const cursors: Record<string, CursorInfo> = {}
    const idMap = new Map<string, string>()
    const next = tabs.map((tab) => {
      const affected = tab.root === root && (tab.rel === from || tab.rel.startsWith(from + '/'))
      if (!affected) {
        const c = get().cursors[tab.id]
        if (c) cursors[tab.id] = c
        return tab
      }
      const newRel = tab.rel === from ? to : to + tab.rel.slice(from.length)
      const newId =
        tab.kind === 'diff' ? diffTabId(root, newRel, Boolean(tab.staged)) : fileTabId(root, newRel)
      rekeyEditorState(tab.id, newId)
      setEditorRel(newId, newRel)
      rekeyScroll(tab.id, newId)
      idMap.set(tab.id, newId)
      const cursor = get().cursors[tab.id]
      if (cursor) cursors[newId] = cursor
      return { ...tab, id: newId, rel: newRel, name: basename(newRel) }
    })

    const nextById = new Map(next.map((tab) => [tab.id, tab]))
    const renameGroup = (g: TabGroup) => {
      let markdownPreview = g.markdownPreview
      if (markdownPreview) {
        const migrated: Record<string, number> = {}
        for (const [id, ratio] of Object.entries(markdownPreview)) {
          const nextId = idMap.get(id) ?? id
          const tab = nextById.get(nextId)
          if (tab?.kind === 'file' && isMarkdownPath(tab.rel)) migrated[nextId] = ratio
        }
        markdownPreview = Object.keys(migrated).length > 0 ? migrated : undefined
      }
      return {
        ...g,
        order: g.order.map((id) => idMap.get(id) ?? id),
        graphReturnId: g.graphReturnId && (idMap.get(g.graphReturnId) ?? g.graphReturnId),
        activeId: g.activeId ? (idMap.get(g.activeId) ?? g.activeId) : null,
        markdownPreview,
      }
    }
    const groups = state.groups.map(renameGroup)
    const navigation = mapLocations(state.navigation, entry => {
      const file = entry.file
      if (file?.root === root && (file.rel === from || file.rel.startsWith(from + '/'))) {
        const rel = to + file.rel.slice(from.length)
        return { ...entry, id: fileTabId(root, rel), file: { root, rel } }
      }
      return { ...entry, id: idMap.get(entry.id) ?? entry.id }
    })
    set({
      tabs: next,
      groups,
      activeId: deriveActiveId(groups, state.activeGroupId),
      cursors,
      navigation,
    })
  },

  onDeleted: (root, rel) => {
    for (const tab of get().tabs) {
      if (tab.root === root && (tab.rel === rel || tab.rel.startsWith(rel + '/'))) {
        cancelAutoSave(tab.id)
        dropEditorState(tab.id)
        useBlame.getState().invalidate(tab.id)
      }
    }
    const state = get()
    const removed = new Set(state.tabs.filter(tab => tab.root === root && isUnder(tab.rel, rel)).map(tab => tab.id))
    const layout = settleLayout(settleGroups(state.groups, removed), state.activeGroupId, state.splitOrientation)
    changeLayout({
      tabs: state.tabs.filter(tab => !removed.has(tab.id)),
      groups: layout.groups,
      activeGroupId: layout.activeGroupId,
      splitOrientation: layout.split,
      activeId: deriveActiveId(layout.groups, layout.activeGroupId),
      navigation: mapLocations(state.navigation, entry =>
        entry.file?.root === root && isUnder(entry.file.rel, rel) ? null : entry),
    }, 'close')
  },
}))

/**
 * Opening a file closes that file's diff tabs: the side-by-side diff is a preview, and keeping it next to the
 * file it points at only duplicates the tab bar. Both the worktree and the staged diff go.
 */
async function closeDiffsFor(root: string, rel: string) {
  const ids = useTabs
    .getState()
    .tabs.filter((t) => t.kind === 'diff' && t.root === root && t.rel === rel)
    .map((t) => t.id)
  if (ids.length > 0) await useTabs.getState().closeTabs(ids)
}

/**
 * Close a batch: one confirm for unsaved tabs, clear editor state / scroll memory / blame cache per tab,
 * then fix the active tab. With groupId, remove from that pane only (a file still open in the other pane keeps
 * its state). Returns whether anything really closed.
 */
async function closeMany(ids: string[], force?: boolean, groupId?: TabGroupId): Promise<boolean> {
  const removed = new Set(ids)
  const snapshotBefore = useTabs.getState()
  const targets = snapshotBefore.tabs.filter((t) => removed.has(t.id))
  if (targets.length === 0) return false
  if (!force && targets.some((tab) => tab.kind === 'chat' && agentBridge.isChatRunning(tab.id.slice('chat:'.length)))) return false

  // Closed from one pane while still open in the other is not a real close: no confirm, no state loss
  const owners = (id: string) => groupsWith(snapshotBefore.groups, id)
  const fullyClosing = targets.filter(
    (t) => !groupId || !owners(t.id).includes(groupId) || owners(t.id).length <= 1,
  )

  const work = !force && targets.some(tab => tab.kind === 'chat') ? captureAgentClose(fullyClosing) : undefined
  if (work?.message) {
    const ui = useUi.getState()
    if (ui.confirmReq || ui.unsavedReq || ui.diskCompareId) return false
    const accepted = await ui.confirm({
      title: t('agent.close.title'),
      message: work.message,
      confirmText: t('agent.close.discard'),
      danger: true,
    })
    if (!accepted) return false
  }

  const dirty = fullyClosing.filter((candidate) => candidate.dirty)
  if (dirty.length > 0 && !force) {
    const ui = useUi.getState()
    if (ui.confirmReq || ui.unsavedReq || ui.diskCompareId) return false
    const choice = await ui.confirmUnsaved({
      title: t('dialog.unsaved.title'),
      message:
        dirty.length === 1
          ? t('dialog.unsaved.message', { name: tabTitle(dirty[0]) })
          : tp('dialog.unsaved.messageMany', dirty.length),
    })
    if (choice === 'cancel') return false
    if (choice === 'save') {
      for (const tab of dirty) {
        if (tab.kind === 'diff') await saveDiffDraft(tab.id)
        else await useTabs.getState().save(tab.id)
        if (useUi.getState().diskCompareId) return false
      }
      // A failed write is not a silent discard: keep the tab open so the user can retry.
      const snapshot = useTabs.getState()
      if (dirty.some((tab) => snapshot.tabs.find((candidate) => candidate.id === tab.id)?.dirty)) {
        return false
      }
    }
  }

  // File save prompts can also outlive a chat edit, a new run or a change of split ownership.
  if (work && (work.message || dirty.length)) {
    const current = useTabs.getState()
    const closing = new Set(fullyClosing.map(tab => tab.id))
    const confirmedDirty = new Set(dirty)
    const currentTargets = current.tabs.filter(tab => closing.has(tab.id))
    const changed = targets.some(tab => {
      if (tab.kind !== 'chat') return false
      if (agentBridge.isChatRunning(tab.id.slice('chat:'.length))) return true
      if (!groupId) return false
      const panes = groupsWith(current.groups, tab.id)
      return !panes.includes(groupId) || panes.length !== owners(tab.id).length
    })
    if (changed || !work.matches(currentTargets) || currentTargets.some(tab => tab.dirty && !confirmedDirty.has(tab))) {
      useUi.getState().toast(t('agent.close.changed'), 'warning')
      return false
    }
  }

  for (const tab of fullyClosing) {
    if (tab.kind === 'chat') agentBridge.onTabClosed(tab.id.slice('chat:'.length))
    cancelAutoSave(tab.id)
    untitledSeed.delete(tab.id)
    dropEditorState(tab.id)
    forgetScrollForTab(tab.id)
    useBlame.getState().invalidate(tab.id)
  }

  // New tabs may have opened while the dialog was up: re-snapshot so their ids are not dropped
  const snapshot = useTabs.getState()
  const dropTabs = groupId
    ? new Set<string>(fullyClosing.map((t) => t.id))
    : removed
  const tabs = snapshot.tabs.filter((t) => !dropTabs.has(t.id))
  const groups = settleGroups(snapshot.groups, removed, groupId)
  const cursors = { ...snapshot.cursors }
  const diffEpoch = { ...snapshot.diffEpoch }
  const diffReveal = { ...(snapshot.diffReveal ?? {}) }
  for (const id of dropTabs) {
    delete cursors[id]
    delete diffEpoch[id]
    delete diffReveal[id]
  }
  const layout = settleLayout(groups, snapshot.activeGroupId, snapshot.splitOrientation)
  changeLayout({
    tabs,
    groups: layout.groups,
    activeGroupId: layout.activeGroupId,
    splitOrientation: layout.split,
    activeId: deriveActiveId(layout.groups, layout.activeGroupId),
    cursors,
    diffEpoch,
    diffReveal,
    // Bulked-closed tabs join the reopen stack too (only real closes, not the ones still open in another pane)
    closedTabs: fullyClosing.reduce(
      (list, tab) => pushClosed(list, tab, groupId ?? 'primary', snapshotBefore.cursors[tab.id]),
      snapshotBefore.closedTabs,
    ),
  }, 'close')
  // Closed untitled buffers take their hot-exit draft with them
  if (fullyClosing.some((tab) => tab.kind === 'untitled')) {
    flushUntitledDrafts(collectUntitledDrafts())
  }
  return true
}

function scheduleAutoSave(id: string) {
  const settings = useSettings.getState()
  if (!settings.autoSave) return
  const tab = useTabs.getState().tabs.find((t) => t.id === id)
  if (!tab || tab.kind !== 'file' || tab.readOnly || tab.diskChanged || suspendedSaves.has(fileSaveKey(tab.root, tab.rel))) return

  cancelAutoSave(id)
  const delay = tab.tier === 'large' ? 1500 : 800
  autoSaveTimers.set(
    id,
    setTimeout(() => {
      autoSaveTimers.delete(id)
      // Auto-save may just have been turned off while the timer was queued: check again on fire
      if (!useSettings.getState().autoSave) return
      const current = useTabs.getState().tabs.find((t) => t.id === id)
      if (current?.dirty && !current.diskChanged) void useTabs.getState().save(id, { quiet: true })
    }, delay),
  )
}

useTabs.subscribe((state, previous) => {
  if (state.tabs === previous.tabs) return
  for (const id of useVoiceDrafts.getState().keys()) {
    const tabId = id === 'settings' ? SETTINGS_TAB_ID : id
    if (!state.tabs.some(tab => tab.id === tabId)) setVoiceDraft(id)
  }
})

// Editor callbacks wired into the store (one-way dependency, avoids an import cycle)
signals.onDirty = (id) => useTabs.getState().markDirty(id)
signals.onClean = (id) => useTabs.getState().markClean(id)
signals.onCursor = (id, line, col) => useTabs.getState().markCursor(id, line, col)
signals.onDocChanged = (id, update) => forwardDocChange(id, update)
// A save in a non-repo project need not bother git: a status run per auto-save is a wasted subprocess
signals.onSaved = (root) => {
  const node = useWorkspace.getState().roots.find((r) => r.id === root)
  if (node && !node.isGitRepo) return
  useGit.getState().scheduleRefresh(root)
}
signals.onOpenImport = (root, rel) =>
  void useTabs.getState().openFile(root, rel, {
    // node_modules is a hidden, non-expandable tree branch: revealing it would end in a false not-found toast.
    revealInTree: !isUnder(rel, 'node_modules'),
  })
signals.pinnedEditorTabs = () => {
  const { groups, tabs } = useTabs.getState()
  const pinned = new Set<string>()
  for (const group of groups) if (group.activeId) pinned.add(group.activeId)
  for (const tab of tabs) if (tab.dirty || tab.pinned) pinned.add(tab.id)
  return pinned
}
