import type { DirEntryInfo } from './ipc'
import { basename, dirname } from './paths'
import { prepareFuzzyMatch } from './fuzzy'

export type MentionCandidate = { path: string; name: string; isDir: boolean }

/** A typed directory prefix is read directly, including directories absent from the file index. */
export function mentionDirectory(query: string): string | null {
  const normalized = query.replace(/^\.\//, '')
  if (normalized.startsWith('/') || normalized.includes('\\') || normalized.split('/').includes('..')) return null
  return dirname(normalized)
}

type Ranked = { candidate: MentionCandidate; score: number }
const compare = (a: Ranked, b: Ranked) => b.score - a.score ||
  Number(b.candidate.isDir) - Number(a.candidate.isDir) || a.candidate.path.localeCompare(b.candidate.path)

function* build(files: readonly string[], groups: readonly DirEntryInfo[][]) {
  const candidates = new Map<string, MentionCandidate>()
  let count = 0
  for (const path of files) {
    if (++count % 64 === 0) yield
    candidates.set(path, { path, name: basename(path), isDir: false })
    let parent = dirname(path)
    while (parent && !candidates.has(parent)) {
      candidates.set(parent, { path: parent, name: basename(parent), isDir: true })
      parent = dirname(parent)
    }
  }
  const links = new Set<string>()
  for (const entries of groups) {
    for (const entry of entries) {
      if (++count % 64 === 0) yield
      if (entry.isSymlink) links.add(entry.path)
      else candidates.set(entry.path, { path: entry.path, name: entry.name, isDir: entry.isDir })
    }
  }
  if (links.size) {
    for (const path of candidates.keys()) {
      if (++count % 64 === 0) yield
      for (let part = path; part; part = dirname(part)) {
        if (links.has(part)) {
          candidates.delete(path)
          break
        }
      }
    }
  }
  return candidates
}

function* rank(query: string, candidates: Iterable<MentionCandidate>, limit: number) {
  const q = query.replace(/^\.\//, '').replace(/\/+$/, '').toLowerCase()
  const suffix = basename(q)
  const match = prepareFuzzyMatch(query)
  const best: Ranked[] = []
  let count = 0
  for (const candidate of candidates) {
    if (++count % 64 === 0) yield
    const hit = match(candidate)
    if (!hit) continue
    const bonus = candidate.path.toLowerCase() === q ? 1000 : candidate.name.toLowerCase().startsWith(suffix) ? 100 : 0
    const item = { candidate, score: hit.score + bonus }
    let at = best.length
    while (at && compare(item, best[at - 1]) < 0) at--
    if (at >= limit) continue
    best.splice(at, 0, item)
    if (best.length > limit) best.pop()
  }
  return best.map(item => item.candidate)
}

function finish<T>(job: Generator<void, T>) {
  let step = job.next()
  while (!step.done) step = job.next()
  return step.value
}

/** One picker session shares preparation across queries. Only a live search advances it. */
export function createMentionIndex(files: readonly string[], groups: readonly DirEntryInfo[][]) {
  const small = groups.reduce((size, entries) => size + entries.length, files.length) <= 512
  const preparation = build(files, groups)
  let ready = small ? finish(preparation) : undefined
  function* scan(query: string) {
    while (!ready) {
      const step = preparation.next()
      if (step.done) ready = step.value
      else yield
    }
    return yield* rank(query, ready.values(), 8)
  }
  return (query: string) => {
    if (small) return { immediate: finish(scan(query)) }
    const token = Symbol()
    function start(publish: (hits: MentionCandidate[]) => void) {
      const job = scan(query)
      const advance = () => {
        const deadline = performance.now() + 4
        do {
          const step = job.next()
          if (step.done) {
            publish(step.value)
            return
          }
        } while (performance.now() < deadline)
        timer = setTimeout(advance, 0)
      }
      let timer = setTimeout(advance, 0)
      return () => clearTimeout(timer)
    }
    return { token, start }
  }
}
