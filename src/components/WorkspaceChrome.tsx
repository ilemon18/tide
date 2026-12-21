import { useMemo, useState, type ReactNode } from 'react'
import { openProjectDirectory, revealInExplorer } from '../lib/actions'
import { useT } from '../i18n'
import { ProjectMenu } from './ProjectMenu'
import { WORKSPACE_SIDEBAR_ID } from './SidebarChrome'
import { WindowCaptionRow, WindowDragArea } from './WindowChrome'

/** Navigation chrome, activity rail, sidebar slot and its resize boundary in one layout contract. */
export function WorkspaceNavigation({
  sidebarVisible,
  sidebarWidth,
  projectBadge,
  projectHeader,
  activityBar,
  sidebar,
  splitter,
}: {
  sidebarVisible: boolean
  sidebarWidth: number
  /** Project identity centered over the activity rail. */
  projectBadge: ReactNode
  /** Project label and header actions in the sidebar column, across the rail hairline. */
  projectHeader: ReactNode
  activityBar: ReactNode
  sidebar: ReactNode
  splitter?: ReactNode
}) {
  return (
    <>
      <div
        data-shell-nav
        data-sidebar-collapsed={sidebarVisible ? 'false' : 'true'}
        aria-hidden={sidebarVisible ? undefined : true}
        className={`tide-block tide-nav-block min-h-0 shrink-0 flex-col overflow-hidden bg-navigation ${
          sidebarVisible ? 'flex' : 'hidden'
        }`}
      >
        <div className="tide-nav-heading relative shrink-0">
          <WindowCaptionRow
            owner="nav"
            className="tide-nav-caption tide-chrome bg-navigation"
          >
            <WindowDragArea />
          </WindowCaptionRow>
          {sidebarVisible ? (
            <div className="tide-project-bar flex h-[36px] shrink-0 items-stretch">
              {/* Matches the activity rail's width and hairline below, centering the badge on its icons while
                  the divider runs continuously up through the project row. */}
              <div className="tide-project-rail flex w-[var(--shell-rail-width)] shrink-0 items-center justify-center border-r border-line-soft bg-activity-bar">
                {projectBadge}
              </div>
              {/* 16px cell padding + the label's 6px inset lands on the tree's 22px first-level indent. */}
              <div className="tide-project-header flex min-w-0 flex-1 items-center pl-4 pr-2.5">
                {projectHeader}
              </div>
            </div>
          ) : null}
        </div>

        <div className="flex min-h-0 min-w-0 flex-1">
          {activityBar}
          <aside
            id={WORKSPACE_SIDEBAR_ID}
            hidden={!sidebarVisible}
            aria-hidden={sidebarVisible ? undefined : true}
            className={`tide-sidebar min-h-0 shrink-0 flex-col overflow-hidden bg-navigation ${
              sidebarVisible ? 'flex' : 'hidden'
            }`}
            style={{ width: sidebarWidth }}
          >
            {sidebar}
          </aside>
        </div>
      </div>

      {sidebarVisible ? splitter : null}
    </>
  )
}

/** Project identity and its menu, sized for the navigation rail slot above the activity icons. */
export function ProjectChrome({
  root,
  className,
}: {
  root: { id: string; name: string }
  className?: string
}) {
  const t = useT()
  const [projectMenu, setProjectMenu] = useState<{ root: string; x: number; y: number } | null>(null)
  const initials = useMemo(() => {
    const words = root.name.split(/[^\p{L}\p{N}]+/u).filter(Boolean)
    const first = Array.from(words[0] ?? '')
    const two = Array.from(words[1] ?? '')
    const raw =
      words.length >= 2 && first[0] && two[0] ? first[0] + two[0] : first.slice(0, 2).join('')
    if (!raw) return '·'
    const wide = Array.from(raw).some((ch) => (ch.codePointAt(0) ?? 0) > 0x2e7f)
    return (wide ? Array.from(raw)[0] : raw).toUpperCase()
  }, [root.name])

  return (
    <>
      <button
        type="button"
        onClick={(event) => {
          event.stopPropagation()
          if (event.detail <= 1) void revealInExplorer(root.id, '', true)
        }}
        onDoubleClick={(event) => {
          event.stopPropagation()
          void openProjectDirectory(root.id)
        }}
        onContextMenu={(event) => {
          event.preventDefault()
          event.stopPropagation()
          setProjectMenu({ root: root.id, x: event.clientX, y: event.clientY })
        }}
        aria-label={t('titlebar.projectAria', { name: root.name })}
        className={`flex h-6 w-6 shrink-0 items-center justify-center rounded-[7px] bg-accent p-0 text-[10px] font-semibold uppercase leading-none tracking-[0.02em] text-accent-fg ${className ?? ''}`}
      >
        {initials}
      </button>
      {projectMenu ? <ProjectMenu {...projectMenu} onClose={() => setProjectMenu(null)} /> : null}
    </>
  )
}
