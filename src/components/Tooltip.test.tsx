// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { TooltipLayer } from './Tooltip'

afterEach(() => {
  cleanup()
  vi.useRealTimers()
})

it('separates shortcut hints without interpreting parentheses in paths', () => {
  vi.useFakeTimers()
  render(<>
    <button data-tip-keys data-tip="Open (Ctrl+O)">Open</button>
    <button data-tip="/repo/notes (old)">Notes</button>
    <TooltipLayer />
  </>)
  const hover = (name: string) => {
    fireEvent.pointerOver(screen.getByRole('button', { name }))
    act(() => { vi.runOnlyPendingTimers() })
    return screen.getByRole('tooltip')
  }
  const tip = hover('Open')
  expect(tip.textContent).toContain('Open')
  expect(screen.getByText('Ctrl+O')).toBeTruthy()
  expect(hover('Notes').textContent).toBe('/repo/notes (old)')
  fireEvent.keyDown(document, { key: 'Escape' })
  expect(screen.queryByRole('tooltip')).toBeNull()
})
