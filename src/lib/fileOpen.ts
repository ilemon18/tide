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

export type DroppedEntry = { path: string; isDir: boolean }

export type DroppedRoute = {
  /** Files to attach to a chat draft. */
  attach: string[]
  /** One file to open as a tab. */
  open: string | null
  /** Folder to open as the project. */
  workspace: string | null
  /**
   * Folders refused because the drop landed on a chat composer. An attachment must be a file, and
   * opening the folder there would replace the whole workspace — the opposite of what a drop on the
   * input means, so it is declined and reported instead.
   */
  refused: string[]
}

/**
 * Split a drop by where it landed. Over a chat composer every plain file attaches to that chat's
 * draft and nothing opens; everywhere else a folder wins and the first file opens, as before.
 *
 * Attaching can be refused (the draft's attachment budget), so the caller attaches through
 * `attach` first: a file the chat could not take is reported and stays unopened rather than opening
 * behind the user's back during a drop aimed at the composer.
 */
export function routeDroppedPaths(
  entries: readonly DroppedEntry[],
  chatId?: string | null,
): DroppedRoute {
  const files = entries.filter((entry) => !entry.isDir).map((entry) => entry.path)
  const folders = entries.filter((entry) => entry.isDir).map((entry) => entry.path)
  if (chatId) return { attach: files, open: null, workspace: null, refused: folders }
  return { attach: [], open: files[0] ?? null, workspace: folders[0] ?? null, refused: [] }
}
