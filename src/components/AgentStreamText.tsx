import { memo } from 'react'
import { AgentMarkdown } from './AgentMarkdown'

/**
 * Streamed replies already arrive in ~100ms batches (`agentEvents`). Rendering each batch directly
 * costs one Markdown parse per batch; the previous per-24ms typewriter re-parsed the whole growing
 * reply ~42 times a second, which is the single most expensive thing the Agent pane did while a turn
 * was running. Completed and history items go through the same memoized path.
 */
export const AgentStreamText = memo(function AgentStreamText({ text, root }: { text: string; live: boolean; root?: string }) {
  return <AgentMarkdown text={text} root={root} />
})
