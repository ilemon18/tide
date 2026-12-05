import gitLimits from './gitUiLimits.json'
import { budget } from './memoryBudget'
import type { GitGraphPage, GitGraphQuery } from './ipc'
export type GitGraphNavigation = { scope: GitGraphQuery['scope']; branch: string; returnBranch: string; remote?: boolean; ascending?: boolean; search: string; selected: string; offset: number; tags?: boolean; columns?: number[]; history?: number; detailsWidth?: number; filesHeight?: number; fileMode?: 'list' | 'tree' }
/** No commits or hunks are persisted. Only navigation for projects still open in this window. */
export const gitGraphNavigation = new Map<string, GitGraphNavigation>()
export function forgetGitGraph(root: string) { gitGraphNavigation.delete(root) }

export type GitGraphJumpOptions = { showRemote?: boolean; showTags?: boolean }
export function jumpToGitCommit(root: string, sha: string, options: GitGraphJumpOptions = {}) {
  const previous = gitGraphNavigation.get(root);
  gitGraphNavigation.set(root, {
    ...previous,
    scope: previous?.scope ?? 'all',
    branch: previous?.branch ?? '',
    returnBranch: previous?.returnBranch ?? '',
    remote: options.showRemote ? true : previous?.remote,
    ascending: previous?.ascending,
    tags: options.showTags ? true : previous?.tags,
    search: sha === '*' ? '' : sha,
    selected: sha,
    offset: 0,
  });
  window.dispatchEvent(new CustomEvent('git:graph-jump', { detail: { root, sha, ...options } }));
}

/** Keep one reference budget across all resident pages, prioritizing branches, then recent pages. */
export function trimGitGraphPages(pages: GitGraphPage[]): GitGraphPage[] {
  const kept = pages.slice(-budget.gitGraphPages()); let count = 0, bytes = 0;
  const selected = new Set<import('./ipc').GitGraphRef>();
  for (const kind of ['local', 'remote', 'tag'] as const) for (let index = kept.length - 1; index >= 0; index--) {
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
  remote: boolean,
  tags: boolean,
  currentBranch = '',
) {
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
    .filter(ref => (remote || ref.kind !== 'remote') && (tags || ref.kind !== 'tag'))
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
  const branches = refs.filter(ref => ref.kind !== 'tag')
  const tags = refs.filter(ref => ref.kind === 'tag')
  const limit = Math.max(0, Math.floor(inlineLimit))
  const widthLimit = Number.isFinite(availableWidth) ? Math.max(0, availableWidth) : Infinity
  const visibleBranches = [...branches]
  const visibleTags = [...tags]
  const hiddenBranches: typeof branches = []
  const hiddenTags: typeof tags = []
  const requiredWidth = () => {
    const visible = [...visibleBranches, ...visibleTags]
    const counters = [hiddenBranches.length, hiddenTags.length].filter(Boolean)
    const widths = [
      ...visible.map(measureRef),
      ...(hiddenBranches.length ? [measureOverflow(hiddenBranches.length)] : []),
      ...(hiddenTags.length ? [measureOverflow(hiddenTags.length)] : []),
    ]
    return widths.reduce((total, width) => total + Math.max(0, width), 0) + Math.max(0, visible.length + counters.length - 1) * 4
  }

  while (visibleBranches.length + visibleTags.length > limit || requiredWidth() > widthLimit) {
    if (visibleTags.length) hiddenTags.unshift(visibleTags.pop()!)
    else {
      let remoteIndex = -1
      for (let index = visibleBranches.length - 1; index >= 0; index--) if (visibleBranches[index].kind === 'remote') { remoteIndex = index; break }
      if (remoteIndex >= 0) hiddenBranches.unshift(visibleBranches.splice(remoteIndex, 1)[0])
      else if (visibleBranches.length + visibleTags.length > limit && visibleBranches.length) hiddenBranches.unshift(visibleBranches.pop()!)
      else break // Keep local branches visible; CSS ellipsis handles names wider than the remaining space.
    }
  }

  return { visible: [...visibleBranches, ...visibleTags], hiddenBranches, hiddenTags }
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
