import type { AgentTabRef, AgentTabs } from './ipc'
import { budget } from './memoryBudget'

/** Keep existing unsent work covered across focus changes. Return the chosen tabs in layout order. */
export function selectAgentSession(
  tabs: AgentTabRef[],
  active: string | null,
  pending: ReadonlySet<string>,
  previous: ReadonlyMap<string, string>,
): { session: AgentTabs; overflow: AgentTabRef[] } {
  const limit = budget.agentSessionTabs()
  const activeId = active && tabs.some(tab => tab.id === active) ? active : null
  if (tabs.length <= limit) return { session: { tabs, active: activeId }, overflow: [] }
  const selected = new Set<string>()
  const overflow: AgentTabRef[] = []
  for (const tab of tabs) {
    if (selected.size === limit) break
    if (pending.has(tab.id) && previous.get(tab.id) === tab.root) selected.add(tab.id)
  }
  for (const tab of tabs) {
    if (!pending.has(tab.id) || selected.has(tab.id)) continue
    if (selected.size < limit) selected.add(tab.id)
    else overflow.push(tab)
  }
  if (selected.size < limit && activeId) selected.add(activeId)
  for (const tab of tabs) {
    if (selected.size === limit) break
    selected.add(tab.id)
  }
  return {
    session: { tabs: tabs.filter(tab => selected.has(tab.id)), active: active && selected.has(active) ? active : null },
    overflow,
  }
}
