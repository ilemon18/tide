import { fuzzyMatch } from './fuzzy'
import { basename } from './paths'

export type QuickEntry = { root: string; rootName: string; path: string }
export type QuickSource = { id: string; name: string; files: readonly string[] }
type QuickSearch =
  | { immediate: QuickEntry[]; token?: undefined; start?: undefined }
  | { immediate?: undefined; token: symbol; start: (publish: (entries: QuickEntry[]) => void) => () => void }
export const MAX_RESULTS = 60
const SYNC_FILES = 800
const SLICE_MS = 4

/** Keep only the visible candidates. A job borrows the index and never copies the full path list. */
function createScan(sources: QuickSource[], query: string) {
  const best: { entry: QuickEntry; score: number }[] = []
  let source = 0
  let offset = 0
  const empty = !query.trim()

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
        const hit = fuzzyMatch(query, { path, name: basename(path) })
        if (!hit || (best.length === MAX_RESULTS && hit.score <= best[MAX_RESULTS - 1].score)) continue
        let at = best.length
        while (at > 0 && best[at - 1].score < hit.score) at--
        best.splice(at, 0, { entry: { root: id, rootName: name, path }, score: hit.score })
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

/** Small projects and the empty query stay immediate. Larger queries yield between slices. */
export function quickOpenSearch(sources: QuickSource[], query: string): QuickSearch {
  if (!query.trim() || sources.reduce((total, source) => total + source.files.length, 0) <= SYNC_FILES) {
    const scan = createScan(sources, query)
    scan.advance(Infinity)
    return { immediate: scan.results() }
  }
  return {
    token: Symbol(),
    start(publish: (entries: QuickEntry[]) => void) {
      const scan = createScan(sources, query)
      const step = () => {
        if (scan.advance(performance.now() + SLICE_MS)) publish(scan.results())
        else timer = setTimeout(step, 0)
      }
      let timer = setTimeout(step, 0)
      return () => clearTimeout(timer)
    },
  }
}
