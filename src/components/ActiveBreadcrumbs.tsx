import { useCallback, useEffect, useMemo, useState } from 'react'
import { revealInExplorer } from '../lib/actions'
import { useTabs } from '../store/tabs'
import { useWorkspace } from '../store/workspace'
import { BreadcrumbMenu } from './BreadcrumbMenu'
import { TitleBreadcrumbs, type BreadcrumbMenuState, type TitleBreadcrumb } from './TitleBreadcrumbs'
import { startWindowDragFromBlank } from '../lib/windowDrag'

/** The active file path header, omitted for tabs that have no file path. */
export function ActiveBreadcrumbs() {
  const roots = useWorkspace((state) => state.roots)
  const activeRootId = useWorkspace((state) => state.activeRootId)
  const activeId = useTabs((state) => state.activeId)
  const tabs = useTabs((state) => state.tabs)
  const [menu, setMenu] = useState<BreadcrumbMenuState | null>(null)

  const active = tabs.find((tab) => tab.id === activeId)
  const root = roots.find((item) => item.id === active?.root) ?? roots.find((item) => item.id === activeRootId) ?? roots[0]

  const crumbs = useMemo<TitleBreadcrumb[]>(() => {
    if (
      !active ||
      active.kind === 'welcome' ||
      active.kind === 'settings' ||
      active.kind === 'chat' ||
      !root ||
      !active.rel ||
      active.external
    ) {
      return []
    }
    const parts = active.rel.split('/')
    return parts.map((part, index) => ({
      label: part,
      rel: parts.slice(0, index + 1).join('/'),
      isDir: index < parts.length - 1,
    }))
  }, [active, root])

  useEffect(() => setMenu(null), [activeId, root?.id])

  const openMenu = useCallback((next: BreadcrumbMenuState | null) => setMenu(next), [])
  if (!root || crumbs.length === 0) return null

  return (
    <>
      <header
        className="tide-editor-header flex h-7 shrink-0 items-center bg-title-bar px-2"
        onMouseDown={startWindowDragFromBlank}
      >
        <div className="flex min-w-0 flex-1 items-center overflow-hidden">
          <TitleBreadcrumbs
            crumbs={crumbs}
            root={root.id}
            menu={menu}
            onOpenMenu={openMenu}
            onReveal={revealInExplorer}
          />
        </div>
      </header>
      {menu ? <BreadcrumbMenu key={`${menu.root}:${menu.rel}`} {...menu} onClose={() => setMenu(null)} /> : null}
    </>
  )
}
