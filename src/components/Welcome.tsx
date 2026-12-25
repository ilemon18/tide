import { useState } from 'react'
import { useShortcut, useShortcutTip } from '../lib/useShortcut'
import { useWorkspace } from '../store/workspace'
import { addFavoriteFilesDialog, newWindow, openFileDialog, openFolderDialog, openWorkspace } from '../lib/actions'
import { Icon } from './Icon'
import { FileIcon } from './FileIcon'
import { WelcomeGuide } from './WelcomeGuide'
import { TideMark } from './TideMark'
import { ContextMenu } from './ContextMenu'
import { useUi } from '../store/ui'
import { useT } from '../i18n'
import { useTabs } from '../store/tabs'
import { relFromAbsolute } from '../lib/paths'
import { startWindowDragFromBlank } from '../lib/windowDrag'

/** Up to three rows of four cards; narrow panes use two columns without growing the data limit. */
const RECENT_PROJECT_LIMIT = 12

/** Welcome page: the empty state with all tabs closed, also a normal tab opened from the home icon (closes via its ×). */
export function Welcome() {
  const t = useT()
  const folderKeys = useShortcut('folder.open')
  const fileKeys = useShortcut('file.open')
  const quickKeys = useShortcut('view.quickOpen')
  const windowKeys = useShortcut('app.newWindow')
  const commandKeys = useShortcut('view.commands')
  const favoriteFilesTip = useShortcutTip('view.favoriteFiles', 'favorites.moreTip')
  const roots = useWorkspace((s) => s.roots)
  const favoriteFiles = useWorkspace((s) => s.favoriteFiles)
  const activeRootId = useWorkspace((s) => s.activeRootId)
  const currentRoot = roots.find(root => root.id === activeRootId) ?? roots[0]
  const recent = useWorkspace((s) => s.recent)
  const [menu, setMenu] = useState<{ path: string; x: number; y: number } | null>(null)
  // Current project status lives in the heading; recents only contain other projects.
  const recentOnly = recent.filter((item) => !roots.some((root) => root.id === item.path))
    .slice(0, RECENT_PROJECT_LIMIT)
  const setOverlay = useUi((s) => s.setOverlay)
  const openQuickOpen = useUi((s) => s.openQuickOpen)
  const openFavorite = (path: string) => {
    const root = [...roots]
      .map(item => ({ item, rel: relFromAbsolute(item.id, path) }))
      .filter((entry): entry is { item: typeof roots[number]; rel: string } => Boolean(entry.rel))
      .sort((a, b) => b.item.id.length - a.item.id.length)[0]
    if (root) void useTabs.getState().openFile(root.item.id, root.rel)
    else void useTabs.getState().openExternalFile(path)
  }
  return (
    <div className="tide-welcome absolute inset-0 overflow-y-auto bg-bg" onMouseDown={startWindowDragFromBlank}>
      <div className="mx-auto flex min-h-full w-[620px] max-w-[88%] flex-col justify-center py-8">
        <div className="mb-8 flex items-center gap-4">
          <TideMark size={84} />
          <h1 className="text-[32px] font-semibold leading-none tracking-tight">Tide</h1>
        </div>

        {/* Quiet surfaces, no strokes: the resting page stays nearly bare and hover alone
            reveals the card (shadow-lift). Accent-border hovers read as decoration. */}
        <div className="welcome-shortcuts">
          <div className="welcome-shortcut-grid">
            <button
              onClick={() => void openFileDialog()}
              className="flex min-w-0 items-start gap-2 rounded-[var(--r-popup)] bg-panel px-3 py-2 text-left text-sm transition-[background-color,box-shadow] duration-fast hover:bg-hover hover:shadow-lift"
            >
              <Icon name="files" size={16} className="mt-0.5 shrink-0 text-accent" />
              <span className="flex min-w-0 flex-1 flex-col gap-0.5">
                <span className="min-w-0 break-words">{t('welcome.openFile')}</span>
                {fileKeys ? <span className="min-w-0 break-words text-xs leading-tight tabular-nums text-muted">{fileKeys}</span> : null}
              </span>
            </button>
            <button
              onClick={() => void openFolderDialog()}
              className="flex min-w-0 items-start gap-2 rounded-[var(--r-popup)] bg-panel px-3 py-2 text-left text-sm transition-[background-color,box-shadow] duration-fast hover:bg-hover hover:shadow-lift"
            >
              <Icon name="folder-open" size={16} className="mt-0.5 shrink-0 text-accent" />
              <span className="flex min-w-0 flex-1 flex-col gap-0.5">
                <span className="min-w-0 break-words">{t('welcome.openFolder')}</span>
                <span className="min-w-0 break-words text-xs leading-tight tabular-nums text-muted">{folderKeys}</span>
              </span>
            </button>
            <button
              onClick={() => openQuickOpen()}
              disabled={roots.length === 0}
              className="flex min-w-0 items-start gap-2 rounded-[var(--r-popup)] bg-panel px-3 py-2 text-left text-sm transition-[background-color,box-shadow] duration-fast hover:bg-hover disabled:opacity-40 disabled:hover:shadow-none"
            >
              <Icon name="search" size={16} className="mt-0.5 shrink-0 text-accent" />
              <span className="flex min-w-0 flex-1 flex-col gap-0.5">
                <span className="min-w-0 break-words">{t('welcome.quickOpen')}</span>
                <span className="min-w-0 break-words text-xs leading-tight tabular-nums text-muted">{quickKeys}</span>
              </span>
            </button>
            <button
              onClick={() => void newWindow()}
              className="flex min-w-0 items-start gap-2 rounded-[var(--r-popup)] bg-panel px-3 py-2 text-left text-sm transition-[background-color,box-shadow] duration-fast hover:bg-hover hover:shadow-lift"
            >
              <Icon name="window" size={16} className="mt-0.5 shrink-0 text-accent" />
              <span className="flex min-w-0 flex-1 flex-col gap-0.5">
                <span className="min-w-0 break-words">{t('welcome.newWindow')}</span>
                <span className="min-w-0 break-words text-xs leading-tight tabular-nums text-muted">{windowKeys}</span>
              </span>
            </button>
            <button
              onClick={() => setOverlay('commands')}
              className="flex min-w-0 items-start gap-2 rounded-[var(--r-popup)] bg-panel px-3 py-2 text-left text-sm transition-[background-color,box-shadow] duration-fast hover:bg-hover hover:shadow-lift"
            >
              <Icon name="command" size={16} className="mt-0.5 shrink-0 text-accent" />
              <span className="flex min-w-0 flex-1 flex-col gap-0.5">
                <span className="min-w-0 break-words">{t('welcome.commandPalette')}</span>
                <span className="min-w-0 break-words text-xs leading-tight tabular-nums text-muted">{commandKeys}</span>
              </span>
            </button>
          </div>
        </div>

        {currentRoot || recentOnly.length > 0 ? (
          <section aria-label={t('welcome.recent')} className="welcome-projects mt-5 border-t border-line/60 pt-4">
            <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
              <h2 className="shrink-0 text-2xs font-medium uppercase tracking-[0.05em] text-muted">{t('welcome.recent')}</h2>
              {currentRoot ? <div className="flex min-w-0 max-w-[70%] items-center justify-end gap-2">
                <span className="welcome-current-label shrink-0 text-2xs text-muted">{t('welcome.currentProject')}</span>
                <button type="button" aria-current="true" aria-label={`${t('welcome.currentProject')}: ${currentRoot.name}`}
                  onClick={() => useWorkspace.getState().setActiveRoot(currentRoot.id)} data-tip={currentRoot.id}
                  className="flex min-w-0 cursor-pointer items-center gap-1.5 rounded-[var(--r-control)] border border-accent/25 bg-accent/10 px-2 py-1 text-xs text-accent hover:bg-accent/15">
                  <Icon name="folder-open" size={12} className="shrink-0" />
                  <span className="min-w-0 truncate">{currentRoot.name}</span>
                  {currentRoot.isGitRepo ? <span className="shrink-0 text-2xs text-accent/70">git</span> : null}
                </button>
              </div> : null}
            </div>
            {recentOnly.length > 0 ? <div className="welcome-project-grid">
              {recentOnly.map((item) => (
                <div
                  key={item.path}
                  className="group flex h-8 min-w-0 items-center gap-1 rounded-[var(--r-popup)] bg-panel pr-1 transition-colors duration-fast hover:bg-hover"
                >
                  <button
                    type="button"
                    onClick={() => void openWorkspace(item.path)}
                    onContextMenu={(event) => {
                      event.preventDefault()
                      setMenu({ path: item.path, x: event.clientX, y: event.clientY })
                    }}
                    onKeyDown={(event) => {
                      if (event.key !== 'ContextMenu' && !(event.shiftKey && event.key === 'F10')) return
                      event.preventDefault()
                      const rect = event.currentTarget.getBoundingClientRect()
                      setMenu({ path: item.path, x: rect.left, y: rect.bottom + 4 })
                    }}
                    className="flex h-full min-w-0 flex-1 cursor-pointer items-center gap-1.5 rounded-[var(--r-popup)] pl-2 text-left text-xs text-muted"
                    data-tip={item.path}
                  >
                    <FileIcon name={item.name} isDir isOpen={false} size={13} className="shrink-0" />
                    <span className="min-w-0 truncate font-medium text-fg">{item.name}</span>
                    <span aria-hidden="true" dir="rtl" className="min-w-0 max-w-[45%] truncate text-2xs text-muted">
                      <bdi dir="ltr">{item.path.slice(0, -item.name.length)}</bdi>
                    </span>
                  </button>
                  <button
                    type="button"
                    aria-label={`${t('projects.removeRecentTip')} ${item.name}`}
                    data-tip={t('projects.removeRecentTip')}
                    onClick={() => void useWorkspace.getState().removeRecent(item.path)}
                    className="pointer-events-none flex h-6 w-6 shrink-0 items-center justify-center rounded-[var(--r-control)] text-muted opacity-0 group-hover:pointer-events-auto group-hover:opacity-100 hover:text-danger focus-visible:pointer-events-auto focus-visible:opacity-100"
                  >
                    <Icon name="close" size={12} />
                  </button>
                </div>
              ))}
            </div> : null}
          </section>
        ) : null}

        <section aria-label={t('favorites.title')} className="welcome-projects mt-4 border-t border-line/60 pt-4">
          <div className="mb-3 flex items-center gap-1.5">
            <h2 className="min-w-0 flex-1 truncate text-2xs font-medium uppercase tracking-[0.05em] text-muted">{t('favorites.title')}</h2>
            <button
              type="button"
              aria-label={t('favorites.addFile')}
              data-tip={t('favorites.addFile')}
              onClick={() => void addFavoriteFilesDialog()}
              className="flex h-6 w-6 shrink-0 items-center justify-center rounded-[var(--r-control)] text-muted transition-colors duration-fast hover:bg-hover hover:text-fg"
            >
              <Icon name="plus" size={13} />
            </button>
            <button
              type="button"
              aria-label={t('favorites.more')}
              data-tip={favoriteFilesTip}
              onClick={() => setOverlay('favorites')}
              className="flex h-6 w-6 shrink-0 items-center justify-center rounded-[var(--r-control)] text-muted transition-colors duration-fast hover:bg-hover hover:text-fg"
            >
              <Icon name="more" size={14} />
            </button>
          </div>
          {favoriteFiles.length > 0 ? (
            <div className="welcome-project-grid">
              {favoriteFiles.slice(0, 8).map(file => (
                <button
                  key={file.path}
                  type="button"
                  onClick={() => openFavorite(file.path)}
                  className="flex h-8 min-w-0 cursor-pointer items-center gap-1.5 rounded-[var(--r-popup)] bg-panel px-2 text-left text-xs text-muted transition-colors duration-fast hover:bg-hover hover:text-fg"
                  data-tip={file.path}
                >
                  <FileIcon name={file.name} size={13} className="shrink-0" />
                  <span className="min-w-0 truncate">{file.name}</span>
                </button>
              ))}
            </div>
          ) : (
            <p className="text-xs text-muted/70">{t('favorites.empty')}</p>
          )}
        </section>

        <WelcomeGuide firstVisit={!currentRoot && recent.length === 0} />
      </div>
      {menu ? <ContextMenu x={menu.x} y={menu.y} onClose={() => setMenu(null)} items={[
        { label: t('projects.openInNewWindowTip'), onClick: () => void newWindow(menu.path) },
        { label: t('projects.removeRecentTip'), onClick: () => useWorkspace.getState().removeRecent(menu.path) },
      ]} /> : null}
    </div>
  )
}
