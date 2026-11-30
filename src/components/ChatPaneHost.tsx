import { lazy, Suspense } from 'react'
import { useSettings } from '../store/settings'

const AgentChat = lazy(() => import('./AgentChat').then(({ AgentChat }) => ({ default: AgentChat })))

/** Keep only the visible chat pane mounted; transcript and execution state belong to the agent store. */
export function ChatPaneHost({
  activeTabId,
  openChatTabIds,
}: {
  activeTabId: string | null
  /** Chat tabs in this pane, in tab order. */
  openChatTabIds: string[]
}) {
  const enabled = useSettings((s) => s.agentEnabled)
  const activeChatTabId = enabled && activeTabId && openChatTabIds.includes(activeTabId)
    ? activeTabId
    : null

  if (!activeChatTabId) return null

  return (
    <Suspense fallback={null}>
      <AgentChat chatId={activeChatTabId.slice('chat:'.length)} visible />
    </Suspense>
  )
}
