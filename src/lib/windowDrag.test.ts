// @vitest-environment jsdom
import { afterEach, expect, it } from 'vitest'
import {
  canStartWindowDrag,
  exceedsWindowDragThreshold,
  windowDragPosition,
  WINDOW_DRAG_THRESHOLD,
} from './windowDrag'
import capabilities from '../../src-tauri/capabilities/default.json'

afterEach(() => {
  document.body.replaceChildren()
})

function append(html: string): HTMLElement {
  const host = document.createElement('div')
  host.innerHTML = html
  document.body.append(host)
  const target = host.firstElementChild
  if (!(target instanceof HTMLElement)) throw new Error('missing target')
  return target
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

it('grants the window position permission used by pointer drag', () => {
  expect(capabilities.permissions).toContain('core:window:allow-set-position')
})
