import { dragFrame } from '../lib/dragFrame'
import { lazy, memo, Suspense, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { ContextMenu, type MenuItem } from './ContextMenu'
import { lockTextSelection } from '../lib/fileDragState'
import { terminalFocused, useTerminal } from '../store/terminal'
import { useSettings } from '../store/settings'
import { getEditorView } from '../editor/viewRef'
import { TerminalView } from './TerminalView'
import { Icon } from './Icon'
import { ErrorBoundary } from './ErrorBoundary'
import { useT } from '../i18n'
import type { TerminalTab } from '../store/terminal'
import { TerminalContextAction } from './TerminalContextAction'
import { terminalActions } from '../lib/terminalActions'
import { terminalSelections } from '../lib/terminalSelection'
import { useAgent } from '../store/agent'
import { formatBinding } from '../lib/shortcuts'
import { isMac } from '../lib/paths'
import { useShortcut } from '../lib/useShortcut'
import { startWindowDragFromBlank } from '../lib/windowDrag'
import type { Tool } from './TerminalTools'
import { WindowCaptionRow } from './WindowChrome'

const TerminalTools = lazy(() => import('./TerminalTools'))
const TAB_GAP = 2
const INITIAL_TAB_WIDTH = 140

/** Terminal tab title: built from the current locale, never stored in state */
function terminalTitle(
  tab: TerminalTab,
  t: (
    key: 'terminal.title' | 'terminal.titleWithPath',
    params?: { index?: number; name?: string },
  ) => string,
): string {
  if (tab.rel) {
    const name = tab.rel.split('/').pop() || tab.rel
    return t('terminal.titleWithPath', { name })
  }
  return t('terminal.title', { index: tab.ordinal })
}

/**
 * Terminal panel. Every xterm instance stays mounted (inactive ones hidden via visibility), so the
 * screen survives tab switches and collapse/expand — mounting only the active tab leaves full-screen
 * programs (vim, less) blank until a key is pressed. A few MB per terminal is a fair price. PTYs live
 * in the backend, so collapsing or switching tabs never respawns the shell.
 */
export default function TerminalPanel({ height }: { height: number }) {
  return (
    <div className="flex min-h-0 flex-col overflow-hidden bg-bg" style={{ height }}>
      <TerminalContents />
    </div>
  )
}

const TerminalContents = memo(function TerminalContents() {
  const t = useT()
  const [menu, setMenu] = useState<{ id: string; kind: 'tab' | 'body'; x: number; y: number } | null>(null)
  const [drag, setDrag] = useState<string | null>(null)
  const stopDrag = useRef<(() => void) | null>(null)
  const stripRef = useRef<HTMLDivElement>(null)
  const trackRef = useRef<HTMLDivElement>(null)
  const widthsRef = useRef<Record<string, number>>({})
  const [widths, setWidths] = useState<Record<string, number>>({})
  useEffect(() => () => stopDrag.current?.(), [])
  const tabs = useTerminal((s) => s.tabs)
  const activeId = useTerminal((s) => s.activeId)
  const open = useTerminal((s) => s.open)
  const close = useTerminal((s) => s.close)
  const activate = useTerminal((s) => s.activate)
  const restart = useTerminal((s) => s.restart)
  const maximized = useTerminal((s) => s.maximized)
  const visible = useTerminal((s) => s.visible)
  const terminalEnabled = useSettings(s => s.terminalEnabled !== false)
  const panelVisible = useSettings((s) => s.panelVisible)
  /** TerminalView must know the panel is collapsed so it can fit + repaint fully on expand */
  const shown = visible && panelVisible

  const activeTab = tabs.find((tab) => tab.id === activeId) ?? tabs[0] ?? null
  /** activeId should never be null with tabs present; fall back to the first to avoid a blank panel */
  const shownId = activeTab?.id ?? null

  const [tool, setTool] = useState<{ tabId: string; generation: number; value: Tool } | null>(null)
  useEffect(() => { setTool(null) }, [shownId, activeTab?.generation, shown])
  const showTool = (kind: Tool['kind']) => {
    if (!activeTab?.root) return
    const owner = { tabId: activeTab.id, generation: activeTab.generation }
    if (kind === 'commands') setTool({ ...owner, value: { kind } })
    else {
      const snapshot = terminalActions(activeTab.id)?.readOutput()
      if (snapshot) setTool({ ...owner, value: { kind, snapshot } })
    }
  }

  const tabOrder = useMemo(() => JSON.stringify(tabs.map(tab => tab.id)), [tabs])
  useLayoutEffect(() => {
    const track = trackRef.current
    if (!track) return
    const elements = [...track.querySelectorAll<HTMLElement>('[data-terminal-tab]')]
    const measured: Record<string, number> = {}
    const commit = () => {
      if (JSON.stringify(widthsRef.current) === JSON.stringify(measured)) return
      widthsRef.current = { ...measured }
      setWidths(widthsRef.current)
    }
    for (const element of elements) {
      const id = element.dataset.terminalTab!
      const width = element.offsetWidth || widthsRef.current[id]
      if (width) measured[id] = width
    }
    commit()
    if (typeof ResizeObserver === 'undefined') return
    const observer = new ResizeObserver(entries => {
      for (const entry of entries) {
        const element = entry.target as HTMLElement
        const width = element.offsetWidth
        if (width > 0) measured[element.dataset.terminalTab!] = width
      }
      commit()
    })
    elements.forEach(element => observer.observe(element))
    return () => observer.disconnect()
  }, [tabOrder])

  // Pointer movement changes the dragged offset, not the measured positions of its peers.
  const { positions, trackWidth } = useMemo(() => {
    const positions = new Map<string, number>()
    let trackWidth = 0
    for (const tab of tabs) {
      positions.set(tab.id, trackWidth)
      trackWidth += (widths[tab.id] ?? INITIAL_TAB_WIDTH) + TAB_GAP
    }
    return { positions, trackWidth }
  }, [tabs, widths])
  useLayoutEffect(() => {
    if (drag || !shownId) return
    const strip = stripRef.current
    const element = trackRef.current?.querySelector<HTMLElement>('[aria-selected="true"]')
    if (!strip || !element || strip.clientWidth <= 0) return
    const left = positions.get(shownId) ?? 0
    const right = left + (widths[shownId] ?? INITIAL_TAB_WIDTH)
    if (left < strip.scrollLeft) strip.scrollLeft = left
    else if (right > strip.scrollLeft + strip.clientWidth) strip.scrollLeft = right - strip.clientWidth
  }, [shownId, tabOrder, widths, drag])
  useEffect(() => {
    if (drag && !tabs.some(tab => tab.id === drag)) stopDrag.current?.()
  }, [tabs, drag])

  const selected = tabs.find((tab) => tab.id === menu?.id)
  const index = tabs.findIndex((tab) => tab.id === menu?.id)
  const bodyMenu = menu?.kind === 'body'
  /** Clear keeps the user's binding; copy/select-all/paste are fixed platform text strokes. */
  const clearKeys = useShortcut('terminal.clear')
  const agentEnabled = useSettings((state) => state.agentEnabled)
  const mac = isMac()
  // ⌘C / ⌘A / ⌘V are never rebindable (reserved), so they are labelled directly instead of via the registry
  const copyKeys = formatBinding('Mod+C', mac)
  const selectAllKeys = formatBinding('Mod+A', mac)
  const pasteKeys = formatBinding('Mod+V', mac)
  const bulk = (mode: 'others' | 'left' | 'right' | 'exited') => {
    if (menu) useTerminal.getState().closeMatching(menu.id, mode)
  }

  /** Everything a tab can do; the shell body gets the output actions instead. */
  const tabMenuItems: MenuItem[] = selected
    ? [
        { label: t('tabs.close'), onClick: () => close(selected.id) },
        {
          label: t('tabs.closeOthers'),
          disabled: !tabs.some((tab) => tab.id !== selected.id && !tab.pinned),
          onClick: () => bulk('others'),
        },
        {
          label: t('tabs.closeLeft'),
          disabled: !tabs.slice(0, index).some((tab) => !tab.pinned),
          onClick: () => bulk('left'),
        },
        {
          label: t('tabs.closeRight'),
          disabled: !tabs.slice(index + 1).some((tab) => !tab.pinned),
          onClick: () => bulk('right'),
        },
        {
          label: t('tabs.closeAll'),
          danger: true,
          onClick: () => useTerminal.getState().closeAll(),
        },
        {
          label: t('terminal.closeExited'),
          disabled: !tabs.some((tab) => tab.exited && !tab.pinned),
          onClick: () => bulk('exited'),
        },
        { type: 'separator' },
        {
          label: t('terminal.pinLeft'),
          checked: selected.pinned === 'left',
          onClick: () =>
            useTerminal.getState().pin(selected.id, selected.pinned === 'left' ? null : 'left'),
        },
        {
          label: t('terminal.pinRight'),
          checked: selected.pinned === 'right',
          onClick: () =>
            useTerminal.getState().pin(selected.id, selected.pinned === 'right' ? null : 'right'),
        },
      ]
    : []

  /**
   * Output actions, mirroring the VSCode terminal menu. Copy only makes sense with a selection, so
   * both copy entries are disabled without one; killing the shell leaves the tab (and its screen) in
   * place showing the exited banner, which is what the VSCode "Kill Terminal" entry does.
   */
  const bodyMenuItems: MenuItem[] = selected
    ? [
        ...(selected.root ? [
          { label: t('terminal.output'), onClick: () => showTool('output') },
          { label: t('terminal.commands'), onClick: () => showTool('commands') },
          { type: 'separator' as const },
        ] : []),
        // Same action as the toolbar's agent button, so a selection can be handed to the chat from here
        ...(agentEnabled
          ? [{
              label: t('agent.context.terminal'),
              disabled: !terminalSelections.has(selected.id),
              onClick: () => {
                const source = terminalSelections.read(selected.id)
                if (source) useAgent.getState().addContext(source.root, source.attachments)
              },
            }, { type: 'separator' as const }]
          : []),
        {
          label: t('terminal.copy'),
          shortcut: copyKeys,
          disabled: !terminalActions(selected.id)?.hasSelection(),
          onClick: () => terminalActions(selected.id)?.copy(),
        },
        {
          label: t('terminal.copyHtml'),
          disabled: !terminalActions(selected.id)?.hasSelection(),
          onClick: () => terminalActions(selected.id)?.copyHtml(),
        },
        {
          label: t('terminal.selectAll'),
          shortcut: selectAllKeys,
          onClick: () => terminalActions(selected.id)?.selectAll(),
        },
        {
          label: t('terminal.paste'),
          shortcut: pasteKeys,
          onClick: () => terminalActions(selected.id)?.paste(),
        },
        { type: 'separator' },
        {
          label: t('terminal.clear'),
          shortcut: clearKeys || undefined,
          onClick: () => terminalActions(selected.id)?.clear(),
        },
        { type: 'separator' },
        {
          label: t('terminal.kill'),
          disabled: selected.exited,
          onClick: () => terminalActions(selected.id)?.kill(),
        },
      ]
    : []

  const menuItems = bodyMenu ? bodyMenuItems : tabMenuItems

  return (
    <>
      <WindowCaptionRow
        owner="terminal"
        className="tide-terminal-header tide-chrome bg-panel"
        contentClassName="terminal-tools gap-1 pl-2 pr-1"
        onMouseDown={startWindowDragFromBlank}
        onClick={(event) => {
          if (
            event.detail !== 2 ||
            (event.target as HTMLElement).closest('[data-terminal-tab], button')
          )
            return
          open()
        }}
      >
        <div ref={stripRef} className="tab-strip h-full min-w-0 flex-1 overflow-x-auto overflow-y-hidden">
          <div ref={trackRef} role="tablist" aria-label={t('settings.section.terminal.label')} className="relative h-full min-w-full" style={{ width: Math.max(trackWidth, 1) }}>
          {tabs.map((tab, index) => {
            const active = tab.id === shownId
            return (
              <div
                key={tab.id}
                data-terminal-tab={tab.id}
                data-tip={terminalTitle(tab, t)}
                data-exited={tab.exited}
                role="tab"
                aria-selected={active}
                tabIndex={active ? 0 : -1}
                onKeyDown={(event) => {
                  if (event.target !== event.currentTarget || event.metaKey || event.ctrlKey || event.altKey || event.nativeEvent.isComposing || event.keyCode === 229) return
                  const next = event.key === 'ArrowLeft' ? (index + tabs.length - 1) % tabs.length
                    : event.key === 'ArrowRight' ? (index + 1) % tabs.length
                    : event.key === 'Home' ? 0 : event.key === 'End' ? tabs.length - 1 : -1
                  if (next >= 0) {
                    event.preventDefault()
                    event.stopPropagation()
                    activate(tabs[next].id)
                    trackRef.current?.querySelectorAll<HTMLElement>('[data-terminal-tab]')[next]?.focus()
                  } else if (event.key === 'Enter' || event.key === ' ') {
                    event.preventDefault()
                    activate(tab.id)
                    useTerminal.getState().requestFocus()
                  }
                }}
                onContextMenu={(event) => {
                  event.preventDefault()
                  setMenu({ id: tab.id, kind: 'tab', x: event.clientX, y: event.clientY })
                }}
                onPointerDown={(event) => {
                  if ((event.target as HTMLElement).closest('button')) return
                  if (event.button === 1) {
                    event.preventDefault()
                    close(tab.id)
                    return
                  }
                  if (event.button !== 0) return
                  event.preventDefault()
                  activate(tab.id)
                  useTerminal.getState().requestFocus()
                  stopDrag.current?.()
                  const startX = event.clientX
                  const startY = event.clientY
                  const grabX = event.clientX - event.currentTarget.getBoundingClientRect().left
                  let unlock: (() => void) | null = null
                  const element = event.currentTarget
                  const movement = dragFrame((clientX: number) => {
                    const track = trackRef.current
                    const strip = stripRef.current
                    if (!track || !strip) return
                    const stripRect = strip.getBoundingClientRect()
                    if (strip.clientWidth > 0) {
                      if (clientX < stripRect.left + 24) strip.scrollLeft = Math.max(0, strip.scrollLeft - 16)
                      else if (clientX > stripRect.right - 24) strip.scrollLeft += 16
                    }
                    const order = useTerminal.getState().tabs
                    const self = order.findIndex(item => item.id === tab.id)
                    if (self < 0) { stopDrag.current?.(); return }
                    const widthOf = (id: string) => widthsRef.current[id] ?? INITIAL_TAB_WIDTH
                    let offset = 0
                    let partitionStart = 0
                    let partitionEnd = 0
                    const centers: number[] = []
                    order.forEach(item => {
                      const width = widthOf(item.id)
                      centers.push(offset + width / 2)
                      if ((item.pinned ?? null) === (order[self].pinned ?? null)) {
                        if (!partitionEnd) partitionStart = offset
                        partitionEnd = offset + width
                      }
                      offset += width + TAB_GAP
                    })
                    const x = Math.max(partitionStart, Math.min(partitionEnd - widthOf(tab.id), clientX - track.getBoundingClientRect().left - grabX))
                    element.style.setProperty('--terminal-drag-x', `${x}px`)
                    const center = x + widthOf(tab.id) / 2
                    let target = self
                    for (let i = 0; i < order.length; i++) {
                      if ((order[i].pinned ?? null) !== (order[self].pinned ?? null)) continue
                      if (i < self && center <= centers[i]) { target = i; break }
                      if (i > self && center >= centers[i]) target = i
                    }
                    if (target !== self) useTerminal.getState().reorder(tab.id, order[target].id, target > self)
                  })
                  const move = (pointer: PointerEvent) => {
                    if (!unlock && Math.abs(pointer.clientX - startX) < 4 && Math.abs(pointer.clientY - startY) < 4) return
                    if (!unlock) {
                      unlock = lockTextSelection()
                      setDrag(tab.id)
                    }
                    movement.request(pointer.clientX)
                  }
                  const release = () => {
                    movement.flush()
                    stop()
                  }
                  const stop = () => {
                    movement.cancel()
                    window.removeEventListener('pointermove', move)
                    window.removeEventListener('pointerup', release)
                    window.removeEventListener('pointercancel', stop)
                    window.removeEventListener('blur', stop)
                    window.removeEventListener('keydown', key, true)
                    unlock?.()
                    unlock = null
                    element.style.removeProperty('--terminal-drag-x')
                    setDrag(null)
                    stopDrag.current = null
                  }
                  const key = (event: KeyboardEvent) => {
                    if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); stop() }
                  }
                  stopDrag.current = stop
                  window.addEventListener('pointermove', move)
                  window.addEventListener('pointerup', release)
                  window.addEventListener('pointercancel', stop)
                  window.addEventListener('blur', stop)
                  window.addEventListener('keydown', key, true)
                }}
                data-active={active}
                data-dragging={drag === tab.id}
                style={{ transform: drag === tab.id
                  ? `translate(var(--terminal-drag-x, ${positions.get(tab.id)}px), -50%)`
                  : `translate(${positions.get(tab.id)}px, -50%)` }}
                className={`tab-pill terminal-tab group absolute left-0 top-1/2 flex h-[26px] cursor-pointer items-center gap-1.5 px-2 text-xs ${
                  active ? 'text-fg' : 'text-muted hover:bg-hover'
                }`}
              >
                <Icon
                  name={tab.failed ? 'warning' : 'terminal'}
                  size={13}
                  className={tab.failed ? 'text-warning' : tab.exited ? 'text-muted' : 'text-success'}
                />
                <span className="max-w-[min(170px,24vw)] truncate">{terminalTitle(tab, t)}</span>
                {tab.pinned ? <Icon name="pin" size={11} className="text-muted" /> : null}
                {/* × kills this terminal including its process group, leaving nothing behind */}
                {!tab.pinned ? (
                  <button
                    onMouseDown={(e) => e.preventDefault()}
                    onClick={(e) => {
                      e.stopPropagation()
                      close(tab.id)
                    }}
                    className="ml-0.5 toolbar-icon h-5 w-5"
                    data-danger={tab.exited ? undefined : ''}
                    data-tip={t(tab.exited ? 'terminal.closeTip' : 'terminal.endTab')}
                    aria-label={t(tab.exited ? 'terminal.closeTip' : 'terminal.endTab')}
                  >
                    <Icon name="close" size={11} strokeWidth={2} />
                  </button>
                ) : null}
              </div>
            )
          })}
          </div>
        </div>
        {activeTab?.root && <>
          {terminalEnabled && <button type="button" onMouseDown={e => e.preventDefault()} aria-label={t('terminal.commands')} data-tip={t('terminal.commands')}
            className="toolbar-icon"
            onClick={() => showTool('commands')}><Icon name="play" /></button>}
          {!activeTab.restored && <button type="button" onMouseDown={e => e.preventDefault()} aria-label={t('terminal.output')} data-tip={t('terminal.output')}
            className={`flex h-6 w-6 shrink-0 cursor-pointer items-center justify-center rounded hover:bg-hover ${activeTab.failed ? 'bg-warning/10 text-warning' : 'text-muted hover:text-fg'}`}
            onClick={() => showTool('output')}><Icon name="alert-circle" size={15} /></button>}
        </>}
        <TerminalContextAction tabId={shownId} />
        {terminalEnabled && <button
          aria-label={t('terminal.newTip')}
          data-tip={t('terminal.newTip')}
          onMouseDown={(e) => e.preventDefault()}
          onClick={() => open()}
          className="toolbar-icon"
        >
          <Icon name="plus" size={15} />
        </button>}
        <button
          aria-label={t(maximized ? 'terminal.restore' : 'terminal.maximize')}
          data-tip={t(maximized ? 'terminal.restore' : 'terminal.maximize')}
          onMouseDown={(e) => e.preventDefault()}
          onClick={() => {
            useTerminal.getState().setMaximized(!maximized)
            useTerminal.getState().requestFocus()
          }}
          className="toolbar-icon"
        >
          <Icon name={maximized ? 'window-restore' : 'window-maximize'} />
        </button>
        {/* Collapse only: the shells keep running and the xterm instances stay mounted */}
        <button
          aria-label={t('terminal.hideTip')}
          data-tip={t('terminal.hideTip')}
          onMouseDown={(e) => e.preventDefault()}
          onClick={() => {
            const wasTerminal = terminalFocused()
            useTerminal.getState().toggle()
            if (wasTerminal) getEditorView()?.focus()
          }}
          className="flex h-6 w-6 shrink-0 items-center justify-center rounded-[var(--r-control)] text-muted transition-colors duration-fast hover:bg-hover hover:text-fg"
        >
          <Icon name="chevron-down" />
        </button>
        <span className="mx-0.5 h-4 w-px shrink-0 bg-line" />
        <button
          aria-label={t(activeTab?.exited ? 'terminal.closeTip' : 'terminal.killTip')}
          data-tip={t(activeTab?.exited ? 'terminal.closeTip' : 'terminal.killTip')}
          disabled={!activeTab}
          onMouseDown={(e) => e.preventDefault()}
          onClick={() => {
            if (activeTab) close(activeTab.id)
          }}
          data-danger={activeTab?.exited ? undefined : ''}
          className="toolbar-icon"
        >
          <Icon name="trash" />
        </button>
      </WindowCaptionRow>

      <div
        className="relative min-h-0 flex-1"
        onContextMenu={(event) => {
          if (!shownId || activeTab?.restored) return
          event.preventDefault()
          setMenu({ id: shownId, kind: 'body', x: event.clientX, y: event.clientY })
        }}
      >
        {tabs.length === 0 ? (
          <div className="flex h-full flex-col items-center justify-center gap-2 text-sm text-muted">
            <button type="button" className="flex items-center gap-1.5 rounded-[var(--r-control)] ui-filled bg-panel-alt px-3 py-1.5 text-fg hover:bg-hover-strong"
              onClick={() => open()}>
              <Icon name="plus" />{t('terminal.newTip')}
            </button>
          </div>
        ) : null}
        {/* One resident xterm per tab; inactive ones are only hidden, so sizes stay and rendering isn't interrupted */}
        {tabs.map((tab) => {
          const active = tab.id === shownId
          return (
            <div
              key={`${tab.id}:${tab.generation}`}
              className="absolute inset-0"
              style={{
                visibility: active ? 'visible' : 'hidden',
                pointerEvents: active ? 'auto' : 'none',
              }}
              aria-hidden={!active}
            >
              <ErrorBoundary label={t('activity.terminal')}>
                {tab.restored ? (
                  <div className="flex h-full flex-col items-center justify-center gap-2 px-4 text-xs">
                    <code dir="ltr" className="max-w-full truncate text-muted">{tab.rel || tab.root}</code>
                    {terminalEnabled && <button type="button"
                      className="inline-flex items-center gap-1.5 rounded-[var(--r-control)] bg-panel-alt px-3 py-1.5 text-fg hover:bg-hover-strong"
                      onClick={() => restart(tab.id)}>
                      <Icon name="terminal" size={13} />{t('terminal.restoreDirectory')}
                    </button>}
                  </div>
                ) : <TerminalView tab={tab} active={active && shown} />}
              </ErrorBoundary>
            </div>
          )
        })}
      </div>

      {shown && activeTab?.root && tool && tool.tabId === activeTab.id && tool.generation === activeTab.generation &&
        <Suspense fallback={null}>
          <TerminalTools root={activeTab.root} startup={activeTab.rel} command={activeTab.command}
            agentEnabled={agentEnabled} tool={tool.value} close={() => setTool(null)} />
        </Suspense>}
      {activeTab?.exited && !activeTab.restored ? (
        <div role="status" className="flex shrink-0 items-center gap-2 border-t border-line bg-panel px-2.5 py-1 text-xs text-muted">
          <Icon name="warning" size={12} className="text-warning" />
          <span>{t('terminal.exited')}</span>
          {terminalEnabled && <button
            onClick={() => restart(activeTab.id)}
            className="ml-auto flex items-center gap-1 rounded-inline border border-line px-2 py-[2px] text-muted hover:bg-hover hover:text-fg"
          >
            <Icon name="refresh" size={11} />
            {t('terminal.restart')}
          </button>}
        </div>
      ) : null}
      {menu && selected ? (
        <ContextMenu x={menu.x} y={menu.y} items={menuItems} onClose={() => setMenu(null)} />
      ) : null}
    </>
  )
})
