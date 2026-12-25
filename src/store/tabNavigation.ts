import type { ScrollSpot } from '../editor/scrollMemory'
import { budget } from '../lib/memoryBudget'
import type { CursorInfo, Tab, TabGroupId } from './tabs'

export type Direction = 'back' | 'forward'
export type Location = {
  id: string
  groupId: TabGroupId
  cursor?: CursorInfo
  spot?: ScrollSpot
  /** Only project text files can be reopened after preview replacement. */
  file?: { root: string; rel: string }
}
export type Navigation = Record<Direction, Location[]> & {
  /** Hold the departing editor position without branching either stack while chatting. */
  beforeChat?: Location
}

export function chatActive(state: { activeId: string | null; tabs: Tab[] }) {
  return state.tabs.some(tab => tab.id === state.activeId && tab.kind === 'chat')
}

export function locationOf(tab: Tab, groupId: TabGroupId, cursor?: CursorInfo): Location {
  const text = (tab.kind === 'file' || tab.kind === 'untitled') && !tab.preview
  return {
    id: tab.id, groupId,
    cursor: text ? cursor ?? { line: 1, col: 1 } : undefined,
    file: text && tab.kind === 'file' && !tab.external ? { root: tab.root, rel: tab.rel } : undefined,
  }
}

function samePlace(a: Location | undefined, b: Location) {
  return a?.id === b.id && a.groupId === b.groupId &&
    a.cursor?.line === b.cursor?.line && a.cursor?.col === b.cursor?.col
}

function append(stack: Location[], entry: Location): Location[] {
  return samePlace(stack.at(-1), entry) ? stack : [...stack, entry].slice(-budget.navigationEntries())
}

/** Move between stacks only once the destination actually opened. */
export function visit(history: Navigation, from: Location | undefined, direction?: Direction): Navigation {
  if (!direction) return { back: from ? append(history.back, from) : history.back, forward: [] }
  const opposite = direction === 'back' ? 'forward' : 'back'
  return {
    ...history,
    [direction]: history[direction].slice(0, -1),
    [opposite]: from ? append(history[opposite], from) : history[opposite],
  }
}

export function mapLocations(history: Navigation, map: (entry: Location) => Location | null): Navigation {
  const filter = (stack: Location[]) => stack.flatMap(entry => map(entry) ?? [])
  const beforeChat = history.beforeChat && map(history.beforeChat)
  return { back: filter(history.back), forward: filter(history.forward), ...(beforeChat && { beforeChat }) }
}
