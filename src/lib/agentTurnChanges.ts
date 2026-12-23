import type { AgentMessage } from '../store/agent'

/** Local notices (e.g. switching CLI) do not start a turn. */
export function lastTurnIndex(messages: AgentMessage[], from = messages.length - 1): number {
  let index = from
  while (index >= 0) {
    const message = messages[index]
    if (message.role !== 'assistant' || message.completion || message.changes || message.text != null ||
        !message.items?.length || message.items.some(item => item.type !== 'notice')) break
    index--
  }
  return index
}

/** Only a read-only review pair may follow the card without displacing its actions. */
export function latestChangeMessage(messages: AgentMessage[]): AgentMessage | undefined {
  let index = lastTurnIndex(messages)
  while (index >= 1) {
    const reply = messages[index]
    const request = messages[index - 1]
    if (reply.role !== 'assistant' || !reply.readOnly || reply.changes?.files.length ||
      request.role !== 'user' || request.command !== 'review') break
    index = lastTurnIndex(messages, index - 2)
  }
  return messages[index]
}
