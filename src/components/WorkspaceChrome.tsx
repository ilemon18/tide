import { useMemo, useState, type ReactNode } from 'react'
import { openProjectDirectory, revealInExplorer } from '../lib/actions'
import { startWindowDragFromBlank } from '../lib/windowDrag'
import { useT } from '../i18n'
import type { ActivityView } from './ActivityBar'
import { ProjectMenu } from './ProjectMenu'
import { WORKSPACE_SIDEBAR_ID } from './SidebarChrome'
import { WindowCaptionRow, WindowDragArea } from './WindowChrome'
import { projectInitials } from '../lib/projectIdentity'

/** Navigation chrome, activity rail, sidebar slot and its resize boundary in one layout contract. */
export function WorkspaceNavigation({
  windows,
  sidebarVisible,
  sidebarWidth,
  activityView,
  projectBadge,
  projectHeader,
  activityBar,
  sidebar,
  splitter,
}: {
  windows: boolean
  sidebarVisible: boolean
  sidebarWidth: number
  activityView: ActivityView
  /** Project identity centered over the activity rail. */
  projectBadge: ReactNode
  /** Project label and header actions in the sidebar column, across the rail hairline. */
  projectHeader: ReactNode
  activityBar: ReactNode
  sidebar: ReactNode
  splitter?: ReactNode
}) {
  const showProjectHeader = activityView === 'explorer'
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
          {!windows && (
            <WindowCaptionRow owner="nav" className="tide-nav-caption tide-chrome bg-navigation">
              <WindowDragArea />
            </WindowCaptionRow>
          )}
          {sidebarVisible ? (
            <div
              className="tide-project-bar flex h-[var(--shell-project-height)] shrink-0 items-stretch"
              onMouseDown={windows ? startWindowDragFromBlank : undefined}
            >
              {/* Continue the activity rail through the project badge. */}
              <div className="tide-project-rail flex w-[var(--shell-rail-width)] shrink-0 items-center justify-center bg-activity-bar">
                {projectBadge}
              </div>
              {showProjectHeader && (
                <div className="tide-project-header flex min-w-0 flex-1 items-center pr-2.5">
                  {projectHeader}
                </div>
              )}
            </div>
          ) : null}
        </div>

        <div className="flex min-h-0 min-w-0 flex-1">
          {activityBar}
          <aside
            id={WORKSPACE_SIDEBAR_ID}
            hidden={!sidebarVisible}
            aria-hidden={sidebarVisible ? undefined : true}
            // Reclaim the project row in the sidebar only. Keep the rail and badge anchored.
            className={`tide-sidebar ${showProjectHeader ? '' : 'relative -mt-[var(--shell-project-height)]'} min-h-0 shrink-0 flex-col overflow-hidden bg-navigation ${
              sidebarVisible ? 'flex' : 'hidden'
            }`}
            style={{ width: sidebarWidth, maxWidth: 'max(180px, 36vw)' }}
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
  const initials = useMemo(() => projectInitials(root.name), [root.name])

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
        className={`flex h-6 w-6 shrink-0 items-center justify-center rounded-inline [[data-theme=tide]_&]:rounded-full ui-filled bg-accent p-0 text-[10px] font-semibold uppercase leading-none tracking-[0.02em] text-accent-fg ${className ?? ''}`}
      >
        {initials}
      </button>
      {projectMenu ? <ProjectMenu {...projectMenu} onClose={() => setProjectMenu(null)} /> : null}
    </>
  )
}
