import { describe, expect, it } from 'vitest'
import { attachmentBytes, pastedTextLineCount, serializeAttachments, serializeInlineAttachments, snapshotAgentDraft, validateAttachments } from './agentContext'
import { expandPasteTokens, hasAgentDraftContent, insertPasteToken, pasteParts, pasteReferences, pasteToken, removePasteToken, topAttachments } from './agentPaste'
import type { AgentContextAttachment } from './ipc'
import { budget, setMemoryProfile } from './memoryBudget'

const attachment = (patch: Partial<AgentContextAttachment> = {}): AgentContextAttachment => ({
  id: 'context-1', kind: 'terminal-selection', sourceRoot: '/repo', capturedAt: 1,
  label: 'Terminal 1', startupRel: '', text: 'error', ...patch,
} as AgentContextAttachment)

describe('context snapshots', () => {
  it('counts UTF-8 bytes and rejects invalid roots, paths, dates and duplicate ids', () => {
    expect(attachmentBytes([attachment({ text: '\u4e2d\ud83d\ude42' })])).toBe(7)
    expect(validateAttachments('/other', [attachment()])).toBe('agent.context.invalid')
    for (const startupRel of ['../escape', '/absolute', 'a\\b', 'C:/file', 'a\0b']) {
      expect(validateAttachments('/repo', [attachment({ startupRel })])).toBe('agent.context.invalid')
    }
    expect(validateAttachments('/repo', [attachment(), attachment()])).toBe('agent.context.invalid')
    expect(validateAttachments('/repo', [attachment({ capturedAt: NaN })])).toBe('agent.context.invalid')
  })

  it('accepts pasted text and counts physical lines without a trailing blank', () => {
    const pasted: AgentContextAttachment = {
      id: 'paste-1', kind: 'pasted-text', sourceRoot: '/repo', capturedAt: 1,
      label: 'Pasted text', text: 'one\r\ntwo\nthree\n',
    }
    expect(pastedTextLineCount(pasted.text)).toBe(3)
    expect(validateAttachments('/repo', [pasted])).toBeNull()
    expect(serializeAttachments([pasted])).toContain('Pasted text (3 lines)')
    expect(serializeAttachments([pasted])).toContain('one\r\ntwo\nthree\n')
  })

  it('accepts a file attachment with or without inline content and serializes each shape', () => {
    const pathOnly: AgentContextAttachment = {
      id: 'file-1', kind: 'file', sourceRoot: '/repo', capturedAt: 1,
      label: 'doc.md', path: '/Users/me/Downloads/doc.md', text: '',
    }
    const inline: AgentContextAttachment = { ...pathOnly, id: 'file-2', text: '# Spec\nbody' }
    expect(validateAttachments('/repo', [pathOnly, inline])).toBeNull()
    // A path-only file emits no body, so the model does not read an empty snapshot
    expect(serializeAttachments([pathOnly])).toContain('(attachment)')
    expect(serializeAttachments([pathOnly])).not.toContain('(attachment)\n')
    // An inline file carries its content, because its path may sit outside the agent's sandbox
    expect(serializeAttachments([inline])).toContain('content below')
    expect(serializeAttachments([inline])).toContain('# Spec\nbody')
  })

  it('accepts exact limits and rejects count, per-item and combined overflow without truncating', () => {
    const max = 'x'.repeat(budget.agentAttachmentBytes())
    const items = Array.from({ length: 4 }, (_, index) => attachment({ id: String(index), text: max }))
    expect(validateAttachments('/repo', items)).toBeNull()
    expect(validateAttachments('/repo', [...items, attachment({ id: 'extra' })])).toBe('agent.context.limit')
    expect(validateAttachments('/repo', [attachment({ text: max + 'x' })])).toBe('agent.context.limit')
    expect(validateAttachments('/repo', Array.from({ length: 9 }, (_, index) => attachment({ id: String(index) })))).toBe('agent.context.limit')
    expect(items[0].text).toHaveLength(budget.agentAttachmentBytes())
  })

  it('copies every mutable draft array and retains exact captured text in copies', () => {
    const original = { text: 'Explain', mentions: [{ rel: 'a.ts', isDir: false }],
      skills: [{ name: 'skill', path: 'SKILL.md', source: 'project' as const }], attachments: [attachment()] }
    const snapshot = snapshotAgentDraft(original)
    original.attachments[0].text = 'changed'
    original.mentions[0].rel = 'b.ts'
    original.skills[0].name = 'changed'
    expect(snapshot.attachments?.[0].text).toBe('error')
    expect(snapshot.mentions[0].rel).toBe('a.ts')
    expect(snapshot.skills?.[0].name).toBe('skill')
    expect(serializeAttachments(snapshot.attachments)).toContain('error')
    expect(serializeAttachments(snapshot.attachments)).toContain('startup location: .')
  })

  it('reads the window budget from the active memory profile', () => {
    setMemoryProfile('light'); expect(budget.agentUnsentAttachmentBytes()).toBe(512 * 1024)
    setMemoryProfile('normal'); expect(budget.agentUnsentAttachmentBytes()).toBe(1024 * 1024)
  })
})

describe('inline paste tokens', () => {
  const pasted: AgentContextAttachment = {
    id: 'paste-1', kind: 'pasted-text', sourceRoot: '/repo', capturedAt: 1,
    label: 'Pasted text', text: 'one\ntwo',
  }

  it('inserts, finds, expands and removes stable placeholders', () => {
    const token = pasteToken(pasted.id)
    const text = insertPasteToken('before after', pasted.id, 7)
    expect(text).toBe(`before ${token}after`)
    expect(pasteParts(text, [pasted])).toEqual([
      { kind: 'text', text: 'before ' },
      { kind: 'paste', attachment: pasted },
      { kind: 'text', text: 'after' },
    ])
    expect(pasteReferences(text, [pasted])).toBe('before [Pasted text #1]after')
    expect(expandPasteTokens(text, [pasted])).toBe('before one\ntwoafter')
    expect(removePasteToken(text, pasted.id)).toBe('before after')
  })

  it('keeps inline snapshots out of the top attachment strip and copy metadata', () => {
    const text = `prefix ${pasteToken(pasted.id)} suffix`
    expect(topAttachments(text, [pasted])).toEqual([])
    expect(topAttachments('legacy', [pasted])).toEqual([pasted])
    expect(serializeInlineAttachments(text, [pasted])).toBe('')
    expect(serializeInlineAttachments('legacy', [pasted])).toContain('one\ntwo')
  })

  it('treats placeholders and legacy attachments as sendable content', () => {
    expect(hasAgentDraftContent({ text: '', mentions: [], attachments: [pasted] })).toBe(true)
    expect(hasAgentDraftContent({ text: pasteToken(pasted.id), mentions: [], attachments: [pasted] })).toBe(true)
    expect(hasAgentDraftContent({ text: '  ', mentions: [] })).toBe(false)
  })
})
