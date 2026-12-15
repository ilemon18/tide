import { describe, expect, it } from 'vitest'
import type { AgentMessage } from '../store/agent'
import { buildReplyCarryContext, replyExcerpt, serializeReplyQuote } from './agentReplyContext'

const message = (id: string, role: 'user' | 'assistant', text: string, extra: Partial<AgentMessage> = {}): AgentMessage => ({
  id, role, at: 1, text, ...extra,
})

describe('agent reply context', () => {
  it('quotes a compact single-line excerpt and renders a provider-safe blockquote', () => {
    const reply = message('a1', 'assistant', '', {
      items: [{ id: 't', type: 'text', text: `  first   line\nsecond line ${'x'.repeat(500)}` }],
    })
    expect(replyExcerpt(reply)).toMatch(/^first line second line x+…$/)
    expect(serializeReplyQuote({ messageId: 'a1', author: 'assistant', text: 'one\ntwo' }))
      .toBe('Assistant wrote:\n> one\n> two')
  })

  it('carries only visible user and assistant text, keeping the newest turns under the cap', () => {
    const messages = [
      message('u1', 'user', 'older request '.repeat(20)),
      message('a1', 'assistant', '', { items: [{ id: 'tool', type: 'tool', text: '', title: 'Bash', output: 'noise' }] }),
      message('u2', 'user', 'latest request'),
      message('a2', 'assistant', '', { items: [{ id: 'text', type: 'text', text: 'latest answer' }] }),
    ]
    const context = buildReplyCarryContext(messages, 240)!
    expect(context).toContain('latest request')
    expect(context).toContain('latest answer')
    expect(context).not.toContain('Bash')
    expect(context).toContain('Earlier turns were omitted')
    expect(Array.from(context).length).toBeLessThan(360)
  })
})
