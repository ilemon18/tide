import { useEffect, useRef } from 'react'
import { useT } from '../i18n'
import { HOVER_SYMBOL_CLEAR_DELAY, useHoverSymbol } from '../store/hoverSymbol'
import { useTabs } from '../store/tabs'
import { SymbolGlyph } from './SymbolGlyph'

/**
 * File path suffix for the symbol under the pointer. It only renders in the title bar while the
 * hovered tab/pane is the active one; each crumb is a jump-to-declaration button.
 */
export function SymbolBreadcrumbs() {
  const t = useT()
  const hover = useHoverSymbol((state) => state.hover)
  const activeId = useTabs((state) => state.activeId)
  const activeGroupId = useTabs((state) => state.activeGroupId)
  const active = useTabs((state) => state.tabs.find((tab) => tab.id === state.activeId))

  // Switching tab or pane invalidates the pointer's symbol path immediately.
  const previous = useRef({ activeId, activeGroupId })
  useEffect(() => {
    const last = previous.current
    if (last.activeId !== activeId || last.activeGroupId !== activeGroupId) {
      useHoverSymbol.getState().clear()
    }
    previous.current = { activeId, activeGroupId }
  }, [activeId, activeGroupId])

  if (
    !hover ||
    hover.path.length === 0 ||
    hover.tabId !== activeId ||
    hover.groupId !== activeGroupId ||
    !active ||
    (active.kind !== 'file' && active.kind !== 'untitled') ||
    active.external ||
    active.preview ||
    active.tier === 'preview'
  ) {
    return null
  }

  return (
    <span
      data-testid="symbol-breadcrumbs"
      data-tauri-drag-region="false"
      onMouseEnter={() => useHoverSymbol.getState().keep()}
      onMouseLeave={() => useHoverSymbol.getState().scheduleClear(HOVER_SYMBOL_CLEAR_DELAY)}
      className="flex min-w-0 items-center gap-1.5"
    >
      {hover.path.map((symbol) => (
        <span key={symbol.id} className="flex min-w-0 items-center gap-1.5">
          <span className="text-xs text-muted/50">›</span>
          <button
            type="button"
            aria-label={t('titlebar.goToSymbol', { name: symbol.name })}
            title={symbol.name}
            onClick={() => {
              useTabs.getState().jumpToLine(symbol.line, symbol.column)
              useHoverSymbol.getState().clear()
            }}
            className="flex min-w-0 max-w-[180px] items-center gap-1 rounded-[var(--r-row)] px-1 text-sm text-muted transition-colors duration-fast hover:bg-hover hover:text-fg"
          >
            <SymbolGlyph kind={symbol.kind} size={12} />
            <span className="min-w-0 truncate">{symbol.name}</span>
          </button>
        </span>
      ))}
    </span>
  )
}
