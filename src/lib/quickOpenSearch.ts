import { prepareFuzzyScore } from './fuzzy'
import { basename, relFromAbsolute } from './paths'

export type QuickEntry = { root: string; rootName: string; path: string }
export type QuickSource = { id: string; name: string; files: readonly string[] }
type QuickSearch =
  | { immediate: QuickEntry[]; token?: undefined; start?: undefined }
  | { immediate?: undefined; token: symbol; start: (publish: (entries: QuickEntry[]) => void) => () => void }
export const MAX_RESULTS = 60
const SLICE_MS = 4

/** Keep only the visible candidates. A job borrows the index and never copies the full path list. */
function createScan(sources: QuickSource[], query: string) {
  const best: { entry: QuickEntry; score: number }[] = []
  let source = 0
  let offset = 0
  const empty = !query.trim()
  const match = prepareFuzzyScore(query)

  function advance(deadline: number) {
    let processed = 0
    while (source < sources.length) {
      const { id, name, files } = sources[source]
      while (offset < files.length) {
        // Check the clock in batches, including when no paths match.
        if (++processed % 64 === 0 && performance.now() >= deadline) return false
        const path = files[offset++]
        if (empty) {
          best.push({ entry: { root: id, rootName: name, path }, score: 0 })
          if (best.length === MAX_RESULTS) return true
          continue
        }
        const score = match(path, basename(path))
        if (score === null || (best.length === MAX_RESULTS && score <= best[MAX_RESULTS - 1].score)) continue
        let at = best.length
        while (at > 0 && best[at - 1].score < score) at--
        best.splice(at, 0, { entry: { root: id, rootName: name, path }, score })
        if (best.length > MAX_RESULTS) best.pop()
      }
      source++
      offset = 0
    }
    return true
  }

  const results = () => best.sort((a, b) => b.score - a.score || a.entry.path.length - b.entry.path.length)
    .map(item => item.entry)
  return { advance, results }
}

/** Show initial files immediately. The same cancellation handle covers the delay and every scan slice. */
export function quickOpenSearch(sources: QuickSource[], query: string): QuickSearch {
  if (!query.trim()) {
    const scan = createScan(sources, query)
    scan.advance(Infinity)
    return { immediate: scan.results() }
  }
  const size = sources.reduce((sum, source) => sum + source.files.length, 0)
  const delay = size <= 1000 ? 0 : size <= 10_000 ? 30 : 60
  return {
    token: Symbol(),
    start(publish: (entries: QuickEntry[]) => void) {
      const scan = createScan(sources, query)
      const step = () => {
        if (scan.advance(performance.now() + SLICE_MS)) publish(scan.results())
        else timer = setTimeout(step, 0)
      }
      let timer = setTimeout(step, delay)
      return () => clearTimeout(timer)
    },
  }
}

// Window-local only. Closed files must still be present in the current sorted index.
let recent: { root: string; path: string }[] = []
export function rememberFile(root: string, path: string) {
  recent = [{ root, path }, ...recent.filter(file => file.root !== root || file.path !== path)].slice(0, MAX_RESULTS)
}

function indexed(files: readonly string[], path: string) {
  let low = 0, high = files.length
  while (low < high) {
    const mid = (low + high) >>> 1
    if (files[mid] < path) low = mid + 1
    else high = mid
  }
  return files[low] === path
}

/** Search open files even when a root is still indexing, truncated or excludes the file. */
export function quickOpenSources(sources: QuickSource[], open: { root: string; rel: string }[]) {
  const extras: QuickSource[] = []
  for (const source of sources) {
    const missing = new Set<string>()
    for (const tab of open) {
      if (tab.root === source.id && !indexed(source.files, tab.rel)) missing.add(tab.rel)
    }
    if (missing.size) extras.push({ ...source, files: [...missing] })
  }
  return extras.length ? [...extras, ...sources] : sources
}

export function quickOpenDefaults(sources: QuickSource[], open: { root: string; rel: string }[], favorites: readonly { path: string }[] = []) {
  const rows = new Map<string, QuickEntry>()
  const key = (root: string, path: string) => root + '\0' + path
  const opened = new Set(open.map(tab => key(tab.root, tab.rel)))
  const add = (root: string, path: string) => {
    const source = sources.find(item => item.id === root)
    if (source && (opened.has(key(root, path)) || indexed(source.files, path))) {
      rows.set(key(root, path), { root, rootName: source.name, path })
    }
  }
  for (const file of recent) add(file.root, file.path)
  for (const tab of open) {
    if (rows.size >= MAX_RESULTS) break
    add(tab.root, tab.rel)
  }
  for (const favorite of favorites) {
    if (rows.size >= MAX_RESULTS) break
    const owner = sources.filter(source => relFromAbsolute(source.id, favorite.path))
      .sort((a, b) => b.id.length - a.id.length)[0]
    if (owner) add(owner.id, relFromAbsolute(owner.id, favorite.path)!)
  }
  if (rows.size < MAX_RESULTS) {
    for (const entry of quickOpenSearch(sources, '').immediate ?? []) {
      rows.set(key(entry.root, entry.path), entry)
      if (rows.size === MAX_RESULTS) break
    }
  }
  return [...rows.values()]
}

/** Compare only displayed siblings. Include the root when relative paths collide. */
export function compactParents(files: readonly QuickEntry[]): string[] {
  const paths = files.map(file => file.path.split('/'))
  return paths.map((parts, i) => {
    let depth = 0
    for (const [j, other] of paths.entries()) {
      if (i === j || parts.at(-1) !== other.at(-1)) continue
      let shared = 1
      while (shared < Math.min(parts.length, other.length) &&
          parts.at(-1 - shared) === other.at(-1 - shared)) shared++
      if (shared === parts.length && shared === other.length) {
        const sameName = files.some((file, k) => k !== i && file.path === files[i].path && file.rootName === files[i].rootName)
        return sameName ? files[i].root : files[i].rootName
      }
      depth = Math.max(depth, shared)
    }
    const parent = parts.slice(0, -1)
    if (!depth) return parent.join('/')
    if (depth > parent.length) return parent.length ? './' + parent.join('/') : '.'
    return parent.slice(-depth).join('/')
  })
}
