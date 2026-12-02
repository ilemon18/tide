import { useShortcutTip } from '../lib/useShortcut'
import { useEffect, useState } from 'react'
import { memoryMegabytes, watchForegroundMemory } from '../lib/memoryDisplay'
import { useTabs } from '../store/tabs'
import { api, type FormatToolStatus } from '../lib/ipc'
import { resolveTool, sourceLabel, toolVersionLabel } from '../lib/formatters'
import { BUNDLED_PRETTIER_VERSION } from '../lib/prettier'
import { useGit } from '../store/git'
import { useSettings } from '../store/settings'
import { useUi } from '../store/ui'
import { useWorkspace } from '../store/workspace'
import { fetchRemote, openSettings, pullRemote } from '../lib/actions'
import { GoLive } from './GoLive'
import { Icon } from './Icon'
import { languageLabel } from '../editor/languages'
import { themeLabel } from '../theme/palettes'
import { useT } from '../i18n'

export function StatusBar() {
  const t = useT()
  const projectTip = useShortcutTip('view.projects', 'status.switchProjectTip')
  const themeTip = useShortcutTip('appearance.menu', 'status.themeTip')
  const favoriteFilesTip = useShortcutTip('view.favoriteFiles', 'favorites.openTip')
  const appearanceTip = useShortcutTip('appearance.toggle', 'status.appearanceToggleTip')
  const roots = useWorkspace((s) => s.roots)
  const activeRootId = useWorkspace((s) => s.activeRootId)
  const statuses = useGit((s) => s.statuses)
  const busy = useGit((s) => s.busy)
  const tabs = useTabs((s) => s.tabs)
  const activeId = useTabs((s) => s.activeId)
  const formatActive = useTabs((s) => s.formatActive)
  const formatting = useTabs((s) => s.formatting)
  const cursors = useTabs((s) => s.cursors)
  const settings = useSettings()
  const openThemeMenu = useUi((s) => s.openThemeMenu)
  const toggleAppearance = useSettings((s) => s.toggleAppearance)
  const openBranchMenu = useUi((s) => s.openBranchMenu)
  const setOverlay = useUi((s) => s.setOverlay)

  const active = tabs.find((t) => t.id === activeId)
  const cursor = activeId ? cursors[activeId] : undefined
  const dirtyCount = tabs.filter((t) => t.dirty).length
  /** Indent/wrap for text tabs comes from what the file itself reports; global settings are only the fallback */
  const textTab = active && active.kind === 'file' ? active : null
  const indentSize = textTab?.indentSize ?? settings.tabSize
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
  const resolvedTool = formatterRel ? resolveTool(formatterRel, settings.formatTool) : null
  const formatMode = settings.formatMode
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
  const status = activeRoot ? statuses[activeRoot.id] : undefined
  return (
    <div className="flex h-[28px] shrink-0 items-center gap-3 border-t border-line-soft bg-status-bar px-2 text-xs text-muted">
      <button
        onClick={() => setOverlay('favorites')}
        aria-label={favoriteFilesTip}
        data-tip={favoriteFilesTip}
        className="-mr-[9px] flex h-[20px] w-[20px] items-center justify-center rounded-[var(--r-row)] text-muted transition-colors duration-fast hover:bg-hover hover:text-fg"
      >
        <Icon name="bookmark" size={12} />
      </button>

      {roots.length > 0 ? (
        <button
          onClick={() => setOverlay('projects')}
          className="flex items-center gap-1 rounded-[var(--r-row)] px-1.5 py-0.5 transition-colors duration-fast hover:bg-hover hover:text-fg"
          data-tip={projectTip}
        >
          <Icon name="folder-open" size={12} />
          <span className="max-w-[160px] truncate">
            {roots.length > 1
              ? t('status.projectCount', { count: roots.length })
              : (activeRoot?.name ?? '')}
          </span>
        </button>
      ) : null}

      {status?.isRepo && activeRoot ? (
        <div className="-ml-[9px] flex items-center gap-0.5">
          <button
            onClick={() => openBranchMenu({ root: activeRoot.id })}
            className="flex items-center gap-1 rounded-[var(--r-row)] px-1.5 py-0.5 transition-colors duration-fast hover:bg-hover hover:text-fg"
            data-tip={t('status.switchBranchTip')}
          >
            <Icon name="git" size={12} />
            <span className="max-w-[130px] truncate">
              {busy === 'checkout' ? t('status.checkingOut') : status.branch}
            </span>
            {busy !== 'checkout' && (status.ahead > 0 || status.behind > 0) ? (
              <span className="text-2xs text-warning">
                {status.ahead > 0 ? `↑${status.ahead}` : ''}
                {status.behind > 0 ? `↓${status.behind}` : ''}
              </span>
            ) : null}
          </button>
          <button
            onClick={() => void pullRemote(activeRoot.id)}
            disabled={busy !== null || Boolean(status.operation)}
            aria-label={t('status.pullTip')}
            data-tip={t('status.pullTip')}
            className="flex h-[20px] w-[20px] items-center justify-center rounded-[var(--r-row)] text-muted transition-colors duration-fast hover:bg-hover hover:text-fg disabled:cursor-not-allowed disabled:opacity-40"
          >
            <Icon name={busy === 'pull' ? 'spinner' : 'git-pull'} size={12} className={busy === 'pull' ? 'animate-spin' : ''} />
          </button>
          <button
            onClick={() => void fetchRemote(activeRoot.id)}
            disabled={busy !== null || Boolean(status.operation)}
            aria-label={t('status.fetchTip')}
            data-tip={t('status.fetchTip')}
            className="flex h-[20px] w-[20px] items-center justify-center rounded-[var(--r-row)] text-muted transition-colors duration-fast hover:bg-hover hover:text-fg disabled:cursor-not-allowed disabled:opacity-40"
          >
            <Icon name={busy === 'fetch' ? 'spinner' : 'refresh'} size={12} className={busy === 'fetch' ? 'animate-spin' : ''} />
          </button>
          <button onClick={() => useTabs.getState().openGitGraph(activeRoot.id)} aria-label={t('git.graph.title')} data-tip={t('git.graph.title')}
            className="flex h-[20px] w-[20px] items-center justify-center rounded-[var(--r-row)] text-muted transition-colors duration-fast hover:bg-hover hover:text-fg"><Icon name="git-graph" size={12} /></button>
        </div>
      ) : null}

      <div className="flex-1" />

      {dirtyCount > 0 ? (
        <span className="text-warning">{t('status.unsaved', { count: dirtyCount })}</span>
      ) : null}

      {active && active.kind !== 'image' && !active.preview && cursor ? (
        <span>{t('status.cursor', { line: cursor.line, col: cursor.col })}</span>
      ) : null}

      {active?.kind === 'image' ||
      active?.kind === 'welcome' ||
      active?.kind === 'settings' ||
      active?.kind === 'git-graph' ||
      active?.kind === 'chat' ? null : (
        <span data-tip={textTab?.eol === 'crlf' ? t('status.crlfTip') : undefined}>
          UTF-8{textTab?.eol === 'crlf' ? ' · CRLF' : ''}
        </span>
      )}
      {textTab ? (
        <button
          onClick={() => openSettings('editor')}
          className="rounded-[var(--r-row)] px-1.5 py-0.5 transition-colors duration-fast hover:bg-hover hover:text-fg"
        >
          {indentLabel}
        </button>
      ) : null}
      {toolStatus?.rule ? (
        <button
          onClick={() => {
            if (toolStatus.available) void formatActive()
            else openSettings('editor')
          }}
          disabled={formatting}
          className={`flex items-center gap-1 rounded-[var(--r-row)] px-1.5 py-0.5 transition-colors duration-fast hover:bg-hover hover:text-fg disabled:hover:bg-transparent ${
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

      <span className="text-fg/75">
        {active?.kind === 'image'
          ? t('app.imagePreview')
          : active?.kind === 'settings'
            ? t('app.settings')
            : active?.kind === 'welcome'
              ? ''
              : active?.kind === 'chat'
                ? ''
                : active?.preview
                  ? t('app.svgPreview')
                  : active?.kind === 'untitled'
                    ? t('status.plainText')
                    : languageLabel(
                        active?.external ? (active?.name ?? '') : (active?.rel ?? ''),
                      )}
      </span>

      <div className="flex shrink-0 items-center gap-1.5">
        <GoLive />

        <button
          onClick={() => toggleAppearance()}
          className="flex items-center justify-center rounded-[var(--r-row)] px-1.5 py-0.5 transition-colors duration-fast hover:bg-hover hover:text-fg"
          data-tip={appearanceTip}
          aria-label={appearanceTip}
          aria-pressed={settings.appearance !== 'system'}
        >
          <Icon name={settings.palette.dark ? 'moon' : 'sun'} size={12} />
        </button>

        <button
          onClick={(e) => {
            const rect = e.currentTarget.getBoundingClientRect()
            // Opens upward from the status bar's top edge: no menu height measurement, so it can never leave the window
            openThemeMenu({
              left: rect.right - 188,
              bottom: window.innerHeight - rect.top + 6,
              maxHeight: Math.max(200, rect.top - 12),
            })
          }}
          className="flex items-center gap-1 rounded-[var(--r-row)] px-1.5 py-0.5 transition-colors duration-fast hover:bg-hover hover:text-fg"
          data-tip={themeTip}
        >
          <span
            className="h-2.5 w-2.5 rounded-full border border-black/20"
            style={{ background: settings.palette.ui.accent }}
          />
          {settings.appearance === 'system' ? t('status.themeSystem') : themeLabel(settings.palette, t)}
        </button>
        {memoryLabel ? (
          <span className="status-memory-pulse inline-block px-0.5 text-2xs tabular-nums text-fg/85">
            {memoryLabel}
          </span>
        ) : null}
      </div>
    </div>
  )
}
