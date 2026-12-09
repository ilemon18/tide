import { useState } from 'react'
import { useShortcutTip } from '../lib/useShortcut'
import { Icon, type IconName } from './Icon'
import { ContextMenu, type MenuItem } from './ContextMenu'
import { useGit } from '../store/git'
import { useWorkspace } from '../store/workspace'
import { useTerminal } from '../store/terminal'
import { useTabs } from '../store/tabs'
import { useSettings } from '../store/settings'
import { toggleTerminal } from '../lib/actions'
import { useT } from '../i18n'
import { useTaskStore } from '../store/tasks'
import {
  ACTIVITY_BAR_ITEMS,
  type ActivityBarVisibility,
} from '../lib/activityBar'

export type ActivityView = 'explorer' | 'search' | 'git' | 'structure' | 'tasks'

type Props = {
  view: ActivityView
  sidebarVisible?: boolean
  onChange: (view: ActivityView) => void
  welcomeActive: boolean
  visibility: ActivityBarVisibility
  onOpenSettings: () => void
}

function Item({
  icon,
  label,
  active,
  badge,
  onClick,
}: {
  icon: IconName
  label: string
  active?: boolean
  badge?: number
  onClick: () => void
}) {
  return (
    <button
      type="button"
      data-tip={label}
      data-tip-side="right"
      aria-label={label}
      onClick={(event) => {
        // A double-click opens the visibility menu. Do not run the button twice on its second click.
        if (event.detail <= 1) onClick()
      }}
      className={`relative flex h-11 w-11 items-center justify-center rounded-[var(--r-control)] transition-colors duration-fast ${
        active ? 'bg-row-selected text-fg' : 'text-muted hover:bg-hover hover:text-fg'
      }`}
    >
      {active ? (
        <span aria-hidden="true" className="absolute left-0 top-2.5 bottom-2.5 w-[2px] rounded-r bg-accent" />
      ) : null}
      <span className="relative">
        <Icon name={icon} size={24} strokeWidth={1.8} />
        {badge && badge > 0 ? (
          // Bottom-right, overlapping the glyph corner — the VS Code / Cursor badge spot
          <span className="absolute -bottom-1.5 -right-1.5 min-w-[12px] rounded-full bg-accent px-0.5 text-[9px] font-semibold leading-[12px] text-accent-fg ring-2 ring-activity-bar">
            {badge > 99 ? '99+' : badge}
          </span>
        ) : null}
      </span>
    </button>
  )
}

export function ActivityBar({
  view,
  sidebarVisible = true,
  onChange,
  welcomeActive,
  visibility,
  onOpenSettings,
}: Props) {
  const t = useT()
  const explorerTip = useShortcutTip('view.explorer', 'activity.explorerTip')
  const searchTip = useShortcutTip('view.search', 'activity.searchTip')
  const gitTip = useShortcutTip('view.git', 'activity.gitTip')
  const structureTip = useShortcutTip('view.structure', 'activity.structureTip')
  const tasksTip = t('activity.tasksTip')
  const welcomeTip = t('activity.welcomeTip')
  const terminalTip = useShortcutTip('view.panel', 'activity.terminalTip')
  const settingsTip = useShortcutTip('prefs.open', 'activity.settingsTip')
  const statuses = useGit((s) => s.statuses)
  const roots = useWorkspace((s) => s.roots)
  const activeRootId = useWorkspace((s) => s.activeRootId)
  const activeRoot = roots.find((root) => root.id === activeRootId)
  const terminalVisible = useTerminal((s) => s.visible)
  const [menu, setMenu] = useState<{ x: number; y: number } | null>(null)
  const problemCount = useTaskStore((state) => {
    const root = activeRootId ?? roots[0]?.id
    return root ? (state.problems[root]?.length ?? 0) : 0
  })
  // Count only the currently open projects: if the cache still holds a previous project's status
  // after switching, it won't be counted into the changed-file total
  const changeCount = roots.reduce((acc, root) => {
    const status = statuses[root.id]
    if (!status) return acc
    return (
      acc +
      status.changes.length +
      status.staged.length +
      status.untracked.length +
      status.conflicts.length
    )
  }, 0)

  const menuItems: MenuItem[] = ACTIVITY_BAR_ITEMS.map((item) => {
    const visible = visibility[item.id]
    return {
      label: t(item.labelKey),
      checked: visible,
      checkOnly: true,
      icon: ({ welcome: 'home', git: 'git', structure: 'structure', tasks: 'list-check' } as const)[item.id],
      keepOpen: true,
      onClick: () => {
        useSettings.getState().patch({ [item.settingKey]: !visible })
      },
    }
  })

  return (
    <div
      className="tide-activity-bar tide-chrome relative flex w-[52px] shrink-0 flex-col items-center justify-between border-r border-line-soft bg-activity-bar py-2"
      onContextMenu={(event) => {
        event.preventDefault()
        const rect = event.currentTarget.getBoundingClientRect()
        setMenu({ x: rect.right + 6, y: event.clientY })
      }}
      onClick={(event) => {
        // The second click of a double-click opens the visibility checklist. WKWebView does not
        // always dispatch dblclick, so use the click count already trusted by Item.
        if (event.detail !== 2 || menu) return
        event.preventDefault()
        const rect = event.currentTarget.getBoundingClientRect()
        setMenu({ x: rect.right + 6, y: event.clientY })
      }}
    >
      <div className="flex flex-col items-center gap-1.5">
        {visibility.welcome ? (
          <Item
            icon="home"
            label={welcomeTip}
            active={welcomeActive}
            onClick={() => useTabs.getState().openWelcome()}
          />
        ) : null}
        <Item
          icon="files"
          label={explorerTip}
          active={sidebarVisible && view === 'explorer'}
          onClick={() => {
            if (activeRootId) useTabs.getState().openRecentFile(activeRootId)
            onChange('explorer')
          }}
        />
        <Item
          icon="search"
          label={searchTip}
          active={sidebarVisible && view === 'search'}
          onClick={() => onChange('search')}
        />
        {visibility.git && activeRoot ? (
          <Item
            icon="git-branch"
            label={gitTip}
            active={sidebarVisible && view === 'git'}
            badge={changeCount}
            onClick={() => {
              onChange('git')
              if (activeRoot.isGitRepo && statuses[activeRoot.id]?.isRepo !== false) useTabs.getState().openGitGraph(activeRoot.id)
            }}
          />
        ) : null}
        {visibility.structure ? (
          <Item
            icon="structure"
            label={structureTip}
            active={sidebarVisible && view === 'structure'}
            onClick={() => onChange('structure')}
          />
        ) : null}
        {visibility.tasks ? (
          <Item
            icon="warning"
            label={tasksTip}
            active={sidebarVisible && view === 'tasks'}
            badge={problemCount}
            onClick={() => onChange('tasks')}
          />
        ) : null}
      </div>
      <div className="flex w-full flex-col items-center gap-1.5">
        <Item
          icon="terminal-panel"
          label={terminalTip}
          active={terminalVisible}
          onClick={toggleTerminal}
        />
        <Item icon="settings" label={settingsTip} onClick={onOpenSettings} />
      </div>
      {menu ? (
        <ContextMenu
          x={menu.x}
          y={menu.y}
          items={menuItems}
          onClose={() => setMenu(null)}
        />
      ) : null}
    </div>
  )
}
