import { useEffect, useMemo, useRef, useState } from 'react'
import { addFavoriteFilesDialog, revealFavoriteFile } from '../lib/actions'
import { copyText } from '../lib/clipboard'
import { filterFavoriteFiles, relativeFavoritePath } from '../lib/favoriteFiles'
import { relFromAbsolute } from '../lib/paths'
import { revealInFileManagerKey } from '../lib/revealLabel'
import { useTabs } from '../store/tabs'
import { useUi } from '../store/ui'
import { useWorkspace } from '../store/workspace'
import { useT } from '../i18n'
import { ContextMenu, type MenuItem } from './ContextMenu'
import { FileIcon } from './FileIcon'
import { Icon } from './Icon'
import { dialogIconButton, dialogSurface } from './DialogControls'

function Keycap({ children }: { children: React.ReactNode }) {
  return (
    <kbd className="inline-flex h-5 min-w-5 items-center justify-center rounded-[var(--r-control)] bg-panel px-1 text-2xs leading-none text-muted">
      {children}
    </kbd>
  )
}

function ShortcutHint({ children, label }: { children: React.ReactNode; label: string }) {
  return (
    <span className="flex items-center gap-1.5 whitespace-nowrap">
      <span className="flex items-center gap-0.5">{children}</span>
      <span>{label}</span>
    </span>
  )
}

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
  const restoreFocusRef = useRef(true)
  const [previousFocus] = useState<HTMLElement | null>(() => {
    const active = document.activeElement
    return active instanceof HTMLElement && active !== document.body ? active : null
  })
  const results = useMemo(() => filterFavoriteFiles(favoriteFiles, query), [favoriteFiles, query])

  const close = (restoreFocus = true) => {
    restoreFocusRef.current = restoreFocus
    setOverlay(null)
  }
  const open = (path: string) => {
    close(false)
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
    { label: t(revealInFileManagerKey()), icon: 'folder-open', onClick: () => void revealFavoriteFile(menu.file.path) },
    { type: 'separator' },
    { label: t('favorites.remove'), icon: 'close', onClick: () => void removeFavoriteFile(menu.file.path) },
    { label: t('common.delete'), icon: 'trash', danger: true, onClick: () => void deleteFile(menu.file) },
  ] : []

  useEffect(() => setIndex(0), [query])
  useEffect(() => {
    setIndex(current => Math.min(current, Math.max(0, results.length - 1)))
    listRef.current?.querySelector('[data-active="true"]')?.scrollIntoView?.({ block: 'nearest' })
  }, [index, results.length])

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.isComposing || event.keyCode === 229 || event.key !== 'Escape') return
      const ui = useUi.getState()
      if (ui.confirmReq || ui.unsavedReq || ui.promptReq || document.querySelector('[data-context-menu]')) return
      event.preventDefault()
      event.stopImmediatePropagation()
      restoreFocusRef.current = true
      ui.setOverlay(null)
    }
    window.addEventListener('keydown', onKeyDown, true)
    return () => window.removeEventListener('keydown', onKeyDown, true)
  }, [])

  useEffect(() => () => {
    if (!restoreFocusRef.current || !previousFocus?.isConnected) return
    requestAnimationFrame(() => {
      if (!previousFocus.isConnected) return
      const active = document.activeElement
      if (active === null || active === document.body) previousFocus.focus()
    })
  }, [previousFocus])

  const onKeyDown = (event: React.KeyboardEvent) => {
    if (event.nativeEvent.isComposing || event.keyCode === 229) return
    if (event.key === 'ArrowDown') {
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
        aria-keyshortcuts="ArrowUp ArrowDown Enter Escape"
        className={`${dialogSurface} flex h-[min(440px,72vh)] w-[640px] max-w-full flex-col`}
        onMouseDown={event => event.stopPropagation()}
        onKeyDown={onKeyDown}
      >
        <div className="flex shrink-0 items-center gap-1.5 p-2">
          <div className="flex h-8 min-w-0 flex-1 items-center gap-1.5 rounded-[var(--r-control)] bg-panel px-2">
            <Icon name="search" size={13} className="shrink-0 text-muted" />
            <input
              autoFocus
              value={query}
              onChange={event => setQuery(event.target.value)}
              placeholder={t('favorites.search')}
              className="h-full min-w-0 flex-1 bg-transparent text-sm text-fg outline-none placeholder:text-muted/60"
            />
            {query ? (
              <button
                type="button"
                onClick={() => setQuery('')}
                aria-label={t('favorites.clearSearch')}
                className="flex h-5 w-5 items-center justify-center rounded-[var(--r-row)] text-muted hover:bg-hover hover:text-fg"
              >
                <Icon name="close" size={11} />
              </button>
            ) : null}
          </div>
          <button
            type="button"
            aria-label={t('favorites.addFile')}
            data-tip={t('favorites.addFile')}
            onClick={() => void addFavoriteFilesDialog()}
            className={dialogIconButton}
          >
            <Icon name="plus" size={14} />
          </button>
        </div>

        <div ref={listRef} aria-keyshortcuts="ArrowUp ArrowDown Enter" className="min-h-0 flex-1 overflow-y-auto px-1 pb-1">
          {results.length === 0 ? (
            <div className="flex h-full items-center justify-center px-4 text-center text-sm text-muted">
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
              className={`flex min-h-10 w-full items-center gap-2 rounded-[var(--r-row)] px-2.5 py-1 text-left transition-colors duration-fast ${row === index ? 'bg-hover text-fg' : 'text-fg/90 hover:bg-hover'}`}
            >
              <FileIcon name={file.name} size={15} className="shrink-0" />
              <span className="flex min-w-0 flex-1 flex-col justify-center gap-0.5">
                <span className="truncate text-sm leading-4">{file.name}</span>
                <span className="truncate text-2xs leading-3 text-muted" title={file.path}>{file.path}</span>
              </span>
            </button>
          ))}
        </div>

        <div aria-hidden="true" className="flex shrink-0 flex-wrap items-center justify-end gap-x-4 gap-y-1 px-3 pb-2.5 pt-1 text-2xs text-muted">
          <ShortcutHint label={t('favorites.shortcutNavigate')}>
            <Keycap><Icon name="arrow-up" size={11} /></Keycap>
            <Keycap><Icon name="arrow-down" size={11} /></Keycap>
          </ShortcutHint>
          <ShortcutHint label={t('favorites.shortcutSelect')}>
            <Keycap><Icon name="enter" size={12} /></Keycap>
          </ShortcutHint>
          <ShortcutHint label={t('favorites.shortcutClose')}>
            <Keycap>Esc</Keycap>
          </ShortcutHint>
        </div>
      </div>
      {menu ? <ContextMenu x={menu.x} y={menu.y} items={contextItems} onClose={() => setMenu(null)} /> : null}
    </div>
  )
}
