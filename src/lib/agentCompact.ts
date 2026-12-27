import type { AgentMessage } from '../store/agent'

/**
 * Recovering from a full context.
 *
 * A turn that dies because the prompt no longer fits fails identically on every retry: the next
 * attempt resumes the same oversized session and sends the same oversized prompt. `/compact` used to
 * do exactly that, so the one command meant to rescue the chat was itself dead.
 *
 * The way out is to stop depending on the provider's session. Tide already owns the transcript, so
 * the summary request is built here from a bounded tail of it and sent as a **new** session: the
 * request size is then Tide's decision, not whatever the exhausted session had accumulated.
 */

/** What each message contributes to the summary request; the same shape the reply UI would copy. */
function messageText(message: AgentMessage): string {
  const parts: string[] = []
  if (message.role === 'user') {
    if (message.text) parts.push(message.text)
    for (const mention of message.mentions ?? []) parts.push(`@${mention.rel}`)
    for (const attachment of message.attachments ?? []) {
      // Only text can travel: a path would point at a file the new session has no reason to open.
      if (attachment.text) parts.push(attachment.text)
    }
    return parts.join('\n')
  }
  for (const item of message.items ?? []) {
    // Tool calls are how the work was done, not what it concluded: their output is what would blow
    // the budget again, so only the titles survive.
    if (item.type === 'tool') {
      if (item.title) parts.push(item.title)
    } else if (item.type === 'question') {
      parts.push([item.header, item.question, item.answer].filter(Boolean).join('\n'))
    } else if (item.type === 'plan' && item.text) {
      parts.push(item.text)
    } else if (item.text) {
      parts.push(item.text)
    }
  }
  return parts.join('\n')
}

/**
 * The summary request, built from the transcript tail that fits `budget` characters.
 *
 * Newest first: the latest exchange carries the task in progress, while the oldest turns are what a
 * summary can most afford to lose. A single message larger than the whole budget is cut rather than
 * dropped — its beginning usually states what it is, and losing it entirely could lose the task.
 */
export function buildCompactPrompt(messages: readonly AgentMessage[], budget: number): string {
  const lines: string[] = []
  const separator = '\n\n'
  let remaining = budget
  for (let index = messages.length - 1; index >= 0; index -= 1) {
    const message = messages[index]
    // The pending empty assistant turn is this compact run itself; it has nothing to summarize.
    if (message.role === 'assistant' && !(message.items ?? []).length) continue
    const text = messageText(message).trim()
    if (!text) continue
    const entry = `${message.role === 'user' ? 'User' : 'Assistant'}: ${text}`
    if (lines.length) remaining -= separator.length
    if (remaining <= 0) break
    // Match the send gate's Unicode code points without allocating an array for large attachments.
    let end = 0
    for (const point of entry) {
      if (remaining === 0) break
      remaining--
      end += point.length
    }
    if (end < entry.length) {
      if (!lines.length) lines.push(entry.slice(0, end))
      break
    }
    lines.push(entry)
  }
  return lines.reverse().join(separator)
}

/**
 * Ask for a summary that a fresh session can continue from.
 *
 * Written for the model that will read it: it names what must survive (the task, settled decisions,
 * what is already done, what is next) and what must not happen (touching files, starting work).
 */
export function compactInstruction(transcript: string): string {
  return [
    'Summarize the conversation below for a fresh context window. Preserve the task, approved',
    'decisions, constraints, relevant paths, completed work and remaining steps. Return only the',
    'summary. Do not modify files, run side-effecting commands, ask questions, or implement the task.',
    '',
    'Conversation:',
    transcript,
  ].join('\n')
}