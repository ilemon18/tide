// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { createScreenshotMarquee, marqueeGeometry } from './marquee'

let dispose: (() => void) | undefined
let viewport = 1232
let keyboard = false
let resize: () => void
let visible: (value: boolean) => void
const resizeDisconnect = vi.fn()
const visibilityDisconnect = vi.fn()
const reducedMotion = Object.assign(new EventTarget(), {
  matches: false,
  media: '(prefers-reduced-motion: reduce)',
  onchange: null,
  addListener() {},
  removeListener() {},
})

beforeEach(() => {
  vi.useFakeTimers()
  viewport = 1232
  keyboard = false
  reducedMotion.matches = false
  document.body.innerHTML = `<div class="screenshot-flow"><button id="pause">Pause</button><div class="screenshot-wall">${[
    0, 1,
  ]
    .map(
      (row) =>
        `<div class="shot-track" tabindex="0"><div class="wall-track"><div class="wall-group" data-wall-originals>${[
          0, 1, 2, 3,
        ]
          .map(
            (card) =>
              `<button class="shot-card" data-wall-original><img src="${row}-${card}.jpg"></button>`,
          )
          .join(
            '',
          )}</div><div class="wall-group" data-wall-copy aria-hidden="true"></div></div></div>`,
    )
    .join('')}</div></div><button id="outside">Outside</button>`
  vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockImplementation(() => viewport)
  vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockReturnValue(
    new DOMRect(0, 0, 380, 240),
  )
  vi.spyOn(window, 'getComputedStyle').mockReturnValue({
    columnGap: '20px',
  } as CSSStyleDeclaration)
  vi.stubGlobal(
    'ResizeObserver',
    class {
      constructor(callback: () => void) {
        resize = callback
      }
      observe() {}
      disconnect = resizeDisconnect
    },
  )
  vi.stubGlobal(
    'IntersectionObserver',
    class {
      constructor(callback: (entries: { isIntersecting: boolean }[]) => void) {
        visible = (value) => callback([{ isIntersecting: value }])
      }
      observe() {}
      disconnect = visibilityDisconnect
    },
  )
})
afterEach(() => {
  dispose?.()
  dispose = undefined
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
  vi.clearAllMocks()
  vi.useRealTimers()
})

function connect() {
  const flow = document.querySelector<HTMLElement>('.screenshot-flow')!
  const motion = createScreenshotMarquee(flow, {
    speed: 24,
    reducedMotion,
    isKeyboard: () => keyboard,
  })
  dispose = motion.dispose
  return { flow, motion }
}

it('places the lower card center at the upper gap and leaves no empty edge at either seam', () => {
  const desktop = marqueeGeometry(1232, 380, 20, 4, 24)!
  expect(desktop).toEqual({
    repetitions: 1,
    period: 1600,
    stagger: 200,
    seconds: 1600 / 24,
  })
  for (const [viewport, width, gap, count] of [
    [347, 214.5, 14, 4],
    [620, 260, 20, 1],
    [7680, 380, 20, 4],
  ]) {
    const { period, stagger, repetitions } = marqueeGeometry(viewport, width, gap, count, 24)!
    expect(stagger + width / 2).toBe(width + gap / 2)
    expect(period - stagger).toBeGreaterThanOrEqual(viewport)
    expect(2 * period - (period + stagger)).toBeGreaterThanOrEqual(viewport)
    if (repetitions > 1) expect(period - count * (width + gap) - stagger).toBeLessThan(viewport)
  }
  expect(marqueeGeometry(0, 380, 20, 4, 24)).toBeUndefined()
  expect(marqueeGeometry(1232, 380, 20, 4, 0)).toBeUndefined()
})

it('keeps one accessible image set and sheds extra repeats on resize without losing focused originals', () => {
  const { flow } = connect()
  expect(flow.querySelectorAll('[data-wall-original]')).toHaveLength(8)
  expect(flow.querySelectorAll('.shot-card')).toHaveLength(16)
  for (const card of flow.querySelectorAll<HTMLElement>('[data-wall-clone]')) {
    expect(card.tabIndex).toBe(-1)
    expect(card.getAttribute('aria-hidden')).toBe('true')
  }
  keyboard = true
  const original = flow.querySelector<HTMLButtonElement>('[data-wall-original]')!
  original.focus()
  viewport = 5000
  resize()
  vi.advanceTimersByTime(17)
  expect(flow.querySelectorAll('.shot-card')).toHaveLength(64)
  expect(new Set(Array.from(flow.querySelectorAll('img'), (img) => img.src)).size).toBe(8)
  expect(document.activeElement).toBe(original)
  viewport = 1232
  resize()
  vi.advanceTimersByTime(17)
  expect(flow.querySelectorAll('.shot-card')).toHaveLength(16)
  expect(document.activeElement).toBe(original)
})

it('coalesces resize bursts outside observer delivery and cancels pending layout work on disposal', () => {
  const { flow, motion } = connect()
  viewport = 5000
  resize()
  resize()
  expect(flow.querySelectorAll('.shot-card')).toHaveLength(16)
  expect(vi.getTimerCount()).toBe(1)
  vi.advanceTimersByTime(17)
  expect(flow.querySelectorAll('.shot-card')).toHaveLength(64)
  expect(vi.getTimerCount()).toBe(0)
  viewport = 1232
  resize()
  motion.dispose()
  dispose = undefined
  expect(vi.getTimerCount()).toBe(0)
  vi.advanceTimersByTime(17)
  expect(flow.querySelectorAll('.shot-card')).toHaveLength(64)
})

it('pauses overlapping interactions and offscreen work without a timer, and disposes both observers', () => {
  const { flow, motion } = connect()
  expect(flow.dataset.running).toBe('false')
  visible(true)
  expect(flow.dataset.running).toBe('true')
  flow.dispatchEvent(new Event('pointerenter'))
  motion.pause('zoom', true)
  flow.dispatchEvent(new Event('pointerleave'))
  expect(flow.dataset.running).toBe('false')
  motion.pause('zoom', false)
  expect(flow.dataset.running).toBe('true')
  reducedMotion.matches = true
  reducedMotion.dispatchEvent(new Event('change'))
  expect(flow.dataset.static).toBe('true')
  expect(flow.dataset.running).toBe('false')
  reducedMotion.matches = false
  reducedMotion.dispatchEvent(new Event('change'))
  expect(flow.dataset.running).toBe('true')
  visible(false)
  expect(flow.dataset.running).toBe('false')
  expect(vi.getTimerCount()).toBe(0)
  motion.dispose()
  dispose = undefined
  expect(resizeDisconnect).toHaveBeenCalledOnce()
  expect(visibilityDisconnect).toHaveBeenCalledOnce()
})

it('uses static native scrolling for keyboard inspection and prevents clone focus or pointer-target reflow', () => {
  const { flow, motion } = connect()
  visible(true)
  keyboard = true
  const original = flow.querySelector<HTMLButtonElement>('[data-wall-original]')!
  original.focus()
  expect(flow.dataset.static).toBe('true')
  expect(flow.dataset.running).toBe('false')
  const event = new MouseEvent('pointerdown', {
    bubbles: true,
    cancelable: true,
  })
  flow.querySelector('[data-wall-clone]')!.dispatchEvent(event)
  expect(event.defaultPrevented).toBe(true)
  motion.pointer(original)
  expect(flow.dataset.static).toBe('true')
  motion.pause('zoom', true)
  document.querySelector<HTMLButtonElement>('#outside')!.focus()
  expect(flow.dataset.static).toBe('true')
  original.focus()
  motion.pause('zoom', false)
  expect(document.activeElement).toBe(original)
  motion.pointer(document.querySelector('#outside'))
  expect(flow.dataset.static).toBe('false')
  expect(flow.dataset.running).toBe('true')
})

it('pauses for the keyboard toolbar before entering flat native image navigation', () => {
  const { flow } = connect()
  visible(true)
  keyboard = true
  document.querySelector<HTMLButtonElement>('#pause')!.focus()
  expect(flow.dataset.running).toBe('false')
  expect(flow.dataset.static).toBe('false')
  flow.querySelector<HTMLButtonElement>('[data-wall-original]')!.focus()
  expect(flow.dataset.static).toBe('true')
  expect(flow.dataset.running).toBe('false')
})
