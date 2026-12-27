export type FuzzyTarget = { path: string; name: string }

export type FuzzyHit = FuzzyTarget & { score: number; positions: number[] }

/**
 * File search scoring (quick-open style, but supports "directory + filename" queries): split on
 * spaces, every word must hit; a word containing `/` matches a sequence of path segments
 * (`pages/OutboundWorkbench` aligns with the segments of `src/pages/…`, no cross-directory
 * subsequence); a word without `/` is looked up in the file name first; segment start / camelCase /
 * contiguous / prefix hits score, gaps cost.
 */

const SEGMENT_EXACT = 26
const SEGMENT_PREFIX = 18
const SEGMENT_INCLUDES = 8
const SEGMENT_CONTIGUOUS = 10
const BASENAME_BONUS = 22
const FULL_SUBSTRING_BONUS = 24

/** Is this position a word boundary: after a path separator, before a camelCase capital */
function isBoundary(path: string, index: number): boolean {
  if (index === 0) return true
  const prev = path[index - 1]
  if (prev === '/' || prev === '.' || prev === '-' || prev === '_') return true
  const current = path[index]
  return current >= 'A' && current <= 'Z' && prev === prev.toLowerCase()
}

/** Subsequence match: returns the score and positions; more skipped characters cost more */
function subsequence(term: string, text: string, lower: string, positions?: number[]): number | null {
  let score = 0
  let qi = 0
  let last = -2

  for (let i = 0; i < text.length && qi < term.length; i += 1) {
    if (lower[i] !== term[qi]) continue
    positions?.push(i)
    score += 1
    if (i === last + 1) score += 2
    else if (last >= 0) score -= Math.min(6, (i - last - 1) * 0.6)
    if (isBoundary(text, i)) score += 4
    last = i
    qi += 1
  }

  if (qi < term.length) return null
  return score
}

/** Segment match: every query segment must hit a path segment in order */
function matchSegments(terms: string[], segments: string[]): number | null {
  let cursor = 0
  let score = 0
  let prevMatched = -2

  for (const term of terms) {
    let found = -1
    let bonus = 0
    for (let i = cursor; i < segments.length; i += 1) {
      const candidate = segments[i].toLowerCase()
      if (candidate === term) {
        found = i
        bonus = SEGMENT_EXACT
        break
      }
      if (candidate.startsWith(term)) {
        found = i
        bonus = SEGMENT_PREFIX
        break
      }
      if (candidate.includes(term)) {
        found = i
        bonus = SEGMENT_INCLUDES
        break
      }
    }
    if (found === -1) return null
    score += bonus
    if (found === prevMatched + 1) score += SEGMENT_CONTIGUOUS
    prevMatched = found
    cursor = found + 1
  }

  return score
}

export function fuzzyMatch(query: string, target: FuzzyTarget): FuzzyHit | null {
  return prepareFuzzyMatch(query)(target)
}

export function prepareFuzzyMatch(query: string) {
  const score = prepareFuzzyScore(query)
  return (target: FuzzyTarget): FuzzyHit | null => {
    const positions: number[] = []
    const value = score(target.path, target.name, positions)
    return value === null ? null : { ...target, score: value, positions }
  }
}

export function prepareFuzzyScore(query: string) {
  // Accept pasted forms like `./src/foo`, `/src/foo`, `src/foo/`
  const q = query.trim().toLowerCase().replace(/^\.?\//, '').replace(/\/+$/, '')
  const words = q.split(/\s+/).filter(Boolean).map(word =>
    word.includes('/') ? word.split('/').filter(Boolean) : word)
  const contiguous = !q.includes(' ')
  const needsSegments = words.some(word => typeof word !== 'string')
  return (path: string, name: string, positions?: number[]): number | null => {
    if (!q) return 0
    const segments = needsSegments ? path.split('/') : undefined
    const lowerName = name.toLowerCase()
    let lowerPath: string | undefined
    let score = 0
    // The last query segment is compared against the file name (`pages/OutboundWorkbench` ends in a name candidate)
    let lastTerm = ''

    for (const word of words) {
      if (typeof word !== 'string') {
        const terms = word
        lastTerm = terms[terms.length - 1] ?? ''
        const hit = matchSegments(terms, segments!)
        if (hit === null) return null
        score += hit
        continue
      }
      lastTerm = word

      // Look in the file name first: for the same query, name hits rank higher
      const inName = subsequence(word, name, lowerName)
      if (inName !== null) {
        score += inName + BASENAME_BONUS
        if (lowerName[0] === word[0]) score += 8
        continue
      }
      const inPath = subsequence(word, path, lowerPath ??= path.toLowerCase(), positions)
      if (inPath === null) return null
      score += inPath
    }

    // Whole-string contiguous hit (including path queries with /): jump to the top tier
    if (contiguous && (lowerPath ?? path.toLowerCase()).includes(q)) score += FULL_SUBSTRING_BONUS

    if (lastTerm) {
      if (lowerName === lastTerm) score += BASENAME_BONUS
      else if (lowerName.startsWith(lastTerm)) score += BASENAME_BONUS * 0.6
      else if (lowerName.includes(lastTerm)) score += 6
    }

    // Shallow, short paths are easier to reach
    let depth = segments?.length ?? 1
    if (!segments) {
      for (let i = path.indexOf('/'); i !== -1; i = path.indexOf('/', i + 1)) depth++
    }
    score -= depth * 0.5
    score -= path.length * 0.01

    return score
  }
}

export function topMatches(query: string, files: FuzzyTarget[], limit = 50): FuzzyHit[] {
  const match = prepareFuzzyMatch(query)
  const hits: FuzzyHit[] = []
  for (const file of files) {
    const hit = match(file)
    if (hit) hits.push(hit)
  }
  hits.sort((a, b) => b.score - a.score || a.path.length - b.path.length)
  return hits.slice(0, limit)
}