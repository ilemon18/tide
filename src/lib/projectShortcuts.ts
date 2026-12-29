/** Only explicit bookmarks are persistent. No search terms, PTY data or automatic command history. */
export type SearchScope = { include: string; exclude: string }
type Lists = { commands: string; scopes: SearchScope }
const limit = 32
export const shortcutChars = 1024

export function validCommand(value: unknown): value is string {
  return typeof value === 'string' && value.trim() !== '' && value.length <= shortcutChars &&
    !/[\x00-\x1f\x7f-\x9f\u2028-\u202e\u2066-\u2069]/.test(value)
}

function validScope(value: unknown): value is SearchScope {
  if (!value || typeof value !== 'object') return false
  const { include, exclude } = value as Partial<SearchScope>
  return typeof include === 'string' && typeof exclude === 'string' && !!(include.trim() || exclude.trim()) &&
    include.length + exclude.length <= shortcutChars && !/[\r\n\0]/.test(include + exclude)
}

const key = (root: string, kind: keyof Lists) => `tide.project.${kind}.v1:${root}`

export function readBookmarks<K extends keyof Lists>(root: string, kind: K): Lists[K][] {
  try {
    const raw = window.localStorage.getItem(key(root, kind))
    if (!raw || raw.length > limit * (shortcutChars * 6 + 100)) return []
    const data: unknown = JSON.parse(raw)
    if (!Array.isArray(data)) return []
    const list = kind === 'commands' ? data.filter(validCommand)
      : data.filter(validScope).map(({ include, exclude }) => ({ include, exclude }))
    return list.slice(0, limit) as Lists[K][]
  } catch { return [] }
}

export function toggleBookmark<K extends keyof Lists>(root: string, kind: K, entry: Lists[K]): Lists[K][] | null {
  if (!root || !(kind === 'commands' ? validCommand(entry) : validScope(entry))) return null
  const list = readBookmarks(root, kind)
  const next = list.filter(item => JSON.stringify(item) !== JSON.stringify(entry))
  if (list.length === next.length) next.unshift(entry)
  if (next.length > limit) return null
  if (kind === 'commands' && typeof entry === 'string' && next.length < list.length &&
      commandAliases(root).has(entry) && !nameCommand(root,entry,'')) return null
  try {
    if (next.length) window.localStorage.setItem(key(root, kind), JSON.stringify(next))
    else window.localStorage.removeItem(key(root, kind))
    return next
  } catch { return null }
}

/** Store labels only for commands the user explicitly bookmarked. */
export function commandAliases(root: string): Map<string,string> {
  try {
    const saved = new Set(readBookmarks(root,'commands'))
    const raw = localStorage.getItem('tide.aliases.v1:' + root)
    if (!raw || raw.length > 65536) return new Map()
    const pairs = JSON.parse(raw)
    return new Map(pairs.filter((pair:unknown) => Array.isArray(pair) && saved.has(pair[0]) &&
      validCommand(pair[1]) && pair[1].length <= 64))
  } catch { return new Map() }
}

export function nameCommand(root: string, command: string, alias: string) {
  const aliases = commandAliases(root)
  if (!readBookmarks(root,'commands').includes(command)) return false
  if (alias.trim()) {
    if (!validCommand(alias) || alias.length > 64) return false
    aliases.set(command,alias.trim())
  } else aliases.delete(command)
  try {
    localStorage.setItem('tide.aliases.v1:' + root,JSON.stringify([...aliases]))
    return true
  } catch { return false }
}
