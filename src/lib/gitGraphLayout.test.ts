import { expect, it } from 'vitest'
import {
  createGraphPathWindow,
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
  layoutGitGraphWithState,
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

it.each([false, true])('reuses overlapping paths while scrolling in ascending=%s order', ascending => {
  const history = Array.from({ length: 20 }, (_, i) => commit(String(i), i === 19 ? [] : [String(i + 1)]))
  const rows = layoutGitGraph(ascending ? history.reverse() : history, ascending, false)
  const all = graphRowPathsByRow(rows, ascending, 28)
  const visible = createGraphPathWindow(rows, ascending, 28)
  const first = visible(3, 8, false)
  const overlap = visible(4, 9, false)
  expect(overlap).toEqual(graphVisiblePaths(all, 4, 9, 28, false))
  const shared = first.find(path => path.minY === 5 * 28)!
  expect(overlap).toContain(shared)
  expect(visible(17, 20, false)).toEqual(graphVisiblePaths(all, 17, 20, 28, false))
  const back = visible(3, 8, false)
  expect(back).toEqual(first)
  expect(back).not.toContain(shared)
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

it('does not draw the reserved baseline lane before newer branch tips reach it', () => {
  const commits = [
    commit('origin-test', ['head']),
    commit('origin-ops', ['head']),
    commit('head', ['base']),
    commit('base', []),
  ]

  for (const ascending of [false, true]) {
    const input = ascending ? [...commits].reverse() : commits
    const { rows } = layoutGitGraphWithState(input, ascending, false, false, [], 'head')
    const pathsByRow = graphRowPathsByRow(rows, ascending, 28)
    const tipIndex = rows.findIndex(row => row.commit.sha === 'origin-test')
    const headIndex = rows.findIndex(row => row.commit.sha === 'head')

    expect(rows[tipIndex].lane).toBe(1)
    expect(pathsByRow[tipIndex].some(path => path.id.startsWith('through:') && path.colorLane === 0)).toBe(false)
    expect(rows[headIndex].incoming).toBe(false)
    expect(rows[headIndex].incomingEdges.map(edge => edge.from)).toEqual([1, 2])
    expect(pathsByRow[headIndex].filter(path => path.id.startsWith('incoming:head:')).map(path => path.startLane)).toEqual([1, 2])
  }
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

it('continues the working-tree lane through newer refs until checked-out HEAD', () => {
  const rows = layoutGitGraph([
    commit('*', ['head']),
    commit('tip', ['middle']),
    commit('middle', ['head']),
    commit('head', ['base']),
    commit('base', []),
  ], false, false, false, 'head')
  const pathsByRow = graphRowPathsByRow(rows, false, 28)
  const working = pathsByRow[0].find(path => path.working)!
  const tipPath = pathsByRow[1].find(path => path.id === `through:tip:0:0`)!
  const middlePath = pathsByRow[2].find(path => path.id === `through:middle:0:0`)!
  const headIndex = rows.findIndex(row => row.commit.sha === 'head')
  const headPath = pathsByRow[headIndex].find(path => path.id === `incoming:head:0`)!

  expect([working, tipPath, middlePath, headPath].every(path => path.working)).toBe(true)
  expect(working.endY).toBe(tipPath.startY)
  expect(working.endLane).toBe(tipPath.startLane)
  expect(tipPath.endY).toBe(middlePath.startY)
  expect(tipPath.endLane).toBe(middlePath.startLane)
  expect(middlePath.endY).toBe(headPath.startY)
  expect(middlePath.endLane).toBe(headPath.startLane)
  expect(working.endLane).toBe(rows[headIndex].lane)
  const visiblePaths = graphVisiblePaths(pathsByRow, 1, headIndex + 1, 28, true)
  expect(createGraphPathWindow(rows, false, 28)(1, headIndex + 1, true)).toEqual(visiblePaths)
  expect(visiblePaths.indexOf(working)).toBeLessThan(visiblePaths.indexOf(tipPath))
})

it('keeps the uncommitted connector continuous when HEAD is beyond the loaded page', () => {
  const sideHistory = Array.from({ length: 6 }, (_, index) =>
    commit(`side-${index}`, [index < 5 ? `side-${index + 1}` : 'base']),
  )
  const rows = layoutGitGraph(
    [commit('*', ['head']), ...sideHistory.slice(0, 4)],
    false,
    false,
    false,
    'head',
  )
  const pathsByRow = graphRowPathsByRow(rows, false, 28)
  const workingPaths = pathsByRow.flat().filter(path => path.working)

  expect(workingPaths).toHaveLength(5)
  expect(workingPaths[0].id).toBe('edge:*:0')
  expect(workingPaths[0].startY).toBe(14)
  expect(workingPaths[0].endY).toBe(28)
  for (const [index, path] of workingPaths.slice(1).entries()) {
    const previous = workingPaths[index]
    expect(previous.endY).toBe(path.startY)
    expect(previous.endLane).toBe(path.startLane)
    expect(path.startLane).toBe(0)
    expect(path.endLane).toBe(0)
  }

  const completeRows = layoutGitGraph(
    [commit('*', ['head']), ...sideHistory, commit('head', ['base']), commit('base', [])],
    false,
    false,
    false,
    'head',
  )
  const completePaths = graphRowPathsByRow(completeRows, false, 28).flat().filter(path => path.working)
  expect(completePaths).toHaveLength(sideHistory.length + 2)
  expect(completePaths.at(-1)?.id).toBe('incoming:head:0')
  for (const [index, path] of completePaths.slice(1).entries()) {
    const previous = completePaths[index]
    expect(previous.endY).toBe(path.startY)
    expect(previous.endLane).toBe(path.startLane)
  }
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

it('keeps the working row first and disconnected when oldest-first', () => {
  const rows = layoutGitGraph([
    commit('base', []),
    commit('head', ['base']),
    commit('*', ['head']),
  ], true, false, false, 'head')
  const pathsByRow = graphRowPathsByRow(rows, true, 28)
  const headIndex = rows.findIndex(row => row.commit.sha === 'head')
  const workingIndex = rows.findIndex(row => row.commit.sha === '*')

  expect(rows.map(row => row.commit.sha)).toEqual(['*', 'base', 'head'])
  expect(workingIndex).toBe(0)
  expect(headIndex).toBe(2)
  expect(rows[workingIndex].edges).toEqual([])
  expect(pathsByRow.flat().some(path => path.working)).toBe(false)
})

it('keeps an unconnected working marker before a partial oldest-first page without reserving a missing HEAD lane', () => {
  const rows = layoutGitGraph([
    commit('*', ['unloaded-head']),
    commit('oldest-page-tip', []),
  ], true, false, true, 'unloaded-head')
  const paths = graphRowPathsByRow(rows, true, 28).flat()

  expect(rows.map(row => row.commit.sha)).toEqual(['*', 'oldest-page-tip'])
  expect(rows[0]).toMatchObject({ commit: { sha: '*' }, edges: [], lane: 0 })
  expect(rows[1]).toMatchObject({ lane: 0, colorLane: 0, width: 1 })
  expect(paths.some(path => path.id.startsWith('through:'))).toBe(false)
})

it('continues only lanes carried across a page boundary', () => {
  const unrelatedSeed = layoutGitGraphWithState([commit('unrelated-newer-tip', [])], false, false, false, [], 'head')
  const unrelatedPage = layoutGitGraphWithState([commit('finished-tip', [])], false, false, false, unrelatedSeed.lanes, 'head')
  expect(unrelatedPage.rows[0]).toMatchObject({ commit: { sha: 'finished-tip' }, incoming: false })

  const connectedSeed = layoutGitGraphWithState([commit('newer-child', ['tip'])], false, false, false, [], 'tip')
  const connectedPage = layoutGitGraphWithState([
    commit('tip', ['base']),
    commit('base', []),
  ], false, false, false, connectedSeed.lanes, 'tip')
  expect(connectedPage.rows[0]).toMatchObject({ commit: { sha: 'tip' }, incoming: true })
})

it('replays a deep page from its lane seed identically in both date orders', () => {
  const commits: GitGraphCommit[] = []
  for (let group = 0; group < 300; group++) {
    commits.push(
      commit(`merge-${group}`, [`main-${group}`, `side-${group}`]),
      commit(`main-${group}`, [`shared-${group}`]),
      commit(`side-${group}`, [`shared-${group}`]),
      commit(`shared-${group}`, [`settle-${group}`]),
      commit(`settle-${group}`, group < 299 ? [`merge-${group + 1}`] : []),
    )
  }

  const offset = 1001
  const pageSize = 200
  const pageCommits = commits.slice(offset, offset + pageSize)
  const prefix = layoutGitGraphWithState(commits.slice(0, offset), false, false)
  const newestFull = layoutGitGraphWithState(commits, false, false)
  const newestPage = layoutGitGraphWithState(pageCommits, false, false, false, prefix.lanes)

  expect(newestPage.rows).toEqual(newestFull.rows.slice(offset, offset + pageSize))

  const oldestFull = layoutGitGraphWithState([...commits].reverse(), true, false)
  const oldestPage = layoutGitGraphWithState(
    [...pageCommits].reverse(),
    true,
    false,
    false,
    prefix.lanes,
  )
  const oldestOffset = commits.length - offset - pageSize

  expect(oldestPage.rows).toEqual(oldestFull.rows.slice(oldestOffset, oldestOffset + pageSize))
})
