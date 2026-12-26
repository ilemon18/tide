import { distinguishingParents } from '../lib/paths'
import { resolveFileOpenDestination } from '../lib/fileOpen'
import { useState } from 'react'
import { useShortcut, useShortcutTip } from '../lib/useShortcut'
import { useWorkspace } from '../store/workspace'
import { addFavoriteFilesDialog, newWindow, openFileDialog, openFolderDialog, openWorkspace } from '../lib/actions'
import { Icon } from './Icon'
import { FileIcon } from './FileIcon'
import { TideMark } from './TideMark'
import { ContextMenu } from './ContextMenu'
import { useUi } from '../store/ui'
import { useT } from '../i18n'
import { useTabs } from '../store/tabs'
import { startWindowDragFromBlank } from '../lib/windowDrag'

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
  const favorites = favoriteFiles.slice(0, 8)
  const favoriteParents = distinguishingParents(favorites.map(file => file.path))
  const recentParents = distinguishingParents(recentOnly.map(item => item.path))
  const setOverlay = useUi((s) => s.setOverlay)
  const openQuickOpen = useUi((s) => s.openQuickOpen)
  const openFavorite = (path: string) => {
    const target = resolveFileOpenDestination(path, roots)
    if (target.kind === 'workspace') void useTabs.getState().openFile(target.root, target.rel)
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
              className="flex min-w-0 items-start gap-2 rounded-[var(--r-popup)] welcome-card bg-panel px-3 py-2 text-left text-sm transition-[background-color,box-shadow] duration-fast hover:bg-hover hover:shadow-lift"
            >
              <Icon name="files" size={16} className="mt-0.5 shrink-0 text-accent" />
              <span className="flex min-w-0 flex-1 flex-col gap-0.5 self-stretch justify-between">
                <span className="min-w-0 break-words">{t('welcome.openFile')}</span>
                {fileKeys ? <span className="min-w-0 break-words text-xs leading-tight tabular-nums text-muted">{fileKeys}</span> : null}
              </span>
            </button>
            <button
              data-primary={!currentRoot}
              onClick={() => void openFolderDialog()}
              className="flex min-w-0 items-start gap-2 rounded-[var(--r-popup)] welcome-card bg-panel px-3 py-2 text-left text-sm transition-[background-color,box-shadow] duration-fast hover:bg-hover hover:shadow-lift"
            >
              <Icon name="folder-open" size={16} className="mt-0.5 shrink-0 text-accent" />
              <span className="flex min-w-0 flex-1 flex-col gap-0.5 self-stretch justify-between">
                <span className="min-w-0 break-words">{t('welcome.openFolder')}</span>
                {folderKeys ? <span className="min-w-0 break-words text-xs leading-tight tabular-nums text-muted">{folderKeys}</span> : null}
              </span>
            </button>
            <button
              data-primary={!!currentRoot}
              onClick={() => openQuickOpen()}
              disabled={roots.length === 0}
              className="flex min-w-0 items-start gap-2 rounded-[var(--r-popup)] welcome-card bg-panel px-3 py-2 text-left text-sm transition-[background-color,box-shadow] duration-fast hover:bg-hover disabled:opacity-40 disabled:hover:shadow-none"
            >
              <Icon name="search" size={16} className="mt-0.5 shrink-0 text-accent" />
              <span className="flex min-w-0 flex-1 flex-col gap-0.5 self-stretch justify-between">
                <span className="min-w-0 break-words">{t('welcome.quickOpen')}</span>
                {quickKeys ? <span className="min-w-0 break-words text-xs leading-tight tabular-nums text-muted">{quickKeys}</span> : null}
              </span>
            </button>
            <button
              onClick={() => void newWindow()}
              className="flex min-w-0 items-start gap-2 rounded-[var(--r-popup)] welcome-card bg-panel px-3 py-2 text-left text-sm transition-[background-color,box-shadow] duration-fast hover:bg-hover hover:shadow-lift"
            >
              <Icon name="window" size={16} className="mt-0.5 shrink-0 text-accent" />
              <span className="flex min-w-0 flex-1 flex-col gap-0.5 self-stretch justify-between">
                <span className="min-w-0 break-words">{t('welcome.newWindow')}</span>
                {windowKeys ? <span className="min-w-0 break-words text-xs leading-tight tabular-nums text-muted">{windowKeys}</span> : null}
              </span>
            </button>
            <button
              onClick={() => setOverlay('commands')}
              className="flex min-w-0 items-start gap-2 rounded-[var(--r-popup)] welcome-card bg-panel px-3 py-2 text-left text-sm transition-[background-color,box-shadow] duration-fast hover:bg-hover hover:shadow-lift"
            >
              <Icon name="command" size={16} className="mt-0.5 shrink-0 text-accent" />
              <span className="flex min-w-0 flex-1 flex-col gap-0.5 self-stretch justify-between">
                <span className="min-w-0 break-words">{t('welcome.commandPalette')}</span>
                {commandKeys ? <span className="min-w-0 break-words text-xs leading-tight tabular-nums text-muted">{commandKeys}</span> : null}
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
            {recentOnly.length > 0 ? <div className="grid grid-cols-[repeat(auto-fill,minmax(min(100%,180px),1fr))] gap-1.5">
              {recentOnly.map((item) => (
                <div
                  key={item.path}
                  className="group relative flex h-8 min-w-0 items-center rounded-[var(--r-popup)] welcome-card bg-panel transition-colors duration-fast hover:bg-hover"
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
                    className="flex h-full min-w-0 flex-1 cursor-pointer items-center gap-1.5 rounded-[var(--r-popup)] px-2 text-left text-xs text-muted"
                    aria-label={recentParents.has(item.path) ? item.path : undefined}
                    data-tip={item.path}
                  >
                    <FileIcon name={item.name} isDir isOpen={false} size={13} className="shrink-0" />
                    <span className="flex min-w-0 flex-1 items-center gap-2">
                      <span className="max-w-[calc(100%-1.5rem)] shrink-0 truncate font-medium text-fg">{item.name}</span>
                      <span aria-hidden="true" dir="rtl" className="min-w-0 flex-1 truncate text-right text-2xs group-hover:mr-6 group-focus-within:mr-6">
                        <bdi dir="ltr">{recentParents.get(item.path) ?? item.path.slice(0, -item.name.length)}</bdi>
                      </span>
                    </span>
                  </button>
                  <button
                    type="button"
                    aria-label={`${t('projects.removeRecentTip')} ${item.name}`}
                    data-tip={t('projects.removeRecentTip')}
                    onClick={() => void useWorkspace.getState().removeRecent(item.path)}
                    className="pointer-events-none absolute right-1 flex h-6 w-6 items-center justify-center rounded-[var(--r-control)] text-muted opacity-0 group-hover:pointer-events-auto group-hover:opacity-100 hover:text-danger focus-visible:pointer-events-auto focus-visible:opacity-100"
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
              data-tip-keys data-tip={favoriteFilesTip}
              onClick={() => setOverlay('favorites')}
              className="flex h-6 w-6 shrink-0 items-center justify-center rounded-[var(--r-control)] text-muted transition-colors duration-fast hover:bg-hover hover:text-fg"
            >
              <Icon name="more" size={14} />
            </button>
          </div>
          {favoriteFiles.length > 0 ? (
            <div className="welcome-project-grid">
              {favorites.map(file => (
                <button
                  key={file.path}
                  type="button"
                  onClick={() => openFavorite(file.path)}
                  className="flex h-8 min-w-0 cursor-pointer items-center gap-1.5 rounded-[var(--r-popup)] welcome-card bg-panel px-2 text-left text-xs text-muted transition-colors duration-fast hover:bg-hover hover:text-fg"
                  data-tip={file.path}
                >
                  <FileIcon name={file.name} size={13} className="shrink-0" />
                  <span className="min-w-0 truncate">{file.name}</span>
                  {favoriteParents.has(file.path) && (
                    <bdi className="max-w-[50%] truncate text-2xs">{favoriteParents.get(file.path)}</bdi>
                  )}
                </button>
              ))}
            </div>
          ) : (
            <p className="text-xs text-subtle">{t('favorites.empty')}</p>
          )}
        </section>
      </div>
      {menu ? <ContextMenu x={menu.x} y={menu.y} onClose={() => setMenu(null)} items={[
        { label: t('projects.openInNewWindowTip'), onClick: () => void newWindow(menu.path) },
        { label: t('projects.removeRecentTip'), onClick: () => useWorkspace.getState().removeRecent(menu.path) },
      ]} /> : null}
    </div>
  )
}
