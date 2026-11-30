import { expect, it } from 'vitest'
import { layoutGitGraph } from './gitGraphLayout'
import type { GitGraphCommit } from './ipc'
const commit = (sha: string, parents: string[]): GitGraphCommit => ({ sha, parents, author: '', email: '', subject: sha, time: 0 })
it('keeps merge lanes connected and produces the same graph when date order reverses', () => {
  const commits = [commit('merge', ['main', 'feature']), commit('main', ['base']), commit('feature', ['base']), commit('base', [])]
  const descending = layoutGitGraph(commits, false, false)
  expect(descending[0].edges).toHaveLength(2)
  expect(descending[2].lane).toBe(1)
  expect(descending[2].edges.some(edge => edge.to === 0)).toBe(true)
  expect(layoutGitGraph([...commits].reverse(), true, false).reverse()).toEqual(descending)
})
it('marks unresolved ancestry in filtered history without synthesizing commits', () => {
  const rows = layoutGitGraph([commit('tip', ['hidden'])], false, true)
  expect(rows).toHaveLength(1)
  expect(rows[0].edges[0].dashed).toBe(true)
})
it('omits lines above new tips and below the root, retaining incoming root connections', () => {
  const rows = layoutGitGraph([commit('tip', ['base']), commit('side', ['base']), commit('base', [])], false, false)
  expect(rows[0].incoming).toBe(false)
  expect(rows[1].incoming).toBe(false)
  expect(rows[0].edges.every(edge => edge.fromNode)).toBe(true)
  expect(rows[2].incoming).toBe(true)
  expect(rows[2].edges).toHaveLength(0)
})
it('connects the working node to HEAD even when another branch has a newer tip', () => {
  const rows = layoutGitGraph([commit('*', ['head']), commit('newer', ['base']), commit('head', ['base']), commit('base', [])], false, false)
  expect(rows[0].lane).toBe(rows[2].lane)
  expect(rows[2].incoming).toBe(true)
  expect(rows[1].incoming).toBe(false)
  expect(layoutGitGraph([commit('page', ['parent'])], false, false, true)[0].incoming).toBe(true)
})
