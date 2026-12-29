import { distinguishingParents } from '../lib/paths'
import { resolveFileOpenDestination } from '../lib/fileOpen'
import { useState } from 'react'
import { useShortcut, useShortcutTip } from '../lib/useShortcut'
import { useWorkspace } from '../store/workspace'
import { addFavoriteFilesDialog, newWindow, openFileDialog, openFolderDialog, openWorkspace } from '../lib/actions'
import { Icon } from './Icon'
import { FileIcon } from './FileIcon'
import { ContextMenu } from './ContextMenu'
import { useUi } from '../store/ui'
import { useT } from '../i18n'
import { useTabs } from '../store/tabs'
import { startWindowDragFromBlank } from '../lib/windowDrag'

const START_LIST_LIMIT = 8

const rowClass = 'flex h-8 min-w-0 items-center rounded-[var(--r-popup)] welcome-card bg-panel transition-colors duration-fast hover:bg-hover'
const openClass = 'flex h-full min-w-0 flex-1 cursor-pointer items-center gap-1.5 rounded-[var(--r-popup)] px-2 text-left text-xs text-muted'

function RemoveButton({ label, name, onRemove }: { label: string; name: string; onRemove: () => void }) {
  return (
    <button
      type="button"
      aria-label={`${label} ${name}`}
      data-tip={label}
      onClick={onRemove}
      className="welcome-remove mr-1 flex h-6 w-6 shrink-0 items-center justify-center rounded-[var(--r-control)] text-muted hover:bg-danger/10 hover:text-danger"
    >
      <Icon name="close" size={12} />
    </button>
  )
}

/** Start page: the empty state with all tabs closed, also a normal tab opened from the home icon (closes via its ×). */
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
    .slice(0, START_LIST_LIMIT)
  const duplicateNames = new Set(recentOnly.filter((item, i) =>
    recentOnly.findIndex(other => other.name === item.name) !== i).map(item => item.name))
  const favorites = favoriteFiles.slice(0, START_LIST_LIMIT)
  const favoriteParents = distinguishingParents(favorites.map(file => file.path))
  const setOverlay = useUi((s) => s.setOverlay)
  const openQuickOpen = useUi((s) => s.openQuickOpen)
  const actions = [
    { label: 'welcome.openFile', icon: 'files', keys: fileKeys, run: () => void openFileDialog() },
    { label: 'welcome.openFolder', icon: 'folder-open', keys: folderKeys, run: () => void openFolderDialog() },
    { label: 'welcome.quickOpen', icon: 'search', keys: quickKeys, run: () => openQuickOpen() },
    { label: 'welcome.newWindow', icon: 'window', keys: windowKeys, run: () => void newWindow() },
    { label: 'welcome.commandPalette', icon: 'command', keys: commandKeys, run: () => setOverlay('commands') },
  ] as const
  const openFavorite = (path: string) => {
    const target = resolveFileOpenDestination(path, roots)
    if (target.kind === 'workspace') void useTabs.getState().openFile(target.root, target.rel)
    else void useTabs.getState().openExternalFile(path)
  }
  return (
    <div className="tide-welcome absolute inset-0 overflow-y-auto bg-bg" onMouseDown={startWindowDragFromBlank}>
      <div className="mx-auto flex min-h-full w-[664px] max-w-[92%] flex-wrap content-center items-start gap-x-6 gap-y-5 py-8">
        <section aria-label={t('app.welcome')} className="flex w-full min-w-0 flex-col text-muted">
          <h2 className="mb-3 text-2xs font-medium uppercase tracking-[0.05em]">{t('app.welcome')}</h2>
          {actions.map(({ label, icon, keys, run }) => (
            <button
              key={label}
              type="button"
              onClick={run}
              disabled={label === 'welcome.quickOpen' && roots.length === 0}
              className="flex min-h-9 items-center gap-3 rounded-row px-2.5 py-1.5 text-left text-sm transition-colors duration-fast enabled:hover:bg-hover enabled:hover:text-fg disabled:opacity-40"
            >
              <Icon name={icon} size={18} className="shrink-0" />
              <span className="min-w-0 flex-1 break-words">{t(label)}</span>
              {keys && (
                <kbd className="max-w-[50%] break-words rounded-inline bg-hover-strong px-1.5 py-0.5 text-right font-sans text-xs leading-4 tabular-nums">
                  {keys}
                </kbd>
              )}
            </button>
          ))}
        </section>

        {currentRoot || recentOnly.length > 0 ? (
          <section aria-label={t('welcome.recent')} className="welcome-projects min-w-0 grow basis-[236px] border-t border-line/60 pt-4">
            <div className="mb-3 flex min-h-7 flex-wrap items-center justify-between gap-2">
              <h2 className="shrink-0 text-2xs font-medium uppercase tracking-[0.05em] text-muted">{t('welcome.recent')}</h2>
              {currentRoot ? <div className="flex min-w-0 max-w-[70%] items-center justify-end gap-2">
                <span className="welcome-current-label shrink-0 text-2xs text-muted">{t('welcome.currentProject')}</span>
                <button type="button" aria-current="true" aria-label={`${t('welcome.currentProject')}: ${currentRoot.name}`}
                  onClick={() => useWorkspace.getState().setActiveRoot(currentRoot.id)} aria-description={currentRoot.id}
                  className="flex min-w-0 cursor-pointer items-center gap-1.5 rounded-[var(--r-control)] border border-accent/25 bg-accent/10 px-2 py-1 text-xs text-accent hover:bg-accent/15">
                  <Icon name="folder-open" size={12} className="shrink-0" />
                  <span className="min-w-0 truncate">{currentRoot.name}</span>
                  {currentRoot.isGitRepo ? <span className="shrink-0 text-2xs text-accent/70">git</span> : null}
                </button>
              </div> : null}
            </div>
            {recentOnly.length > 0 ? <div className="flex flex-col gap-1">
              {recentOnly.map((item) => (
                <div
                  key={item.path}
                  className={rowClass}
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
                    className={openClass}
                    aria-label={duplicateNames.has(item.name) ? item.path : item.name}
                    aria-description={duplicateNames.has(item.name) ? undefined : item.path}
                  >
                    <FileIcon name={item.name} isDir isOpen={false} size={13} className="shrink-0" />
                    <span className="flex min-w-0 flex-1 items-center gap-2">
                      <span className="max-w-[65%] shrink-0 truncate font-medium text-fg">{item.name}</span>
                      <span aria-hidden="true" dir="rtl" className="min-w-0 flex-1 truncate text-right text-2xs">
                        <bdi dir="ltr">{item.path.slice(0, Math.max(item.path.lastIndexOf('/'), item.path.lastIndexOf('\\')) + 1)}</bdi>
                      </span>
                    </span>
                  </button>
                  <RemoveButton
                    label={t('projects.removeRecentTip')}
                    name={item.name}
                    onRemove={() => void useWorkspace.getState().removeRecent(item.path)}
                  />
                </div>
              ))}
            </div> : null}
          </section>
        ) : null}

        <section aria-label={t('favorites.title')} className="welcome-projects min-w-0 grow basis-[236px] border-t border-line/60 pt-4">
          <div className="mb-3 flex min-h-7 items-center gap-1.5">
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
            <div className="flex flex-col gap-1">
              {favorites.map(file => (
                <div key={file.path} className={rowClass}>
                  <button
                    type="button"
                    onClick={() => openFavorite(file.path)}
                    className={openClass}
                    data-tip={file.path}
                  >
                    <FileIcon name={file.name} size={13} className="shrink-0" />
                    <span className="min-w-0 truncate font-medium text-fg">{file.name}</span>
                    {favoriteParents.has(file.path) && (
                      <bdi className="ml-auto max-w-[50%] truncate text-right text-2xs">{favoriteParents.get(file.path)}</bdi>
                    )}
                  </button>
                  <RemoveButton
                    label={t('favorites.remove')}
                    name={favoriteParents.has(file.path) ? file.path : file.name}
                    onRemove={() => void useWorkspace.getState().removeFavoriteFile(file.path)}
                  />
                </div>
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
