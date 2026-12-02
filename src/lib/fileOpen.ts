import { relFromAbsolute } from './paths'

export type FileOpenRoot = { id: string }
export type FileOpenDestination =
  | { kind: 'workspace'; root: string; rel: string }
  | { kind: 'external'; path: string }

/** Keep standalone file opens separate from workspace selection; prefer the deepest existing root. */
export function resolveFileOpenDestination(path: string, roots: readonly FileOpenRoot[]): FileOpenDestination {
  const match = roots
    .map((root) => ({ root: root.id, rel: relFromAbsolute(root.id, path) }))
    .filter((candidate): candidate is { root: string; rel: string } => Boolean(candidate.rel))
    .sort((a, b) => b.root.length - a.root.length)[0]

  return match
    ? { kind: 'workspace', root: match.root, rel: match.rel }
    : { kind: 'external', path }
}

/** A drop may contain several paths; a directory remains the workspace-open gesture, otherwise use one file. */
export function chooseDroppedPath(paths: readonly { path: string; isDir: boolean }[]) {
  return paths.find((item) => item.isDir) ?? paths.find((item) => !item.isDir) ?? null
}
