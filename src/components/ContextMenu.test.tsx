// @vitest-environment jsdom
import React from 'react'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { ContextMenu } from './ContextMenu'

afterEach(cleanup)

it('uses the canvas surface for menus and submenus', () => {
  render(
    <ContextMenu
      x={20}
      y={30}
      onClose={vi.fn()}
      items={[{ label: 'More', submenu: [{ label: 'Nested action' }] }]}
    />,
  )

  fireEvent.click(screen.getByRole('button', { name: 'More' }))
  const menus = screen.getAllByRole('menu')
  expect(menus).toHaveLength(2)
  for (const menu of menus) {
    expect(menu.className).toContain('bg-bg')
    expect(menu.className).not.toContain('bg-panel')
  }
})

it('aligns shortcut hints at the trailing edge of a menu row', () => {
  render(
    <ContextMenu
      x={20}
      y={30}
      onClose={vi.fn()}
      items={[{ label: 'Split right', shortcut: '⌘\\' }]}
    />,
  )

  const item = screen.getByRole('button', { name: /Split right/ })
  const shortcut = screen.getByText('⌘\\')
  expect(item.className).toContain('justify-between')
  expect(shortcut.className).toContain('ml-auto')
  expect(shortcut.className).toContain('shrink-0')
  expect(item.lastElementChild).toBe(shortcut)
})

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

  fireEvent.keyDown(search, { key: 'ArrowDown' })
  fireEvent.keyDown(search, { key: 'Enter' })
  expect(selectBeta).toHaveBeenCalledOnce()
})
