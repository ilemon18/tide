import { expect, it } from 'vitest'
import { fileLabel, nextOutstanding, outsideStaged, reviewProgress, turnFileScope } from './agentTurnChanges'
import type { AgentTurnChanges } from './ipc'

const changes: AgentTurnChanges = {
  snapshot: { worktree: 'tree' }, additions: 0, deletions: 0, truncated: false,
  files: ['a', 'b', 'c', 'd'].map(path => ({ path, status: 'M' as const, additions: 0, deletions: 0, binary: false })),
}

it('uses original indices and excludes undone files from the review total', () => {
  const state = { ...changes, reviewedPaths: ['b', 'c', 'b', 'unrelated'], revertedPaths: ['c'] }
  expect(reviewProgress(state)).toEqual({ pending: [0, 3], total: 3, reviewed: 1 })
  expect(reviewProgress({ ...state, revertedAt: 12 })).toEqual({ pending: [], total: 0, reviewed: 0 })
  expect(fileLabel({ path: changes.files[0].path, oldPath: 'before' })).toBe('before → a')
})

it('advances after the current file and wraps without choosing it again', () => {
  expect(nextOutstanding([0, 2, 3], 0)).toBe(2)
  expect(nextOutstanding([0, 2, 3], 3)).toBe(0)
  expect(nextOutstanding([2], 2)).toBeUndefined()
  expect(nextOutstanding([], 1)).toBeUndefined()
})

it('matches literal paths on both sides of a rename and counts staged work outside the list', () => {
  const rename = { ...changes.files[0], status: 'R' as const, oldPath: 'before', path: '[a]' }
  const scope = turnFileScope({ ...changes, files: [rename, ...changes.files.slice(1)], revertedPaths: ['b'] })
  expect(scope.includes({ path: 'before', status: 'D' })).toBe(true)
  expect(scope.includes({ path: '[a]', status: '?' })).toBe(true)
  expect(scope.includes({ path: 'a', status: 'M' })).toBe(false)
  expect(scope.includes({ path: 'b', status: 'M' })).toBe(false)
  expect(scope.includes({ path: 'c/x', status: 'M' })).toBe(false)
  expect(scope.includes({ path: '[a]', status: 'R', oldPath: 'outside' })).toBe(false)
  expect(scope.includes({ path: '[a]', status: 'R' })).toBe(false)
  expect(outsideStaged({ staged: [rename, { path: 'b', status: 'A' }], stagedOutsideRoot: 2 }, scope)).toBe(3)
  expect(turnFileScope({ ...changes, revertedAt: 5 }).files).toEqual([])
})

it('rejects review notes outside the turn and preserves deletion anchors', async () => {
  const { validNotes } = await import('./reviewNotes')
  const row = {oldLine:4, newLine:null, oldText:'remove()', newText:null, changed:true}
  const note = {path:'a', rows:[row], text:'Why remove this?', resolved:false}
  expect(validNotes([note], ['a'])).toBe(true)
  expect(validNotes([note], ['b'])).toBe(false)
  expect(validNotes([{...note,rows:[]}], ['a'])).toBe(false)
  expect(validNotes([{...note,rows:[{...row,oldText:'x'.repeat(25000)}]}], ['a'])).toBe(false)
  expect(validNotes([{...note,rows:[null]}], ['a'])).toBe(false)
})

it('links sent feedback through a rename without transferring ownership to a later patch', async () => {
  const { followNotes } = await import('./reviewNotes')
  const note = {path:'a',rows:[],text:'Review',resolved:false}
  const rows: import('../store/agent').AgentMessage[] = [
    {id:'before',role:'assistant',at:1,changes:{...changes,notes:[note]}},
    {id:'sent',role:'user',at:2,attachments:[{kind:'pasted-text',id:'p',label:'',capturedAt:2,sourceRoot:'/r',
      text:JSON.stringify({reviewMessageId:'before',notes:[note]})}]},
    {id:'after',role:'assistant',at:3,changes:{...changes,files:[{...changes.files[0],oldPath:'a',status:'R',path:'z'}]}},
  ]
  expect(followNotes(rows,'after')).toEqual([{owner:'before',index:0,path:'z',note,sent:'sent'}])
  note.resolved = true
  expect(followNotes(rows,'after')).toEqual([])
})
