// @vitest-environment jsdom
import { afterEach, expect, it, vi } from 'vitest'
import { budget } from './memoryBudget'
import { clearAgentWork, hasUnsentDraft, readAgentWork, writeAgentWork, type AgentWork } from './agentRecovery'
import { pasteToken } from './agentPaste'

const root = '/repo'
const work = (): AgentWork => ({
  draft: {
    text: 'Review ' + pasteToken('paste-a'), mentions: [{ rel: 'src', isDir: true }],
    command: 'review', commandOption: 'branch',
    quote: { messageId: 'reply', author: 'assistant', text: 'Earlier reply' },
    skills: [{ name: 'example', source: 'project', path: '/repo/example/SKILL.md' }],
    attachments: [
      { id: 'paste-a', kind: 'pasted-text', sourceRoot: root, text: 'pasted text', label: 'Text', capturedAt: 1 },
      { id: 'file-b', kind: 'file', sourceRoot: root, path: '/repo/b.png', text: '', label: 'b.png', capturedAt: 1 },
    ],
  },
  selection: { anchor: 6, head: 2 },
  queue: [
    { id: 'q-one', text: 'First', mentions: [] },
    { id: 'q-reset', text: '/new', action: 'reset-chat', mentions: [] },
    { id: 'q-last', text: 'Last', mentions: [] },
  ],
  paused: true,
})

afterEach(() => { vi.restoreAllMocks(); localStorage.clear() })

it('round-trips the complete unsent draft and ordered queue and binds them to their chat and root', () => {
  const before = work()
  expect(writeAgentWork('chat-a', root, before)).toBe('saved')
  expect(readAgentWork('chat-a', root)).toEqual(before)
  expect(readAgentWork('chat-b', root)).toBeUndefined()
  expect(() => readAgentWork('chat-a', '/other')).toThrow()
  expect(hasUnsentDraft({ text: '', mentions: [], quote: before.draft?.quote })).toBe(true)
  expect(hasUnsentDraft({ text: '', mentions: [], command: 'plan' })).toBe(true)
  expect(writeAgentWork('chat-a', root, { queue: [], paused: false })).toBe('saved')
  expect(readAgentWork('chat-a', root)).toBeUndefined()
})

it('rejects damaged snapshots atomically instead of restoring a partial queue', () => {
  const raw = work()
  const key = 'tide.agent.recovery.v1:chat-a'
  for (const patch of [
    { v: 7 }, { id: 'other' }, { queue: [raw.queue[0], raw.queue[0]] },
    { queue: [{ ...raw.queue[0], action: 'unknown' }] },
    { queue: [{ ...raw.queue[0], action: 'reset-chat' }] },
    { draft: { ...raw.draft, mentions: [{ rel: '../secret', isDir: false }] } },
    { draft: { ...raw.draft, attachments: [] } },
    { draft: { ...raw.draft, commandOption: 'invalid' } },
    { draft: { ...raw.draft, attachments: [{ ...raw.draft!.attachments![0], sourceRoot: '/other' }] } },
    { selection: { anchor: 0, head: 1000 } },
  ]) {
    localStorage.setItem(key, JSON.stringify({ v: 1, id: 'chat-a', root, ...raw, ...patch }))
    expect(() => readAgentWork('chat-a', root)).toThrow()
  }
  localStorage.setItem(key, '{')
  expect(() => readAgentWork('chat-a', root)).toThrow()
})

it('distinguishes size, validation and storage failures without leaving a stale recovery copy', () => {
  expect(writeAgentWork('chat-a', root, work())).toBe('saved')
  const large = { ...work(), draft: { text: 'x'.repeat(budget.agentRecoveryChars()), mentions: [] } }
  expect(writeAgentWork('chat-a', root, large)).toBe('limit')
  expect(readAgentWork('chat-a', root)).toBeUndefined()
  const entries = Array.from({ length: budget.agentRecoveryQueue() + 1 }, (_, i) => ({
    id: 'item-' + i, text: 'later', mentions: [],
  }))
  expect(writeAgentWork('chat-a', root, { ...work(), queue: entries })).toBe('limit')
  expect(writeAgentWork('chat-a', root, work())).toBe('saved')
  expect(writeAgentWork('chat-a', root, { ...work(), queue: [entries[0], entries[0]] })).toBe('invalid')
  expect(readAgentWork('chat-a', root)).toBeUndefined()
  expect(writeAgentWork('chat-a', root, work())).toBe('saved')
  vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => { throw new Error('quota') })
  expect(writeAgentWork('chat-a', root, work())).toBe('storage')
  expect(readAgentWork('chat-a', root)).toBeUndefined()
})

it('clears only Agent copies and can retain the current tab list', () => {
  localStorage.setItem('other', 'keep')
  for (const id of ['chat-a', 'chat-b']) writeAgentWork(id, root, work())
  expect(clearAgentWork(new Set(['chat-b']))).toBe(true)
  expect(readAgentWork('chat-a', root)).toBeUndefined()
  expect(readAgentWork('chat-b', root)).toEqual(work())
  expect(clearAgentWork()).toBe(true)
  expect(localStorage.length).toBe(1)
  expect(localStorage.getItem('other')).toBe('keep')
})
