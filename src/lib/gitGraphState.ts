import gitLimits from './gitUiLimits.json'
import { budget } from './memoryBudget'
import type { GitGraphPage, GitGraphQuery } from './ipc'
export type GitGraphNavigation = { scope: GitGraphQuery['scope']; branch: string; returnBranch: string; remote: boolean; ascending: boolean; search: string; selected: string; offset: number; tags?: boolean; columns?: number[]; history?: number; detailsWidth?: number; filesHeight?: number; fileMode?: 'list' | 'tree' }
/** No commits or hunks are persisted. Only navigation for projects still open in this window. */
export const gitGraphNavigation = new Map<string, GitGraphNavigation>()
export function forgetGitGraph(root: string) { gitGraphNavigation.delete(root) }

export function jumpToGitCommit(root: string, sha: string) {
  const previous = gitGraphNavigation.get(root);
  gitGraphNavigation.set(root, { scope: 'all', branch: '', returnBranch: previous?.returnBranch ?? '', tags: previous?.tags ?? true, columns: previous?.columns, history: previous?.history, detailsWidth: previous?.detailsWidth, filesHeight: previous?.filesHeight, fileMode: previous?.fileMode, remote: true, ascending: false, search: sha === '*' ? '' : sha, selected: sha, offset: 0 });
  window.dispatchEvent(new CustomEvent('git:graph-jump', { detail: { root, sha } }));
}

/** Keep one reference budget across all resident pages, prioritizing branches, then recent pages. */
export function trimGitGraphPages(pages: GitGraphPage[]): GitGraphPage[] {
  const kept = pages.slice(-budget.gitGraphPages()); let count = 0, bytes = 0;
  const selected = new Set<import('./ipc').GitGraphRef>();
  for (const kind of ['local', 'remote', 'tag'] as const) for (let index = kept.length - 1; index >= 0; index--) {
    for (const ref of kept[index].refs) {
      if (ref.kind !== kind) continue;
      const size = (ref.name.length + ref.sha.length) * 2 + 80;
      if (count >= budget.gitGraphRefs() || bytes + size > budget.gitGraphOutputBytes()) continue;
      count++; bytes += size; selected.add(ref);
    }
  }
  const result = kept.map(page => ({ ...page, refs: page.refs.filter(ref => selected.has(ref)) }));
  return result;
}

/** Stable priority also controls which badges survive width and count limits. */
export function prioritizeGitRefs(refs: import('./ipc').GitGraphRef[], remote: boolean, tags: boolean) {
  const rank = { local: 0, remote: 1, tag: 2 } as const
  return refs.filter(ref => (remote || ref.kind !== 'remote') && (tags || ref.kind !== 'tag'))
    .sort((left, right) => rank[left.kind] - rank[right.kind] || left.name.localeCompare(right.name))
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
