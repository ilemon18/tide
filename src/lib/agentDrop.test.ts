// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it, vi } from 'vitest'

import { agentChatAt, setAgentDropHover, useAgentDropHover } from './agentDrop'

/**
 * jsdom has no layout, so each zone declares its rectangle. The panel is what real code measures, and
 * stubbing it keeps these tests about the hit test rather than about CSS.
 */
function zone(chatId: string, rect: { left: number; top: number; right: number; bottom: number }) {
  const host = document.createElement('div')
  host.dataset.agentDrop = chatId
  host.getBoundingClientRect = () => ({ ...rect, width: rect.right - rect.left,
    height: rect.bottom - rect.top, x: rect.left, y: rect.top, toJSON: () => ({}) }) as DOMRect
  document.body.append(host)
  return host
}

beforeEach(() => {
  vi.stubGlobal('devicePixelRatio', 2)
})
afterEach(() => {
  document.body.innerHTML = ''
  setAgentDropHover(null)
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

it('resolves the chat whose panel contains the drop', () => {
  zone('chat-1', { left: 0, top: 0, right: 400, bottom: 800 })
  expect(agentChatAt({ x: 320, y: 640 })).toBe('chat-1')
})

it('resolves a drop anywhere in the panel, not just the composer strip', () => {
  // A user dropping onto the transcript means the same thing as dropping onto the input
  zone('chat-1', { left: 0, top: 0, right: 400, bottom: 800 })
  expect(agentChatAt({ x: 10, y: 20 })).toBe('chat-1')
  expect(agentChatAt({ x: 399, y: 799 })).toBe('chat-1')
})

it('accepts the position scaled either way, since platforms disagree on the unit', () => {
  zone('chat-1', { left: 0, top: 0, right: 400, bottom: 800 })
  // Reported in logical points (macOS / GTK): used as-is
  expect(agentChatAt({ x: 200, y: 400 })).toBe('chat-1')
  const measure = vi.spyOn(document.querySelector('[data-agent-drop]')!, 'getBoundingClientRect')
  // Reported in device pixels (Windows): divided by the ratio
  expect(agentChatAt({ x: 400, y: 800 })).toBe('chat-1')
  expect(measure).toHaveBeenCalledOnce()
})

it('returns null for a drop outside every chat instead of guessing', () => {
  zone('chat-1', { left: 500, top: 0, right: 900, bottom: 800 })
  expect(agentChatAt({ x: 10, y: 10 })).toBeNull()
})

it('returns null when no chat panel is mounted', () => {
  expect(agentChatAt({ x: 10, y: 10 })).toBeNull()
})

it('picks the chat whose panel actually contains the point when several are open', () => {
  zone('left', { left: 0, top: 0, right: 400, bottom: 800 })
  zone('right', { left: 400, top: 0, right: 800, bottom: 800 })
  expect(agentChatAt({ x: 200, y: 100 })).toBe('left')
  expect(agentChatAt({ x: 600, y: 100 })).toBe('right')
})

it('skips the store write when the hovered zone is unchanged, so a drag does not re-render per move', () => {
  const setState = vi.spyOn(useAgentDropHover, 'setState')
  setAgentDropHover('chat-1')
  setAgentDropHover('chat-1')
  expect(setState).toHaveBeenCalledTimes(1)
  expect(useAgentDropHover.getState().chatId).toBe('chat-1')
  setAgentDropHover(null)
  expect(useAgentDropHover.getState().chatId).toBeNull()
  expect(setState).toHaveBeenCalledTimes(2)
})