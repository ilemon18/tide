import { expect, it } from 'vitest'
import {
  graphColumnWidthForLanes,
  graphEdgePath,
  graphIncomingEdgePath,
  graphLaneX,
  graphNodeCenterY,
  graphRowPathsByRow,
  graphVisiblePaths,
  graphTransitionPath,
  GRAPH_LANE_WIDTH,
  layoutGitGraph,
} from './gitGraphLayout'
import type { GitGraphCommit } from './ipc'

const commit = (sha: string, parents: string[]): GitGraphCommit => ({
  sha,
  parents,
  author: '',
  email: '',
  subject: sha,
  time: 0,
})

it('keeps real merge parents on separate paths until their shared commit', () => {
  const commits = [
    commit('merge', ['main', 'feature']),
    commit('main', ['base']),
    commit('feature', ['base']),
    commit('base', []),
  ]
  const rows = layoutGitGraph(commits, false, false, false, 'merge')

  expect(rows.map(row => [row.commit.sha, row.lane])).toEqual([
    ['merge', 0], ['main', 0], ['feature', 1], ['base', 0],
  ])
  expect(rows[0].edges.map(edge => [edge.from, edge.to, edge.colorLane])).toEqual([[0, 0, 0], [0, 1, 1]])
  expect(rows[2].edges).toContainEqual({ from: 1, to: 1, colorLane: 1, dashed: false, fromNode: true })
  expect(rows[3].incomingEdges).toContainEqual({ from: 1, to: 0, colorLane: 1, dashed: false, toNode: true })

  const ascending = layoutGitGraph([...commits].reverse(), true, false, false, 'merge')
  expect(new Map(ascending.map(row => [row.commit.sha, row.lane]))).toEqual(
    new Map(rows.map(row => [row.commit.sha, row.lane])),
  )
})

it('compresses a released lane on its own row while preserving the surviving path color', () => {
  const rows = layoutGitGraph(
    [commit('tip', ['short', 'long']), commit('short', []), commit('long', ['root']), commit('root', [])],
    false,
    false,
    false,
    'tip',
  )

  expect(rows[1].edges).toContainEqual({ from: 1, to: 0, colorLane: 1, dashed: false })
  expect(rows[2]).toMatchObject({ commit: { sha: 'long' }, lane: 0, colorLane: 1, incoming: true })
  expect(rows[2].edges[0]).toMatchObject({ from: 0, to: 0, colorLane: 1, fromNode: true })
})

it('marks the first row as a continuation and leaves filtered ancestry dashed', () => {
  const [row] = layoutGitGraph([commit('tip', ['missing'])], false, true, true)

  expect(row).toMatchObject({ incoming: true, lane: 0, colorLane: 0 })
  expect(row.edges).toContainEqual({ from: 0, to: 0, colorLane: 0, dashed: true, fromNode: true })
})

it('starts the working tree and checked-out baseline in lane zero', () => {
  const rows = layoutGitGraph(
    [commit('*', ['head']), commit('side', ['side-parent']), commit('head', ['base']), commit('base', [])],
    false,
    false,
    false,
    'head',
  )

  expect(rows[0]).toMatchObject({ commit: { sha: '*' }, lane: 0 })
  expect(rows.find(row => row.commit.sha === 'head')).toMatchObject({ lane: 0, incoming: true })
  expect(rows.find(row => row.commit.sha === 'side')).toMatchObject({ lane: 1 })
})

it('keeps a selected branch baseline left of the checked-out branch', () => {
  const rows = layoutGitGraph(
    [
      commit('main-tip', ['main-base']),
      commit('feature-tip', ['feature-base']),
      commit('main-base', []),
      commit('feature-base', []),
    ],
    false,
    false,
    false,
    'feature-tip',
  )

  expect(rows.find(row => row.commit.sha === 'feature-tip')).toMatchObject({ lane: 0, colorLane: 0 })
  expect(rows.find(row => row.commit.sha === 'main-tip')).toMatchObject({ lane: 1, colorLane: 1 })
})

it('uses a compact lane grid and one short curve for cross-lane transitions', () => {
  expect(GRAPH_LANE_WIDTH).toBe(11)
  expect(graphLaneX(0)).toBe(22)
  expect(graphLaneX(1) - graphLaneX(0)).toBe(GRAPH_LANE_WIDTH)
  expect(graphNodeCenterY(28)).toBe(14)
  expect(graphColumnWidthForLanes(1)).toBe(76)
  expect(graphColumnWidthForLanes(20)).toBe(251)
  expect(graphColumnWidthForLanes(30)).toBe(361)

  const edge = { from: 0, to: 2, colorLane: 2, dashed: false, fromNode: true }
  expect(graphEdgePath(edge, 28)).toBe(
    `M ${graphLaneX(0)} 14 C ${graphLaneX(0)} 19.32 ${graphLaneX(2)} 22.68 ${graphLaneX(2)} 28`,
  )
  expect(graphIncomingEdgePath({ ...edge, fromNode: undefined }, 28)).toBe(
    `M ${graphLaneX(0)} 0 C ${graphLaneX(0)} 5.32 ${graphLaneX(2)} 8.68 ${graphLaneX(2)} 14`,
  )
  expect(graphTransitionPath(1, 1, 14, 28)).toBe(`M ${graphLaneX(1)} 14 L ${graphLaneX(1)} 28`)
})

it('reuses an active merge-parent lane instead of drawing a duplicate terminal segment', () => {
  const rows = layoutGitGraph([
    commit('head', ['merge']),
    commit('side-tip', ['feature']),
    commit('merge', ['main', 'feature']),
    commit('main', ['base']),
    commit('feature', ['base']),
    commit('base', []),
  ], false, false, false, 'head')
  const merge = rows.find(row => row.commit.sha === 'merge')!

  expect(merge).toMatchObject({ lane: 0, width: 2 })
  expect(merge.edges.filter(edge => edge.fromNode).map(edge => [edge.from, edge.to])).toEqual([[0, 0], [0, 1]])
  expect(Math.max(...rows.map(row => row.width))).toBe(2)
})

it('joins the uncommitted connector to HEAD across the shared graph row boundary', () => {
  const rows = layoutGitGraph([
    commit('*', ['head']),
    commit('head', ['base']),
    commit('base', []),
  ], false, false, false, 'head')
  const pathsByRow = graphRowPathsByRow(rows, false, 28)
  const working = pathsByRow[0].find(path => path.working)!
  const headEntry = pathsByRow[1].find(path => path.id === 'incoming:head:0')!

  expect(working).toMatchObject({ startY: 14, endY: 28, startLane: 0, endLane: 0 })
  expect(working.endY).toBe(headEntry.startY)
  expect(working.endLane).toBe(headEntry.startLane)
  expect(graphVisiblePaths(pathsByRow, 1, 2, 28, true)).toContain(working)
})

it('does not draw a leading stub above the checked-out tip without a working-tree row', () => {
  const rows = layoutGitGraph([
    commit('head', ['base']),
    commit('base', []),
  ], false, false, false, 'head')
  const pathsByRow = graphRowPathsByRow(rows, false, 28)

  expect(rows[0]).toMatchObject({ commit: { sha: 'head' }, incoming: false })
  expect(pathsByRow.flat().some(path => path.id === 'incoming:head:0')).toBe(false)
  expect(pathsByRow[0].find(path => path.id === 'edge:head:0')).toMatchObject({
    fromSha: 'head',
    toSha: 'base',
    startY: 14,
    endY: 28,
  })

  const oldestFirstRows = layoutGitGraph([
    commit('base', []),
    commit('head', ['base']),
  ], true, false, false, 'head')
  const oldestFirstPaths = graphRowPathsByRow(oldestFirstRows, true, 28).flat()
  expect(oldestFirstRows.at(-1)).toMatchObject({ commit: { sha: 'head' }, incoming: false })
  expect(oldestFirstPaths.some(path => path.id === 'incoming:head:0')).toBe(false)
})

it('places the working row after HEAD and joins it from the opposite boundary when oldest-first', () => {
  const rows = layoutGitGraph([
    commit('base', []),
    commit('head', ['base']),
    commit('*', ['head']),
  ], true, false, false, 'head')
  const pathsByRow = graphRowPathsByRow(rows, true, 28)
  const headIndex = rows.findIndex(row => row.commit.sha === 'head')
  const workingIndex = rows.findIndex(row => row.commit.sha === '*')
  const working = pathsByRow[workingIndex].find(path => path.working)!
  const headEntry = pathsByRow[headIndex].find(path => path.id === 'incoming:head:0')!

  expect(rows.map(row => row.commit.sha)).toEqual(['base', 'head', '*'])
  expect(working.startY).toBe(workingIndex * 28 + 14)
  expect(working.endY).toBe((workingIndex * 28))
  expect(headEntry.startY).toBe(working.endY)
  expect(headEntry.startLane).toBe(working.endLane)
  expect(graphVisiblePaths(pathsByRow, headIndex, workingIndex + 1, 28, true)).toContain(working)
})
