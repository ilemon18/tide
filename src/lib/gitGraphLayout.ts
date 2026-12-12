import type { GitGraphCommit } from './ipc'

export type GraphEdge = {
  from: number
  to: number
  colorLane: number
  dashed: boolean
  fromNode?: boolean
  toNode?: boolean
}

export type GraphLayoutRow = {
  commit: GitGraphCommit
  lane: number
  colorLane: number
  incoming: boolean
  incomingEdges: GraphEdge[]
  edges: GraphEdge[]
  width: number
}

type GraphLane = { sha: string; colorLane: number }
type GraphLaneSlots = Array<GraphLane | null>

export const GRAPH_LANE_CENTER = 22
export const GRAPH_LANE_WIDTH = 11
const GRAPH_CURVE_CONTROL_RATIO = 0.38

export function graphLaneX(lane: number) {
  return GRAPH_LANE_CENTER + lane * GRAPH_LANE_WIDTH
}

export function graphColumnWidthForLanes(lanes: number) {
  return Math.max(76, Math.max(1, lanes) * GRAPH_LANE_WIDTH + 31)
}

export function graphNodeCenterY(rowHeight: number) {
  return rowHeight / 2
}

const graphCoordinate = (value: number) => String(Number(value.toFixed(3)))

export function graphTransitionPath(from: number, to: number, startY: number, endY: number) {
  const startX = graphLaneX(from)
  const endX = graphLaneX(to)
  const start = graphCoordinate(startY)
  const end = graphCoordinate(endY)
  if (from === to || startY === endY) return `M ${startX} ${start} L ${endX} ${end}`

  const deltaY = endY - startY
  const firstControlY = graphCoordinate(startY + deltaY * GRAPH_CURVE_CONTROL_RATIO)
  const secondControlY = graphCoordinate(startY + deltaY * (1 - GRAPH_CURVE_CONTROL_RATIO))
  return `M ${startX} ${start} C ${startX} ${firstControlY} ${endX} ${secondControlY} ${endX} ${end}`
}

export function graphIncomingPath(lane: number, rowHeight: number) {
  return graphTransitionPath(lane, lane, 0, graphNodeCenterY(rowHeight))
}

export function graphIncomingEdgePath(edge: GraphEdge, rowHeight: number) {
  return graphTransitionPath(edge.from, edge.to, 0, graphNodeCenterY(rowHeight))
}

export function graphEdgePath(edge: GraphEdge, rowHeight: number) {
  const startY = edge.fromNode ? graphNodeCenterY(rowHeight) : 0
  return graphTransitionPath(edge.from, edge.to, startY, rowHeight)
}

/**
 * Each row carries its active SHA paths and colors. A path changes lanes only at a real
 * commit node or while empty slots are compressed on that same row.
 */
export function layoutGitGraph(
  commits: GitGraphCommit[],
  ascending: boolean,
  filtered: boolean,
  continuation = false,
  baselineSha = '',
): GraphLayoutRow[] {
  const workingCommit = commits.find(commit => commit.sha === '*')
  const history = commits.filter(commit => commit.sha !== '*')
  // Lane assignment always runs newest-first so reversing the displayed date order does not
  // change the branch topology or color attached to a path.
  const ordered = ascending ? [...history].reverse() : history
  let lanes: GraphLaneSlots = baselineSha ? [{ sha: baselineSha, colorLane: 0 }] : []
  const output: GraphLayoutRow[] = []

  for (const commit of ordered) {
    const before = [...lanes]
    const incomingLanes = before.flatMap((path, lane) => path?.sha === commit.sha ? [lane] : [])
    const openLane = before.indexOf(null)
    const lane = incomingLanes[0] ?? (openLane === -1 ? before.length : openLane)
    const colorLane = before[lane]?.colorLane ?? nextGraphColorLane(before)
    const incoming = incomingLanes.includes(lane) || (continuation && output.length === 0)
    const incomingEdges = incomingLanes.flatMap(from => {
      const path = before[from]
      return from !== lane && path
        ? [{ from, to: lane, colorLane: path.colorLane, dashed: filtered, toNode: true }]
        : []
    })

    const consumedLanes = new Set(incomingLanes)
    const next: GraphLaneSlots = [...before]
    for (const from of incomingLanes) next[from] = null

    const rawParentLanes: number[] = []
    for (const [parentIndex, parent] of commit.parents.entries()) {
      // The first parent extends the node lane. Merge parents get their own nearest open lane,
      // even when another path already points to the same SHA.
      const open = next.indexOf(null)
      const target = parentIndex === 0 ? lane : open === -1 ? next.length : open
      const pathColorLane = parentIndex === 0 ? colorLane : nextGraphColorLane(next)
      next[target] = { sha: parent, colorLane: pathColorLane }
      rawParentLanes.push(target)
    }

    const { lanes: compacted, laneMap } = compactGraphLanes(next)
    const parentEdges = commit.parents.map((_parent, parentIndex): GraphEdge => {
      const rawLane = rawParentLanes[parentIndex]
      return {
        from: lane,
        to: laneMap.get(rawLane) ?? rawLane,
        colorLane: next[rawLane]!.colorLane,
        dashed: filtered,
        fromNode: true,
      }
    })
    const edges = before.flatMap((path, from): GraphEdge[] => {
      if (!path || consumedLanes.has(from) || next[from] !== path) return []
      const to = laneMap.get(from)
      return to === undefined ? [] : [{ from, to, colorLane: path.colorLane, dashed: false }]
    })
    edges.push(...parentEdges)

    output.push({
      commit,
      lane,
      colorLane,
      incoming,
      incomingEdges,
      edges,
      width: Math.max(activeLaneCount(before), compacted.length, lane + 1, 1),
    })
    // A malformed or unusually wide graph must not let a long history grow without bound.
    lanes = compacted.slice(0, 64)
  }

  const rows = ascending ? output.reverse() : output
  if (!workingCommit) return rows

  const headRow = rows.find(row => row.commit.sha === workingCommit.parents[0])
  return [
    {
      commit: workingCommit,
      lane: 0,
      colorLane: headRow?.colorLane ?? 0,
      incoming: false,
      incomingEdges: [],
      edges: workingCommit.parents[0]
        ? [{
            from: 0,
            to: headRow?.lane ?? 0,
            colorLane: headRow?.colorLane ?? 0,
            dashed: false,
            fromNode: true,
          }]
        : [],
      width: headRow?.width ?? Math.max(1, ...rows.map(row => row.width)),
    },
    ...rows,
  ]
}

function nextGraphColorLane(lanes: GraphLaneSlots) {
  const used = new Set(lanes.flatMap(path => path ? [path.colorLane] : []))
  let colorLane = 0
  while (used.has(colorLane)) colorLane++
  return colorLane
}

function compactGraphLanes(lanes: GraphLaneSlots) {
  const compacted: GraphLaneSlots = []
  const laneMap = new Map<number, number>()
  for (const [lane, path] of lanes.entries()) {
    if (!path) continue
    laneMap.set(lane, compacted.length)
    compacted.push(path)
  }
  return { lanes: compacted, laneMap }
}

function activeLaneCount(lanes: GraphLaneSlots) {
  return lanes.reduce((width, path, index) => path ? index + 1 : width, 0)
}
