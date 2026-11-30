import type { GitGraphCommit } from './ipc'

export type GraphEdge = { from: number; to: number; dashed: boolean; fromNode?: boolean }
export type GraphLayoutRow = { commit: GitGraphCommit; lane: number; incoming: boolean; edges: GraphEdge[]; width: number }
/** Only the bounded resident pages are laid out. Unknown parents continue beyond the viewport. */
export function layoutGitGraph(commits: GitGraphCommit[], ascending: boolean, filtered: boolean, continuation = false): GraphLayoutRow[] {
  const ordered = ascending ? [...commits].reverse() : commits
  let lanes: (string | null)[] = []
  const output: GraphLayoutRow[] = []
  for (const commit of ordered) {
    let lane = lanes.indexOf(commit.sha)
    const incoming = lane >= 0 || (continuation && output.length === 0)
    if (lane < 0) { lane = lanes.indexOf(null); if (lane < 0) lane = lanes.length; lanes[lane] = commit.sha }
    const before = [...lanes]
    const next = [...lanes]; next[lane] = null
    const edges: GraphEdge[] = before.flatMap((sha, from) => sha && from !== lane ? [{ from, to: from, dashed: false }] : [])
    for (let index = 0; index < commit.parents.length; index++) {
      const parent = commit.parents[index]; let target = next.indexOf(parent)
      if (target < 0) { target = index === 0 && next[lane] === null ? lane : next.indexOf(null); if (target < 0) target = next.length; next[target] = parent }
      edges.push({ from: lane, to: target, dashed: filtered, fromNode: true })
    }
    while (next.length && next[next.length - 1] === null) next.pop()
    output.push({ commit, lane, incoming, edges, width: Math.max(before.length, next.length, 1) })
    lanes = next.slice(0, 64)
  }
  return ascending ? output.reverse() : output
}
