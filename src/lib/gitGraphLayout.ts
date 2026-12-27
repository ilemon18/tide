import type { GitGraphCommit } from './ipc'

export type GraphEdge = {
  from: number
  to: number
  colorLane: number
  dashed: boolean
  working?: boolean
  fromNode?: boolean
  toNode?: boolean
}

export type GraphLayoutRow = {
  commit: GitGraphCommit
  lane: number
  colorLane: number
  incoming: boolean
  incomingWorking?: boolean
  incomingEdges: GraphEdge[]
  edges: GraphEdge[]
  width: number
}

export type GraphLinePath = {
  id: string
  colorLane: number
  dashed: boolean
  d: string
  minY: number
  maxY: number
  working: boolean
  startLane: number
  endLane: number
  startY: number
  endY: number
  fromSha?: string
  toSha?: string
}

export type GraphLane = { sha: string; colorLane: number }
export type GraphLaneSlots = Array<GraphLane | null>
export type GraphLayoutState = { rows: GraphLayoutRow[]; lanes: GraphLaneSlots }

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

/** Build each line in one shared vertical coordinate space so row boundaries join exactly. */
export function graphRowPathsByRow(rows: GraphLayoutRow[], ascending: boolean, rowHeight: number): GraphLinePath[][] {
  return rows.map((_, index) => graphRowPaths(rows, index, ascending, rowHeight))
}

function graphRowPaths(rows: GraphLayoutRow[], rowIndex: number, ascending: boolean, rowHeight: number) {
  const row = rows[rowIndex]
  const paths: GraphLinePath[] = []
  const topY = rowIndex * rowHeight
  const centerY = topY + graphNodeCenterY(rowHeight)
  const bottomY = topY + rowHeight
  const entryY = ascending ? bottomY : topY
  const exitY = ascending ? topY : bottomY
  const working = row.commit.sha === '*'

  if (working) {
    const connection = row.edges.find(edge => edge.fromNode)
    if (connection) {
      const targetIndex = rows.findIndex((candidate, index) =>
        (ascending ? index < rowIndex : index > rowIndex) && candidate.commit.sha === row.commit.parents[0],
      )
      const adjacentTarget = targetIndex >= 0 ? rows[targetIndex] : undefined
      const endLane = adjacentTarget?.lane ?? connection.to
      const endY = ascending ? topY : bottomY
      paths.push({
        id: `edge:${row.commit.sha}:0`,
        colorLane: row.colorLane,
        dashed: false,
        d: graphTransitionPath(row.lane, endLane, centerY, endY),
        minY: Math.min(centerY, endY),
        maxY: Math.max(centerY, endY),
        working: true,
        startLane: row.lane,
        endLane,
        startY: centerY,
        endY,
        fromSha: row.commit.sha,
        toSha: row.commit.parents[0],
      })
    }
    return paths
  }

  for (const [parentIndex, edge] of row.edges.filter(item => item.fromNode).entries()) {
    paths.push({
      id: `edge:${row.commit.sha}:${parentIndex}`,
      colorLane: edge.colorLane,
      dashed: edge.dashed,
      d: graphTransitionPath(edge.from, edge.to, centerY, exitY),
      minY: Math.min(centerY, exitY),
      maxY: Math.max(centerY, exitY),
      working,
      startLane: edge.from,
      endLane: edge.to,
      startY: centerY,
      endY: exitY,
      fromSha: row.commit.sha,
      toSha: row.commit.parents[parentIndex],
    })
  }

  for (const [edgeIndex, edge] of row.edges.filter(item => !item.fromNode).entries()) {
    const startY = ascending ? bottomY : topY
    const endY = ascending ? topY : bottomY
    paths.push({
      id: `through:${row.commit.sha}:${edge.from}:${edgeIndex}`,
      colorLane: edge.colorLane,
      dashed: edge.dashed,
      d: graphTransitionPath(edge.from, edge.to, startY, endY),
      minY: Math.min(startY, endY),
      maxY: Math.max(startY, endY),
      working: edge.working ?? false,
      startLane: edge.from,
      endLane: edge.to,
      startY,
      endY,
    })
  }

  if (row.incoming) {
    paths.push({
      id: `incoming:${row.commit.sha}:${row.lane}`,
      colorLane: row.colorLane,
      dashed: false,
      d: graphTransitionPath(row.lane, row.lane, entryY, centerY),
      minY: Math.min(entryY, centerY),
      maxY: Math.max(entryY, centerY),
      working: row.incomingWorking ?? false,
      startLane: row.lane,
      endLane: row.lane,
      startY: entryY,
      endY: centerY,
      toSha: row.commit.sha,
    })
  }

  for (const edge of row.incomingEdges) {
    paths.push({
      id: `incoming:${row.commit.sha}:${edge.from}`,
      colorLane: edge.colorLane,
      dashed: edge.dashed,
      d: graphTransitionPath(edge.from, edge.to, entryY, centerY),
      minY: Math.min(entryY, centerY),
      maxY: Math.max(entryY, centerY),
      working: false,
      startLane: edge.from,
      endLane: edge.to,
      startY: entryY,
      endY: centerY,
      toSha: row.commit.sha,
    })
  }
  return paths
}

/** Keep only the last viewport's geometry. Absolute row indices preserve joins at both edges. */
export function createGraphPathWindow(rows: GraphLayoutRow[], ascending: boolean, rowHeight: number) {
  let cached = new Map<number, GraphLinePath[]>()
  return (start: number, end: number, working: boolean) => {
    const next = new Map<number, GraphLinePath[]>()
    const at = (index: number) => {
      const paths = cached.get(index) ?? graphRowPaths(rows, index, ascending, rowHeight)
      next.set(index, paths)
      return paths
    }
    const visible = graphVisiblePaths({ length: rows.length, at }, start, end, rowHeight, working)
    cached = next
    return visible
  }
}

export function graphVisiblePaths(
  pathsByRow: Pick<GraphLinePath[][], 'length' | 'at'>,
  visibleStart: number,
  visibleEnd: number,
  rowHeight: number,
  includeWorkingConnector: boolean,
) {
  const firstRow = Math.max(0, visibleStart - 1)
  const afterLastRow = Math.min(pathsByRow.length, visibleEnd + 1)
  const visibleTop = visibleStart * rowHeight
  const visibleBottom = visibleEnd * rowHeight
  // Draw working-tree routes under the colored commit paths.
  const workingPaths: GraphLinePath[] = []
  const graphPaths: GraphLinePath[] = []
  const append = (index: number, workingOnly = false) => {
    for (const path of pathsByRow.at(index) ?? []) {
      if (workingOnly && !path.working) continue
      if (path.maxY < visibleTop || path.minY > visibleBottom) continue
      if (path.working) workingPaths.push(path)
      else graphPaths.push(path)
    }
  }
  for (let i = firstRow; i < afterLastRow; i++) append(i)
  if (includeWorkingConnector && firstRow > 0 && pathsByRow.length) append(0, true)
  return [...workingPaths, ...graphPaths]
}

/**
 * Each row carries its active SHA paths and colors. A path changes lanes only at a real
 * commit node or while empty slots are compressed on that same row.
 */
export function layoutGitGraphWithState(
  commits: GitGraphCommit[],
  ascending: boolean,
  filtered: boolean,
  continuation = false,
  initialLanes: GraphLaneSlots = [],
  baselineSha = '',
): GraphLayoutState {
  const workingCommit = commits.find(commit => commit.sha === '*')
  const history = commits.filter(commit => commit.sha !== '*')
  // Lane assignment always runs newest-first so reversing the displayed date order does not
  // change the branch topology or color attached to a path.
  const ordered = ascending ? [...history].reverse() : history
  let lanes: GraphLaneSlots = [...initialLanes].slice(0, 64)
  const baseline = baselineSha || workingCommit?.parents[0] || ''
  const canConnectWorkingBaseline = Boolean(
    history.length > 0 &&
    baseline &&
    workingCommit?.parents[0] === baseline &&
    !ascending &&
    !filtered &&
    !continuation,
  )
  const hasBaseline = Boolean(
    baseline && (history.some(commit => commit.sha === baseline) || canConnectWorkingBaseline),
  )
  const reservedBaselineLane = !continuation && lanes.length === 0 && hasBaseline
    ? { sha: baseline, colorLane: 0 }
    : undefined
  if (reservedBaselineLane) lanes = [reservedBaselineLane]
  const connectedWorkingBaseline = Boolean(reservedBaselineLane && canConnectWorkingBaseline)
  let reservedBaselineConnected = connectedWorkingBaseline
  const output: GraphLayoutRow[] = []
  const workingParentSha = workingCommit?.parents[0]

  for (const commit of ordered) {
    const before = [...lanes]
    const incomingLanes = before.flatMap((path, lane) => path?.sha === commit.sha ? [lane] : [])
    const openLane = before.indexOf(null)
    const lane = incomingLanes[0] ?? (openLane === -1 ? before.length : openLane)
    const workingTrackLane = workingParentSha
      ? before.findIndex(path => path?.sha === workingParentSha)
      : -1
    const colorLane = before[lane]?.colorLane ?? nextGraphColorLane(before)
    const hasEarlierTrack = output.length > 0 || initialLanes.some(Boolean)
    const startsAtWorkingTree = workingCommit?.parents[0] === commit.sha
    const incomingWorking = connectedWorkingBaseline && startsAtWorkingTree && lane === workingTrackLane
    const dormantBaselineNode = Boolean(
      reservedBaselineLane &&
      !reservedBaselineConnected &&
      commit.sha === baseline &&
      before[lane] === reservedBaselineLane &&
      !startsAtWorkingTree,
    )
    const incoming =
      (incomingLanes.includes(lane) && (hasEarlierTrack || startsAtWorkingTree) && !dormantBaselineNode) ||
      (continuation && output.length === 0)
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
      // Reuse an active lane when a merge parent is already tracked. Duplicating
      // that SHA creates a short extra branch segment that ends at the next node.
      const matchingParentLane = parentIndex === 0 ? -1 : next.findIndex(path => path?.sha === parent)
      const open = next.indexOf(null)
      const target = parentIndex === 0 ? lane : matchingParentLane >= 0 ? matchingParentLane : open === -1 ? next.length : open
      if (!next[target]) {
        const pathColorLane = parentIndex === 0 ? colorLane : nextGraphColorLane(next)
        next[target] = { sha: parent, colorLane: pathColorLane }
      }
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
    const connectsReservedBaseline = Boolean(
      reservedBaselineLane &&
      rawParentLanes.some(parentLane => next[parentLane] === reservedBaselineLane),
    )
    const edges = before.flatMap((path, from): GraphEdge[] => {
      if (!path || consumedLanes.has(from) || next[from] !== path) return []
      // The selected HEAD lane is only a reservation until a visible parent edge or
      // a connected working-tree path reaches it. Drawing it earlier creates a false
      // segment above HEAD when no visible path connects to the checked-out commit.
      if (path === reservedBaselineLane && !reservedBaselineConnected) return []
      const to = laneMap.get(from)
      return to === undefined ? [] : [{
        from,
        to,
        colorLane: path.colorLane,
        dashed: false,
        ...(connectedWorkingBaseline && from === workingTrackLane ? { working: true } : {}),
      }]
    })
    edges.push(...parentEdges)

    output.push({
      commit,
      lane,
      colorLane,
      incoming,
      ...(incomingWorking ? { incomingWorking: true } : {}),
      incomingEdges,
      edges,
      width: Math.max(activeLaneCount(before), compacted.length, lane + 1, 1),
    })
    // A malformed or unusually wide graph must not let a long history grow without bound.
    lanes = compacted.slice(0, 64)
    if (connectsReservedBaseline) reservedBaselineConnected = true
  }

  const rows = ascending ? output.reverse() : output
  if (!workingCommit) return { rows, lanes }

  const headRowIndex = rows.findIndex(row => row.commit.sha === workingCommit.parents[0])
  const headRow = headRowIndex >= 0 ? rows[headRowIndex] : undefined
  const canConnectWorkingPath = canConnectWorkingBaseline
  const workingRow: GraphLayoutRow = {
    commit: workingCommit,
    lane: 0,
    colorLane: headRow?.colorLane ?? 0,
    incoming: false,
    incomingEdges: [],
    edges: workingCommit.parents[0] && canConnectWorkingPath
      ? [{
          from: 0,
          to: headRow?.lane ?? 0,
          colorLane: headRow?.colorLane ?? 0,
          dashed: false,
          fromNode: true,
        }]
      : [],
    width: headRow?.width ?? Math.max(1, ...rows.map(row => row.width)),
  }
  return { rows: [workingRow, ...rows], lanes }
}

export function layoutGitGraph(
  commits: GitGraphCommit[],
  ascending: boolean,
  filtered: boolean,
  continuation = false,
  baselineSha = '',
): GraphLayoutRow[] {
  return layoutGitGraphWithState(commits, ascending, filtered, continuation, [], baselineSha).rows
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
