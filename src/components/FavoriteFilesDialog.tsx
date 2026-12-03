import { useEffect, useMemo, useRef, useState } from 'react'
import { addFavoriteFilesDialog, revealFavoriteFile } from '../lib/actions'
import { copyText } from '../lib/clipboard'
import { filterFavoriteFiles, relativeFavoritePath } from '../lib/favoriteFiles'
import { relFromAbsolute } from '../lib/paths'
import { useTabs } from '../store/tabs'
import { useUi } from '../store/ui'
import { useWorkspace } from '../store/workspace'
import { useT } from '../i18n'
import { ContextMenu, type MenuItem } from './ContextMenu'
import { FileIcon } from './FileIcon'
import { Icon } from './Icon'

export function FavoriteFilesDialog() {
  const t = useT()
  const favoriteFiles = useWorkspace(state => state.favoriteFiles)
  const roots = useWorkspace(state => state.roots)
  const recent = useWorkspace(state => state.recent)
  const removeFavoriteFile = useWorkspace(state => state.removeFavoriteFile)
  const deleteFavoriteFile = useWorkspace(state => state.deleteFavoriteFile)
  const setOverlay = useUi(state => state.setOverlay)
  const confirm = useUi(state => state.confirm)
  const [query, setQuery] = useState('')
  const [index, setIndex] = useState(0)
  const [menu, setMenu] = useState<{ x: number; y: number; file: typeof favoriteFiles[number] } | null>(null)
  const listRef = useRef<HTMLDivElement>(null)
  const results = useMemo(() => filterFavoriteFiles(favoriteFiles, query), [favoriteFiles, query])

  const close = () => setOverlay(null)
  const open = (path: string) => {
    close()
    const workspace = useWorkspace.getState()
    const root = [...workspace.roots]
      .map(item => ({ item, rel: relFromAbsolute(item.id, path) }))
      .filter((entry): entry is { item: typeof workspace.roots[number]; rel: string } => Boolean(entry.rel))
      .sort((a, b) => b.item.id.length - a.item.id.length)[0]
    if (root) void useTabs.getState().openFile(root.item.id, root.rel)
    else void useTabs.getState().openExternalFile(path)
  }

  const deleteFile = async (file: typeof favoriteFiles[number]) => {
    const dirty = useTabs.getState().tabs.some(tab => tab.kind === 'file' && tab.dirty && (
      tab.external ? tab.root === file.path : relFromAbsolute(tab.root, file.path) === tab.rel
    ))
    const message = [
      t('favorites.deleteConfirm', { name: file.name }),
      dirty ? t('favorites.deleteDirtyHint') : '',
    ].filter(Boolean).join('\n')
    if (!await confirm({ title: t('favorites.deleteTitle'), message, confirmText: t('common.delete'), danger: true })) return
    await deleteFavoriteFile(file.path)
  }

  const contextItems: MenuItem[] = menu ? [
    { label: t('favorites.open'), icon: 'external', onClick: () => open(menu.file.path) },
    { type: 'separator' },
    {
      label: t('explorer.copyRelativePath'), icon: 'copy',
      onClick: () => void copyText(relativeFavoritePath(menu.file.path, roots, recent), t('explorer.copyRelativePath')),
    },
    { label: t('explorer.copyAbsolutePath'), icon: 'copy', onClick: () => void copyText(menu.file.path, t('explorer.copyAbsolutePath')) },
    { label: t('explorer.copyName'), icon: 'copy', onClick: () => void copyText(menu.file.name, t('explorer.copyName')) },
    { label: t('explorer.revealInFolder'), icon: 'folder-open', onClick: () => void revealFavoriteFile(menu.file.path) },
    { type: 'separator' },
    { label: t('favorites.remove'), icon: 'close', onClick: () => void removeFavoriteFile(menu.file.path) },
    { label: t('common.delete'), icon: 'trash', danger: true, onClick: () => void deleteFile(menu.file) },
  ] : []

  useEffect(() => setIndex(0), [query])
  useEffect(() => {
    setIndex(current => Math.min(current, Math.max(0, results.length - 1)))
    listRef.current?.querySelector('[data-active="true"]')?.scrollIntoView?.({ block: 'nearest' })
  }, [index, results.length])

  const onKeyDown = (event: React.KeyboardEvent) => {
    if (event.nativeEvent.isComposing || event.keyCode === 229) return
    if (event.key === 'Escape') {
      event.preventDefault()
      event.stopPropagation()
      close()
    } else if (event.key === 'ArrowDown') {
      event.preventDefault()
      setIndex(current => results.length === 0 ? 0 : (current + 1) % results.length)
    } else if (event.key === 'ArrowUp') {
      event.preventDefault()
      setIndex(current => results.length === 0 ? 0 : (current - 1 + results.length) % results.length)
    } else if (event.key === 'Enter') {
      if (event.target instanceof HTMLElement && event.target.closest('button')) return
      event.preventDefault()
      const file = results[index]
      if (file) open(file.path)
    }
  }

  return (
    <div
      className="fixed inset-0 z-[var(--z-dialog)] flex items-start justify-center bg-black/25 p-5 pt-[9vh]"
      data-shortcut-dialog
      onMouseDown={event => { if (event.target === event.currentTarget) close() }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label={t('favorites.title')}
        className="flex max-h-[80vh] w-[640px] max-w-full flex-col overflow-hidden rounded-dialog border border-line-soft bg-panel shadow-dialog"
        onMouseDown={event => event.stopPropagation()}
        onKeyDown={onKeyDown}
      >
        <div className="flex items-center gap-2 border-b border-line px-3 py-2.5">
          <Icon name="bookmark" size={15} className="text-accent" />
          <h2 className="min-w-0 flex-1 truncate text-sm font-medium text-fg">{t('favorites.title')}</h2>
          <button
            onClick={() => void addFavoriteFilesDialog()}
            aria-label={t('favorites.addFile')}
            data-tip={t('favorites.addFile')}
            className="flex h-7 w-7 items-center justify-center rounded-[var(--r-control)] text-muted transition-colors duration-fast hover:bg-hover hover:text-fg"
          >
            <Icon name="plus" size={14} />
          </button>
          <button
            onClick={close}
            aria-label={t('common.close')}
            className="flex h-7 w-7 items-center justify-center rounded-[var(--r-control)] text-muted transition-colors duration-fast hover:bg-hover hover:text-fg"
          >
            <Icon name="close" size={14} />
          </button>
        </div>

        <div className="flex h-10 shrink-0 items-center gap-2 border-b border-line px-3">
          <Icon name="search" size={14} className="shrink-0 text-muted" />
          <input
            autoFocus
            value={query}
            onChange={event => setQuery(event.target.value)}
            placeholder={t('favorites.search')}
            className="h-full min-w-0 flex-1 bg-transparent text-sm text-fg outline-none placeholder:text-muted/60"
          />
          {query ? (
            <button
              onClick={() => setQuery('')}
              aria-label={t('favorites.clearSearch')}
              className="flex h-6 w-6 items-center justify-center rounded-[var(--r-row)] text-muted hover:bg-hover hover:text-fg"
            >
              <Icon name="close" size={12} />
            </button>
          ) : null}
        </div>

        <div ref={listRef} className="min-h-[120px] max-h-[56vh] overflow-y-auto py-1">
          {results.length === 0 ? (
            <div className="px-4 py-8 text-center text-sm text-muted">
              {favoriteFiles.length === 0 ? t('favorites.empty') : t('favorites.noMatch')}
            </div>
          ) : results.map((file, row) => (
            <button
              key={file.path}
              type="button"
              data-active={row === index}
              data-tip={file.path}
              onMouseEnter={() => setIndex(row)}
              onClick={() => open(file.path)}
              onContextMenu={event => {
                event.preventDefault()
                setMenu({ file, x: event.clientX, y: event.clientY })
              }}
              onKeyDown={event => {
                if (event.key !== 'ContextMenu' && !(event.shiftKey && event.key === 'F10')) return
                event.preventDefault()
                const rect = event.currentTarget.getBoundingClientRect()
                setMenu({ file, x: rect.left, y: rect.bottom + 4 })
              }}
              className={`flex min-h-10 w-full items-center gap-2 px-3 text-left transition-colors duration-fast ${row === index ? 'bg-active text-fg' : 'text-fg/90 hover:bg-hover'}`}
            >
              <FileIcon name={file.name} size={15} className="shrink-0" />
              <span className="flex min-w-0 flex-1 flex-col justify-center gap-0.5">
                <span className="truncate text-sm leading-4">{file.name}</span>
                <span className="truncate text-2xs leading-3 text-muted" title={file.path}>{file.path}</span>
              </span>
            </button>
          ))}
        </div>
      </div>
      {menu ? <ContextMenu x={menu.x} y={menu.y} items={contextItems} onClose={() => setMenu(null)} /> : null}
    </div>
  )
}
