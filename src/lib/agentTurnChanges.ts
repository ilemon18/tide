import type { AgentMessage } from '../store/agent'

/** Only a read-only review pair may follow the card without displacing its actions. */
export function latestChangeMessage(messages: AgentMessage[]): AgentMessage | undefined {
  let index = messages.length - 1
  while (index >= 1) {
    const reply = messages[index]
    const request = messages[index - 1]
    if (reply.role !== 'assistant' || !reply.readOnly || reply.changes?.files.length ||
      request.role !== 'user' || request.command !== 'review') break
    index -= 2
  }
  return messages[index]
}
