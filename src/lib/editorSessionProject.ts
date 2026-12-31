import type { ProjectLayout } from './ipc'
import type { Tab, TabGroup } from '../store/tabs'
import type { TerminalTab } from '../store/terminal'
import { budget } from './memoryBudget'
import { recallScroll, rememberScroll } from '../editor/scrollMemory'

/** A saved name is only a placement hint. Never open a file or chat from this list. */
function reference(tab: Tab) {
  if (tab.kind === 'chat') return tab.id
  if (tab.kind === 'untitled' && !tab.recoveredFrom) return 'scratch:' + tab.seq
  if (!tab.external && (tab.kind === 'file' || tab.kind === 'image')) return 'file:' + tab.rel
}

export function sessionPath(rel: unknown): rel is string {
  return typeof rel === 'string' && !!rel && !/[\\:\0]/.test(rel) &&
    rel.split('/').every(part => part && part !== '.' && part !== '..')
}

export function savePanes(root: string, tabs: Tab[], groups: TabGroup[]): ProjectLayout['panes'] {
  const refs = new Map(tabs.filter(tab => tab.root === root || tab.kind === 'untitled').map(tab => [tab.id, reference(tab)]))
  return groups.map(group => ({
    order: group.order.flatMap(id => refs.get(id) ?? []),
    active: group.activeId ? refs.get(group.activeId) ?? null : null,
    scroll: group.order.flatMap(id => {
      const ref = refs.get(id)
      if (!ref?.startsWith('file:')) return []
      const position = recallScroll(group.id + ':' + id)
      return position ? [{ ref, ...position }] : []
    }),
  }))
}

/** Rebuild the two strips from successfully reopened tabs only. Missing columns collapse.
 * Other views (e.g. a still-open scratch buffer) remain accessible in their current order. */
export function restorePanes(root: string, layout: ProjectLayout, tabs: Tab[], current: TabGroup[]) {
  if (!Array.isArray(layout.panes)) return
  const refs = new Map<string, string>()
  for (const tab of tabs) {
    const ref = reference(tab)
    if ((tab.root === root || tab.kind === 'untitled') && ref) refs.set(ref, tab.id)
  }
  const groups: TabGroup[] = []
  const placed = new Set<string>()
  const orientation = layout.orientation === 'row' || layout.orientation === 'column' ? layout.orientation : null
  for (const pane of layout.panes.slice(0, orientation ? 2 : 1)) {
    if (!Array.isArray(pane?.order)) continue
    const order: string[] = []
    for (const ref of pane.order) {
      const id = refs.get(ref)
      if (!id || order.includes(id) || (placed.has(id) && !ref.startsWith('file:'))) continue
      order.push(id)
      placed.add(id)
    }
    if (!order.length) continue
    const active = pane.active && refs.get(pane.active)
    const groupId = groups.length ? 'secondary' : 'primary'
    if (Array.isArray(pane.scroll)) for (const spot of pane.scroll.slice(0, order.length)) {
      const id = refs.get(spot?.ref)
      if (id && order.includes(id) && spot.ref.startsWith('file:')) rememberScroll(groupId + ':' + id, spot)
    }
    groups.push({
      id: groupId, order,
      activeId: active && order.includes(active) ? active : order[0],
    })
  }
  if (!groups.length) return
  for (const pane of current) {
    for (const id of pane.order) if (!placed.has(id)) {
      placed.add(id)
      groups[0].order.push(id)
    }
  }
  const active = (layout.focus === 'secondary' && groups[1]) || groups[0]
  return {
    groups, activeGroupId: active.id, activeId: active.activeId,
    splitOrientation: groups.length === 2 ? orientation : null,
  }
}

export function saveTerminals(root: string, tabs: TerminalTab[], activeId: string | null): ProjectLayout['terminals'] {
  const list = tabs.filter(tab => tab.root === root && (!tab.exited || tab.restored))
  const kept = list.slice(0, budget.restoredTerminals())
  const active = list.find(tab => tab.id === activeId)
  if (active && !kept.includes(active)) kept[kept.length - 1] = active
  return kept.map(tab => ({ rel: tab.rel, selected: tab.id === activeId, pinned: tab.pinned }))
}

export function restoredTerminals(root: string, layout: ProjectLayout) {
  if (!Array.isArray(layout.terminals)) return
  const tabs: TerminalTab[] = []
  let activeId: string | null = null
  for (const item of layout.terminals.slice(0, budget.restoredTerminals())) {
    if (item?.rel !== '' && !sessionPath(item?.rel)) continue
    const id = crypto.randomUUID()
    tabs.push({
      id, ordinal: tabs.length + 1, root, rel: item.rel, generation: 0,
      ptyId: null, restored: true, exited: true,
      pinned: item.pinned === 'left' || item.pinned === 'right' ? item.pinned : null,
    })
    if (item.selected) activeId = id
  }
  if (tabs.length) return { tabs, activeId: activeId ?? tabs[0].id }
}

/** Actions are also loaded by stores. Install the lifecycle after startup, outside that dependency cycle. */
export const projectSession: {
  prepare?: (root: string, dirty: Tab[], hasWork: boolean, removing: boolean) => Promise<{
    keepFiles: boolean
    keepChats: boolean
    unchanged: () => boolean
    detach: () => void
  } | null>
  reopen?: () => Promise<void>
} = {}
