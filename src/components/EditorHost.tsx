import { Suspense, lazy, useEffect, useMemo, useRef, useState } from 'react'
import type { EditorState } from '@codemirror/state'
import { EditorView } from '@codemirror/view'
import {
  editorStateKey,
  useTabs,
  type RevealRequest,
  type Tab,
  type TabGroupId,
} from '../store/tabs'
import { useShallow } from 'zustand/react/shallow'
import { useSettings } from '../store/settings'
import { terminalFocused } from '../store/terminal'
import { useUi } from '../store/ui'
import { feature } from '../lib/memoryBudget'
import { useWorkspace } from '../store/workspace'
import { errorText } from '../lib/ipc'
import { sameFavoritePath } from '../lib/favoriteFiles'
import { copyText } from '../lib/clipboard'
import { readClipboardText } from '../lib/terminalClipboard'
import { revealEntry } from '../lib/actions'
import { useBlame } from '../store/blame'
import { useCommitHover } from '../store/commitHover'
import { navigateSymbol } from '../editor/navigation'
import { symbolForMenu, type CursorSymbol, type SymbolReference } from '../editor/references'
import {
  applyBlameToView,
  getEditorState,
  reconfigureTheme,
  setBlameEnabled,
  gitEditCompartment, gitEditLock, isGitEditLocked,
} from '../editor/stateCache'
import { ensureEditorState } from '../editor/openState'
import { configureRainbowBrackets } from '../editor/rainbowBrackets'
import { configureUnusedImports } from '../editor/unusedImports'
import { stickyRange } from '../editor/highlight'
import { setEditorView, setFocusedGroup } from '../editor/viewRef'
import { applyDiffMarks, setDiffGutterBlameProvider } from '../editor/diffGutter'
import { setBlameContentProvider } from '../editor/blame'
import { useFileDiffMarks, diffMarksFor } from '../store/diffMarks'
import type { DiffMark } from '../lib/diffMarks'
import { linkMirror, unlinkMirror, unlinkView } from '../editor/mirror'
import { signals } from '../editor/signals'
import {
  cancelScrollCorrection,
  captureScrollSpot,
  recallScroll,
  rememberScroll,
  restoreScroll,
  restoreScrollSpot,
  takeScrollRatio,
  type ScrollSpot,
} from '../editor/scrollMemory'
import { onLayoutDragging } from '../lib/layoutBus'
import { Icon } from './Icon'
import { EditorContextMenu } from './EditorContextMenu'
import { ContextMenu, type MenuItem } from './ContextMenu'
import { ImageView } from './ImageView'
import { Welcome } from './Welcome'
import { ChatPaneHost } from './ChatPaneHost'
import { DiffRuler } from './DiffRuler'
import { SymbolRuler } from './SymbolRuler'
import { MarkdownPreview } from './MarkdownPreview'
import { PanelLoading } from './PanelState'
import { Splitter } from './Splitter'
import { useT } from '../i18n'
import { tabTitle } from '../lib/tabTitle'
import { isMarkdownPath } from '../lib/markdown'
import { captureEditorContext } from '../editor/agentContext'
import { editorSelections } from '../editor/selectionRegistry'
import { activeRoot } from '../store/workspace'

const GitSettings = lazy(() => import('./GitSettings').then(m => ({ default: m.GitSettings })))
const SettingsView = lazy(() => import('./SettingsView').then(m => ({ default: m.SettingsView })))
const DiffView = lazy(() => import('./DiffView').then(m => ({ default: m.DiffView })))
const GitGraphView = lazy(() => import('./GitGraphView'))

/**
 * Swap the state and its scroll position together: a new file starts at the top, switching back to a
 * tab restores the old spot. Capture the visible line and horizontal offset *before* setState, so a tab
 * switch records the line anchor of the outgoing tab and a background reload keeps the current one. id is
 * a composite "pane + tab" key.
 */
function swapState(
  view: EditorView,
  id: string,
  state: EditorState,
  prevId: string | null,
  keepCurrent = false,
  ratio?: number,
  blameAvailable = false,
) {
  const spot = captureScrollSpot(view)
  if (prevId && prevId !== id) rememberScroll(prevId, spot)
  view.setState(state)
  reconfigureTheme(view)
  configureRainbowBrackets(view, useSettings.getState().rainbowBrackets)
  configureUnusedImports(view, useSettings.getState().dimUnusedImports)
  setBlameEnabled(view, useSettings.getState().gitEnabled !== false && useSettings.getState().inlineBlame && feature.inlineBlame() && blameAvailable)
  // keepCurrent preserves the spot captured before the reload; a fresh tab starts at the top (no memory yet).
  const currentSpot: ScrollSpot = keepCurrent ? spot : { top: 0, left: 0 }
  restoreScroll(view, id, currentSpot, keepCurrent, ratio, view.state)
}

/**
 * A state built from disk (session restore / LRU rebuild) carries a non-zero caret but there is no scroll
 * memory yet. Without this the file opens at the top and the caret only scrolls into view on the first key.
 */
function revealRestoredCursor(view: EditorView, key: string) {
  if (recallScroll(key) !== undefined) return
  const head = view.state.selection.main.head
  if (head <= 0) return
  // This owns the position: drop the "start at the top" restore scheduled by swapState.
  cancelScrollCorrection()
  view.dispatch({ effects: EditorView.scrollIntoView(head, { y: 'nearest' }) })
}

/** Stable empty array: applying it clears marks without dispatching on every render. */
const NO_DIFF_MARKS: DiffMark[] = []

type EditorMenuState = {
  x: number
  y: number
  symbol: CursorSymbol | null
  tabId: string
  from: number
  to: number
  doc: EditorState['doc']
  hasSelection: boolean
}

/** These tabs show no editor: images / diffs mount other content, SVG preview gives the area to the image. */
function isEditorHidden(tab: Tab | null): boolean {
  if (!tab) return true
  // untitled buffers do have an editor, they just have no file on disk yet
  return (tab.kind !== 'file' && tab.kind !== 'untitled') || Boolean(tab.preview)
}

function applyReveal(view: EditorView, request: RevealRequest) {
  // This jump owns the position: the restore of the file just opened ("start on line 1") is still in flight
  // and would otherwise put the reader back at the top of the file a frame later
  cancelScrollCorrection()
  const doc = view.state.doc
  const lineNo = Math.min(Math.max(1, request.line), doc.lines)
  const line = doc.line(lineNo)
  const pos = Math.min(line.from + Math.max(0, request.col - 1), line.to)

  // A background refresh (reload triggered by autosave) must never move the user's cursor:
  // only restore the position when the state was just rebuilt and the cursor sits at the top
  if (request.focus === false) {
    if (view.state.selection.main.head === 0) view.dispatch({ selection: { anchor: pos } })
    return
  }

  // Caret only (restore / jump to line): do not select the whole line, or the next keystroke replaces it
  if (request.caret) {
    view.dispatch({
      selection: { anchor: pos },
      effects: request.spot ? [] : EditorView.scrollIntoView(pos, { y: 'center' }),
    })
    view.focus()
    if (request.spot) restoreScrollSpot(view, request.spot, view.state)
    useTabs.getState().markCursor(request.tabId, lineNo, pos - line.from + 1)
    return
  }

  // Search hit: select the matched text (whole line without a length) and center it in the viewport
  const end = request.length ? Math.min(line.to, pos + Math.max(1, request.length)) : line.to
  view.dispatch({
    selection: { anchor: pos, head: end },
    effects: EditorView.scrollIntoView(pos, { y: 'center' }),
  })
  // The highlight stays until the user clicks elsewhere / blurs, instead of fading after 1.4s
  stickyRange(view, pos, end)
  view.focus()
}

/** Apply the latest disk-based git marks after a state swap (the new state starts with an empty gutter). */
function applyTabDiffMarks(view: EditorView, tab: Tab) {
  if (tab.kind !== 'file' || tab.external) return
  applyDiffMarks(view, diffMarksFor(tab.root, tab.rel))
}

/**
 * One pane's CodeMirror view (there is only one in the whole app when unsplit). Switching tabs only
 * calls setState, never rebuilds the DOM; LRU evictions are rebuilt on demand (unmodified files re-read from disk).
 */
export function EditorHost({ groupId }: { groupId: TabGroupId }) {
  const t = useT()
  const hostRef = useRef<HTMLDivElement>(null)
  const contentRef = useRef<HTMLDivElement>(null)
  const viewRef = useRef<EditorView | null>(null)
  /** id of the tab currently mounted in the view, used to save the previous file's scroll position */
  const shownIdRef = useRef<string | null>(null)
  const canFocusEditor = () =>
    useTabs.getState().activeGroupId === groupId &&
    !terminalFocused() &&
    !useUi.getState().overlay &&
    !useUi.getState().confirmReq &&
    !useUi.getState().promptReq &&
    !useUi.getState().unsavedReq

  const group = useTabs((s) => s.groups.find((g) => g.id === groupId))
  const activeId = group?.activeId ?? null
  const gitSettingsTabs = useTabs(useShallow(s => s.tabs.filter(tab =>
    tab.kind === 'settings' && tab.root && group?.order.includes(tab.id))))
  const tabCount = useTabs(s => s.tabs.length)
  const setMarkdownPreviewRatio = useTabs((s) => s.setMarkdownPreviewRatio)
  const reveal = useTabs((s) => s.reveal)
  const stateEpoch = useTabs((s) => s.stateEpoch)
  const palette = useSettings((s) => s.palette)
  const fontSize = useSettings((s) => s.fontSize)
  const fontFamily = useSettings((s) => s.fontFamily)
  const fontWeight = useSettings((s) => s.fontWeight)
  const fontItalic = useSettings((s) => s.fontItalic)
  const rainbowBrackets = useSettings((s) => s.rainbowBrackets)
  const dimUnusedImports = useSettings((s) => s.dimUnusedImports)
  const symbolRuler = useSettings((s) => s.symbolRuler)
  const inlineBlame = useSettings(s => s.gitEnabled !== false && s.inlineBlame)
  const blameData = useBlame((s) => (activeId ? s.byTab[activeId] : null))
  const blameSource = useBlame((s) => (activeId ? s.source[activeId] : undefined))
  const activeTab = useTabs(s => s.tabs.find(tab => tab.id === activeId) ?? null)
  const activeFilePath = activeTab?.kind === 'file'
    ? activeTab.external
      ? activeTab.root
      : `${activeTab.root}${activeTab.root.endsWith('/') || activeTab.root.endsWith('\\') ? '' : '/'}${activeTab.rel}`
    : null
  const isFavoriteFile = useWorkspace(state => Boolean(activeFilePath && state.favoriteFiles.some(file => sameFavoritePath(file.path, activeFilePath))))
  const hidden = isEditorHidden(activeTab)
  /** Plain files inside a Git repo get the right-edge ruler and the matching line-number gutter. */
  const isGitRepo = useWorkspace(
    (s) => s.roots.find((root) => root.id === activeTab?.root)?.isGitRepo ?? false,
  )
  const gitEnabled = useSettings(s => s.gitEnabled !== false)
  const showRuler = Boolean(gitEnabled && activeTab?.kind === 'file' && !activeTab.preview && isGitRepo)
  /** Symbols and find hits need an editor; preview tabs and other kinds have none. */
  const showSymbols = Boolean(symbolRuler && activeTab?.kind === 'file' && !activeTab.preview)
  const diffEpoch = useTabs((s) =>
    activeTab ? (s.diffEpoch[activeTab.root] ?? 0) + (s.diffEpoch[activeTab.id] ?? 0) : 0,
  )
  const diffEntry = useFileDiffMarks(
    activeTab?.root ?? '',
    activeTab?.rel ?? '',
    showRuler && !activeTab?.external,
    activeTab?.dirty ?? false,
    activeTab?.mtime ?? 0,
    diffEpoch,
  )
  const markdownPreviewRatio =
    activeTab?.kind === 'file' && isMarkdownPath(activeTab.rel)
      ? group?.markdownPreview?.[activeTab.id]
      : undefined
  const markdownPreviewOpen = markdownPreviewRatio !== undefined
  /** Mirror state for a split of the same file (the two panes cannot share one EditorState) */
  const stateKey = useTabs(s => activeId ? editorStateKey(activeId, groupId, s.groups) : null)
  /** Scroll positions are keyed by "pane + tab", so each pane scrolls on its own */
  const scrollKey = (id: string) => `${groupId}:${id}`
  /** Whether the same file is also open in the other pane (decides if mirror sync is attached) */
  const shared = useTabs(s => Boolean(activeId && s.groups.length > 1 &&
    s.groups.every(g => g.order.includes(activeId))))

  /**
   * SVG preview renders the editor's current text (incl. unsaved edits). null = no state available;
   * then error out rather than falling back to disk and showing stale content.
   */
  const svgText = useMemo(() => {
    if (!activeTab || activeTab.kind !== 'file' || !activeTab.preview) return undefined
    const state = getEditorState(editorStateKey(activeTab.id, groupId, useTabs.getState().groups))
    return state ? state.doc.toString() : null
    // The doc is read-only during preview; only an external reload (stateEpoch) can change it
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeTab?.id, activeTab?.kind, activeTab?.preview, stateEpoch, groupId])

  const [restoring, setRestoring] = useState(false)
  /** Delay the "restoring" hint: it usually finishes instantly, so showing it at once just flashes; only
   * show it when it is really slow (large file / first language-pack load). */
  const [slowRestore, setSlowRestore] = useState(false)
  const [editorMenu, setEditorMenu] = useState<EditorMenuState | null>(null)
  const lookup = useRef<AbortController | null>(null)
  const [lookingUp, setLookingUp] = useState('')
  const [referenceMenu, setReferenceMenu] = useState<{
    x: number; y: number; name: string; hits: SymbolReference[]; truncated: boolean; text?: boolean; current: () => boolean
  } | null>(null)
  const formatting = useTabs((s) => s.formatting)

  useEffect(() => {
    setEditorMenu(null)
    setReferenceMenu(null)
  }, [activeId])

  useEffect(() => {
    if (!restoring) {
      setSlowRestore(false)
      return
    }
    const timer = setTimeout(() => setSlowRestore(true), 240)
    return () => clearTimeout(timer)
  }, [restoring])

  useEffect(() => {
    const host = hostRef.current
    if (!host) return
    const view = new EditorView({ parent: host })
    viewRef.current = view
    setEditorView(groupId, view)
    const unregisterContext = editorSelections.register(groupId, () => {
      const state = useTabs.getState()
      const id = state.groups.find(group => group.id === groupId)?.activeId
      const tab = state.tabs.find(tab => tab.id === id)
      if (!tab || shownIdRef.current !== tab.id || isEditorHidden(tab)) return null
      const root = tab.root || activeRoot()?.id || ''
      return { root, attachments: captureEditorContext(view.state, tab, root) }
    }, () => {
      const state = useTabs.getState()
      const id = state.groups.find(group => group.id === groupId)?.activeId
      const tab = state.tabs.find(tab => tab.id === id)
      return Boolean(tab && shownIdRef.current === tab.id && !isEditorHidden(tab) &&
        view.state.selection.ranges.some(range => !range.empty))
    })
    const unsubscribeContext = useTabs.subscribe(() => editorSelections.notify(groupId))
    if (useTabs.getState().activeGroupId === groupId) setFocusedGroup(groupId)

    // Keep the recorded position fresh while the reader scrolls. Every path back to a tab (switching,
    // coming back from a diff / image tab, a re-measure after being hidden) can then return to the real
    // offset instead of relying on one snapshot taken at the moment of leaving.
    let frame = 0
    const onScroll = () => {
      if (frame) return
      frame = requestAnimationFrame(() => {
        frame = 0
        const id = shownIdRef.current
        if (id) rememberScroll(`${groupId}:${id}`, view.scrollDOM.scrollTop, view.scrollDOM.scrollLeft)
      })
    }
    view.scrollDOM.addEventListener('scroll', onScroll, { passive: true })

    const onContextMenu = (event: MouseEvent) => {
      const state = useTabs.getState()
      const id = state.groups.find((g) => g.id === groupId)?.activeId
      const tab = state.tabs.find((candidate) => candidate.id === id)
      if (!id || !tab || (tab.kind !== 'file' && tab.kind !== 'untitled') || tab.preview) return
      event.preventDefault()
      lookup.current?.abort()
      setLookingUp('')
      state.setActiveGroup(groupId)
      const current = view.state.selection.main
      const at = view.posAtCoords({ x: event.clientX, y: event.clientY }) ?? current.head
      const preserveSelection = !current.empty && at >= current.from && at <= current.to
      if (!preserveSelection) view.dispatch({ selection: { anchor: at } })
      const selection = preserveSelection ? current : view.state.selection.main
      setEditorMenu({
        x: event.clientX,
        y: event.clientY,
        tabId: tab.id,
        from: selection.from,
        to: selection.to,
        doc: view.state.doc,
        hasSelection: !selection.empty,
        symbol: tab.kind === 'file' && !tab.external ? symbolForMenu(view.state.doc, selection.from, selection.to, at) : null,
      })
    }
    view.contentDOM.addEventListener('contextmenu', onContextMenu)

    return () => {
      unsubscribeContext()
      unregisterContext()
      view.scrollDOM.removeEventListener('scroll', onScroll)
      view.contentDOM.removeEventListener('contextmenu', onContextMenu)
      if (frame) cancelAnimationFrame(frame)
      // A layout change that does remount the pane must still find the reader's offset: record the live
      // scroll position before the view is destroyed.
      if (shownIdRef.current) rememberScroll(`${groupId}:${shownIdRef.current}`, captureScrollSpot(view))
      unlinkView(view)
      setEditorView(groupId, null)
      view.destroy()
      viewRef.current = null
    }
  }, [groupId])

  useEffect(() => {
    const view = viewRef.current
    // The previous file's commit card must not stay on screen after switching / closing all tabs
    useCommitHover.getState().hide()

    if (!view) return
    const forgetShown = () => {
      if (shownIdRef.current) unlinkMirror(shownIdRef.current, groupId)
      shownIdRef.current = null
      editorSelections.notify(groupId)
    }

    if (!activeId) {
      // After all tabs close the view still holds the previous document; forget it and blur so
      // keystrokes never enter an invisible editor and reopening the same file starts at the top
      forgetShown()
      setRestoring(false)
      view.contentDOM.blur()
      return
    }
    const tabs = useTabs.getState().tabs
    const tab = tabs.find((t) => t.id === activeId)
    if (!tab) {
      forgetShown()
      view.contentDOM.blur()
      return
    }

    const shown = shownIdRef.current

    // SVG preview: the document did not change, so keep shownIdRef and reuse the scroll position
    // when switching back to source
    if (tab.kind === 'file' && tab.preview) {
      rememberScroll(scrollKey(activeId), captureScrollSpot(view))
      forgetShown()
      setRestoring(false)
      view.contentDOM.blur()
      return
    }

    // Image preview / diff / welcome / settings / chat mount no EditorState: remember the last text file's
    // position first, then hide the editor, or focus stays in CodeMirror and typing edits an invisible file.
    // Untitled buffers do have an EditorState; treating them as virtual tabs would leave the previous file mounted.
    if (tab.kind !== 'file' && tab.kind !== 'untitled') {
      if (shown && shown !== activeId && tabs.some((t) => t.id === shown)) {
        rememberScroll(scrollKey(shown), captureScrollSpot(view))
      }
      forgetShown()
      setRestoring(false)
      view.contentDOM.blur()
      return
    }

    let cancelled = false
    const key = stateKey ?? activeId
    const cached = getEditorState(key)

    // Remember the previous file's scroll amount before switching; skip closed tabs (cleared in close)
    const switching = shown !== null && shown !== activeId
    const prevAlive = switching && tabs.some((t) => t.id === shown)
    // Only a background reload of the same tab keeps the current scroll position; everything else
    // starts at the top (newly opened files, returning from image preview to an unseen file)
    const keepCurrent = shown === activeId
    // After the switch this view no longer shows the old tab
    if (shown && shown !== activeId) unlinkMirror(shown, groupId)

    const blameAvailable = useSettings.getState().gitEnabled !== false && tab.kind === 'file' && !tab.external

    if (cached) {
      const changed = view.state !== cached
      if (changed) {
        swapState(
          view,
          scrollKey(activeId),
          cached,
          prevAlive && shown ? scrollKey(shown) : null,
          keepCurrent,
          // Handed over by the empty diff that just became this file tab
          takeScrollRatio(activeId),
          blameAvailable,
        )
      }
      view.dispatch({ effects: gitEditCompartment.reconfigure(gitEditLock(isGitEditLocked(tab.root))) })
      applyTabDiffMarks(view, tab)
      shownIdRef.current = activeId
      editorSelections.notify(groupId)
      linkMirror(activeId, groupId, view)
      signals.onOutlineReady(activeId)
      const head = cached.selection.main.head
      const line = cached.doc.lineAt(head)
      useTabs.getState().markCursor(activeId, line.number, head - line.from + 1)
      const data = useBlame.getState().byTab[activeId] ?? null
      if (data && blameAvailable && useSettings.getState().inlineBlame && feature.inlineBlame()) {
        applyBlameToView(view, data)
      }
      // Grab focus only on a real tab switch when the editor owns focus;
      // a background refresh from stateEpoch (keepCurrent) must never steal focus from the terminal
      if (changed) {
        if (!keepCurrent && canFocusEditor()) view.focus()
      } else if (!keepCurrent) {
        // Nothing was swapped because the view still holds this document: coming back from a diff / image /
        // welcome tab, the offset has to be written back by hand — measuring and focusing the hidden editor
        // in between can leave the reader at the top of the file. Restores by visible line.
        restoreScroll(view, scrollKey(activeId), { top: 0, left: 0 }, false, takeScrollRatio(activeId), view.state)
      }
      // A restored/built state with a saved caret but no scroll memory opens on that caret, not on line 1.
      if (!keepCurrent) revealRestoredCursor(view, scrollKey(activeId))
      return
    }

    setRestoring(true)
    void (async () => {
      let state: EditorState | null = null
      try {
        state = await ensureEditorState(tab, groupId)
      } catch (e) {
        // A mirror / language-pack failure must not leave the pane blank forever: report and fall back to disk
        useUi.getState().toast(errorText(e), 'error')
      } finally {
        if (cancelled) {
          setRestoring(false)
        }
      }
      if (cancelled) return
      if (!state) {
        setRestoring(false)
        return
      }
      if (view.state !== state) {
        swapState(
          view,
          scrollKey(activeId),
          state,
          prevAlive && shown ? scrollKey(shown) : null,
          keepCurrent,
          takeScrollRatio(activeId),
          blameAvailable,
        )
      }
      view.dispatch({ effects: gitEditCompartment.reconfigure(gitEditLock(isGitEditLocked(tab.root))) })
      applyTabDiffMarks(view, tab)
      // A freshly mounted side pane may not be measured yet (width 0 makes CodeMirror compute no viewport),
      // so measure once after setState and once more on the next frame as a fallback
      view.requestMeasure()
      requestAnimationFrame(() => {
        if (cancelled || !view.dom.isConnected) return
        view.requestMeasure()
      })
      shownIdRef.current = activeId
      editorSelections.notify(groupId)
      linkMirror(activeId, groupId, view)
      signals.onOutlineReady(activeId)
      setRestoring(false)
      if (!keepCurrent) revealRestoredCursor(view, scrollKey(activeId))
      if (!keepCurrent && canFocusEditor()) view.focus()
      // A rebuilt state has no blame, apply it again. A dirty state must not inherit disk blame:
      // hide it and ask for content-aware blame of the buffer that is actually on screen.
      const latest = useBlame.getState().byTab[activeId] ?? null
      const currentTab = useTabs.getState().tabs.find((tab) => tab.id === activeId)
      const canBlame = Boolean(
        useSettings.getState().gitEnabled !== false && currentTab && currentTab.kind === 'file' && !currentTab.external,
      )
      if (canBlame && currentTab?.dirty) {
        // The state may have been swapped away mid-edit: its old rows (disk or an older buffer
        // version) are not trustworthy, so hide them and re-blame the document on screen.
        if (useSettings.getState().inlineBlame) applyBlameToView(view, null)
        if (currentTab) {
          void useBlame
            .getState()
            .fetchForBuffer(currentTab, view.state.doc.toString(), 0)
        }
      } else if (canBlame && latest && useSettings.getState().inlineBlame) {
        applyBlameToView(view, latest)
      }
      // Reveal happens only in the focused pane; the other pane syncs the doc but does not jump
      const pending = useTabs.getState().reveal
      if (pending && pending.tabId === activeId && useTabs.getState().activeGroupId === groupId) {
        applyReveal(view, pending)
      }
    })()

    return () => {
      cancelled = true
    }
    // Deps: tabCount (close then reopen the same file), stateEpoch (disk content reloaded),
    // activeTab.preview (source / preview toggle), stateKey + shared (attach / detach mirror across panes)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeId, tabCount, stateEpoch, activeTab?.preview, stateKey, shared])

  useEffect(() => {
    const view = viewRef.current
    if (!view || !reveal || reveal.tabId !== activeId) return
    // Wait until this tab's state is actually mounted; async-loading tabs apply pending reveal on completion.
    if (shownIdRef.current !== activeId) return
    // Image tabs have no EditorState and the editor is hidden during SVG preview:
    // never aim a reveal request at an invisible document in either case
    if ((activeTab?.kind !== 'file' && activeTab?.kind !== 'untitled') || activeTab.preview) return
    // When two panes share one file, jump only in the focused pane; the other does not follow
    if (useTabs.getState().activeGroupId !== groupId) return
    applyReveal(view, reveal)
  }, [reveal, activeId, activeTab?.kind, activeTab?.preview, groupId])

  useEffect(() => {
    const view = viewRef.current
    if (!view || !activeId || !inlineBlame) return
    if (!activeTab || activeTab.kind !== 'file' || activeTab.external) return
    // A dirty tab may only show blame computed from its buffer, never the saved file's rows.
    if (activeTab?.dirty && blameSource !== 'buffer') {
      applyBlameToView(view, null)
      return
    }
    applyBlameToView(view, blameData ?? null)
  }, [blameData, activeId, activeTab?.dirty, blameSource, inlineBlame])

  // The editor plugin asks for fresh blame about 450 ms after the user stops typing.
  useEffect(() => {
    const view = viewRef.current
    if (!view) return
    if (!activeTab || activeTab.kind !== 'file' || activeTab.external) {
      setBlameContentProvider(view, null)
      return
    }
    setBlameContentProvider(view, (contents, version) => {
      const current = useTabs.getState().tabs.find((tab) => tab.id === activeTab.id)
      if (!current || current.kind !== 'file') return
      void useBlame.getState().fetchForBuffer(current, contents, version)
    })
    return () => setBlameContentProvider(view, null)
  }, [activeId, stateEpoch, activeTab?.kind, activeTab?.external])

  // Marks arrive asynchronously after the state swap; dispatch only the gutter effect, never a full swap.
  useEffect(() => {
    const view = viewRef.current
    if (!view || !activeTab || activeTab.kind !== 'file' || activeTab.external) return
    applyDiffMarks(view, diffEntry?.marks ?? NO_DIFF_MARKS)
  }, [diffEntry, activeId, stateEpoch])

  // A gutter click can ask for blame even when inline blame is disabled: fetch this active file on demand.
  useEffect(() => {
    const view = viewRef.current
    if (!view) return
    if (!gitEnabled || !activeTab || activeTab.kind !== 'file' || activeTab.external) {
      setDiffGutterBlameProvider(view, null)
      return
    }
    setDiffGutterBlameProvider(view, (contents) => {
      const current = useTabs.getState().tabs.find((tab) => tab.id === activeTab.id)
      if (!current || current.kind !== 'file') return Promise.resolve(null)
      // Force: a gutter click must still work when inline blame is off. attach=false: the card
      // consumes this result directly, so it does not replace the tab's stored rows.
      return useBlame.getState().fetchForBuffer(current, contents, 0, false, true)
    })
    return () => setDiffGutterBlameProvider(view, null)
  }, [gitEnabled, activeId, stateEpoch, activeTab?.kind, activeTab?.external])

  useEffect(() => {
    const view = viewRef.current
    if (view) reconfigureTheme(view)
  }, [palette, fontSize, fontFamily, fontWeight, fontItalic])

  useEffect(() => {
    const view = viewRef.current
    if (view) configureRainbowBrackets(view, rainbowBrackets)
  }, [rainbowBrackets])

  useEffect(() => {
    const view = viewRef.current
    if (view) configureUnusedImports(view, dimUnusedImports)
  }, [dimUnusedImports])

  useEffect(() => {
    const view = viewRef.current
    const available = Boolean(activeTab && activeTab.kind === 'file' && !activeTab.external)
    if (view) setBlameEnabled(view, inlineBlame && available)
    // Enabling the feature must fill the blank row without waiting for another tab switch.
    if (inlineBlame && available && activeTab) {
      useBlame.getState().scheduleFetch(activeTab)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [inlineBlame])

  // The CodeMirror host changes width when the in-pane Markdown preview opens, closes, or is resized.
  useEffect(() => {
    const view = viewRef.current
    if (!view) return
    view.requestMeasure()
    const frame = requestAnimationFrame(() => {
      if (viewRef.current === view && view.dom.isConnected) view.requestMeasure()
    })
    return () => cancelAnimationFrame(frame)
  }, [markdownPreviewOpen])

  // The editor is hidden during preview (cannot be measured), so return to text re-measures; coming back
  // from preview also hands focus to the editor, otherwise typing lands on a page with no focus.
  useEffect(() => {
    const view = viewRef.current
    if (!view || hidden || !activeId) return
    view.requestMeasure()
    if (canFocusEditor()) view.focus()
  }, [hidden])

  // Force a re-measure after a drag ends (splitter / terminal panel):
  // CodeMirror may reuse the previous line height on fast resizes, overlapping text
  useEffect(() => {
    return onLayoutDragging((active) => {
      if (!active) viewRef.current?.requestMeasure()
    })
  }, [])

  const focusGroup = () => {
    if (useTabs.getState().activeGroupId !== groupId) {
      useTabs.getState().setActiveGroup(groupId)
    }
  }

  const copyEditorText = async (text: string, label: string, tabId: string) => {
    const view = viewRef.current
    await copyText(text, label)
    if (view && shownIdRef.current === tabId) view.focus()
  }

  const copyEditorSelection = () => {
    const menu = editorMenu
    const view = viewRef.current
    if (!menu?.hasSelection || !view || view.state.doc !== menu.doc || shownIdRef.current !== menu.tabId) return
    void copyEditorText(view.state.sliceDoc(menu.from, menu.to), t('editor.context.selectedText'), menu.tabId)
  }

  const cutEditorSelection = async () => {
    const menu = editorMenu
    const view = viewRef.current
    const tab = menu && useTabs.getState().tabs.find(candidate => candidate.id === menu.tabId)
    if (!menu || !view || !tab || tab.readOnly || isGitEditLocked(tab.root) || shownIdRef.current !== menu.tabId) return
    if (!menu.hasSelection || view.state.doc !== menu.doc) return
    const selectedText = view.state.sliceDoc(menu.from, menu.to)
    if (!selectedText) return
    const copied = await copyText(selectedText, t('editor.context.selectedText'))
    if (shownIdRef.current === menu.tabId) view.focus()
    if (!copied || shownIdRef.current !== menu.tabId || view.state.doc !== menu.doc) return
    view.dispatch({ changes: { from: menu.from, to: menu.to, insert: '' }, selection: { anchor: menu.from } })
    view.focus()
  }

  const pasteIntoEditor = async () => {
    const menu = editorMenu
    const view = viewRef.current
    const tab = menu && useTabs.getState().tabs.find(candidate => candidate.id === menu.tabId)
    if (!menu || !view || !tab || tab.readOnly || isGitEditLocked(tab.root) || shownIdRef.current !== menu.tabId) return
    const text = await readClipboardText()
    if (!text || shownIdRef.current !== menu.tabId || view.state.doc !== menu.doc) return
    view.dispatch({ changes: { from: menu.from, to: menu.to, insert: text }, selection: { anchor: menu.from + text.length } })
    view.focus()
  }

  useEffect(() => {
    setLookingUp('')
    return () => lookup.current?.abort()
  }, [activeId, hidden])

  useEffect(() => {
    const cancel = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || event.isComposing) return
      lookup.current?.abort()
      setLookingUp('')
    }
    window.addEventListener('keydown', cancel)
    return () => window.removeEventListener('keydown', cancel)
  }, [])

  const navigate = async (definition: boolean, menu?: EditorMenuState, position?: number) => {
    const view = viewRef.current
    const tab = activeTab
    const tabs = useTabs.getState()
    if (!view || hidden || tab?.kind !== 'file' || tab.external || tab.preview ||
      shownIdRef.current !== tab.id || tabs.activeGroupId !== groupId ||
      (menu && (menu.doc !== view.state.doc || menu.tabId !== tab.id))) return
    const state = view.state
    const selection = state.selection.main
    const symbol = menu?.symbol ?? symbolForMenu(state.doc, position ?? selection.from,
      position ?? selection.to, position ?? selection.head)
    lookup.current?.abort()
    setEditorMenu(null)
    setReferenceMenu(null)
    setLookingUp('')
    if (!symbol) {
      useUi.getState().toast(t('editor.referencesNoSymbol'), 'info')
      return
    }
    const controller = new AbortController()
    lookup.current = controller
    const current = () => {
      const live = useTabs.getState()
      return !controller.signal.aborted && viewRef.current === view && shownIdRef.current === tab.id &&
        live.activeGroupId === groupId && live.activeId === tab.id &&
        view.state.doc === state.doc && view.state.selection.eq(state.selection)
    }
    const coords = view.coordsAtPos(symbol.from) ?? view.dom.getBoundingClientRect()
    const x = menu?.x ?? coords.left
    const y = menu?.y ?? coords.bottom
    const buffers = new Map<string, EditorState['doc']>()
    for (const file of tabs.tabs) {
      if (file.kind !== 'file' || file.external || file.root !== tab.root || !file.dirty) continue
      const doc = getEditorState(file.id)?.doc
      if (doc) buffers.set(file.rel, doc)
    }
    const timer = setTimeout(() => { if (current()) setLookingUp(symbol.name) }, 180)
    try {
      const result = await navigateSymbol(tab.root, tab.rel, state, symbol, definition, buffers, controller.signal)
      if (!current()) return
      const [first] = result.hits
      if (!first) {
        useUi.getState().toast(t(definition ? 'definition.none' : 'references.none', { name: symbol.name }), 'info')
      } else if (definition && result.hits.length === 1 && !result.truncated) {
        await useTabs.getState().openAt(first.root, first.rel, first.line, first.column, first.length)
      } else {
        setReferenceMenu({ x, y, name: symbol.name, current, ...result })
      }
    } catch (error) {
      if (current()) useUi.getState().toast(errorText(error), 'error')
    } finally {
      clearTimeout(timer)
      if (lookup.current === controller && viewRef.current === view) setLookingUp('')
    }
  }

  useEffect(() => signals.subscribeNavigation((definition, source, position) => {
    if (!source || source === viewRef.current) void navigate(definition, undefined, position)
  }))

  const ratio = markdownPreviewRatio ?? 0.5
  const editorStyle = markdownPreviewOpen
    ? { flexGrow: ratio, flexBasis: 0 }
    : { flexGrow: 1, flexBasis: 0 }
  const previewStyle = markdownPreviewOpen
    ? { flexGrow: 1 - ratio, flexBasis: 0 }
    : undefined

  const onMarkdownSplitterDrag = (delta: number) => {
    const width = contentRef.current?.clientWidth ?? 0
    if (!width || !activeId) return
    const current = useTabs
      .getState()
      .groups.find((g) => g.id === groupId)?.markdownPreview?.[activeId]
    if (current === undefined) return
    setMarkdownPreviewRatio(groupId, activeId, current + delta / width)
  }

  return (
    <div ref={contentRef} className="absolute inset-0 flex min-h-0 min-w-0 overflow-hidden">
      <div
        className="relative min-h-0 min-w-0 overflow-hidden"
        style={editorStyle}
        onFocusCapture={activeTab?.kind === 'chat' ? (event) => {
          if (event.target.closest('.cm-editor')) focusGroup()
        } : undefined}
      >
        <div
          ref={hostRef}
          data-editor-host
          onPointerDownCapture={focusGroup}
          onFocusCapture={focusGroup}
          className={`absolute inset-y-0 left-0 right-0 overflow-hidden ${hidden ? 'invisible' : ''}`}
        />
        {showRuler && activeTab ? (
          <DiffRuler
            root={activeTab.root}
            rel={activeTab.rel}
            dirty={activeTab.dirty}
            mtime={activeTab.mtime}
            tabId={activeTab.id}
            groupId={groupId}
          />
        ) : null}
        {showSymbols && activeTab ? (
          <SymbolRuler
            key={activeTab.id}
            tabId={activeTab.id}
            groupId={groupId}
            path={activeTab.external ? activeTab.name : activeTab.rel}
          />
        ) : null}
        {activeTab?.kind === 'welcome' ? <Welcome /> : null}
        {activeTab?.kind === 'settings' && !activeTab.root ? <Suspense fallback={<PanelLoading />}><SettingsView /></Suspense> : null}
        {gitSettingsTabs.map(tab => (
          <Suspense key={tab.id} fallback={tab.id === activeId ? <PanelLoading /> : null}>
            <GitSettings root={tab.root} active={tab.id === activeId} />
          </Suspense>
        ))}
        <ChatPaneHost activeTab={activeTab} openTabIds={group?.order} />
        {activeTab?.kind === 'image' ? <ImageView tab={activeTab} /> : null}
        {activeTab?.kind === 'file' && activeTab.preview ? (
          <ImageView tab={activeTab} svgText={svgText} />
        ) : null}
        {activeTab?.kind === 'diff' ? <Suspense fallback={<PanelLoading />}><DiffView tab={activeTab} /></Suspense> : null}
        {activeTab?.kind === 'git-graph' ? <Suspense fallback={<PanelLoading />}><GitGraphView root={activeTab.root} /></Suspense> : null}
        {editorMenu && (activeTab?.kind === 'file' || activeTab?.kind === 'untitled') && !activeTab.preview ? (
          <EditorContextMenu
            x={editorMenu.x}
            y={editorMenu.y}
            tab={activeTab}
            editingDisabled={activeTab.readOnly || isGitEditLocked(activeTab.root)}
            formatting={formatting}
            symbol={editorMenu.symbol}
            hasSelection={editorMenu.hasSelection}
            canFavorite={activeTab.kind === 'file' && !activeTab.preview && Boolean(activeFilePath)}
            isFavorite={isFavoriteFile}
            onToggleFavorite={() => {
              if (!activeFilePath) return
              const workspace = useWorkspace.getState()
              const action = isFavoriteFile
                ? workspace.removeFavoriteFile(activeFilePath)
                : workspace.addFavoriteFiles([activeFilePath])
              void action.catch(error => useUi.getState().toast(errorText(error), 'error'))
            }}
            onSave={() => {
              setEditorMenu(null)
              void useTabs.getState().save(activeTab.id)
            }}
            onSaveWithoutFormatting={() => {
              setEditorMenu(null)
              void useTabs.getState().save(activeTab.id, { skipFormatting: true })
            }}
            onSaveAndFormat={() => {
              setEditorMenu(null)
              void useTabs.getState().saveAndFormat(activeTab.id)
            }}
            onClose={() => setEditorMenu(null)}
            onCopy={copyEditorSelection}
            onCut={() => void cutEditorSelection()}
            onPaste={() => void pasteIntoEditor()}
            onCopyRelativePath={() => void copyEditorText(activeTab.rel, t('explorer.copyRelativePath'), activeTab.id)}
            onCopyAbsolutePath={() => {
              if (!activeTab.root) return
              const absolute = activeTab.external || !activeTab.rel
                ? activeTab.root
                : `${activeTab.root}${activeTab.root.endsWith('/') || activeTab.root.endsWith('\\') ? '' : '/'}${activeTab.rel}`
              void copyEditorText(absolute, t('explorer.copyAbsolutePath'), activeTab.id)
            }}
            onRevealInFolder={() => {
              if (!activeTab.root) return
              void revealEntry(activeTab.root, activeTab.external ? '' : activeTab.rel)
            }}
            onDefinition={() => void navigate(true, editorMenu)}
            onFindReferences={() => void navigate(false, editorMenu)}
            onFormat={() => {
              setEditorMenu(null)
              void useTabs.getState().formatActive(activeTab.id)
            }}
          />
        ) : null}
        {lookingUp && (
          <div role="status" className="pointer-events-none absolute right-3 top-3 rounded bg-popup px-3 py-1 text-xs text-muted shadow-popup">
            {t('references.loading', { name: lookingUp })}
          </div>
        )}
        {referenceMenu ? (
          <ContextMenu
            x={referenceMenu.x}
            y={referenceMenu.y}
            maxHeight={320}
            minWidth={300}
            searchLabel={referenceMenu.hits.length > 8 ? t('search.placeholder') : undefined}
            onClose={() => setReferenceMenu(null)}
            footer={referenceMenu.text || referenceMenu.truncated ? (
              <span className="text-xs text-muted">
                {[referenceMenu.text && t('references.text'), referenceMenu.truncated && t('references.truncated')].filter(Boolean).join(' · ')}
              </span>
            ) : undefined}
            items={
              referenceMenu.hits.map((hit): MenuItem => ({
                label: `${hit.rel}:${hit.line}:${hit.column}`,
                description: hit.preview,
                onClick: () => {
                  if (!referenceMenu.current()) return
                  void useTabs
                    .getState()
                    .openAt(hit.root, hit.rel, hit.line, hit.column, hit.length)
                    .catch((e) => useUi.getState().toast(errorText(e), 'error'))
                },
              }))
            }
          />
        ) : null}
        {restoring && slowRestore ? (
          <div className="pointer-events-none absolute left-1/2 top-2 flex -translate-x-1/2 items-center gap-1.5 rounded-full border border-line bg-popup px-2.5 py-1 text-2xs text-muted shadow-popup">
            <Icon name="refresh" size={11} />
            {activeTab && activeTab.kind !== 'welcome' && activeTab.kind !== 'settings'
              ? t('editor.restoringFile', { name: tabTitle(activeTab) })
              : t('editor.restoringState')}
          </div>
        ) : null}
      </div>

      {markdownPreviewOpen && activeTab ? (
        <>
          <Splitter
            direction="v"
            tone="editor"
            resize={{ label: t('layout.resize', { panel: t('app.editor') }), value: ratio * 100,
              reset: () => setMarkdownPreviewRatio(groupId, activeTab.id, 0.5) }}
            onDrag={onMarkdownSplitterDrag}
            onCommit={() => viewRef.current?.requestMeasure()}
          />
          <div
            className="min-h-0 min-w-0 overflow-hidden"
            style={previewStyle}
            onPointerDownCapture={focusGroup}
          >
            <MarkdownPreview
              key={activeTab.id}
              root={activeTab.root}
              rel={activeTab.rel}
              tabId={activeTab.id}
              stateKey={stateKey}
              stateEpoch={stateEpoch}
            />
          </div>
        </>
      ) : null}
    </div>
  )
}
