import { useShallow } from 'zustand/react/shallow'
import { useShortcut, useShortcutTip } from '../lib/useShortcut'
import { isUnmodifiedCloseTarget } from '../lib/agentSessionClose'
import {
  memo,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'react'
import { createPortal } from 'react-dom'
import { useWorkspace } from '../store/workspace'
import { errorText } from '../lib/ipc'
import { sameFavoritePath } from '../lib/favoriteFiles'
import { groupTabs, recoveryDocument, useTabs, type Tab, type TabGroupId } from '../store/tabs'
import { isSvgPath } from '../lib/media'
import { basename, distinguishingParents, joinRel } from '../lib/paths'
import { isMarkdownPath } from '../lib/markdown'
import { groupUnderPointer, highlightPane, insertionIndex } from '../lib/groupDrop'
import { dragFrame } from '../lib/dragFrame'
import { lockTextSelection } from '../lib/fileDragState'
import { ContextMenu, type MenuItem } from './ContextMenu'
import { FileIcon } from './FileIcon'
import { Icon } from './Icon'
import { useT } from '../i18n'
import { tabTitle, tabTooltip } from '../lib/tabTitle'
import { useAgent } from '../store/agent'
import { useUi } from '../store/ui'
import { AgentProviderIcon } from './AgentProviderIcon'
import { AgentTabStatus } from './AgentTabStatus'
import { EditorContextActions } from './EditorContextActions'
import { openFileDialog, revealInExplorer } from '../lib/actions'
import { startWindowDragFromBlank } from '../lib/windowDrag'
import { WindowCaptionRow } from './WindowChrome'

const GAP = 2
/** Position estimate only, until the intrinsic tab width has been measured. */
const TAB_W = 140

function favoritePath(tab: Tab): string | null {
  if (tab.kind !== 'file') return null
  if (tab.external) return tab.root
  const separator = tab.root.endsWith('/') || tab.root.endsWith('\\') ? '' : '/'
  return `${tab.root}${separator}${tab.rel}`
}

/** Subscribe only to this chat's provider, including late session hydration. */
function ChatTabIcon({ tabId }: { tabId: string }) {
  const chatId = tabId.slice('chat:'.length)
  const provider = useAgent((s) => s.chats[chatId]?.provider ?? '')
  return <AgentProviderIcon provider={provider} className="shrink-0 text-accent" />
}

type DragState = { id: string; floating: boolean }

type MenuState = { x: number; y: number; tabId: string }

type Measurements = {
  widths: Record<string, number>
  viewportWidth: number
}

function filePath(tab: Tab) {
  return tab.external ? tab.root : joinRel(tab.root, tab.rel)
}

type TabItemProps = {
  groupId: TabGroupId
  tab: Tab
  parent?: string
  x: number
  active: boolean
  dragging: boolean
  away: boolean
  onPointerDown: (event: React.PointerEvent<HTMLDivElement>, id: string) => void
  onContextMenu: (event: React.MouseEvent<HTMLDivElement>, id: string) => void
  onDoubleClick: (event: React.MouseEvent<HTMLDivElement>, id: string) => void
  onClose: (id: string) => void
}

const TabItem = memo(function TabItem({
  groupId,
  tab,
  parent,
  x,
  active,
  dragging,
  away,
  onPointerDown,
  onContextMenu,
  onDoubleClick,
  onClose,
}: TabItemProps) {
  const t = useT()
  const closeTip = useShortcutTip('tab.closeCurrent', 'tabs.closeTip')
  const running = useAgent((state) =>
    tab.kind === 'chat' && state.chats[tab.id.slice('chat:'.length)]?.status === 'running',
  )
  return (
    <div
      data-tab-id={tab.id}
      onPointerDown={(event) => onPointerDown(event, tab.id)}
      onContextMenu={(event) => onContextMenu(event, tab.id)}
      onDoubleClick={(event) => onDoubleClick(event, tab.id)}
      data-tip={tab.kind === 'file' && !tab.external ? joinRel(tab.root, tabTooltip(tab)) : tabTooltip(tab)}
      data-active={active}
      data-dragging={dragging}
      data-away={away}
      data-pinned={tab.pinned}
      data-temporary={tab.temporary}
      className={`tab-pill group absolute left-0 top-[6px] flex h-[28px] cursor-pointer items-center gap-1.5 overflow-hidden pl-2.5 pr-1.5 text-sm ${
        active ? 'text-fg' : 'text-muted hover:bg-hover hover:text-fg/90'
      } ${dragging ? 'cursor-grabbing' : ''}`}
      style={{ transform: dragging && !away ? `translateX(var(--tab-drag-x, ${x}px))` : `translateX(${x}px)` }}
    >
      {/* Keep AXPress on the tab separate from the close and compare buttons. */}
      <div
        role="tab"
        aria-label={tabTooltip(tab)}
        aria-selected={active}
        tabIndex={active ? 0 : -1}
        data-tab-key={tab.id}
        className="flex h-full min-w-0 flex-1 items-center gap-1.5"
        onClick={event => {
          // Pointer activation already ran on press, before any drag.
          if (event.detail === 0) useTabs.getState().activate(tab.id, groupId)
        }}
      >
        {tab.kind === 'chat' ? (
          <ChatTabIcon tabId={tab.id} />
        ) : tab.kind === 'welcome' ? (
          <Icon name="home" className="shrink-0 text-muted" />
        ) : tab.kind === 'settings' ? (
          <Icon name="settings" className="shrink-0 text-muted" />
        ) : tab.kind === 'git-graph' ? (
          <Icon name="git-graph" className="shrink-0 text-accent" />
        ) : tab.kind === 'untitled' ? (
          <Icon name="files" className="shrink-0 text-muted" />
        ) : (
          // Use the real relative path so file and diff tabs resolve the same file icon.
          <FileIcon
            name={basename(tab.rel) || tab.name}
            className={`shrink-0 ${tab.kind === 'diff' ? 'opacity-70' : ''}`}
          />
        )}
        {/* Pinned tabs show the file name like normal ones; only the right slot becomes a pin
           (no close button to avoid accidental closes; unpin via the context menu). Same look as VSCode. */}
        <span className={`min-w-0 truncate ${tab.temporary ? 'italic' : ''}`}>{tabTitle(tab)}</span>
        {parent && <span className="max-w-24 truncate text-2xs text-muted">{parent}</span>}
        {tab.kind === 'chat' ? <AgentTabStatus chatId={tab.id.slice('chat:'.length)} /> : null}
      </div>
      {tab.diskChanged ? (
        <button
          type="button"
          className="flex h-[18px] w-[18px] shrink-0 items-center justify-center rounded-[var(--r-row)] text-danger hover:bg-danger/15 focus-visible:bg-danger/15"
          aria-label={t('diskCompare.title')}
          data-tip={`${t('tabs.diskChangedTip')} · ${t('diskCompare.title')}`}
          onPointerDown={(event) => event.stopPropagation()}
          onClick={(event) => {
            event.stopPropagation()
            useUi.getState().compareDisk(tab.id)
          }}
        >
          <Icon name="warning" size={12} />
        </button>
      ) : null}
      {tab.dirty ? (
        <span
          className="h-1.5 w-1.5 shrink-0 rounded-full bg-warning"
          role="img" aria-label={t('tabs.unsavedTip')}
          data-tip={t('tabs.unsavedTip')}
        />
      ) : null}
      {tab.pinned ? (
        <span
          className="flex h-[16px] w-[16px] shrink-0 items-center justify-center text-muted/60"
          data-tip={t('tabs.pinnedTip')}
        >
          <Icon name="pin" size={12} />
        </span>
      ) : running ? null : (
        /* Running agents have no close target, including on hover or keyboard focus. */
        <button
          onClick={(event) => {
            event.stopPropagation()
            onClose(tab.id)
          }}
          className={`ml-auto flex h-5 w-5 shrink-0 items-center justify-center rounded-[var(--r-row)] transition-[opacity,background-color] duration-fast hover:bg-hover-strong ${
            active && !tab.dirty
              ? 'opacity-60 group-hover:opacity-100 group-focus-within:opacity-100'
              : 'opacity-0 group-hover:opacity-100 group-focus-within:opacity-100'
          }`}
          data-tip-keys data-tip={closeTip}
          aria-label={closeTip}
        >
          <Icon name="close" size={12} />
        </button>
      )}
    </div>
  )
})

function NavigationButtons() {
  const back = useTabs(state => state.canNavigate('back'))
  const forward = useTabs(state => state.canNavigate('forward'))
  const backTip = useShortcutTip('view.back', 'commands.view.back')
  const forwardTip = useShortcutTip('view.forward', 'commands.view.forward')
  return (
    <div className="mr-1 flex shrink-0 items-center" onPointerDown={event => event.stopPropagation()}>
      {(['back', 'forward'] as const).map(direction => {
        const isBack = direction === 'back'
        const tip = isBack ? backTip : forwardTip
        return (
          <button
            key={direction}
            type="button"
            disabled={isBack ? !back : !forward}
            data-tip-keys data-tip={tip}
            aria-label={tip}
            onClick={() => void useTabs.getState().navigate(direction)}
            className="toolbar-icon"
          >
            <Icon name={isBack ? 'chevron-left' : 'chevron-right'} size={15} />
          </button>
        )
      })}
    </div>
  )
}

export function TabBar({
  groupId,
  showEmptyBar = false,
}: {
  groupId: TabGroupId
  /** Render the 36px strip even with zero tabs, so an empty project pane can open the blank menu. */
  showEmptyBar?: boolean
}) {
  const closeKeys = useShortcut('tab.close')
  const newFileKeys = useShortcut('file.new')
  const rightKeys = useShortcut('view.splitRight')
  const downKeys = useShortcut('view.splitDown')
  const splitTip = useShortcutTip('view.splitRight', 'tabs.splitTip')
  const t = useT()
  const allTabs = useTabs((s) => s.tabs)
  const formatting = useTabs((s) => s.formatting)
  const favoriteFiles = useWorkspace((s) => s.favoriteFiles)
  const activeGroupId = useTabs((s) => s.activeGroupId)
  const splitOrientation = useTabs((s) => s.splitOrientation)
  const group = useTabs((s) => s.groups.find((g) => g.id === groupId))
  const tabs = useMemo(() => groupTabs(allTabs, group), [allTabs, group])
  const parents = useMemo(() => distinguishingParents(tabs.filter(tab => tab.kind === 'file').map(filePath)), [tabs])
  const groupActiveId = group?.activeId ?? null
  const activate = useTabs((s) => s.activate)
  const closeIn = useTabs((s) => s.closeIn)
  const moveTabToGroup = useTabs((s) => s.moveTabToGroup)
  const promoteTab = useTabs((s) => s.promoteTab)
  const closeOthers = useTabs((s) => s.closeOthers)
  const closeLeft = useTabs((s) => s.closeLeft)
  const closeRight = useTabs((s) => s.closeRight)
  const closeAll = useTabs((s) => s.closeAll)
  const closeUnmodified = useTabs((s) => s.closeUnmodified)
  const pinTab = useTabs((s) => s.pinTab)
  const split = useTabs((s) => s.split)
  const unsplit = useTabs((s) => s.unsplit)
  const setActiveGroup = useTabs((s) => s.setActiveGroup)
  const togglePreview = useTabs((s) => s.togglePreview)
  const toggleMarkdownPreview = useTabs((s) => s.toggleMarkdownPreview)

  const trackRef = useRef<HTMLDivElement>(null)
  const stripRef = useRef<HTMLDivElement>(null)
  const [measurements, setMeasurements] = useState<Measurements>({ widths: {}, viewportWidth: 0 })
  const measurementsRef = useRef(measurements)
  const [drag, setDrag] = useState<DragState | null>(null)
  const stopDragRef = useRef<(() => void) | null>(null)
  const [menu, setMenu] = useState<MenuState | null>(null)
  const [blankMenu, setBlankMenu] = useState<{ x: number; y: number } | null>(null)
  const [tabList, setTabList] = useState<{ anchor: HTMLButtonElement; x: number; y: number } | null>(null)
  const [secondaryMenu, setSecondaryMenu] = useState<{ x: number; y: number } | null>(null)
  const ghostRef = useRef<HTMLDivElement>(null)
  const ghostTransform = useRef('')
  useLayoutEffect(() => {
    if (ghostRef.current) ghostRef.current.style.transform = ghostTransform.current
  }, [drag])
  /** Which strip edges have hidden tabs; drives the fade masks (the scrollbar itself is hidden) */
  const [stripFade, setStripFade] = useState({ left: false, right: false })
  const fadeFrameRef = useRef<number | null>(null)

  useEffect(() => {
    if (tabs.length < 2) setTabList(null)
  }, [tabs.length])
  const tabOrder = JSON.stringify(tabs.map((tab) => tab.id))
  const hasTabs = tabs.length > 0
  const measuredOnceRef = useRef(false)
  const wheelDeltaRef = useRef(0)
  const wheelFrameRef = useRef<number | null>(null)

  const commitMeasurements = useCallback((next: Measurements) => {
    const previous = measurementsRef.current
    if (
      previous.viewportWidth === next.viewportWidth &&
      Object.keys(previous.widths).length === Object.keys(next.widths).length &&
      Object.entries(next.widths).every(([id, width]) => previous.widths[id] === width)
    ) {
      return
    }
    measurementsRef.current = next
    setMeasurements(next)
  }, [])

  // Observe intrinsic sizes, including font/locale/title changes and pane/sidebar resizing.
  // Never feed these measurements back into the tab's own width.
  useLayoutEffect(() => {
    const track = trackRef.current
    const strip = stripRef.current
    if (!track || !strip) {
      measuredOnceRef.current = false
      commitMeasurements({ widths: {}, viewportWidth: 0 })
      return
    }

    // The first pass establishes every intrinsic width. Later observer callbacks only read tabs that
    // actually resized, while strip resizes update just the viewport used for active-tab visibility.
    // Avoid getBoundingClientRect() here: it forces a layout read for every tab on mount.
    let nextWidths = measurementsRef.current.widths
    const currentIds = new Set<string>()
    track.querySelectorAll<HTMLElement>('[data-tab-id]').forEach((el) => {
      const id = el.dataset.tabId
      if (!id) return
      currentIds.add(id)
      if (measuredOnceRef.current && nextWidths[id] !== undefined) return
      const width = el.offsetWidth
      if (width <= 0) return
      if (nextWidths === measurementsRef.current.widths) nextWidths = { ...nextWidths }
      nextWidths[id] = width
    })
    // Drop measurements for tabs that are no longer in this group.
    for (const id of Object.keys(nextWidths)) {
      if (currentIds.has(id)) continue
      if (nextWidths === measurementsRef.current.widths) nextWidths = { ...nextWidths }
      delete nextWidths[id]
    }

    measuredOnceRef.current = true
    commitMeasurements({
      widths: nextWidths,
      viewportWidth: strip.clientWidth,
    })

    const observer = new ResizeObserver((entries) => {
      let nextWidths: Record<string, number> = measurementsRef.current.widths
      let widthsChanged = false
      let nextViewport = measurementsRef.current.viewportWidth
      for (const entry of entries) {
        if (entry.target === strip) {
          nextViewport = strip.clientWidth
          continue
        }
        const tab = entry.target as HTMLElement
        const id = tab.dataset.tabId
        if (!id) continue
        const width = entry.borderBoxSize?.[0]?.inlineSize ?? entry.contentRect.width
        if (width <= 0 || measurementsRef.current.widths[id] === width) continue
        if (nextWidths === measurementsRef.current.widths) nextWidths = { ...nextWidths }
        nextWidths[id] = width
        widthsChanged = true
      }
      if (!widthsChanged && nextViewport === measurementsRef.current.viewportWidth) return
      commitMeasurements({ widths: nextWidths, viewportWidth: nextViewport })
    })
    observer.observe(strip)
    track.querySelectorAll<HTMLElement>('[data-tab-id]').forEach((el) => observer.observe(el))
    return () => observer.disconnect()
  }, [commitMeasurements, tabOrder])

  // Let the browser handle horizontal trackpad scrolling natively. Vertical mouse-wheel deltas are
  // accumulated and committed as one scrollLeft write per frame, with no layout reads in the handler.
  useEffect(() => {
    const strip = stripRef.current
    if (!strip) return
    const flush = () => {
      wheelFrameRef.current = null
      const delta = wheelDeltaRef.current
      wheelDeltaRef.current = 0
      if (delta !== 0) strip.scrollLeft += delta
    }
    const onWheel = (event: WheelEvent) => {
      if (event.shiftKey || Math.abs(event.deltaX) > Math.abs(event.deltaY)) return
      if (event.deltaY === 0) return
      event.preventDefault()
      wheelDeltaRef.current += event.deltaY
      if (wheelFrameRef.current === null) wheelFrameRef.current = requestAnimationFrame(flush)
    }
    strip.addEventListener('wheel', onWheel, { passive: false })
    return () => {
      strip.removeEventListener('wheel', onWheel)
      if (wheelFrameRef.current !== null) cancelAnimationFrame(wheelFrameRef.current)
      wheelFrameRef.current = null
      wheelDeltaRef.current = 0
    }
  }, [hasTabs])

  // Edge fades need one geometry read per change; scroll events are coalesced into one read per frame,
  // matching the wheel handler's no-read-in-the-hot-path rule.
  const updateStripFade = useCallback(() => {
    const strip = stripRef.current
    if (!strip) return
    const max = strip.scrollWidth - strip.clientWidth
    const left = max > 0 && strip.scrollLeft > 1
    const right = max > 0 && strip.scrollLeft < max - 1
    setStripFade((prev) => (prev.left === left && prev.right === right ? prev : { left, right }))
  }, [])

  useEffect(
    () => () => {
      if (fadeFrameRef.current !== null) cancelAnimationFrame(fadeFrameRef.current)
      fadeFrameRef.current = null
      stopDragRef.current?.()
    },
    [],
  )

  const onStripScroll = useCallback(() => {
    if (fadeFrameRef.current !== null) return
    fadeFrameRef.current = requestAnimationFrame(() => {
      fadeFrameRef.current = null
      updateStripFade()
    })
  }, [updateStripFade])

  // Cache absolute positions; drag/active updates can move a tab without rebuilding every layout.
  const { layout, cursor } = useMemo(() => {
    const positions = new Map<string, { x: number; w: number }>()
    let nextCursor = 0
    for (const tab of tabs) {
      const width = measurements.widths[tab.id] ?? TAB_W
      positions.set(tab.id, { x: nextCursor, w: width })
      nextCursor += width + GAP
    }
    return { layout: positions, cursor: nextCursor }
  }, [measurements.widths, tabOrder])

  // Scroll the active tab into view (the scrollbar is hidden once tabs overflow, so this is the only way).
  // Do it in the layout phase: a newly opened tab is already inside the viewport on the current frame,
  // instead of painting in place and then jumping.
  const draggingTab = drag !== null
  useLayoutEffect(() => {
    updateStripFade()
    const strip = stripRef.current
    if (!strip || !groupActiveId || draggingTab) return
    // Tabs are absolutely positioned at left:0 and moved with translateX, so `offsetLeft` is 0 for every
    // one. Use the cached layout instead of reading geometry from each node.
    const box = layout.get(groupActiveId)
    if (!box || measurements.widths[groupActiveId] === undefined) return
    const left = box.x
    const width = box.w
    const right = left + width
    // Already visible: leave the strip exactly where the user scrolled it to
    if (left >= strip.scrollLeft && right <= strip.scrollLeft + measurements.viewportWidth) return
    // No smooth behavior: switching files should snap, not animate
    if (left < strip.scrollLeft) strip.scrollLeft = left
    else strip.scrollLeft = right - measurements.viewportWidth
  }, [draggingTab, groupActiveId, layout, measurements, updateStripFade])

  const index = menu ? tabs.findIndex((t) => t.id === menu.tabId) : -1
  const menuTab = index >= 0 ? tabs[index] : null
  // Individual tabs already observe their own chat. Only open menus need group status.
  const runningIds = useAgent(useShallow(state => menu || tabList
    ? tabs.filter(tab => tab.kind === 'chat' && state.chats[tab.id.slice(5)]?.status === 'running').map(tab => tab.id)
    : null))
  const running = useMemo(() => new Set(runningIds), [runningIds])
  const isRunningTab = (tab: Tab | null) => !!tab && running.has(tab.id)
  const isRunningTabId = useCallback((id: string) =>
    id.startsWith('chat:') && useAgent.getState().chats[id.slice(5)]?.status === 'running', [])
  const cannotClose = (items: Tab[]) => !items.length || items.some(isRunningTab)
  const closeOthersTargets = menuTab ? tabs.filter((tab) => tab.id !== menuTab.id && !tab.pinned) : []
  const closeLeftTargets = index > 0 ? tabs.slice(0, index).filter((tab) => !tab.pinned) : []
  const closeRightTargets = index >= 0 ? tabs.slice(index + 1).filter((tab) => !tab.pinned) : []
  const closeUnmodifiedTargets = menu ? tabs.filter(isUnmodifiedCloseTarget) : []
  const reloadFromDisk = useCallback(async (tab: Tab) => {
    const original = tab.kind === 'file' ? recoveryDocument(tab.id) : undefined
    const ok = await useUi.getState().confirm({
      title: t('dialog.reloadFromDisk.title'),
      message: t('dialog.reloadFromDisk.message', { name: tab.name }),
      confirmText: t('dialog.reloadFromDisk.confirm'),
      danger: true,
    })
    if (!ok || !useTabs.getState().tabs.includes(tab)) return
    if (tab.kind === 'diff') {
      await useTabs.getState().close(tab.id, true)
      await useTabs.getState().openDiff(tab.root, tab.rel, Boolean(tab.staged))
    } else if (recoveryDocument(tab.id) !== original) {
      useUi.getState().toast(t('diskCompare.stale'), 'warning')
    } else {
      await useTabs.getState().reload(tab.root, tab.rel)
    }
  }, [t])
  const reloadChangedTab = menuTab && menuTab.diskChanged && (menuTab.kind === 'file' || menuTab.kind === 'diff') ? menuTab : null
  const menuFilePath = menuTab ? favoritePath(menuTab) : null
  const menuIsFavorite = Boolean(menuFilePath && favoriteFiles.some(file => sameFavoritePath(file.path, menuFilePath)))
  const menuItems: MenuItem[] = menu
    ? [
        {
          label: t('tabs.close'),
          shortcut: closeKeys,
          disabled: isRunningTab(menuTab),
          onClick: () => void closeIn(menu.tabId, groupId),
        },
        { label: t('tabs.closeOthers'), disabled: cannotClose(closeOthersTargets), onClick: () => void closeOthers(menu.tabId) },
        {
          label: t('tabs.closeLeft'),
          disabled: cannotClose(closeLeftTargets),
          onClick: () => void closeLeft(menu.tabId),
        },
        {
          label: t('tabs.closeRight'),
          disabled: cannotClose(closeRightTargets),
          onClick: () => void closeRight(menu.tabId),
        },
        {
          label: t('tabs.closeAll'),
          danger: true,
          disabled: cannotClose(tabs),
          onClick: () => void closeAll(),
        },
        { label: t('tabs.closeUnmodified'), disabled: cannotClose(closeUnmodifiedTargets), onClick: () => void closeUnmodified() },
        ...(reloadChangedTab
          ? [
              { type: 'separator' as const },
              { label: t('diskCompare.title'), onClick: () => useUi.getState().compareDisk(reloadChangedTab.id) },
              { label: t('tabs.reloadFromDisk'), onClick: () => { if (reloadChangedTab) void reloadFromDisk(reloadChangedTab) } },
            ]
          : []),
        ...(menuTab?.kind === 'file' && !menuTab.preview
          ? [
              { type: 'separator' as const },
              {
                label: t('flow.history'), disabled: !!menuTab.external,
                onClick: () => useUi.getState().openProjectTool({mode:'history',root:menuTab.root,rel:menuTab.rel}),
              },
              {
                label: t(menuIsFavorite ? 'favorites.remove' : 'favorites.addCurrent'),
                onClick: () => {
                  if (!menuFilePath) return
                  const workspace = useWorkspace.getState()
                  const action = menuIsFavorite
                    ? workspace.removeFavoriteFile(menuFilePath)
                    : workspace.addFavoriteFiles([menuFilePath])
                  void action.catch(error => useUi.getState().toast(errorText(error), 'error'))
                },
              },
              {
                label: t('common.save'),
                disabled: menuTab.readOnly || formatting,
                onClick: () => void useTabs.getState().save(menuTab.id),
              },
              {
                label: t('tabs.saveWithoutFormatting'),
                disabled: menuTab.readOnly || formatting,
                onClick: () => void useTabs.getState().save(menuTab.id, { skipFormatting: true }),
              },
              {
                label: t('tabs.saveAndFormat'),
                disabled: menuTab.readOnly || formatting,
                onClick: () => void useTabs.getState().saveAndFormat(menuTab.id),
              },
            ]
          : menuTab?.kind === 'untitled'
            ? [
                { type: 'separator' as const },
                { label: t('common.save'), onClick: () => void useTabs.getState().save(menuTab.id) },
              ]
            : []),
        { type: 'separator' as const },
        {
          label: menuTab?.pinned ? t('tabs.unpin') : t('tabs.pin'),
          onClick: () => pinTab(menu.tabId, !menuTab?.pinned),
        },
        { type: 'separator' as const },
        ...(menuTab?.kind === 'git-graph' ? [] : [
          { label: t('tabs.splitRightMove'), onClick: () => void split('row', true) },
          { label: t('tabs.splitDownMove'), onClick: () => void split('column', true) },
          { label: t('tabs.splitRight'), shortcut: rightKeys, onClick: () => void split('row', false) },
          { label: t('tabs.splitDown'), shortcut: downKeys, onClick: () => void split('column', false) },
          ...(splitOrientation
            ? [
                { type: 'separator' as const },
                { label: t('tabs.unsplit'), onClick: () => unsplit() },
              ]
            : []),
        ]),
      ]
    : []

  const onPointerDown = useCallback((event: React.PointerEvent<HTMLDivElement>, id: string) => {
    if (event.button === 1) {
      event.preventDefault()
      if (isRunningTabId(id)) return
      void closeIn(id, groupId)
      return
    }
    if (event.button !== 0) return
    if ((event.target as HTMLElement).closest('button')) return

    const tab = useTabs.getState().tabs.find(tab => tab.id === id)
    const previous = useTabs.getState().groups.find(group => group.id === groupId)?.activeId
    // Restoring a graph may put this tab back in the other pane. The old strip must not reclaim focus.
    event.stopPropagation()
    activate(id, groupId)
    if (useTabs.getState().activeGroupId !== groupId) return
    if (previous !== id && tab?.root && tab.rel && !tab.external && (tab.kind === 'file' || tab.kind === 'diff')) {
      useWorkspace.getState().requestTreeReveal({ root: tab.root, rel: tab.rel, isDir: false, upper: true })
    }
    stopDragRef.current?.()
    const startX = event.clientX
    const startY = event.clientY
    const grabX = startX - event.currentTarget.getBoundingClientRect().left
    let active = false
    const element = event.currentTarget
    let floating: boolean | undefined
    let highlighted: TabGroupId | null = null
    let unlockSelection: (() => void) | null = null

    const stripPosition = (x: number, y: number) => {
      const rect = stripRef.current?.getBoundingClientRect()
      const track = trackRef.current
      if (!rect || !track || x < rect.left || x > rect.right || y < rect.top || y > rect.bottom) return null
      return x - track.getBoundingClientRect().left - grabX
    }

    const reorder = (x: number) => {
      const order = useTabs.getState().groups.find(g => g.id === groupId)?.order
      if (!order) return
      const self = order.indexOf(id)
      if (self < 0) return
      const draggedWidth = measurementsRef.current.widths[id] ?? TAB_W
      const center = x + draggedWidth / 2

      let target = self
      let offset = 0
      for (let i = 0; i < order.length; i += 1) {
        const width = measurementsRef.current.widths[order[i]] ?? TAB_W
        if (i !== self) {
          const mid = offset + width / 2
          if (i < self && center < mid) {
            target = i
            break
          }
          if (i > self && center > mid) target = i
        }
        offset += width + GAP
      }
      if (target !== self) useTabs.getState().moveTab(groupId, self, target)
    }

    const movement = dragFrame(({ clientX: latestX, clientY: latestY }: PointerEvent) => {
      const x = stripPosition(latestX, latestY)
      const target = x === null ? groupUnderPointer(latestX, latestY) : null
      const other = target === groupId ? null : target
      if (other !== highlighted) {
        highlighted = other
        highlightPane(other)
      }
      if (x === null) {
        // Keep following the pointer across the source editor and splitter too.
        ghostTransform.current = `translate3d(${latestX + 10}px, ${latestY - 16}px, 0)`
        if (ghostRef.current) ghostRef.current.style.transform = ghostTransform.current
        if (!floating) setDrag({ id, floating: true })
        floating = true
        return
      }
      element.style.setProperty('--tab-drag-x', `${x}px`)
      if (floating !== false) setDrag({ id, floating: false })
      floating = false
      reorder(x)
    })

    const onMove = (ev: PointerEvent) => {
      if (!active) {
        if (Math.abs(ev.clientX - startX) < 4 && Math.abs(ev.clientY - startY) < 4) return
        active = true
        promoteTab(id)
        unlockSelection = lockTextSelection()
      }
      movement.request(ev)
    }

    const cleanup = () => {
      movement.cancel()
      element.style.removeProperty('--tab-drag-x')
      setDrag(null)
      if (highlighted) highlightPane(null)
      unlockSelection?.()
      unlockSelection = null
      window.removeEventListener('pointermove', onMove)
      window.removeEventListener('pointerup', onUp)
      window.removeEventListener('pointercancel', onCancel)
      window.removeEventListener('blur', onCancel)
      window.removeEventListener('keydown', onKeyDown, true)
      stopDragRef.current = null
    }

    const onUp = (ev: PointerEvent) => {
      if (active) {
        // A quick drop can beat the next animation frame.
        const target = groupUnderPointer(ev.clientX, ev.clientY)
        if (target && target !== groupId) {
          moveTabToGroup(id, target, insertionIndex(target, ev.clientX, ev.clientY))
        } else if (movement.pending) {
          const x = stripPosition(ev.clientX, ev.clientY)
          if (x !== null) reorder(x)
        }
      }
      cleanup()
    }

    const onCancel = () => cleanup()

    const onKeyDown = (ev: KeyboardEvent) => {
      if (ev.key === 'Escape') {
        ev.preventDefault()
        ev.stopPropagation()
        cleanup()
      }
    }

    stopDragRef.current = cleanup
    window.addEventListener('pointermove', onMove)
    window.addEventListener('pointerup', onUp)
    window.addEventListener('pointercancel', onCancel)
    window.addEventListener('blur', onCancel)
    window.addEventListener('keydown', onKeyDown, true)
  }, [activate, closeIn, groupId, isRunningTabId, moveTabToGroup, promoteTab])

  const onContextMenu = useCallback((event: React.MouseEvent<HTMLDivElement>, id: string) => {
    event.preventDefault()
    activate(id, groupId)
    setMenu({ x: event.clientX, y: event.clientY, tabId: id })
  }, [activate, groupId])

  const onDoubleClick = useCallback((event: React.MouseEvent<HTMLDivElement>, id: string) => {
    // Double-clicking the close button is a double-close misclick, not a tab promotion
    if ((event.target as HTMLElement).closest('button')) return
    promoteTab(id)
    // Second gesture on a file tab: show it again in the explorer, centred in the tree viewport.
    const tab = allTabs.find((item) => item.id === id)
    if (
      tab &&
      (tab.kind === 'file' || tab.kind === 'diff') &&
      !tab.external &&
      tab.root &&
      tab.rel
    ) {
      revealInExplorer(tab.root, tab.rel, false, { center: true })
    }
  }, [allTabs, promoteTab])

  const onClose = useCallback((id: string) => {
    if (isRunningTabId(id)) return
    void closeIn(id, groupId)
  }, [closeIn, groupId, isRunningTabId])

  // One menu for the tab-strip whitespace: double-click (click count 2) and right-click both land here.
  // Tabs and their controls own their gestures, so ignore anything inside them.
  const openBlankMenu = useCallback((event: React.MouseEvent<HTMLElement>) => {
    const target = event.target as HTMLElement
    if (target.closest('[data-tab-id]') || target.closest('button')) return
    event.preventDefault()
    setBlankMenu({ x: event.clientX, y: event.clientY })
  }, [])

  const onBlankClick = useCallback((event: React.MouseEvent<HTMLDivElement>) => {
    // WKWebView does not always dispatch dblclick; the click count is reliable and keeps the
    // first click from opening the menu.
    if (event.detail === 2) openBlankMenu(event)
  }, [openBlankMenu])

  const newFileLabel = t('tabs.newTextFile')
  const openUntitled = () => useTabs.getState().openUntitled({ groupId })
  const newFileButton = (
    <button
      type="button"
      // The button moves after insertion. Fade in only, so the hover fill doesn't travel with it.
      className="toolbar-icon group relative ml-1 shrink-0 text-muted transition-none hover:transition-[background-color] active:bg-hover"
      // Keep the full strip as a drag target and shift the button into unused space.
      style={{ left: hasTabs && !drag ? Math.min(0, cursor - measurements.viewportWidth) : 0 }}
      aria-label={newFileLabel}
      data-tip-keys
      data-tip={newFileKeys ? `${newFileLabel} (${newFileKeys})` : newFileLabel}
      onClick={openUntitled}
    >
      <Icon name="plus" size={16} className="motion-safe:group-active:scale-90" />
    </button>
  )
  const blankItems: MenuItem[] = [
    {
      label: newFileLabel,
      shortcut: newFileKeys || undefined,
      onClick: openUntitled,
    },
    {
      label: t('tabs.openFile'),
      onClick: () => void openFileDialog({ groupId }),
    },
  ]

  const groupFocused = activeGroupId === groupId

  // Keep the empty state after every hook so opening the first tab cannot change the hook count.
  if (tabs.length === 0) {
    if (!showEmptyBar) return null
    return (
      <>
        <WindowCaptionRow
          owner={groupId}
          className={`tide-editor-tabbar tide-chrome select-none bg-tab-bar ${
            groupFocused ? '' : 'opacity-95'
          }`}
          contentClassName="min-w-0 pl-2 pr-3"
          onPointerDown={() => setActiveGroup(groupId)}
          onMouseDown={startWindowDragFromBlank}
          onClick={onBlankClick}
          onContextMenu={openBlankMenu}
        >
          {groupId === 'primary' ? <NavigationButtons /> : null}
          {newFileButton}
          <div data-tab-strip="true" className="h-full min-w-0 flex-1" />
        </WindowCaptionRow>
        {blankMenu ? (
          <ContextMenu
            x={blankMenu.x}
            y={blankMenu.y}
            items={blankItems}
            onClose={() => setBlankMenu(null)}
          />
        ) : null}
      </>
    )
  }

  const groupActiveTab = tabs.find((t) => t.id === groupActiveId) ?? null
  // Same-color fade over the edges where tabs are scrolled out of sight (12px, like a soft mask)
  const stripMask =
    stripFade.left && stripFade.right
      ? 'linear-gradient(90deg, transparent 0, #000 12px, #000 calc(100% - 12px), transparent 100%)'
      : stripFade.left
        ? 'linear-gradient(90deg, transparent 0, #000 12px)'
        : stripFade.right
          ? 'linear-gradient(90deg, #000 calc(100% - 12px), transparent 100%)'
          : undefined
  // SVG is edited as source by default, so it alone needs a "peek at the image" exit on the tab bar's right
  const svgTab =
    groupActiveTab?.kind === 'file' && isSvgPath(groupActiveTab.rel) ? groupActiveTab : null
  const markdownTab =
    groupActiveTab?.kind === 'file' && isMarkdownPath(groupActiveTab.rel)
      ? groupActiveTab
      : null
  const markdownPreviewOpen = markdownTab
    ? group?.markdownPreview?.[markdownTab.id] !== undefined
    : false
  const secondaryItems: MenuItem[] = []
  if (markdownTab) {
    secondaryItems.push({
      label: markdownPreviewOpen
        ? t('tabs.closeMarkdownPreview')
        : t('tabs.showMarkdownPreview'),
      onClick: () => toggleMarkdownPreview(groupId, markdownTab.id),
    })
  }
  if (!splitOrientation && groupActiveTab?.kind !== 'git-graph') {
    secondaryItems.push({
      label: t('tabs.splitRight'),
      shortcut: rightKeys || undefined,
      onClick: () => void split('row', false),
    })
  }
  if (svgTab) {
    secondaryItems.push({
      label: svgTab.preview ? t('tabs.editSource') : t('tabs.viewSvg'),
      onClick: () => togglePreview(svgTab.id),
    })
  }

  return (
    <>
      <WindowCaptionRow
        owner={groupId}
        className={`tide-editor-tabbar tide-chrome select-none bg-tab-bar ${
          groupFocused ? '' : 'opacity-95'
        }`}
        contentClassName="min-w-0 pl-2 pr-3"
        onPointerDown={() => setActiveGroup(groupId)}
        onMouseDown={startWindowDragFromBlank}
        onClick={onBlankClick}
        onContextMenu={openBlankMenu}
      >
        {groupId === 'primary' ? <NavigationButtons /> : null}
        <div
          ref={stripRef}
          data-tab-strip="true"
          className="tab-strip h-full min-w-0 flex-1 overflow-x-auto overflow-y-hidden"
          style={{ maskImage: stripMask, WebkitMaskImage: stripMask }}
          onScroll={onStripScroll}
        >
          <div ref={trackRef} role="tablist" aria-label={t('app.editor')}
            onKeyDown={event => {
              const target = event.target as HTMLElement
              if (!target.dataset.tabKey || event.metaKey || event.ctrlKey || event.altKey || event.nativeEvent.isComposing || event.keyCode === 229) return
              const index = tabs.findIndex(tab => tab.id === target.dataset.tabKey)
              if (index < 0) return
              const next = event.key === 'ArrowLeft' ? (index + tabs.length - 1) % tabs.length
                : event.key === 'ArrowRight' ? (index + 1) % tabs.length
                : event.key === 'Home' ? 0 : event.key === 'End' ? tabs.length - 1
                : event.key === 'Enter' || event.key === ' ' ? index : -1
              if (next < 0) return
              event.preventDefault()
              event.stopPropagation()
              activate(tabs[next].id, groupId)
              event.currentTarget.querySelectorAll<HTMLElement>('[data-tab-key]')[next]?.focus()
            }}
            className="relative h-full" style={{ width: Math.max(cursor, 1) }}>
            {tabs.map((tab) => {
              const box = layout.get(tab.id)
              if (!box) return null
              const dragging = drag?.id === tab.id
              // When dragged onto another pane, this one in the source strip yields to the ghost
              const away = dragging && drag.floating
              return (
                <TabItem
                  key={tab.id}
                  groupId={groupId}
                  tab={tab}
                  parent={tab.kind === 'file' ? parents.get(filePath(tab)) : undefined}
                  x={box.x}
                  active={tab.id === groupActiveId}
                  dragging={dragging}
                  away={away}
                  onPointerDown={onPointerDown}
                  onContextMenu={onContextMenu}
                  onDoubleClick={onDoubleClick}
                  onClose={onClose}
                />
              )
            })}
          </div>
        </div>

        {newFileButton}

        {(groupActiveTab?.kind === 'file' && !groupActiveTab.preview) || groupActiveTab?.kind === 'untitled'
          ? <EditorContextActions groupId={groupId} /> : null}
        {tabs.length > 1 && (
          <button type="button" className="toolbar-icon ml-1 shrink-0" aria-label={t('tabs.searchOpen')}
            aria-haspopup="menu" aria-expanded={!!tabList} data-tip={t('tabs.searchOpen')}
            onClick={event => {
              const anchor = event.currentTarget
              const rect = anchor.getBoundingClientRect()
              setTabList(tabList ? null : { anchor, x: rect.right - 320, y: rect.bottom + 4 })
            }}>
            <Icon name="chevron-down" className={stripFade.left || stripFade.right ? 'text-accent' : ''} />
          </button>
        )}
        <div className="tide-tabbar-secondary-actions shrink-0 items-center">
          {markdownTab ? (
            <button
              onClick={() => toggleMarkdownPreview(groupId, markdownTab.id)}
              aria-label={t(markdownPreviewOpen ? 'tabs.closeMarkdownPreview' : 'tabs.showMarkdownPreview')}
              aria-pressed={markdownPreviewOpen}
              data-tip={
                markdownPreviewOpen
                  ? t('tabs.closeMarkdownPreview')
                  : t('tabs.showMarkdownPreview')
              }
              className={`ml-1 flex h-6 w-6 shrink-0 items-center justify-center rounded-[var(--r-control)] transition-colors duration-fast hover:bg-hover hover:text-fg ${
                markdownPreviewOpen ? 'text-accent' : 'text-muted'
              }`}
            >
              <Icon name="eye" />
            </button>
          ) : null}

          {/* Split editor to the right: creates a second pane so two files can sit side by side (⌘\) */}
          {splitOrientation || groupActiveTab?.kind === 'git-graph' ? null : (
            <button
              onClick={() => void split('row', false)}
              aria-label={splitTip}
              data-tip-keys data-tip={splitTip}
              className="ml-1 toolbar-icon"
            >
              <Icon name="split-right" />
            </button>
          )}

          {svgTab ? (
            <button
              onClick={() => togglePreview(svgTab.id)}
              aria-label={t(svgTab.preview ? 'tabs.editSource' : 'tabs.viewSvg')}
              aria-pressed={!!svgTab.preview}
              data-tip={svgTab.preview ? t('tabs.editSource') : t('tabs.viewSvg')}
              className={`ml-1 flex h-6 w-6 shrink-0 items-center justify-center rounded-[var(--r-control)] transition-colors duration-fast hover:bg-hover hover:text-fg ${
                svgTab.preview ? 'text-accent' : 'text-muted'
              }`}
            >
              <Icon name={svgTab.preview ? 'pen' : 'eye'} />
            </button>
          ) : null}
        </div>
        {secondaryItems.length > 0 ? (
          <button
            type="button"
            aria-label={t('tabs.moreActions')}
            data-tip={t('tabs.moreActions')}
            onClick={(event) => setSecondaryMenu({ x: event.clientX, y: event.clientY })}
            className="tide-tabbar-action-overflow ml-1 h-6 w-6 shrink-0 items-center justify-center rounded-[var(--r-control)] text-muted transition-colors duration-fast hover:bg-hover hover:text-fg"
          >
            <Icon name="more" />
          </button>
        ) : null}
      </WindowCaptionRow>

      {menu ? (
        <ContextMenu x={menu.x} y={menu.y} items={menuItems} onClose={() => setMenu(null)} />
      ) : null}
      {blankMenu ? (
        <ContextMenu
          x={blankMenu.x}
          y={blankMenu.y}
          items={blankItems}
          onClose={() => setBlankMenu(null)}
        />
      ) : null}
      {tabList && tabs.length > 1 ? (
        <ContextMenu {...tabList}
          minWidth={Math.min(320, window.innerWidth - 16)} maxHeight={Math.min(360, window.innerHeight - 16)}
          searchLabel={t('tabs.searchOpen')} onClose={() => setTabList(null)}
          items={tabs.map(tab => ({
            label: [tabTitle(tab), tab.kind === 'file' && parents.has(filePath(tab)) ? tab.external ? tab.root : tab.rel : '',
              tab.dirty ? t('tabs.unsavedTip') : '', isRunningTab(tab) ? t('agent.tasks.running') : ''].filter(Boolean).join(' · '),
            icon: tab.pinned ? 'pin' : undefined,
            checked: groupActiveId === tab.id,
            onClick: () => activate(tab.id, groupId),
          }))} />
      ) : null}
      {secondaryMenu ? (
        <ContextMenu
          x={secondaryMenu.x}
          y={secondaryMenu.y}
          items={secondaryItems}
          onClose={() => setSecondaryMenu(null)}
        />
      ) : null}

      {/* Ghost that follows the pointer while dragging across panes: mount on body, or the tab strip's
          overflow would clip it */}
      {drag?.floating
        ? createPortal(
            <div
              className="tab-drag-ghost"
              ref={ghostRef}
              style={{ left: 0, top: 0 }}
            >
              {(() => {
                const tab = allTabs.find((t) => t.id === drag.id)
                if (!tab) return null
                return (
                  <>
                    {tab.kind === 'chat' ? (
                      <ChatTabIcon tabId={tab.id} />
                    ) : tab.kind === 'welcome' ? (
                      <Icon name="home" className="shrink-0 text-muted" />
                    ) : tab.kind === 'settings' ? (
                      <Icon name="settings" className="shrink-0 text-muted" />
                    ) : tab.kind === 'git-graph' ? (
                      <Icon name="git-graph" className="shrink-0 text-accent" />
                    ) : tab.kind === 'untitled' ? (
                      <Icon name="files" className="shrink-0 text-muted" />
                    ) : (
                      <FileIcon name={basename(tab.rel) || tab.name} className="shrink-0" />
                    )}
                    <span className="truncate">{tabTitle(tab)}</span>
                    {tab.kind === 'chat' ? <AgentTabStatus chatId={tab.id.slice('chat:'.length)} /> : null}
                  </>
                )
              })()}
            </div>,
            document.body,
          )
        : null}
    </>
  )
}
