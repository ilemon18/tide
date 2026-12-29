import { preloadTerminalPanel } from '../lib/terminalPanelLoader'
import { useState } from 'react'
import { useShortcut, useShortcutTip } from '../lib/useShortcut'
import { Icon, type IconName } from './Icon'
import { ContextMenu, type MenuItem } from './ContextMenu'
import { useGit } from '../store/git'
import { useWorkspace } from '../store/workspace'
import { useTerminal } from '../store/terminal'
import { useTabs } from '../store/tabs'
import { useAgent } from '../store/agent'
import { useSettings } from '../store/settings'
import { newWindow, toggleTerminal } from '../lib/actions'
import { useT } from '../i18n'
import {
  ACTIVITY_BAR_ITEMS,
  type ActivityBarVisibility,
} from '../lib/activityBar'

export type ActivityView = 'explorer' | 'search' | 'git' | 'structure'

type Props = {
  view: ActivityView
  onChange: (view: ActivityView) => void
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
      data-tip-keys data-tip={label}
      data-tip-side="right"
      aria-label={label}
      onMouseEnter={icon === 'terminal-panel' ? preloadTerminalPanel : undefined}
      onFocus={icon === 'terminal-panel' ? preloadTerminalPanel : undefined}
      aria-current={icon === 'terminal-panel' ? undefined : active || undefined}
      aria-pressed={icon === 'terminal-panel' ? active : undefined}
      onClick={(event) => {
        // A double-click opens the visibility menu. Do not run the button twice on its second click.
        if (event.detail <= 1) onClick()
      }}
      className={`relative flex h-10 w-10 items-center justify-center rounded-[var(--r-control)] transition-colors duration-fast ${
        active ? 'bg-row-selected text-fg' : 'text-muted hover:bg-hover hover:text-fg'
      }`}
    >
      <Icon name={icon} size={icon === 'git-branch' ? 22 : 24} strokeWidth={1.8} />
      {badge && badge > 0 ? (
        <span className="absolute -bottom-0.5 -right-0.5 min-w-[12px] rounded-full bg-accent px-0.5 text-[9px] font-semibold tabular-nums leading-[12px] text-accent-fg ring-1 ring-activity-bar">
          {badge > 99 ? '99+' : badge}
        </span>
      ) : null}
    </button>
  )
}

export function ActivityBar({
  view,
  onChange,
  visibility,
  onOpenSettings,
}: Props) {
  const t = useT()
  const explorerTip = useShortcutTip('view.explorer', 'activity.explorerTip')
  const searchTip = useShortcutTip('view.search', 'activity.searchTip')
  const gitTip = useShortcutTip('view.git', 'activity.gitTip')
  const structureTip = useShortcutTip('view.structure', 'activity.structureTip')
  const welcomeTip = t('activity.welcomeTip')
  const terminalTip = useShortcutTip('view.panel', 'activity.terminalTip')
  const settingsTip = useShortcutTip('prefs.open', 'activity.settingsTip')
  const windowTip = useShortcutTip('app.newWindow', 'titlebar.newWindowTip')
  const agentKeys = useShortcut('agent.ask')
  const agentTip = agentKeys ? t('titlebar.agentTip', { shortcut: agentKeys }) : t('commands.agent.ask')
  const agentEnabled = useSettings((s) => s.agentEnabled)
  const statuses = useGit((s) => s.statuses)
  const roots = useWorkspace((s) => s.roots)
  const activeRootId = useWorkspace((s) => s.activeRootId)
  const activeRoot = roots.find((root) => root.id === activeRootId)
  const terminalEnabled = useSettings(s => s.terminalEnabled !== false)
  const hasTerminals = useTerminal(s => s.tabs.length > 0)
  const gitEnabled = useSettings(s => s.gitEnabled !== false)
  const terminalVisible = useTerminal((s) => s.visible)
  const [menu, setMenu] = useState<{ x: number; y: number } | null>(null)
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

  const menuItems: MenuItem[] = ACTIVITY_BAR_ITEMS.filter(item => gitEnabled || item.id !== 'git').map((item) => {
    const visible = visibility[item.id]
    return {
      label: t(item.labelKey),
      checked: visible,
      checkOnly: true,
      icon: ({ welcome: 'home', git: 'git', structure: 'structure' } as const)[item.id],
      keepOpen: true,
      onClick: () => {
        useSettings.getState().patch({ [item.settingKey]: !visible })
      },
    }
  })

  return (
    <div
      className="tide-activity-bar tide-chrome relative flex w-[var(--shell-rail-width)] shrink-0 flex-col items-center justify-between overflow-y-auto bg-activity-bar py-2"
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
            onClick={() => useTabs.getState().openWelcome()}
          />
        ) : null}
        <Item
          icon="files"
          label={explorerTip}
          active={view === 'explorer'}
          onClick={() => {
            if (activeRootId) useTabs.getState().openRecentFile(activeRootId)
            onChange('explorer')
          }}
        />
        <Item
          icon="search"
          label={searchTip}
          active={view === 'search'}
          onClick={() => onChange('search')}
        />
        {gitEnabled && visibility.git && activeRoot ? (
          <Item
            icon="git-branch"
            label={gitTip}
            active={view === 'git'}
            badge={changeCount}
            onClick={() => {
              onChange('git')
              if (activeRoot.isGitRepo) useTabs.getState().openGitGraph(activeRoot.id)
            }}
          />
        ) : null}
        {visibility.structure ? (
          <Item
            icon="structure"
            label={structureTip}
            active={view === 'structure'}
            onClick={() => onChange('structure')}
          />
        ) : null}
      </div>
      <div className="flex w-full flex-col items-center gap-1.5">
        {agentEnabled ? (
          <Item
            icon="agent"
            label={agentTip}
            onClick={() => useAgent.getState().newChat()}
          />
        ) : null}
        {(terminalEnabled || hasTerminals) && <Item
          icon="terminal-panel"
          label={terminalTip}
          active={terminalVisible}
          onClick={toggleTerminal}
        />}
        <Item icon="window" label={windowTip} onClick={() => void newWindow()} />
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
