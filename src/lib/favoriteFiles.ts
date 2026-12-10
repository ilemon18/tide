import type { FavoriteFile, RecentWorkspace } from './ipc'
import { basename, relFromAbsolute } from './paths'

type Root = { id: string }

/** Compare canonical favorite paths across platforms where separator spelling can differ. */
export function sameFavoritePath(left: string, right: string): boolean {
  const normalize = (path: string) => path.replace(/\\/g, '/').replace(/\/+$/, '')
  return normalize(left) === normalize(right)
}

/** Prefer the deepest known workspace so nested projects get a useful relative path. */
export function relativeFavoritePath(
  filePath: string,
  roots: Root[],
  recent: RecentWorkspace[],
): string {
  const candidates = [...roots.map(root => root.id), ...recent.map(item => item.path)]
    .map(root => ({ root, relative: relFromAbsolute(root, filePath) }))
    .filter((entry): entry is { root: string; relative: string } => Boolean(entry.relative))
    .sort((a, b) => b.root.length - a.root.length)
  return candidates[0]?.relative ?? basename(filePath.replace(/\\/g, '/'))
}

export function filterFavoriteFiles(files: FavoriteFile[], query: string): FavoriteFile[] {
  const needle = query.trim().toLocaleLowerCase()
  if (!needle) return files
  return files.filter(file => file.name.toLocaleLowerCase().includes(needle) || file.path.toLocaleLowerCase().includes(needle))
}
