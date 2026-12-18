// @vitest-environment jsdom
import React from 'react'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { Picker } from './Picker'
afterEach(cleanup)
it('offers branch name copying without switching the selected branch', () => {
  const copy = vi.fn(), pick = vi.fn()
  render(<Picker label="Branches" value="main" options={[{ id: 'main', label: 'main' }, { id: 'dev', label: 'dev', contextItems: [{ label: 'Copy branch name', onClick: copy }] }]} onPick={pick} />)
  fireEvent.click(screen.getByRole('button', { name: 'Branches' }))
  fireEvent.contextMenu(screen.getByRole('button', { name: 'dev' }))
  fireEvent.click(screen.getByRole('button', { name: 'Copy branch name' }))
  expect(copy).toHaveBeenCalledOnce()
  expect(pick).not.toHaveBeenCalled()
})
it('dismisses on outside clicks inside a dialog that stops event bubbling', () => {
  render(<div role="dialog" aria-modal="true" onMouseDown={event => event.stopPropagation()}><Picker label="Accounts" value="a" options={[{ id: 'a', label: 'Alice' }]} onPick={vi.fn()} /><input aria-label="Host" /></div>)
  const trigger = screen.getByRole('button', { name: 'Accounts' })
  fireEvent.click(trigger)
  fireEvent.mouseDown(screen.getByRole('textbox', { name: 'Host' }))
  expect(screen.queryByRole('menu')).toBeNull()
  fireEvent.click(trigger)
  fireEvent.mouseDown(trigger)
  fireEvent.click(trigger)
  expect(screen.queryByRole('menu')).toBeNull()
})
it('layers its menu above an active modal and restores trigger focus on Escape', () => {
  render(<div role="dialog" aria-modal="true"><Picker label="Branches" value="main" options={[{ id: 'main', label: 'main' }, { id: 'dev', label: 'dev' }]} onPick={vi.fn()} /></div>)
  const trigger = screen.getByRole('button', { name: 'Branches' })
  trigger.focus(); fireEvent.click(trigger)
  expect(screen.getByRole('menu').closest('[role="dialog"]')).toBeNull()
  fireEvent.keyDown(document, { key: 'Escape' })
  expect(screen.queryByRole('menu')).toBeNull()
  expect(document.activeElement).toBe(trigger)
})
it('virtualizes large option lists and scrolls to later options', () => {
  render(<Picker label="Branches" value="0" options={Array.from({ length: 5000 }, (_, i) => ({ id: String(i), label: `Branch ${i}` }))} onPick={vi.fn()} />)
  fireEvent.click(screen.getByRole('button', { name: 'Branches' }))
  const menu = screen.getByRole('menu')
  expect(menu.querySelectorAll('button').length).toBeLessThan(30)
  fireEvent.scroll(menu, { target: { scrollTop: 28000 } })
  expect(screen.getByRole('button', { name: 'Branch 1000' })).toBeTruthy()
  expect(menu.querySelectorAll('button').length).toBeLessThan(30)
})

it('does not build menu entries while a branch picker stays closed', () => {
  const description = vi.fn(() => 'current branch')
  const options = [{ id: 'a', label: 'Alpha', get description() { return description() } }]
  const props = { label: 'Branches', options, value: 'a', onPick: vi.fn() }
  const { rerender } = render(<Picker {...props} />)
  rerender(<Picker {...props} />)
  expect(description).not.toHaveBeenCalled()
  fireEvent.click(screen.getByRole('button', { name: 'Branches' }))
  expect(description).toHaveBeenCalled()
})
