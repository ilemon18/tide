// @vitest-environment jsdom
import React from 'react'
import { cleanup, render, screen } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
vi.mock('./AgentMarkdown', () => ({ AgentMarkdown: ({ text }: { text: string }) => <div data-testid="markdown">{text}</div> }))
import { AgentStreamText } from './AgentStreamText'
afterEach(cleanup)

it('renders each streamed batch directly without replaying a typewriter', () => {
  const { rerender } = render(<AgentStreamText text="start" live />)
  expect(screen.getByTestId('markdown').textContent).toBe('start')
  const next = 'start中文👩‍💻🙂'
  rerender(<AgentStreamText text={next} live />)
  // One parse per batch: the text is shown whole, never split across animation frames.
  expect(screen.getByTestId('markdown').textContent).toBe(next)
  rerender(<AgentStreamText text={next} live={false} />)
  expect(screen.getByTestId('markdown').textContent).toBe(next)
})

it('replaces a corrected final snapshot instead of keeping the previous prefix', () => {
  const { rerender } = render(<AgentStreamText text="old" live />)
  rerender(<AgentStreamText text="corrected" live />)
  expect(screen.getByTestId('markdown').textContent).toBe('corrected')
})
