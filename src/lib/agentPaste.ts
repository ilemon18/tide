import type { AgentContextAttachment } from './ipc'
import type { AgentDraft } from './agentCommand'

/** Inline paste placeholders keep the insertion point without putting the whole snapshot in the draft. */
const PASTE_TOKEN_SOURCE = '\\{\\{tide-paste:([A-Za-z0-9_-]+)\\}\\}'
const PASTE_TOKEN = new RegExp(PASTE_TOKEN_SOURCE, 'g')

export function pasteToken(id: string): string {
  return `{{tide-paste:${id}}}`
}

export function referencedPasteIds(text: string): string[] {
  const ids: string[] = []
  for (const match of text.matchAll(PASTE_TOKEN)) ids.push(match[1])
  return ids
}

export function stripPasteTokens(text: string): string {
  return text.replace(PASTE_TOKEN, '')
}

export function insertPasteToken(text: string, id: string, from: number, to = from): string {
  const start = Math.max(0, Math.min(text.length, from))
  const end = Math.max(start, Math.min(text.length, to))
  return text.slice(0, start) + pasteToken(id) + text.slice(end)
}

export function removePasteToken(text: string, id: string): string {
  const token = pasteToken(id)
  return text.split(token).join('')
}

/** Visible line count after ignoring one trailing line break, shared by chips and copied snapshots. */
export function pastedTextLineCount(text: string): number {
  const body = text.replace(/(?:\r\n|\r|\n)$/, '')
  return body ? body.split(/\r\n|\r|\n/).length : 0
}

export type AgentPastePart =
  | { kind: 'text'; text: string }
  | { kind: 'paste'; attachment: AgentContextAttachment }

/** Split rendered text at known paste placeholders; unknown placeholders stay literal text. */
export function pasteParts(text: string, attachments: readonly AgentContextAttachment[] = []): AgentPastePart[] {
  const byId = new Map(attachments.filter(item => item.kind === 'pasted-text').map(item => [item.id, item]))
  const parts: AgentPastePart[] = []
  let cursor = 0
  for (const match of text.matchAll(PASTE_TOKEN)) {
    const attachment = byId.get(match[1])
    if (!attachment || match.index === undefined) continue
    if (match.index > cursor) parts.push({ kind: 'text', text: text.slice(cursor, match.index) })
    parts.push({ kind: 'paste', attachment })
    cursor = match.index + match[0].length
  }
  if (cursor < text.length) parts.push({ kind: 'text', text: text.slice(cursor) })
  return parts.length > 0 ? parts : text ? [{ kind: 'text', text }] : []
}

/** Pasted snapshots rendered inline must not also appear in the attachment strip. */
export function topAttachments(
  text: string,
  attachments: readonly AgentContextAttachment[] = [],
): AgentContextAttachment[] {
  const inline = new Set(referencedPasteIds(text))
  return attachments.filter(item => item.kind !== 'pasted-text' || !inline.has(item.id))
}

/** Replace internal placeholders with the body used by copy actions, preserving their original order. */
export function expandPasteTokens(text: string, attachments: readonly AgentContextAttachment[] = []): string {
  const byId = new Map(attachments.filter(item => item.kind === 'pasted-text').map(item => [item.id, item]))
  return text.replace(PASTE_TOKEN, (token, id: string) => byId.get(id)?.text ?? token)
}

/** Replace internal placeholders with a compact reference; the attachment JSON carries the full body. */
export function pasteReferences(text: string, attachments: readonly AgentContextAttachment[] = []): string {
  const byId = new Map(attachments.filter(item => item.kind === 'pasted-text').map(item => [item.id, item]))
  let index = 0
  return text.replace(PASTE_TOKEN, (token, id: string) => {
    if (!byId.has(id)) return token
    index += 1
    return `[Pasted text #${index}]`
  })
}

/** One send gate for typed text, inline pasted text, skills and context snapshots. */
export function hasAgentDraftContent(draft: AgentDraft): boolean {
  return Boolean(stripPasteTokens(draft.text).trim()) ||
    referencedPasteIds(draft.text).length > 0 ||
    (draft.skills?.length ?? 0) > 0 ||
    Boolean(draft.commandOption) ||
    (draft.attachments?.length ?? 0) > 0
}
