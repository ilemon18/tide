import { useEffect, useLayoutEffect, useMemo, useRef, useState, type MouseEvent as ReactMouseEvent } from 'react'
import { api, type GitFile } from '../lib/ipc'
import { prepareGitFileRows } from '../lib/gitGraphFiles'
import { currentLocale, useT } from '../i18n'
import { useTabs } from '../store/tabs'
import { copyText } from '../lib/clipboard'
import { revealEntry } from '../lib/actions'
import { revealInFileManagerKey } from '../lib/revealLabel'
import { Icon } from './Icon'
import { FileIcon } from './FileIcon'
import { ContextMenu, type MenuItem } from './ContextMenu'

type FileMenu = { id: number; x: number; y: number; path: string; exists: boolean | null }

function absolutePath(root: string, rel: string) {
  const separator = root.includes('\\') && !root.includes('/') ? '\\' : '/'
  return `${root.replace(/[\\/]+$/, '')}${separator}${rel.replace(/[\\/]+/g, separator)}`
}

export function GitGraphFiles({ root, revision, files, tree, selected, onSelect }: { root: string; revision?: string; files: GitFile[]; tree: boolean; selected: string; onSelect: (path: string) => void }) {
  const [collapsed, setCollapsed] = useState<Set<string>>(new Set()), [viewport, setViewport] = useState({ top: 0, height: 240 })
  const [menu, setMenu] = useState<FileMenu | null>(null)
  const container = useRef<HTMLDivElement>(null), locale = currentLocale(), t = useT(), menuRequest = useRef(0)
  const visibleRows = useMemo(() => prepareGitFileRows(files, tree, locale), [files, tree, locale])
  const rows = useMemo(() => visibleRows(collapsed), [visibleRows, collapsed])
  // Appending another page of the same revision should not reopen folders or jump to the top.
  useLayoutEffect(() => {
    setCollapsed(current => current.size ? new Set() : current)
    if (container.current) container.current.scrollTop = 0
    setViewport(current => current.top ? { ...current, top: 0 } : current)
  }, [root, revision ?? files, tree])
  useEffect(() => { const node = container.current; if (!node) return; const observer = new ResizeObserver(() => setViewport(current => ({ ...current, height: node.clientHeight }))); observer.observe(node); return () => observer.disconnect() }, [])
  useEffect(() => { setMenu(null); menuRequest.current++; return () => { menuRequest.current++ } }, [root, files])
  const toggle = (path: string, closed?: boolean) => setCollapsed(current => { const next = new Set(current); if (closed ?? !next.has(path)) next.add(path); else next.delete(path); return next })
  const exists = async (path: string) => {
    try { await api.statFile(root, path); return true } catch { return false }
  }
  const openFile = async (path: string) => {
    if (await exists(path)) await useTabs.getState().openFile(root, path)
  }
  const showInFolder = async (path: string) => {
    if (await exists(path)) await revealEntry(root, path)
  }
  const openMenu = (event: ReactMouseEvent, path: string) => {
    event.preventDefault()
    event.stopPropagation()
    const id = ++menuRequest.current
    setMenu({ id, x: event.clientX, y: event.clientY, path, exists: null })
    void exists(path).then(found => setMenu(current => current?.id === id ? { ...current, exists: found } : current))
  }
  const items: MenuItem[] = menu ? [
    { label: t('diff.openFile'), disabled: menu.exists !== true, onClick: () => void openFile(menu.path) },
    { label: t(revealInFileManagerKey()), disabled: menu.exists !== true, onClick: () => void showInFolder(menu.path) },
    { type: 'separator' },
    { label: t('explorer.copyRelativePath'), onClick: () => void copyText(menu.path, t('explorer.copyRelativePath')) },
    { label: t('explorer.copyAbsolutePath'), onClick: () => void copyText(absolutePath(root, menu.path), t('explorer.copyAbsolutePath')) },
  ] : []
  const start = Math.max(0, Math.floor(viewport.top / 24) - 6), end = Math.min(rows.length, Math.ceil((viewport.top + viewport.height) / 24) + 6)
  return <div ref={container} className="min-h-0 flex-1 overflow-auto" role={tree ? 'tree' : 'list'} onScroll={event => { const top = event.currentTarget.scrollTop; setViewport(current => ({ ...current, top })) }}>
    <div className="relative" style={{ height: rows.length * 24 }}><div className="absolute inset-x-0" style={{ top: start * 24 }}>
      {rows.slice(start, end).map(row => <button key={row.path} role={tree ? 'treeitem' : 'listitem'} aria-level={tree ? row.depth + 1 : undefined} aria-expanded={!row.file ? !collapsed.has(row.path) : undefined} aria-selected={Boolean(row.file && selected === row.path)} className={`flex h-6 w-full items-center gap-2 pr-3 text-left text-xs ${row.file && selected === row.path ? 'bg-row-selected' : 'hover:bg-hover'}`} style={{ paddingLeft: 12 + row.depth * 14 }} title={row.path} onClick={() => row.file ? onSelect(row.path) : toggle(row.path)} onDoubleClick={() => { if (row.file) void openFile(row.path) }} onContextMenu={event => { if (row.file) openMenu(event, row.path) }} onKeyDown={event => { if (!row.file && ['ArrowLeft', 'ArrowRight'].includes(event.key)) { event.preventDefault(); toggle(row.path, event.key === 'ArrowLeft') } }}>
        {row.file ? <FileIcon name={row.path} size={13} /> : <><Icon name={collapsed.has(row.path) ? 'chevron-right' : 'chevron-down'} size={10} /><Icon name="folder-open" size={13} /></>}
        <span className="min-w-0 flex-1 truncate">{row.name}</span>{row.file ? <span className={row.file.status === 'A' ? 'text-git-added' : row.file.status === 'D' ? 'text-git-deleted' : row.file.status === 'R' ? 'text-git-renamed' : 'text-git-modified'}>{row.file.status}</span> : null}
      </button>)}
    </div></div>
    {menu ? <ContextMenu x={menu.x} y={menu.y} items={items} onClose={() => setMenu(null)} /> : null}
  </div>
}
