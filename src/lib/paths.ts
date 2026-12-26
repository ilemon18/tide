export function basename(rel: string): string {
  const i = rel.lastIndexOf('/')
  return i === -1 ? rel : rel.slice(i + 1)
}

export function dirname(rel: string): string {
  const i = rel.lastIndexOf('/')
  return i === -1 ? '' : rel.slice(0, i)
}

export function joinRel(dir: string, name: string): string {
  return dir ? `${dir}/${name}` : name
}

export function extname(rel: string): string {
  const base = basename(rel)
  const i = base.lastIndexOf('.')
  if (i <= 0) return ''
  return base.slice(i + 1).toLowerCase()
}

export function isUnder(rel: string, prefix: string): boolean {
  return rel === prefix || rel.startsWith(prefix + '/')
}

/** Workspace-relative paths use '/' on every platform. Match complete directory segments. */
export function hasPathOrAncestor(rel: string, paths: ReadonlySet<string>): boolean {
  if (paths.has('')) return true
  for (let path = rel; path; path = dirname(path)) {
    if (paths.has(path)) return true
  }
  return false
}

// Compare equivalent Windows prefixes only. A case-sensitive directory can contain
// two different files, so never fold the remaining path or rewrite the selected name.
function comparablePath(path: string): string {
  return path.replace(/\\/g, '/')
    .replace(/^\/\/\?\/UNC\//i, '//')
    .replace(/^\/\/\?\/(?=[a-z]:\/)/i, '')
    .replace(/^[a-z](?=:\/)/, drive => drive.toUpperCase())
    .replace(/\/+$/, '')
}

/** Lexical workspace routing only. Native code still authorizes and canonicalizes every read/write. */
export function relFromAbsolute(root: string, absolute: string): string | null {
  const normalized = comparablePath(absolute)
  const base = comparablePath(root)
  if (normalized.split('/').includes('..')) return null
  if (!base) return null
  if (normalized === base) return ''
  if (!normalized.startsWith(`${base}/`)) return null
  return normalized.slice(base.length + 1)
}

export function parentChain(rel: string): string[] {
  const parts = rel.split('/').filter(Boolean)
  const out = ['']
  let acc = ''
  for (const p of parts) {
    acc = acc ? `${acc}/${p}` : p
    out.push(acc)
  }
  return out
}

export function humanSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`
}

export function isMac(): boolean {
  return typeof navigator !== 'undefined' && (navigator.platform.toLowerCase().includes('mac') || navigator.userAgent.includes('Mac'))
}

/**
 * Windows needs its own tuning in the terminal (ConPTY) and fonts; never assume macOS defaults.
 *
 * It also reports pointer positions in physical pixels (`ScreenToClient` in a DPI-aware process), so a
 * caller receiving raw OS coordinates must divide by `devicePixelRatio` there and not on macOS / GTK,
 * whose coordinates are already logical.
 */
export function isWindows(): boolean {
  return typeof navigator !== 'undefined' && /Windows/i.test(navigator.userAgent)
}

/** Display text for ⌘ / Ctrl */
export function modKey(): string {
  return isMac() ? '⌘' : 'Ctrl'
}

export function formatShortcut(keys: string): string {
  return keys.replace(/Mod/g, modKey()).replace(/Shift/g, '⇧').replace(/Alt/g, isMac() ? '⌥' : 'Alt')
}

/** Display only. For collisions, extend parent suffixes until each name is distinct. */
export function distinguishingParents(paths: readonly string[]): Map<string, string> {
  const labels = new Map<string, string>()
  let groups = new Map<string, string[]>()
  const add = (key: string, path: string) => {
    const group = groups.get(key)
    if (group) group.push(path)
    else groups.set(key, [path])
  }
  for (const path of paths) add(basename(path.replace(/\\/g, '/')), path)
  for (let depth = 1; groups.size; depth++) {
    const previous = groups
    groups = new Map()
    for (const group of previous.values()) {
      if (group.length < 2) continue
      for (const path of group) {
        const parts = path.replace(/\\/g, '/').split('/')
        const label = parts.slice(-depth - 1, -1).join('/') || (path.startsWith('/') ? '/' : '.')
        labels.set(path, label)
        if (parts.length >= depth + 1) add(parts.slice(-depth - 1).join('/'), path)
      }
    }
  }
  return labels
}
