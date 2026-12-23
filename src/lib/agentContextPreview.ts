import { normalizeAgentDraft, parseAgentLocalCommand, prepareAgentRequest,
  type AgentDraft, type AgentPromptContext, type AgentSkillRef } from './agentCommand'
import { contextBytes } from './agentContext'
import { hasAgentDraftContent, pasteReferences, referencedPasteIds, removePasteToken } from './agentPaste'
import type { AgentContextAttachment, AgentMention, AgentReplyQuote } from './ipc'

export type ContextEntry = { key: string; duplicate: boolean } & (
  | { kind: 'attachment'; item: AgentContextAttachment; bytes: number; inline?: number }
  | { kind: 'mention'; item: AgentMention }
  | { kind: 'skill'; item: AgentSkillRef }
  | { kind: 'quote'; item: AgentReplyQuote }
)

/** Same text alone is insufficient. Keep a second source, a new revision or a different range. */
function sameSnapshot(a: AgentContextAttachment, b: AgentContextAttachment) {
  if (a.sourceRoot !== b.sourceRoot || a.label !== b.label || a.text !== b.text) return false
  switch (a.kind) {
    case 'file': return b.kind === a.kind && a.path === b.path
    case 'pasted-text': return b.kind === a.kind
    case 'terminal-selection': return b.kind === a.kind && a.startupRel === b.startupRel
    case 'editor-selection': return b.kind === a.kind && a.rel === b.rel && a.unsaved === b.unsaved &&
      a.startLine === b.startLine && a.endLine === b.endLine &&
      a.startColumn === b.startColumn && a.endColumn === b.endColumn
  }
}

function inlinePasteNumbers(draft: AgentDraft, removed: ReadonlySet<string>) {
  const attachments = draft.attachments ?? []
  const inline = new Map<string, number>()
  const pasted = new Set(attachments.filter(item => item.kind === 'pasted-text').map(item => item.id))
  let ordinal = 0
  for (const id of referencedPasteIds(draft.text)) {
    if (!pasted.has(id) || removed.has('attachment:' + id)) continue
    ordinal++
    if (!inline.has(id)) inline.set(id, ordinal)
  }
  return inline
}

/** Only inspect the open draft. Inline pastes can carry meaning at multiple positions. */
export function contextEntries(draft: AgentDraft, removed: ReadonlySet<string> = new Set()): ContextEntry[] {
  const attachments = draft.attachments ?? []
  const inline = inlinePasteNumbers(draft, removed)
  const rows: ContextEntry[] = attachments.map((item, index) => ({
    kind: 'attachment' as const, key: 'attachment:' + item.id, item, bytes: contextBytes(item.text),
    inline: inline.get(item.id),
    duplicate: !removed.has('attachment:' + item.id) && !inline.has(item.id) && attachments.some((other, i) =>
      (i < index || inline.has(other.id)) && !removed.has('attachment:' + other.id) && sameSnapshot(item, other)),
  })).sort((a, b) => b.bytes - a.bytes)
  if (draft.quote) rows.push({ kind: 'quote', key: 'quote', item: draft.quote, duplicate: false })
  const paths = new Set<string>()
  draft.mentions.forEach((item, i) => {
    const path = (item.isDir ? 'dir:' : 'file:') + item.rel
    const key = 'mention:' + i
    rows.push({ kind: 'mention', key, item, duplicate: !removed.has(key) && paths.has(path) })
    if (!removed.has(key)) paths.add(path)
  })
  const skills = new Set<string>()
  draft.skills?.forEach((item, i) => {
    const id = JSON.stringify([item.source, item.name, item.path])
    const key = 'skill:' + i
    rows.push({ kind: 'skill', key, item, duplicate: !removed.has(key) && skills.has(id) })
    if (!removed.has(key)) skills.add(id)
  })
  return rows
}

/** Preview and apply share this transformation. Keys refer to one immutable draft revision only. */
export function withoutContext(draft: AgentDraft, removed: ReadonlySet<string>): AgentDraft {
  if (!removed.size) return draft
  let text = draft.text
  const attachments = draft.attachments?.filter(item => {
    if (!removed.has('attachment:' + item.id)) return true
    if (item.kind === 'pasted-text') text = removePasteToken(text, item.id)
    return false
  })
  return {
    ...draft, text,
    attachments: attachments?.length ? attachments : undefined,
    mentions: draft.mentions.filter((_, i) => !removed.has('mention:' + i)),
    skills: draft.skills?.filter((_, i) => !removed.has('skill:' + i)),
    quote: removed.has('quote') ? undefined : draft.quote,
  }
}

/** Local controls and a bare /plan are handled before runTurn, not wrapped into ordinary requests. */
export function previewRequest(chat: AgentPromptContext, draft: AgentDraft, continuingPlan = false) {
  const normalized: AgentDraft = continuingPlan ? { ...draft, command: 'plan' } : normalizeAgentDraft(draft)
  const control = !continuingPlan && (!!parseAgentLocalCommand(draft.text) ||
    (normalized.command === 'plan' && !normalized.text) ||
    (!normalized.command && /^\/[a-z][a-z-]*(?:\s|$)/.test(draft.text.trim())))
  const sendable = !control && hasAgentDraftContent(normalized)
  const request = sendable ? prepareAgentRequest(chat, normalized) : undefined
  return {
    control,
    text: pasteReferences(normalized.text, normalized.attachments),
    command: normalized.command,
    request,
    summary: !chat.sessionId ? chat.compactSummary : undefined,
  }
}

export function formatContextBytes(bytes: number) {
  return bytes < 1024 ? bytes + ' B' : Number((bytes / 1024).toFixed(1)) + ' KiB'
}
