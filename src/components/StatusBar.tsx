import { useModules } from '../dev/modules'
import { useMcp } from '../store/mcp'
import { useShortcutTip } from '../lib/useShortcut'
import { lazy, Suspense, useEffect, useState } from 'react'
import { memoryMegabytes, watchForegroundMemory } from '../lib/memoryDisplay'
import { useTabs } from '../store/tabs'
import { api, type FormatToolStatus } from '../lib/ipc'
import { resolveTool, sourceLabel, toolVersionLabel } from '../lib/formatters'
import { BUNDLED_PRETTIER_VERSION } from '../lib/prettier'
import { GitSyncButton } from './GitSyncButton'
import { useGit } from '../store/git'
import { useSettings } from '../store/settings'
import { useUi } from '../store/ui'
import { IS_PRIMARY_WINDOW, useWorkspace } from '../store/workspace'
import { openSettings } from '../lib/actions'
import { GoLive } from './GoLive'
import { Icon } from './Icon'
import { UpdateBadge } from './UpdateBadge'
import { languageLabel } from '../editor/languages'
import { themeLabel } from '../theme/palettes'
import { useT } from '../i18n'

const DevTools = lazy(() => import('../dev/DevTools'))
const AgentTaskCenter = lazy(() => import('./AgentTaskCenter'))

function CursorPosition() {
  const t = useT()
  const cursor = useTabs(s => s.activeId ? s.cursors[s.activeId] : undefined)
  const openQuickOpen = useUi(s => s.openQuickOpen)
  if (!cursor) return null
  return (
    <button
      type="button"
      onClick={() => openQuickOpen?.(':')}
      className="rounded-[var(--r-row)] px-1.5 py-0.5 tabular-nums transition-colors duration-fast hover:bg-hover hover:text-fg"
    >
      {t('status.cursor', { line: cursor.line, col: cursor.col })}
    </button>
  )
}

function UnsavedCount() {
  const t = useT()
  const tabs = useTabs(s => s.tabs)
  const count = tabs.filter(tab => tab.dirty).length
  return count ? <span className="text-warning">{t('status.unsaved', { count })}</span> : null
}

function McpStatus() {
  const t = useT()
  const status = useMcp(s => s.status)
  const pending = useMcp(s => s.reviews.filter(r => r.state === 'pending').length)
  if (!status?.config.enabled) return null
  const label = t(pending ? 'mcp.review' : 'mcp.clients')
  return <button className="cursor-pointer hover:text-accent" aria-label={label} data-tip={label}
    onClick={() => openSettings('mcp')}>
    MCP {status.failed ? '!' : Object.keys(status.clients ?? {}).length}{pending ? ' · ' + pending : ''}
  </button>
}

export function StatusBar({ zoomed, onZoom }: {
  zoomed?: boolean; onZoom?: () => void
}) {
  const t = useT()
  const projectTip = useShortcutTip('view.projects', 'status.switchProjectTip')
  const themeTip = useShortcutTip('appearance.menu', 'status.themeTip')
  const favoriteFilesTip = useShortcutTip('view.favoriteFiles', 'favorites.openTip')
  const roots = useWorkspace((s) => s.roots)
  const activeRootId = useWorkspace((s) => s.activeRootId)
  const busy = useGit((s) => s.busy)
  const active = useTabs(s => s.tabs.find(tab => tab.id === s.activeId))
  const formatActive = useTabs((s) => s.formatActive)
  const formatting = useTabs((s) => s.formatting)
  const notificationsEnabled = useSettings(s => s.notificationCenterEnabled)
  const tabSize = useSettings((s) => s.tabSize)
  const formatTool = useSettings((s) => s.formatTool)
  const formatMode = useSettings((s) => s.formatMode)
  const appearance = useSettings((s) => s.appearance)
  const palette = useSettings((s) => s.palette)
  const agentEnabled = useSettings(s => s.agentEnabled)
  const favoriteFilesVisible = useSettings((s) => s.favoriteFilesVisible)
  const openThemeMenu = useUi((s) => s.openThemeMenu)
  const openBranchMenu = useUi((s) => s.openBranchMenu)
  const setOverlay = useUi((s) => s.setOverlay)

  /** Indent/wrap for text tabs comes from what the file itself reports; global settings are only the fallback */
  const textTab = active && (active.kind === 'file' || active.kind === 'untitled') ? active : null
  const indentSize = textTab?.indentSize ?? tabSize
  const indentLabel = textTab?.useTabs
    ? t('status.indentTabs', { size: indentSize })
    : t('status.indentSpaces', { size: indentSize })

  // Bottom right shows the tool picked in settings plus the rule it matched.
  // Ask the backend on every file/tool switch: Prettier needs to know if the project has it installed,
  // system tools whether they exist on PATH
  const [toolStatus, setToolStatus] = useState<FormatToolStatus | null>(null)
  const [memoryBytes, setMemoryBytes] = useState<number | null>(null)
  const formatterTab = active && active.kind === 'file' && !active.preview ? active : null
  const formatterRoot = formatterTab?.root ?? null
  const formatterRel = formatterTab
    ? formatterTab.external
      ? formatterTab.name
      : formatterTab.rel
    : null
  // The "auto" mode resolves a concrete tool by extension first, then asks the backend if it is usable
  const resolvedTool = formatterRel ? resolveTool(formatterRel, formatTool) : null
  const toolStatusText = toolStatus
    ? toolVersionLabel(
        toolStatus.label,
        toolStatus.version ??
          (toolStatus.source === 'bundled' ? BUNDLED_PRETTIER_VERSION : null),
      )
    : ''
  useEffect(() => {
    let alive = true
    let reading = false
    const sample = () => {
      if (reading) return
      reading = true
      void api.appMemoryBytes()
        .then(bytes => {
          if (alive && document.visibilityState === 'visible' && document.hasFocus()) setMemoryBytes(bytes)
        })
        .catch(() => {
          if (alive && document.visibilityState === 'visible' && document.hasFocus()) setMemoryBytes(null)
        })
        .finally(() => { reading = false })
    }
    const stopWatching = watchForegroundMemory(sample)
    return () => { alive = false; stopWatching() }
  }, [])
  const memoryLabel = memoryBytes === null ? null : t('status.memoryUsage', { size: memoryMegabytes(memoryBytes) })
  useEffect(() => {
    if (formatMode === 'off' || !formatterRoot || !formatterRel || !resolvedTool) {
      setToolStatus(null)
      return
    }
    let alive = true
    void api
      .formatToolStatus(formatterRoot, formatterRel, resolvedTool.id)
      .then((status) => {
        if (alive) setToolStatus(status)
      })
      .catch(() => {
        if (alive) setToolStatus(null)
      })
    return () => {
      alive = false
    }
  }, [formatterRoot, formatterRel, resolvedTool, formatMode, formatting])

  const activeRoot = roots.find((r) => r.id === activeRootId) ?? roots[0] ?? null
  const tools = useModules(activeRoot?.id ?? null)
  const gitEnabled = useSettings(s => s.gitEnabled !== false)
  const status = useGit(s => gitEnabled && activeRoot ? s.statuses[activeRoot.id] : undefined)
  // Welcome, chat, Git Graph and an empty window have no file type to report.
  const languageText = !active ||
    active.kind === 'welcome' ||
    active.kind === 'chat' ||
    active.kind === 'git-graph'
    ? null
    : active.kind === 'image'
      ? t('app.imagePreview')
      : active.kind === 'settings'
        ? t(active.root ? 'git.settings.title' : 'app.settings')
        : active.preview
          ? t('app.svgPreview')
          : active.kind === 'untitled'
            ? t('status.plainText')
            : languageLabel(active.external ? (active.name ?? '') : (active.rel ?? ''))
  const showTheme = (anchor: HTMLElement) => {
    const rect = anchor.getBoundingClientRect()
    openThemeMenu({ left: Math.max(8, rect.right - 188), bottom: window.innerHeight - rect.top + 6,
      maxHeight: Math.max(200, rect.top - 12) })
  }
  return (
    <div className="tide-status-bar tide-chrome flex h-[28px] shrink-0 items-center gap-3 overflow-x-auto overflow-y-hidden whitespace-nowrap bg-status-bar px-2.5 text-sm text-muted
      [&_button]:min-h-6 [&_button]:min-w-6 [&_button>svg]:size-4">
      {activeRoot && <button className="toolbar-icon" aria-label={t('flow.history')} data-tip={t('flow.history')}
        onClick={() => useUi.getState().openProjectTool({ mode:'history', root:activeRoot.id,
          rel:active?.root === activeRoot.id && active.kind === 'file' ? active.rel : '' })}><Icon name="clock" size={13} /></button>}
      {favoriteFilesVisible ? (
        <button
          onClick={() => setOverlay('favorites')}
          aria-label={favoriteFilesTip}
          data-tip-keys data-tip={favoriteFilesTip}
          className="-mr-[9px] flex size-6 items-center justify-center rounded-[var(--r-row)] text-muted transition-colors duration-fast hover:bg-hover hover:text-fg"
        >
          <Icon name="bookmark" size={12} className="text-accent" />
        </button>
      ) : null}

      {roots.length > 0 ? (
        <button
          onClick={() => setOverlay('projects')}
          className="flex min-w-7 items-center gap-1 rounded-[var(--r-row)] px-1.5 py-0.5 transition-colors duration-fast hover:bg-hover hover:text-fg"
          data-tip-keys data-tip={projectTip}
        >
          <Icon name="folder-open" size={12} className="shrink-0" />
          <span className="max-w-[160px] truncate text-fg">
            {roots.length > 1
              ? t('status.projectCount', { count: roots.length })
              : (activeRoot?.name ?? '')}
          </span>
        </button>
      ) : null}

      {status?.isRepo && activeRoot ? (
        <div className="-ml-[9px] flex items-center gap-1">
          <button
            onClick={() => openBranchMenu({ root: activeRoot.id })}
            className="flex min-w-7 items-center gap-1 rounded-[var(--r-row)] px-1.5 py-0.5 transition-colors duration-fast hover:bg-hover hover:text-fg"
            data-tip={t('status.switchBranchTip')}
          >
            <Icon name="git" size={14} className="shrink-0" />
            <span className="max-w-[130px] truncate text-fg">
              {busy === 'checkout' ? t('status.checkingOut') : status.branch}
            </span>
          </button>
          <GitSyncButton root={activeRoot.id} status={status} busy={busy} />
          <button onClick={() => useTabs.getState().openGitGraph(activeRoot.id)} aria-label={t('git.graph.title')} data-tip={t('git.graph.title')}
            className="flex size-6 items-center justify-center rounded-[var(--r-row)] text-muted transition-colors duration-fast hover:bg-hover hover:text-fg"><Icon name="git-graph" size={14} className="text-accent" /></button>
        </div>
      ) : null}

      {agentEnabled && activeRoot && (
        // Icon-only actions cancel most of the bar's 12px group gap, matching the Git controls.
        <div className="-ml-[9px] flex shrink-0 items-center">
          <Suspense fallback={null}><AgentTaskCenter /></Suspense>
        </div>
      )}
      <div className="flex-1" />

      {activeRoot && tools.length > 0 && <Suspense fallback={null}><DevTools key={activeRoot.id} root={activeRoot.id} tools={tools} /></Suspense>}
      <UnsavedCount />

      {active && active.kind !== 'image' && !active.preview ? <CursorPosition /> : null}

      {!active ||
      active.kind === 'diff' ||
      active.kind === 'image' ||
      active.kind === 'welcome' ||
      active.kind === 'settings' ||
      active.kind === 'git-graph' ||
      active.kind === 'chat' ? null : (
        <span data-tip={textTab?.eol === 'crlf' ? t('status.crlfTip') : undefined}>
          UTF-8{textTab?.eol === 'crlf' ? ' · CRLF' : ''}
        </span>
      )}
      {textTab ? (
        <button
          type="button"
          onClick={() => openSettings('editor')}
          className="rounded-[var(--r-row)] px-1.5 py-0.5 transition-colors duration-fast hover:bg-hover hover:text-fg"
        >
          {indentLabel}
        </button>
      ) : null}
      {toolStatus?.rule ? (
        <button
          type="button"
          onClick={() => {
            if (formatting) return
            if (toolStatus.available) void formatActive()
            else openSettings('editor')
          }}
          aria-disabled={formatting}
          className={`flex items-center gap-1 rounded-[var(--r-row)] px-1.5 py-0.5 transition-colors duration-fast hover:bg-hover hover:text-fg aria-disabled:cursor-not-allowed aria-disabled:opacity-40 aria-disabled:hover:bg-transparent aria-disabled:hover:text-muted ${
            toolStatus.available && formatMode === 'onSave' ? 'text-fg/75' : 'text-muted/60'
          }`}
          data-tip={
            toolStatus.available
              ? t(
                  formatMode === 'onSave' ? 'status.formatTipOnSave' : 'status.formatTip',
                  {
                    rule: toolStatus.rule,
                    tool: toolStatusText,
                    source: sourceLabel(toolStatus.source),
                  },
                )
              : t('status.formatUnavailableTip', {
                  rule: toolStatus.rule,
                  tool: toolStatusText,
                })
          }
        >
          <Icon
            name={formatting ? 'spinner' : 'format'}
            size={12}
            className={formatting ? 'animate-spin' : formatMode === 'onSave' ? 'text-accent' : ''}
          />
          <span className="tabular-nums">{toolStatus.rule}</span>
          <span className="text-muted/50">·</span>
          <span>{toolStatusText}</span>
          {toolStatus.available ? null : (
            <span className="text-warning">{t('status.formatUnavailable')}</span>
          )}
        </button>
      ) : null}

      {languageText ? <span className="text-fg/75">{languageText}</span> : null}
      <div className="status-trailing flex shrink-0 items-center gap-1.5">
        <McpStatus/>
        {onZoom && <button type="button" className="toolbar-icon aria-pressed:bg-accent/10 aria-pressed:text-accent"
          aria-label={t(zoomed ? 'layout.restorePane' : 'layout.maxPane')} aria-pressed={zoomed}
          data-tip={t(zoomed ? 'layout.restorePane' : 'layout.maxPane')} onClick={onZoom}>
          <Icon name={zoomed ? 'window-restore' : 'window-maximize'} size={12} />
        </button>}
        <UpdateBadge primary={IS_PRIMARY_WINDOW} />
        <GoLive />
        <button
          type="button"
          onClick={event => showTheme(event.currentTarget)}
          aria-label={themeTip}
          className="flex min-w-7 items-center gap-1 rounded-[var(--r-row)] px-1.5 py-0.5 transition-colors duration-fast hover:bg-hover hover:text-fg"
          data-tip-keys data-tip={themeTip}
        >
          <span
            className="size-3 shrink-0 rounded-full border border-black/20"
            style={{ background: palette.ui.accent }}
          />
          <span className="truncate">{appearance === 'system' ? t('status.themeSystem') : themeLabel(palette, t)}</span>
        </button>
        {memoryLabel ? (
          <button
            type="button"
            aria-label={`${memoryLabel} · ${t('status.openSettingsTip')}`}
            data-tip={t('status.openSettingsTip')}
            onClick={() => openSettings()}
            className="status-memory-pulse inline-block cursor-pointer px-0.5 text-xs tabular-nums text-fg/85 hover:text-accent"
          >
            {memoryLabel}
          </button>
        ) : null}
        {notificationsEnabled && <button type="button" className="toolbar-icon" aria-label={t('notifications.title')}
          data-tip={t('notifications.title')} aria-haspopup="dialog" onClick={() => setOverlay('notifications')}>
          <Icon name="clock" size={13} />
        </button>}
      </div>
    </div>
  )
}
