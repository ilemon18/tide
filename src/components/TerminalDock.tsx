import { Suspense, lazy, useLayoutEffect, useRef, useState } from 'react'
import { useT } from '../i18n'
import { dragTerminalHeight, terminalAvailableHeight } from '../lib/terminalLayout'
import { loadTerminalPanel } from '../lib/terminalPanelLoader'
import { DEFAULT_SETTINGS, useSettings } from '../store/settings'
import { useTerminal } from '../store/terminal'
import { PanelLoading } from './PanelState'
import { Splitter } from './Splitter'

const TerminalPanel = lazy(loadTerminalPanel)

export function TerminalDock({ panelVisible, terminalMaximized }: {
  panelVisible: boolean
  terminalMaximized: boolean
}) {
  const t = useT()
  const panelRef = useRef<HTMLDivElement>(null)
  const normalPanelHeight = useSettings(state => state.panelHeight)
  const patchSettings = useSettings(state => state.patch)
  const [editorRegionHeight, setEditorRegionHeight] = useState(0)

  useLayoutEffect(() => {
    const region = panelRef.current?.parentElement
    if (!panelVisible || !region) return
    const measure = () => {
      const next = region.getBoundingClientRect().height
      setEditorRegionHeight(prev => Math.abs(prev - next) < 0.5 ? prev : next)
    }
    const observer = new ResizeObserver(measure)
    observer.observe(region)
    measure()
    return () => observer.disconnect()
  }, [panelVisible])

  return (
    <>
      {panelVisible ? (
        <div className={terminalMaximized ? 'absolute inset-x-0 top-0 z-10' : 'shrink-0'}>
          <Splitter
            direction="h"
            tone="block"
            resize={{ label: t('layout.resize', { panel: t('settings.section.terminal.label') }),
              value: terminalMaximized ? editorRegionHeight : normalPanelHeight, max: Math.max(editorRegionHeight, normalPanelHeight),
              reset: () => {
                useTerminal.getState().setMaximized(false)
                patchSettings({ panelHeight: DEFAULT_SETTINGS.panelHeight })
              } }}
            onDrag={(dy) => {
              const height = useSettings.getState().panelHeight
              const maximized = useTerminal.getState().maximized
              const next = dragTerminalHeight(height, maximized, dy, editorRegionHeight)
              if (maximized !== next.maximized) useTerminal.getState().setMaximized(next.maximized)
              if (!next.maximized && height !== next.height) patchSettings({ panelHeight: next.height })
            }}
            onCommit={() => useSettings.getState().flush()}
          />
        </div>
      ) : null}

      {/* Don't unmount the terminal when the panel collapses: the xterm instance (scrollback and glyph
          cache) stays, so reopening shows the same screen. Hidden via display:none; on expand the
          ResizeObserver / active change triggers a fit + full redraw */}
      <div
        ref={panelRef}
        data-shell-terminal
        data-terminal-maximized={terminalMaximized && panelVisible ? 'true' : undefined}
        className={panelVisible ? 'tide-block shrink-0 overflow-hidden bg-bg' : 'hidden'}
      >
        <Suspense fallback={<PanelLoading />}>
          <TerminalPanel height={terminalMaximized ? Math.max(120, editorRegionHeight) : Math.min(normalPanelHeight, terminalAvailableHeight(editorRegionHeight))} />
        </Suspense>
      </div>
    </>
  )
}
