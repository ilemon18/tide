import { expect, it } from 'vitest'
import { selectAgentSession } from './agentSessionSelection'
import { budget } from './memoryBudget'

const limit = budget.agentSessionTabs()
const tabs = Array.from({ length: limit + 2 }, (_, index) => ({ id: 'c' + index, root: '/repo' }))
const first = tabs.slice(0, limit)
const later = tabs[limit]
const last = tabs[limit + 1]
const previous = new Map(first.map(tab => [tab.id, tab.root]))

it('keeps layout order and the active chat when no recovery slots are needed', () => {
  const { session, overflow } = selectAgentSession(tabs, last.id, new Set(), previous)
  expect(session).toEqual({ tabs: [...first.slice(0, -1), last], active: last.id })
  expect(overflow).toEqual([])
  expect(selectAgentSession(first, last.id, new Set(), previous).session.active).toBeNull()
})

it('gives unsent work priority, then keeps the active clean chat before filling in tab order', () => {
  const { session, overflow } = selectAgentSession(tabs, later.id, new Set([last.id]), previous)
  expect(session).toEqual({ tabs: [...first.slice(0, -2), later, last], active: later.id })
  expect(overflow).toEqual([])
})

it('never evicts unsent work on activation or reorder and promotes the first waiting tab in layout order', () => {
  const pending = new Set(tabs.map(tab => tab.id))
  const moved = [last, ...first, later]
  const full = selectAgentSession(moved, later.id, pending, previous)
  expect(full.session).toEqual({ tabs: first, active: null })
  expect(full.overflow).toEqual([last, later])
  pending.delete(first[0].id)
  const freed = selectAgentSession(moved, last.id, pending, previous)
  expect(freed.session).toEqual({ tabs: [last, ...first.slice(1)], active: last.id })
  expect(freed.overflow).toEqual([later])
})

it('does not transfer a reserved slot to a different project with the same chat id', () => {
  const foreign = { ...first[0], root: '/other' }
  const moved = [later, ...first.slice(1), foreign]
  const { session, overflow } = selectAgentSession(moved, null, new Set(moved.map(tab => tab.id)), previous)
  expect(session.tabs).toEqual(moved.slice(0, limit))
  expect(overflow).toEqual([foreign])
})
