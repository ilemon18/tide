import gitLimits from './gitUiLimits.json'
import { budget } from './memoryBudget'
import { useSettings } from '../store/settings'
import type { GitFile, GitStatus, GitGraphPage, GitGraphQuery, GitGraphRef, GitRefVisibility } from './ipc'
export type GitGraphJumpRef = Pick<GitGraphRef, 'name' | 'kind'>
export type GitGraphNavigation = { scope: GitGraphQuery['scope']; branch: string; returnBranch: string; remote?: boolean; remoteMode?: GitRefVisibility; ascending?: boolean; search: string; selected: string; targetSha?: string; targetRef?: GitGraphJumpRef; explicitTarget?: boolean; offset: number; tags?: boolean; tagMode?: GitRefVisibility; columns?: number[]; history?: number; detailsWidth?: number; filesHeight?: number; fileMode?: 'list' | 'tree' }
/** No commits or hunks are persisted. Only navigation for projects still open in this window. */
export const gitGraphNavigation = new Map<string, GitGraphNavigation>()
export function forgetGitGraph(root: string) { gitGraphNavigation.delete(root) }

export type GitGraphJumpFilters = {
  scope: GitGraphQuery['scope']
  branch: string
  remoteMode: GitRefVisibility
  tagMode: GitRefVisibility
  search: string
}

/** Candidate filters relax one constraint at a time so explicit jumps keep the user's view when possible. */
export function gitGraphJumpFilterCandidates(
  current: GitGraphJumpFilters,
  ref?: GitGraphJumpRef,
  preserveScope = false,
) {
  const candidates: GitGraphJumpFilters[] = []
  const seen = new Set([JSON.stringify(current)])
  const add = (value: GitGraphJumpFilters) => {
    const key = JSON.stringify(value)
    if (!seen.has(key)) {
      seen.add(key)
      candidates.push(value)
    }
  }
  const clearSearch = { ...current, search: '' }
  add(clearSearch)
  if (preserveScope) return candidates
  let next = clearSearch
  const relax = (patch: Partial<GitGraphJumpFilters>) => {
    next = { ...next, ...patch }
    add(next)
  }

  if (ref) {
    if (ref.kind === 'tag' && next.tagMode === 'none') relax({ tagMode: 'local' })
    if (ref.kind === 'remote-tag' && next.tagMode !== 'all') relax({ tagMode: 'all' })
    if (ref.kind === 'remote' && next.remoteMode !== 'all') relax({ remoteMode: 'all' })
    if (next.scope !== 'all') relax({ scope: 'all', branch: '' })
    return candidates
  }

  if (next.scope !== 'all') relax({ scope: 'all', branch: '' })
  if (next.remoteMode !== 'all') relax({ remoteMode: 'all' })
  if (next.tagMode !== 'all') relax({ tagMode: 'all' })
  return candidates
}

/** A reference is visible only when its kind is enabled and its revision scope includes the target. */
export function gitGraphJumpReferenceAllowed(
  filters: GitGraphJumpFilters & { currentBranch: string },
  ref: GitGraphJumpRef,
  targetSha: string,
  renderedRefs: readonly Pick<GitGraphRef, 'name' | 'kind' | 'sha'>[] = [],
) {
  const referenceIsRenderedAtTarget = renderedRefs.some(
    rendered => rendered.name === ref.name && rendered.kind === ref.kind && rendered.sha === targetSha,
  )
  switch (ref.kind) {
    case 'local':
      return filters.scope === 'all' || filters.scope === 'local' ||
        (filters.scope === 'current' && filters.currentBranch === ref.name) ||
        (filters.scope === 'branch' && filters.branch === ref.name)
    case 'remote':
      return filters.remoteMode === 'all' ||
        (filters.remoteMode === 'local' && referenceIsRenderedAtTarget)
    case 'tag':
      return filters.tagMode !== 'none'
    case 'remote-tag':
      return filters.tagMode === 'all'
  }
}

export type GitGraphJumpOptions = { ref?: GitGraphJumpRef }
export function jumpToGitCommit(root: string, sha: string, options: GitGraphJumpOptions = {}) {
  const previous = gitGraphNavigation.get(root)
  const settings = useSettings.getState()
  const remoteMode = previous?.remoteMode ?? (previous?.remote === false ? 'none' : settings.gitGraphRemoteMode ?? (settings.gitGraphRemote === false ? 'none' : 'all'))
  const tagMode = previous?.tagMode ?? (previous?.tags === false ? 'none' : settings.gitGraphTagMode ?? (settings.gitGraphTags === false ? 'none' : 'all'))
  gitGraphNavigation.set(root, {
    ...previous,
    scope: previous?.scope ?? settings.gitGraphScope ?? 'all',
    branch: previous?.branch ?? '',
    returnBranch: previous?.returnBranch ?? '',
    remote: remoteMode !== 'none',
    remoteMode,
    ascending: previous?.ascending ?? settings.gitGraphAscending ?? false,
    tags: tagMode !== 'none',
    tagMode,
    search: previous?.search ?? '',
    selected: sha,
    targetSha: sha === '*' ? undefined : sha,
    targetRef: options.ref,
    explicitTarget: sha !== '*',
    offset: previous?.offset ?? 0,
  });
  window.dispatchEvent(new CustomEvent('git:graph-jump', { detail: { root, sha, ref: options.ref } }));
}

/** Keep one reference budget across all resident pages, prioritizing branches, then recent pages. */
export function trimGitGraphPages<T extends Pick<GitGraphPage, 'refs'>>(pages: T[], retain: 'start' | 'end' = 'end'): T[] {
  const limit = budget.gitGraphPages()
  const kept = retain === 'start' ? pages.slice(0, limit) : pages.slice(-limit); let count = 0, bytes = 0;
  const selected = new Set<import('./ipc').GitGraphRef>();
  for (const kind of ['local', 'remote', 'tag', 'remote-tag'] as const) for (let index = kept.length - 1; index >= 0; index--) {
    const refs = kept[index].refs.filter(ref => ref.kind === kind).sort((left, right) =>
      Number(Boolean(right.head)) - Number(Boolean(left.head)) ||
      Number(Boolean(right.remoteHead)) - Number(Boolean(left.remoteHead)) ||
      left.name.localeCompare(right.name),
    )
    for (const ref of refs) {
      const size = (ref.name.length + ref.sha.length) * 2 + 80;
      if (count >= budget.gitGraphRefs() || bytes + size > budget.gitGraphOutputBytes()) continue;
      count++; bytes += size; selected.add(ref);
    }
  }
  const result = kept.map(page => ({ ...page, refs: page.refs.filter(ref => selected.has(ref)) }));
  return result;
}

/** Stable priority also controls which badges survive width and count limits. */
export function prioritizeGitRefs(
  refs: import('./ipc').GitGraphRef[],
  remote: boolean | GitRefVisibility,
  tags: boolean | GitRefVisibility,
  currentBranch = '',
) {
  const remoteVisible = remote === true || remote === 'local' || remote === 'all'
  const localTagsVisible = tags === true || tags === 'local' || tags === 'all'
  const remoteTagsVisible = tags === 'all'
  const rank = (ref: import('./ipc').GitGraphRef) =>
    ref.head || (ref.kind === 'local' && ref.name === currentBranch)
      ? 0
      : ref.remoteHead
        ? 2
        : ref.kind === 'local'
          ? 1
          : ref.kind === 'remote'
            ? 3
            : 4
  return refs
    .filter(ref => (remoteVisible || ref.kind !== 'remote')
      && (localTagsVisible || ref.kind !== 'tag')
      && (remoteTagsVisible || ref.kind !== 'remote-tag'))
    .sort((left, right) => rank(left) - rank(right) || left.name.localeCompare(right.name))
}

/** Hide low-priority refs only when count or measured row width requires it. */
export function displayGitGraphRefs(
  refs: import('./ipc').GitGraphRef[],
  inlineLimit: number,
  availableWidth = Infinity,
  measureRef: (ref: import('./ipc').GitGraphRef) => number = ref => ref.name.length * 7 + 10,
  measureOverflow: (count: number) => number = count => String(count).length * 7 + 10,
) {
  const branches = refs.filter(ref => ref.kind !== 'tag' && ref.kind !== 'remote-tag')
  const tags = refs.filter(ref => ref.kind === 'tag' || ref.kind === 'remote-tag')
  const limit = Math.max(0, Math.floor(inlineLimit))
  const widthLimit = Number.isFinite(availableWidth) ? Math.max(0, availableWidth) : Infinity
  const branchWidths = branches.map(ref => Math.max(0, measureRef(ref)))
  const tagWidths = tags.map(ref => Math.max(0, measureRef(ref)))
  const visibleBranches = new Uint8Array(branches.length)
  visibleBranches.fill(1)
  let visibleBranchCount = branches.length
  let visibleTagCount = tags.length
  let visibleCount = branches.length + tags.length
  let visibleWidth = branchWidths.reduce((total, width) => total + width, 0)
    + tagWidths.reduce((total, width) => total + width, 0)
  let hiddenBranchCount = 0
  let hiddenTagCount = 0
  const hiddenBranches: typeof branches = []
  const hiddenTags: typeof tags = []
  let lastBranch = branches.length - 1
  let lastRemote = branches.length - 1
  const requiredWidth = () => {
    const counters = Number(hiddenBranchCount > 0) + Number(hiddenTagCount > 0)
    const overflowWidth = (hiddenBranchCount ? Math.max(0, measureOverflow(hiddenBranchCount)) : 0)
      + (hiddenTagCount ? Math.max(0, measureOverflow(hiddenTagCount)) : 0)
    return visibleWidth + overflowWidth + Math.max(0, visibleCount + counters - 1) * 4
  }

  while (visibleCount > limit || requiredWidth() > widthLimit) {
    if (visibleTagCount) {
      const index = --visibleTagCount
      visibleCount--
      visibleWidth -= tagWidths[index]
      hiddenTags.push(tags[index])
      hiddenTagCount++
    }
    else {
      while (lastRemote >= 0 && (!visibleBranches[lastRemote] || branches[lastRemote].kind !== 'remote')) lastRemote--
      if (lastRemote >= 0) {
        const index = lastRemote--
        visibleBranches[index] = 0
        visibleBranchCount--
        visibleCount--
        visibleWidth -= branchWidths[index]
        hiddenBranches.push(branches[index])
        hiddenBranchCount++
      }
      else if (visibleCount > limit && visibleBranchCount) {
        while (lastBranch >= 0 && !visibleBranches[lastBranch]) lastBranch--
        if (lastBranch < 0) break
        const index = lastBranch--
        visibleBranches[index] = 0
        visibleBranchCount--
        visibleCount--
        visibleWidth -= branchWidths[index]
        hiddenBranches.push(branches[index])
        hiddenBranchCount++
      }
      else break // Keep local branches visible; CSS ellipsis handles names wider than the remaining space.
    }
  }

  return {
    visible: [...branches.filter((_, index) => visibleBranches[index]), ...tags.slice(0, visibleTagCount)],
    hiddenBranches: hiddenBranches.reverse(),
    hiddenTags: hiddenTags.reverse(),
  }
}

/** Preserve conflict/staged precedence even when a path appears in multiple lists. */
export function gitGraphWorkingFiles(status: Pick<GitStatus, 'conflicts' | 'staged' | 'changes' | 'untracked'>): GitFile[] {
  const seen = new Set<string>()
  const files: GitFile[] = []
  for (const group of [status.conflicts, status.staged, status.changes, status.untracked]) {
    for (const file of group) {
      if (seen.has(file.path)) continue
      seen.add(file.path)
      files.push(file)
    }
  }
  return files
}

/** WebView2 can reuse the same DOM and SVG for several rows of scrolling.
 * Round outwards so even fast direction changes retain the full overscan margin. */
export function gitGraphViewportRange(
  { top, height }: { top: number; height: number },
  rowCount: number,
  rowHeight = 28,
  overscan = 12,
  windows = false,
) {
  const block = windows ? 6 : 1
  return {
    start: Math.min(rowCount, Math.max(0, Math.floor(top / (rowHeight * block)) * block - overscan)),
    end: Math.max(0, Math.min(rowCount, Math.ceil((top + height) / (rowHeight * block)) * block + overscan)),
  }
}

/** Report whether scrolling changes the virtual row window, not merely its pixel offset. */
export function gitGraphViewportChanged(
  previous: { top: number; height: number },
  next: { top: number; height: number },
  rowCount: number,
  rowHeight = 28,
  overscan = 12,
  windows = false,
) {
  const current = gitGraphViewportRange(previous, rowCount, rowHeight, overscan, windows)
  const requested = gitGraphViewportRange(next, rowCount, rowHeight, overscan, windows)
  return current.start !== requested.start || current.end !== requested.end
}

export function resizeGitGraphColumn(widths: number[], index: number, delta: number): number[] {
  const limits = gitLimits.graphColumns
  if (widths.length !== limits.minWidths.length || !widths.every(Number.isFinite) || !Number.isFinite(delta) || index < 0 || index >= widths.length - 1) return widths
  const result = widths.map((width, item) => Math.min(limits.maxWidth, Math.max(limits.minWidths[item], width)))
  const minimum = Math.max(limits.minWidths[index] - result[index], index + 1 < result.length ? result[index + 1] - limits.maxWidth : -Infinity)
  const maximum = Math.min(limits.maxWidth - result[index], index + 1 < result.length ? result[index + 1] - limits.minWidths[index + 1] : Infinity)
  const change = Math.min(maximum, Math.max(minimum, delta))
  result[index] += change
  if (index + 1 < result.length) result[index + 1] -= change
  return result
}
export const gitGraphColumnBounds = gitLimits.graphColumns

export function gitGraphPaneSize(pane: keyof typeof gitLimits.graphPanes, value?: number) {
  const range = gitLimits.graphPanes[pane]
  return value == null || !Number.isFinite(value) ? range.initial : Math.min(range.max, Math.max(range.min, value))
}

export const gitGraphPaneBounds = gitLimits.graphPanes
