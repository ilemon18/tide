// @vitest-environment jsdom
import React from 'react'
import { act, cleanup, fireEvent, render, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import {
  canStartWindowDrag,
  exceedsWindowDragThreshold,
  useWindowDrag,
  windowDragPosition,
  WINDOW_DRAG_THRESHOLD,
} from './windowDrag'
import capabilities from '../../src-tauri/capabilities/default.json'

const { win, invoke } = vi.hoisted(() => ({
  win: {
    setPosition: vi.fn().mockResolvedValue(undefined),
    toggleMaximize: vi.fn().mockResolvedValue(undefined),
    outerPosition: vi.fn().mockRejectedValue(new Error('drag must not read the physical position')),
    scaleFactor: vi.fn().mockRejectedValue(new Error('drag must not read the display scale')),
    onScaleChanged: vi.fn(),
  },
  invoke: vi.fn(),
}))

vi.mock('@tauri-apps/api/core', () => ({ invoke }))
vi.mock('@tauri-apps/api/window', () => ({
  getCurrentWindow: () => win,
  LogicalPosition: class LogicalPosition {
    constructor(public x: number, public y: number) {}
  },
}))

let frame: FrameRequestCallback | null = null
let originalDpr: PropertyDescriptor | undefined

beforeEach(() => {
  Object.defineProperty(window, '__TAURI_INTERNALS__', { value: {}, configurable: true })
  originalDpr = Object.getOwnPropertyDescriptor(window, 'devicePixelRatio')
  frame = null
  vi.stubGlobal('requestAnimationFrame', vi.fn((callback: FrameRequestCallback) => {
    frame = callback
    return 1
  }))
  vi.stubGlobal('cancelAnimationFrame', vi.fn())
  invoke.mockImplementation((command: string) =>
    command === 'window_drag_origin' ? Promise.resolve([1700, 480]) : Promise.resolve(undefined),
  )
})

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
  vi.clearAllMocks()
  delete (window as Window & { __TAURI_INTERNALS__?: unknown }).__TAURI_INTERNALS__
  if (originalDpr) Object.defineProperty(window, 'devicePixelRatio', originalDpr)
})

function append(html: string): HTMLElement {
  const host = document.createElement('div')
  host.innerHTML = html
  document.body.append(host)
  const target = host.firstElementChild
  if (!(target instanceof HTMLElement)) throw new Error('missing target')
  return target
}

function flushFrame() {
  const callback = frame
  frame = null
  callback?.(0)
}

function DragHost() {
  const barRef = React.useRef<HTMLDivElement>(null)
  useWindowDrag(barRef, true)
  return React.createElement('div', { ref: barRef, 'data-window-drag': '' })
}

it('starts on blank chrome but not on controls, editing surfaces or opt-outs', () => {
  expect(canStartWindowDrag(null)).toBe(true)
  expect(canStartWindowDrag(append('<div></div>'))).toBe(true)
  expect(canStartWindowDrag(append('<button><span>open</span></button>').querySelector('span'))).toBe(false)
  expect(canStartWindowDrag(append('<a href="#x">link</a>'))).toBe(false)
  expect(canStartWindowDrag(append('<input />'))).toBe(false)
  expect(canStartWindowDrag(append('<div contenteditable="true"></div>'))).toBe(false)
  expect(canStartWindowDrag(append('<div role="button"></div>'))).toBe(false)
  expect(canStartWindowDrag(append('<div data-window-drag-ignore></div>'))).toBe(false)
  expect(canStartWindowDrag(append('<div contenteditable="false"></div>'))).toBe(true)
})

it('waits for the pointer to leave the click tolerance before moving', () => {
  expect(WINDOW_DRAG_THRESHOLD).toBe(2)
  expect(exceedsWindowDragThreshold(10, 10, 11, 11)).toBe(false)
  expect(exceedsWindowDragThreshold(10, 10, 12, 10)).toBe(true)
  expect(exceedsWindowDragThreshold(10, 10, 10, 8)).toBe(true)
})

it('keeps the grab point when translating pointer deltas into a window position', () => {
  expect(windowDragPosition(100, 200, 50, 60, 57, 63)).toEqual({ x: 107, y: 203 })
  expect(windowDragPosition(-40, 12, 0, 0, -10, -6)).toEqual({ x: -50, y: 6 })
})

it('uses the same logical point deltas after crossing to another display scale', () => {
  expect(windowDragPosition(1700, 480, 1800, 500, 1850, 520)).toEqual({ x: 1750, y: 500 })
  expect(windowDragPosition(1700, 480, 1800, 500, 1950, 540)).toEqual({ x: 1850, y: 520 })
})

it('anchors once and follows pointer deltas without re-reading position or scale', async () => {
  const { container } = render(React.createElement(DragHost))
  const bar = container.firstElementChild as HTMLElement

  fireEvent.pointerDown(bar, { button: 0, pointerId: 1, screenX: 1800, screenY: 500, buttons: 1 })
  await waitFor(() => expect(invoke).toHaveBeenCalledWith('window_drag_origin'))
  await act(async () => { await Promise.resolve() })

  fireEvent.pointerMove(bar, { pointerId: 1, screenX: 1850, screenY: 520, buttons: 1 })
  act(() => flushFrame())
  expect(win.setPosition).toHaveBeenLastCalledWith(expect.objectContaining({ x: 1750, y: 500 }))

  Object.defineProperty(window, 'devicePixelRatio', { configurable: true, value: 1 })
  fireEvent.pointerMove(bar, { pointerId: 1, screenX: 1950, screenY: 540, buttons: 1 })
  act(() => flushFrame())
  expect(win.setPosition).toHaveBeenLastCalledWith(expect.objectContaining({ x: 1850, y: 520 }))

  expect(win.setPosition).toHaveBeenCalledTimes(2)
  expect(win.outerPosition).not.toHaveBeenCalled()
  expect(win.scaleFactor).not.toHaveBeenCalled()
  expect(win.onScaleChanged).not.toHaveBeenCalled()
})

it('drops the drag session on pointer-up and window blur', async () => {
  const { container } = render(React.createElement(DragHost))
  const bar = container.firstElementChild as HTMLElement

  fireEvent.pointerDown(bar, { button: 0, pointerId: 1, screenX: 1800, screenY: 500, buttons: 1 })
  await waitFor(() => expect(invoke).toHaveBeenCalledWith('window_drag_origin'))
  fireEvent.pointerUp(bar, { pointerId: 1 })
  fireEvent.pointerMove(bar, { pointerId: 1, screenX: 1900, screenY: 600, buttons: 1 })
  act(() => flushFrame())
  expect(win.setPosition).not.toHaveBeenCalled()

  fireEvent.pointerDown(bar, { button: 0, pointerId: 2, screenX: 1800, screenY: 500, buttons: 1 })
  await waitFor(() => expect(invoke).toHaveBeenCalledTimes(2))
  window.dispatchEvent(new Event('blur'))
  fireEvent.pointerMove(bar, { pointerId: 2, screenX: 1900, screenY: 600, buttons: 1 })
  act(() => flushFrame())
  expect(win.setPosition).not.toHaveBeenCalled()
})

it('grants the window position permission used by pointer drag', () => {
  expect(capabilities.permissions).toContain('core:window:allow-set-position')
})
