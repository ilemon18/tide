import type { AgentMessage } from '../store/agent'
import type { AgentReplyQuote } from './ipc'
import { budget } from './memoryBudget'

/** Long enough to recognize the source message, short enough to stay a quote rather than a transcript. */
export const AGENT_REPLY_QUOTE_CHARS = 400

function chars(value: string): string[] {
  return Array.from(value)
}

export function clipReplyText(value: string, limit: number): string {
  const points = chars(value)
  return points.length > limit ? `${points.slice(0, limit).join('')}…` : value
}

/** Visible answer text only: tool cards, reasoning and diagnostics are not a reply. */
export function agentReplyText(message: AgentMessage): string {
  if (message.role === 'user') return (message.text ?? '').trim()
  const parts: string[] = []
  for (const item of message.items ?? []) {
    if (item.type === 'text' || item.type === 'plan') {
      if (item.text.trim()) parts.push(item.text.trim())
    } else if (item.type === 'question') {
      const question = [item.header, item.question].filter(Boolean).join('\n').trim()
      if (question) parts.push(question)
      if (item.answer?.trim()) parts.push(item.answer.trim())
    }
  }
  if (parts.length === 0 && message.text?.trim()) parts.push(message.text.trim())
  return parts.join('\n\n')
}

/** A one-line-ish excerpt used by the reply strip and the next turn's blockquote. */
export function replyExcerpt(message: AgentMessage, limit = AGENT_REPLY_QUOTE_CHARS): string {
  const text = agentReplyText(message).replace(/\s+/g, ' ').trim()
  return clipReplyText(text, limit)
}

export function replyQuoteFromMessage(message: AgentMessage): AgentReplyQuote | null {
  const text = replyExcerpt(message)
  if (!text) return null
  return { messageId: message.id, author: message.role, text }
}

/** Provider-facing blockquote; the author label is English because it travels to the CLI, not the UI. */
export function formatReplyQuote(quote: AgentReplyQuote): string {
  const author = quote.author === 'assistant' ? 'Assistant' : 'User'
  const body = quote.text.split(/\r?\n/).map(line => `> ${line}`).join('\n')
  return `${author} wrote:\n${body}`
}

/** Copying a queued turn keeps the same visible quote the transcript shows. */
export function serializeReplyQuote(quote: AgentReplyQuote): string {
  return formatReplyQuote(quote)
}

const CARRY_HEADER = `<tide_fork_context>\nConversation context carried from an earlier Tide chat. Continue from it without repeating it.`
const CARRY_FOOTER = `</tide_fork_context>`

/**
 * Text-only transcript carried into the first turn of a fork/hand-off. The newest turns win when the
 * budget is tight: they are the ones the next agent needs to continue the work.
 */
export function buildReplyCarryContext(
  messages: readonly AgentMessage[],
  limit = budget.agentCompactChars(),
): string | undefined {
  const overhead = chars(CARRY_HEADER).length + chars(CARRY_FOOTER).length + 4
  let remaining = Math.max(0, limit - overhead)
  const blocks: string[] = []
  let omitted = false
  for (let index = messages.length - 1; index >= 0; index -= 1) {
    const message = messages[index]
    const text = agentReplyText(message)
    if (!text) continue
    const role = message.role === 'user' ? 'User' : 'Assistant'
    const quote = message.quote ? `${formatReplyQuote(message.quote)}\n` : ''
    let block = `${role}:\n${quote}${text}`
    const count = chars(block).length
    if (count > remaining) {
      if (remaining < 80) { omitted = true; break }
      block = clipReplyText(block, remaining)
      omitted = true
    }
    blocks.unshift(block)
    remaining -= chars(block).length + 2
    if (remaining <= 0) { omitted = true; break }
  }
  if (blocks.length === 0) return undefined
  const omission = omitted ? '\n\nEarlier turns were omitted to fit the context budget.' : ''
  return `${CARRY_HEADER}\n\n${blocks.join('\n\n')}${omission}\n${CARRY_FOOTER}`
}
