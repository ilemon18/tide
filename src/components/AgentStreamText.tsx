import { memo } from 'react'
import { AgentMarkdown } from './AgentMarkdown'

export const AgentStreamText = memo(function AgentStreamText({ text, root, live }: { text: string; live: boolean; root?: string }) {
  return <AgentMarkdown text={text} root={root} live={live} />
})
