// @vitest-environment jsdom
import React from 'react'
import { act, cleanup, render, screen } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import type { AgentMessage } from '../store/agent'

vi.mock('../i18n', () => ({ useT: () => (key: string, params?: { duration?: string; seconds?: number }) =>
  key === 'agent.completion.duration' ? `Duration ${params?.duration}`
    : key === 'agent.working.silent' ? `Silent ${params?.seconds}s` : key }))
import { AgentTurnStatus, formatMessageDateTime } from './AgentTurnStatus'

const message: AgentMessage = {
  id: 'reply', role: 'assistant', at: 1, completion: 'completed', durationMs: 65_000,
}

const statusProps = {
  completion: message.completion,
  durationMs: message.durationMs,
  waiting: false,
  running: false,
}

afterEach(() => { cleanup(); vi.useRealTimers() })

it('formats user-message timestamps with the active locale and a 24-hour clock', () => {
  const at = new Date(2026, 10, 17, 17, 1).getTime()
  expect(formatMessageDateTime(at, 'es')).toBe('17 nov, 17:01')
  expect(formatMessageDateTime(at, 'en')).toBe('Nov 17, 17:01')
  expect(formatMessageDateTime(Number.NaN, 'en')).toBe('')
})

it.each([
  { hours: 9, minutes: 5, time: '09:05' },
  { hours: 15, minutes: 42, time: '15:42' },
  { hours: 0, minutes: 0, time: '00:00' },
])('appends the local completion time as $time after the duration', ({ hours, minutes, time }) => {
  const completedAt = new Date(2026, 10, 20, hours, minutes).getTime()
  render(<AgentTurnStatus {...statusProps} completedAt={completedAt} />)
  expect(screen.getByRole('status').textContent).toBe(`agent.completion.completed · Duration 1m 05s · ${time}`)
})

it('keeps the recorded completion time after reopening later', () => {
  vi.useFakeTimers()
  const completed = { ...message, completedAt: new Date(2026, 10, 20, 9, 5).getTime() }
  const view = render(<AgentTurnStatus {...statusProps} completedAt={completed.completedAt} />)
  view.unmount()
  vi.setSystemTime(new Date(2026, 10, 21, 16, 30))
  render(<AgentTurnStatus {...statusProps} completedAt={completed.completedAt} />)
  expect(screen.getByRole('status').textContent).toBe('agent.completion.completed · Duration 1m 05s · 09:05')
})

it.each([undefined, NaN])('omits unavailable completion timestamps (%s) in older history', completedAt => {
  render(<AgentTurnStatus {...statusProps} completedAt={completedAt} />)
  expect(screen.getByRole('status').textContent).toBe('agent.completion.completed · Duration 1m 05s')
})

it('does not show a completion time while the turn is running', () => {
  render(<AgentTurnStatus {...statusProps} completedAt={new Date(2026, 10, 20, 9, 5).getTime()} running />)
  expect(screen.getByRole('status').textContent).toBe('agent.working · Duration 0s')
})

it('tracks elapsed time through permission changes and stops the timer on completion', () => {
  vi.useFakeTimers()
  const startedAt = Date.now()
  const props = { running: true, waiting: false, startedAt }
  const { rerender } = render(<AgentTurnStatus {...props} />)
  act(() => { vi.advanceTimersByTime(2000) })
  expect(screen.getByRole('status').textContent).toBe('agent.working · Duration 2s')
  const hidden = vi.spyOn(document, 'hidden', 'get').mockReturnValue(true)
  try {
    act(() => { document.dispatchEvent(new Event('visibilitychange')) })
    expect(vi.getTimerCount()).toBe(0)
    act(() => { vi.advanceTimersByTime(3000) })
    expect(screen.getByRole('status').textContent).toBe('agent.working · Duration 2s')
    hidden.mockReturnValue(false)
    act(() => { document.dispatchEvent(new Event('visibilitychange')) })
    expect(screen.getByRole('status').textContent).toBe('agent.working · Duration 5s')
  } finally {
    hidden.mockRestore()
  }
  rerender(<AgentTurnStatus {...props} waiting />)
  expect(screen.getByRole('status').textContent).toBe('agent.permission.waiting · Duration 5s')
  rerender(<AgentTurnStatus {...props} running={false} completion="completed" durationMs={2000} />)
  expect(vi.getTimerCount()).toBe(0)
})

it('reports silence after a long gap so a slow model does not look like a freeze', () => {
  vi.useFakeTimers()
  const now = Date.now()
  render(<AgentTurnStatus running waiting={false} startedAt={now - 60_000} lastEventAt={now - 45_000} />)
  expect(screen.getByRole('status').textContent).toBe('Silent 45s · Duration 1m 00s')
})

it('keeps the normal working line while events are arriving', () => {
  vi.useFakeTimers()
  const now = Date.now()
  render(<AgentTurnStatus running waiting={false} startedAt={now - 10_000} lastEventAt={now - 3_000} />)
  expect(screen.getByRole('status').textContent).toBe('agent.working · Duration 10s')
})

it('lets a pending approval outrank the silence line', () => {
  vi.useFakeTimers()
  const now = Date.now()
  // A blocked turn is silent by definition; the actionable prompt must not be replaced by a clock.
  render(<AgentTurnStatus running waiting startedAt={now - 60_000} lastEventAt={now - 45_000} />)
  expect(screen.getByRole('status').textContent).toBe('agent.permission.waiting · Duration 1m 00s')
})
