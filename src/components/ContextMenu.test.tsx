// @vitest-environment jsdom
import React from 'react'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { ContextMenu } from './ContextMenu'

afterEach(cleanup)

it('filters searchable menu entries and selects the first match with the keyboard', () => {
  const selectBeta = vi.fn()
  render(
    <ContextMenu
      x={20}
      y={30}
      onClose={vi.fn()}
      searchLabel="Projects"
      items={[
        { label: 'Alpha', onClick: vi.fn() },
        { label: 'Beta', onClick: selectBeta },
      ]}
    />,
  )

  const search = screen.getByRole('textbox', { name: 'Projects' })
  fireEvent.change(search, { target: { value: 'bet' } })
  expect(screen.queryByRole('button', { name: 'Alpha' })).toBeNull()
  expect(screen.getByRole('button', { name: 'Beta' })).toBeDefined()

  fireEvent.keyDown(search, { key: 'Enter' })
  expect(selectBeta).toHaveBeenCalledOnce()
  selectBeta.mockClear()
  fireEvent.keyDown(search, { key: 'ArrowDown' })
  fireEvent.keyDown(search, { key: 'Enter', isComposing: true })
  expect(selectBeta).not.toHaveBeenCalled()
  fireEvent.keyDown(search, { key: 'Enter' })
  expect(selectBeta).toHaveBeenCalledOnce()
})
