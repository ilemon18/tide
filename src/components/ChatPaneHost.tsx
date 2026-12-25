import { lazy, memo, Suspense } from 'react'
import type { Tab } from '../store/tabs'
import { useSettings } from '../store/settings'

const AgentChat = lazy(() => import('./AgentChat').then(({ AgentChat }) => ({ default: AgentChat })))

/** Keep only the visible chat pane mounted; transcript and execution state belong to the agent store. */
export const ChatPaneHost = memo(function ChatPaneHost({
  activeTab,
  openTabIds,
}: {
  activeTab: Pick<Tab, 'id' | 'kind'> | null
  openTabIds?: string[]
}) {
  const enabled = useSettings(s => s.agentEnabled)
  if (!enabled || activeTab?.kind !== 'chat' || !openTabIds?.includes(activeTab.id)) return null

  return (
    <Suspense fallback={null}>
      <AgentChat chatId={activeTab.id.slice('chat:'.length)} visible />
    </Suspense>
  )
})
