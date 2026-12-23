import { describe, expect, it } from 'vitest'
import { buildAgentPrompt, type AgentDraft } from './agentCommand'
import { unsentAttachmentBytes } from './agentContext'
import { contextEntries, formatContextBytes, previewRequest, withoutContext } from './agentContextPreview'
import { pasteToken } from './agentPaste'
import type { AgentContextAttachment } from './ipc'

const paste = (id: string, text = '中🙂'): AgentContextAttachment => ({
  kind: 'pasted-text', id, text, capturedAt: 1, sourceRoot: '/repo', label: 'Pasted text',
})
const skill = { name: 'example', source: 'project' as const, path: '/repo/example/SKILL.md' }
const quote = { messageId: 'm', author: 'assistant' as const, text: '引文🙂' }

describe('draft context', () => {
  it('orders attachment text by UTF-8 bytes and keeps path-only payloads visible', () => {
    const draft = { text: '', mentions: [], attachments: [
      { ...paste('f', ''), kind: 'file' as const, path: '/repo/a.png', label: 'a.png' },
      paste('small', 'hello'), paste('large'),
    ] }
    expect(contextEntries(draft)).toMatchObject([
      { key: 'attachment:large', bytes: 7 }, { key: 'attachment:small', bytes: 5 }, { key: 'attachment:f', bytes: 0 },
    ])
    expect(unsentAttachmentBytes({ a: draft }, { b: [draft, draft] })).toBe(36)
    expect(formatContextBytes(1536)).toBe('1.5 KiB')
  })

  it('distinguishes paths, ranges, revisions, and the last remaining copy', () => {
    const file = { ...paste('a'), kind: 'file' as const, path: '/repo/a' }
    const editor = { ...paste('d'), kind: 'editor-selection' as const, rel: 'a', unsaved: true,
      startLine: 1, startColumn: 1, endLine: 1, endColumn: 4 }
    const draft = { text: '', mentions: [], attachments: [
      file, { ...file, id: 'b', path: '/repo/b' }, { ...file, id: 'c', capturedAt: 3 },
      editor, { ...editor, id: 'e', startColumn: 2 }, { ...editor, id: 'f', text: 'changed' },
    ] }
    expect(contextEntries(draft).filter(row => row.duplicate).map(row => row.key)).toEqual(['attachment:c'])
    expect(contextEntries(draft, new Set(['attachment:a'])).some(row => row.duplicate)).toBe(false)
  })

  it('keeps positional pastes, removes only selected references and renumbers the rest', () => {
    const draft: AgentDraft = {
      text: 'a' + pasteToken('x') + 'b' + pasteToken('y') + 'c', command: 'review', commandOption: 'branch',
      mentions: [{ rel: 'src', isDir: true }, { rel: 'src', isDir: true }],
      attachments: [paste('legacy'), paste('y'), paste('x')], skills: [skill, skill], quote,
    }
    const original = structuredClone(draft)
    expect(contextEntries(draft).filter(row => row.duplicate).map(row => row.key))
      .toEqual(['attachment:legacy', 'mention:1', 'skill:1'])
    const selection = new Set(['attachment:x', 'attachment:legacy', 'mention:1', 'skill:0', 'quote'])
    expect(contextEntries(draft, selection).find(row => row.key === 'attachment:y')).toMatchObject({ inline: 1 })
    const next = withoutContext(draft, selection)
    expect(next).toEqual({ ...draft, text: 'ab' + pasteToken('y') + 'c', quote: undefined,
      attachments: [paste('y')], mentions: [{ rel: 'src', isDir: true }], skills: [skill] })
    expect(draft).toEqual(original)
    const preview = previewRequest({ sessionId: null }, next)
    expect(preview.text).toBe('ab[Pasted text #1]c')
    expect(preview.request?.body).toContain('Review the changes on the current branch')
    expect(preview.request?.body).toContain(skill.path)
    expect(preview.request?.body).not.toContain('tide-paste')
  })

  it('counts request code points including a fresh summary, quote, carry and read-only instructions', () => {
    const chat = { sessionId: null, compactSummary: 'summary🙂', carryContext: 'carry🙂', planning: true }
    const draft = { text: '/review diff🙂', mentions: [], attachments: [paste('snapshot')], quote }
    const preview = previewRequest(chat, draft)
    const body = buildAgentPrompt({ ...draft, command: 'review', text: 'diff🙂' }, true)
    const prompt = 'Previous conversation summary:\nsummary🙂\n\n' + body
    expect(preview.request).toMatchObject({ planning: false, readOnly: true, requestPrompt: prompt,
      requestChars: Array.from(chat.carryContext + quote.text + prompt).length })
    expect(preview.request?.parts).toEqual({
      body: Array.from(body).length, summary: Array.from(prompt).length - Array.from(body).length, carry: 6, quote: 3,
    })
    expect(previewRequest({ ...chat, sessionId: 'active' }, draft).request?.requestPrompt).toBe(body)
    expect(previewRequest(chat, draft, true).request?.body).toContain('<plan>\n/review diff🙂')
  })

  it('does not show a normal request for local controls or empty drafts', () => {
    for (const text of ['/compact', '/plan', '/unknown', '/status', '  ']) {
      expect(previewRequest({ sessionId: null }, { text, mentions: [] }).request).toBeUndefined()
    }
    const preview = previewRequest({ sessionId: null }, { text: '', mentions: [], attachments: [paste('x')] })
    expect(preview.request?.requestChars).toBeGreaterThan(0)
  })
})
