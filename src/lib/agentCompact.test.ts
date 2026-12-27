import { expect, it } from 'vitest'
import type { AgentMessage } from '../store/agent'
import { buildCompactPrompt, compactInstruction } from './agentCompact'

function user(text: string, extra: Partial<AgentMessage> = {}): AgentMessage {
  return { id: `u-${text.slice(0, 8)}`, role: 'user', at: 0, text, mentions: [], ...extra }
}

function reply(items: NonNullable<AgentMessage['items']>): AgentMessage {
  return { id: `a-${Math.random()}`, role: 'assistant', at: 0, items }
}

it('keeps the newest exchanges, which is where the task in progress lives', () => {
  const messages = [
    user('oldest turn'),
    reply([{ id: 't1', type: 'text', text: 'oldest answer' }]),
    user('latest turn'),
    reply([{ id: 't2', type: 'text', text: 'latest answer' }]),
  ]
  // Budget fits roughly the last two entries
  const prompt = buildCompactPrompt(messages, 80)
  expect(prompt).toContain('latest turn')
  expect(prompt).toContain('latest answer')
  expect(prompt).not.toContain('oldest turn')
  // Chronological order survives: a summary reads the conversation forwards
  expect(prompt.indexOf('latest turn')).toBeLessThan(prompt.indexOf('latest answer'))
})

it('drops tool output, which is what blew the budget in the first place', () => {
  const messages = [
    user('do the thing'),
    reply([
      { id: 'tool-1', type: 'tool', text: '', title: 'Read src/app.ts', detail: 'x', output: 'x'.repeat(50_000) },
      { id: 'text-1', type: 'text', text: 'Changed src/app.ts' },
    ]),
  ]
  const prompt = buildCompactPrompt(messages, 4_000)
  expect(prompt).toContain('Read src/app.ts')
  expect(prompt).toContain('Changed src/app.ts')
  expect(prompt.length).toBeLessThan(4_000)
})

it('carries attachment text but never a path-only attachment', () => {
  const messages = [
    user('see attached', {
      attachments: [
        { id: 'f1', kind: 'file', sourceRoot: '/repo', capturedAt: 1, label: 'spec.md', path: '/tmp/spec.md', text: 'SPEC BODY' },
        { id: 'f2', kind: 'file', sourceRoot: '/repo', capturedAt: 1, label: 'shot.png', path: '/tmp/shot.png', text: '' },
      ],
    }),
  ]
  const prompt = buildCompactPrompt(messages, 4_000)
  expect(prompt).toContain('SPEC BODY')
  // The image path would point at a file the fresh session has no reason to open
  expect(prompt).not.toContain('/tmp/shot.png')
})

it('keeps a head of the newest message when it alone exceeds the budget', () => {
  // Dropping it entirely would lose the request the summary must preserve
  const prompt = buildCompactPrompt([user('TASK: ' + 'y'.repeat(5_000))], 500)
  expect(prompt).toContain('TASK:')
  expect(prompt.length).toBeLessThanOrEqual(500)
})

it('counts both newlines between messages and keeps Unicode code points intact', () => {
  const messages = [user('a'), user('🌊b')]
  expect(buildCompactPrompt(messages, 17)).toBe('User: a\n\nUser: 🌊b')
  expect(buildCompactPrompt(messages, 16)).toBe('User: 🌊b')
  expect(buildCompactPrompt(messages, 7)).toBe('User: 🌊')
})

it('skips the empty assistant turn this compact run just created', () => {
  const prompt = buildCompactPrompt([user('only turn'), reply([])], 4_000)
  expect(prompt).toBe('User: only turn')
})

it('returns nothing when the transcript holds no text to summarize', () => {
  expect(buildCompactPrompt([reply([])], 4_000)).toBe('')
  expect(buildCompactPrompt([], 4_000)).toBe('')
})

it('states what must survive and what must not happen', () => {
  const instruction = compactInstruction('User: hi')
  // The summary is what the next session inherits, so the task and its remaining steps must be named
  for (const keep of ['task', 'decisions', 'constraints', 'completed work', 'remaining steps']) {
    expect(instruction).toContain(keep)
  }
  // A read-only summary turn must not be tempted into finishing the work
  expect(instruction).toContain('Do not modify files')
  expect(instruction).toContain('User: hi')
})