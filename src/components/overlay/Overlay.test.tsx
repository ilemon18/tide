// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { useRef, useState } from 'react'
import { afterEach, expect, it, vi } from 'vitest'
import { trackFocusModality } from '../../lib/focusModality'
import { Button, IconButton } from '../Button'
import { AlertOverlay, ModalOverlay } from './Overlay'
import { useDismissLayer } from './useDismissLayer'

afterEach(cleanup)

function DialogBody({ label = 'Dialog body' }: { label?: string }) {
  return (
    <>
      <h2>{label}</h2>
      <label>
        Name
        <input data-dialog-initial-focus aria-label="Name" />
      </label>
      <button type="button">First action</button>
      <button type="button" data-dialog-cancel>Cancel</button>
    </>
  )
}

it('renders in a portal with accessible labelling and moves initial focus into the dialog', () => {
  const { container } = render(
    <ModalOverlay label="Example" describedBy="example-description" onClose={vi.fn()}>
      <h2>Visible title</h2>
      <p id="example-description">Consequence</p>
      <input aria-label="Field" />
    </ModalOverlay>,
  )

  const dialog = screen.getByRole('dialog', { name: 'Example' })
  expect(container.contains(dialog)).toBe(false)
  expect(dialog.getAttribute('aria-modal')).toBe('true')
  expect(dialog.getAttribute('aria-describedby')).toBe('example-description')
  expect(document.activeElement).toBe(screen.getByRole('textbox', { name: 'Field' }))
})

it('keeps prompts and alerts compact at the same width as task forms', () => {
  const props = { size: 'form', label: 'Example', onClose: vi.fn(), children: 'Content' } as const
  const { rerender } = render(<ModalOverlay {...props} />)
  expect(screen.getByRole('dialog').dataset.height).toBe('auto')
  rerender(<ModalOverlay {...props} height="compact" />)
  expect(screen.getByRole('dialog').dataset.height).toBe('compact')
  rerender(<AlertOverlay {...props} />)
  expect(screen.getByRole('alertdialog').dataset.height).toBe('compact')
})

it('keeps pointer-opened dialog focus quiet until keyboard navigation', () => {
  const stop = trackFocusModality(window)
  const pointerFocus = () => document.documentElement.hasAttribute('data-pointer-focus')
  try {
    fireEvent.pointerDown(document.body)
    render(<ModalOverlay label="Actions" onClose={vi.fn()}>
      <button>Clear</button>
      <button>Close</button>
    </ModalOverlay>)
    const first = screen.getByRole('button', { name: 'Clear' })
    expect(document.activeElement).toBe(first)
    fireEvent.keyDown(first, { key: 'Shift' })
    expect(pointerFocus()).toBe(true)
    fireEvent.keyDown(first, { key: 'Tab' })
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Close' }))
    expect(pointerFocus()).toBe(false)
    fireEvent.pointerDown(first)
    expect(pointerFocus()).toBe(true)
  } finally {
    stop()
  }
})

it('traps Tab and Shift+Tab inside the top dialog', () => {
  render(
    <ModalOverlay label="Focus" onClose={vi.fn()}>
      <DialogBody />
    </ModalOverlay>,
  )

  const input = screen.getByRole('textbox', { name: 'Name' })
  const first = screen.getByRole('button', { name: 'First action' })
  const cancel = screen.getByRole('button', { name: 'Cancel' })
  expect(document.activeElement).toBe(input)

  fireEvent.keyDown(window, { key: 'Tab' })
  expect(document.activeElement).toBe(first)
  fireEvent.keyDown(window, { key: 'Tab' })
  expect(document.activeElement).toBe(cancel)
  fireEvent.keyDown(window, { key: 'Tab' })
  expect(document.activeElement).toBe(input)
  fireEvent.keyDown(window, { key: 'Tab', shiftKey: true })
  expect(document.activeElement).toBe(cancel)
})

it('returns focus to the trigger after closing', () => {
  function Harness() {
    const [open, setOpen] = useState(false)
    return (
      <>
        <button type="button" onClick={() => setOpen(true)}>Open</button>
        <ModalOverlay open={open} label="Focus return" onClose={() => setOpen(false)}>
          <DialogBody />
        </ModalOverlay>
      </>
    )
  }

  render(<Harness />)
  const trigger = screen.getByRole('button', { name: 'Open' })
  trigger.focus()
  fireEvent.click(trigger)
  expect(document.activeElement).toBe(screen.getByRole('textbox', { name: 'Name' }))
  fireEvent.keyDown(window, { key: 'Escape' })
  expect(screen.queryByRole('dialog')).toBeNull()
  expect(document.activeElement).toBe(trigger)
})

it('closes only the topmost nested dialog on Escape', () => {
  function Harness() {
    const [outer, setOuter] = useState(true)
    const [inner, setInner] = useState(true)
    return (
      <>
        <ModalOverlay open={outer} label="Outer" onClose={() => setOuter(false)}>
          <DialogBody label="Outer body" />
          <ModalOverlay open={inner} label="Inner" onClose={() => setInner(false)}>
            <DialogBody label="Inner body" />
          </ModalOverlay>
        </ModalOverlay>
        <button type="button" onClick={() => setOuter(true)}>Reopen</button>
      </>
    )
  }

  render(<Harness />)
  const innerDialog = screen.getByRole('dialog', { name: 'Inner' })
  expect(innerDialog).toBeTruthy()
  expect(innerDialog.contains(document.activeElement)).toBe(true)
  fireEvent.keyDown(window, { key: 'Escape' })
  expect(screen.queryByRole('dialog', { name: 'Inner' })).toBeNull()
  const outerDialog = screen.getByRole('dialog', { name: 'Outer' })
  expect(outerDialog).toBeTruthy()
  expect(outerDialog.contains(document.activeElement)).toBe(true)
  fireEvent.keyDown(window, { key: 'Escape' })
  expect(screen.queryByRole('dialog')).toBeNull()
})

it('marks lower modal layers inert until they return to the top', () => {
  function Harness() {
    const [inner, setInner] = useState(true)
    return (
      <ModalOverlay open label="Outer" onClose={vi.fn()}>
        <DialogBody label="Outer body" />
        <ModalOverlay open={inner} label="Inner" onClose={() => setInner(false)}>
          <DialogBody label="Inner body" />
        </ModalOverlay>
      </ModalOverlay>
    )
  }

  render(<Harness />)
  const outer = screen.getByRole('dialog', { name: 'Outer' })
  const outerLayer = outer.parentElement!
  expect(outerLayer.hasAttribute('inert')).toBe(true)
  fireEvent.keyDown(window, { key: 'Escape' })
  expect(outerLayer.hasAttribute('inert')).toBe(false)
})

it('respects canDismiss and dismissOnBackdrop', () => {
  const onClose = vi.fn()
  const { rerender } = render(
    <ModalOverlay label="Locked" canDismiss={false} dismissOnBackdrop onClose={onClose}>
      <DialogBody />
    </ModalOverlay>,
  )
  fireEvent.keyDown(window, { key: 'Escape' })
  fireEvent.mouseDown(screen.getByRole('dialog').parentElement!)
  expect(onClose).not.toHaveBeenCalled()

  rerender(
    <ModalOverlay label="Closable" canDismiss dismissOnBackdrop={false} onClose={onClose}>
      <DialogBody />
    </ModalOverlay>,
  )
  fireEvent.mouseDown(screen.getByRole('dialog').parentElement!)
  expect(onClose).not.toHaveBeenCalled()

  rerender(
    <ModalOverlay label="Closable" canDismiss dismissOnBackdrop onClose={onClose}>
      <DialogBody />
    </ModalOverlay>,
  )
  fireEvent.mouseDown(screen.getByRole('dialog').parentElement!)
  expect(onClose).toHaveBeenCalledOnce()
})

it('routes Escape to a non-modal menu above a modal dialog first', () => {
  function Popover({ onClose }: { onClose: () => void }) {
    const ref = useRef<HTMLDivElement>(null)
    useDismissLayer({ kind: 'menu', layerRef: ref, onEscape: onClose })
    return <div ref={ref} role="menu" aria-label="Menu">Menu</div>
  }

  function Harness() {
    const [dialog, setDialog] = useState(true)
    const [menu, setMenu] = useState(true)
    return (
      <ModalOverlay open={dialog} label="Task" onClose={() => setDialog(false)}>
        <DialogBody />
        {menu ? <Popover onClose={() => setMenu(false)} /> : null}
      </ModalOverlay>
    )
  }

  render(<Harness />)
  act(() => {
    fireEvent.keyDown(window, { key: 'Escape' })
  })
  expect(screen.queryByRole('menu', { name: 'Menu' })).toBeNull()
  expect(screen.getByRole('dialog', { name: 'Task' })).toBeTruthy()
  fireEvent.keyDown(window, { key: 'Escape' })
  expect(screen.queryByRole('dialog')).toBeNull()
})

it('gives an always-mounted dialog a fresh layer order when it opens later', () => {
  function Harness() {
    const [confirm, setConfirm] = useState(false)
    return (
      <>
        <ModalOverlay open label="Existing" onClose={vi.fn()}>
          <button type="button" onClick={() => setConfirm(true)}>Ask</button>
          <ModalOverlay open={confirm} label="Confirm" onClose={() => setConfirm(false)}>
            <button type="button">Confirm action</button>
          </ModalOverlay>
        </ModalOverlay>
      </>
    )
  }

  render(<Harness />)
  fireEvent.click(screen.getByRole('button', { name: 'Ask' }))
  expect(screen.getByRole('dialog', { name: 'Confirm' })).toBeTruthy()
  fireEvent.keyDown(window, { key: 'Escape' })
  expect(screen.queryByRole('dialog', { name: 'Confirm' })).toBeNull()
  expect(screen.getByRole('dialog', { name: 'Existing' })).toBeTruthy()
})

it('retains the action name and blocks repeated clicks while a button is busy', () => {
  const run = vi.fn()
  const view = render(<Button loading onClick={run}>Apply</Button>)
  const button = screen.getByRole('button', { name: 'Apply' })
  expect(button.getAttribute('aria-busy')).toBe('true')
  fireEvent.click(button)
  const action = (loading: boolean) => <IconButton label="Retry" onClick={run} loading={loading}>↻</IconButton>
  view.rerender(action(true))
  const retry = screen.getByRole('button', { name: 'Retry' })
  expect(retry.getAttribute('aria-busy')).toBe('true')
  fireEvent.click(retry)
  expect(run).not.toHaveBeenCalled()
  view.rerender(action(false))
  fireEvent.click(screen.getByRole('button', { name: 'Retry' }))
  expect(run).toHaveBeenCalledOnce()
})
