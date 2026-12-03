type Geometry = {
  repetitions: number
  period: number
  stagger: number
  seconds: number
}

/** A full extra half-step keeps the right-moving row covered at both ends of its loop. */
export function marqueeGeometry(
  viewport: number,
  width: number,
  gap: number,
  count: number,
  speed: number,
): Geometry | undefined {
  if (![viewport, width, gap, count, speed].every(Number.isFinite)) return
  if (viewport <= 0 || width <= 0 || gap < 0 || count <= 0 || speed <= 0) return
  const stagger = (width + gap) / 2
  const cycle = count * (width + gap)
  const repetitions = Math.max(1, Math.ceil((viewport + stagger) / cycle))
  const period = repetitions * cycle
  return { repetitions, period, stagger, seconds: period / speed }
}

/** CSS owns each frame. Observers only resize or pause the two bounded, cached-image groups. */
export function createScreenshotMarquee(
  flow: HTMLElement,
  options: {
    speed: number
    reducedMotion: MediaQueryList
    isKeyboard: () => boolean
  },
) {
  const lifecycle = new AbortController()
  const signal = lifecycle.signal
  const wall = flow.querySelector<HTMLElement>('.screenshot-wall')!
  const pauses = new Set<string>(['offscreen'])
  const rows = Array.from(wall.querySelectorAll<HTMLElement>('.shot-track'), (element) => {
    const group = element.querySelector<HTMLElement>('[data-wall-originals]')!
    return {
      element,
      group,
      copy: element.querySelector<HTMLElement>('[data-wall-copy]')!,
      cards: Array.from(group.querySelectorAll<HTMLButtonElement>('.shot-card')),
      repetitions: 0,
    }
  })
  let manual = false
  let ready = false
  let resize: ResizeObserver | undefined
  let visibility: IntersectionObserver | undefined
  let resizeFrame: number | undefined

  function refresh(): void {
    const previous = flow.dataset.static === 'true'
    const current = manual || options.reducedMotion.matches || !ready
    flow.dataset.static = String(current)
    if (previous && !current) rows.forEach(({ element }) => (element.scrollLeft = 0))
    flow.dataset.running = String(ready && !current && pauses.size === 0)
  }
  function pause(reason: string, value: boolean): void {
    if (value) pauses.add(reason)
    else pauses.delete(reason)
    refresh()
  }
  function clone(card: HTMLButtonElement): HTMLButtonElement {
    const copy = card.cloneNode(true) as HTMLButtonElement
    copy.removeAttribute('data-wall-original')
    copy.dataset.wallClone = ''
    copy.setAttribute('aria-hidden', 'true')
    copy.tabIndex = -1
    return copy
  }
  function measure(): void {
    ready = true
    for (const row of rows) {
      const geometry = marqueeGeometry(
        row.element.clientWidth,
        row.cards[0]?.getBoundingClientRect().width ?? 0,
        parseFloat(getComputedStyle(row.group).columnGap) || 0,
        row.cards.length,
        options.speed,
      )
      if (!geometry) {
        ready = false
        continue
      }
      if (row.repetitions !== geometry.repetitions) {
        row.group.querySelectorAll('[data-wall-clone]').forEach((card) => card.remove())
        for (let repeat = 1; repeat < geometry.repetitions; repeat++)
          row.group.append(...row.cards.map(clone))
        row.copy.replaceChildren(
          ...Array.from(row.group.children, (card) => clone(card as HTMLButtonElement)),
        )
        row.repetitions = geometry.repetitions
      }
      row.element.style.setProperty('--wall-period', geometry.period + 'px')
      row.element.style.setProperty('--wall-stagger', geometry.stagger + 'px')
      row.element.style.setProperty('--wall-duration', geometry.seconds + 's')
    }
    flow.dataset.ready = String(ready)
    refresh()
  }

  function scheduleMeasure(): void {
    if (resizeFrame !== undefined || signal.aborted) return
    // Layout writes must run outside ResizeObserver delivery, once per resize burst.
    resizeFrame = requestAnimationFrame(() => {
      resizeFrame = undefined
      if (!signal.aborted) measure()
    })
  }

  if (typeof ResizeObserver === 'function') {
    resize = new ResizeObserver(scheduleMeasure)
    resize.observe(wall)
  } else window.addEventListener('resize', scheduleMeasure, { signal })
  if (typeof IntersectionObserver === 'function') {
    visibility = new IntersectionObserver(([entry]) => pause('offscreen', !entry.isIntersecting), {
      threshold: 0.1,
    })
    visibility.observe(wall)
  } else pauses.delete('offscreen')
  flow.addEventListener('pointerenter', () => pause('hover', true), { signal })
  flow.addEventListener('pointerleave', () => pause('hover', false), {
    signal,
  })
  flow.addEventListener(
    'pointerdown',
    (event) => {
      if (event.target instanceof Element && event.target.closest('[data-wall-clone]'))
        event.preventDefault()
    },
    { signal },
  )
  flow.addEventListener(
    'focusin',
    (event) => {
      if (options.isKeyboard()) {
        if (event.target instanceof Node && wall.contains(event.target)) manual = true
        pause('focus', true)
        if (event.target instanceof HTMLElement)
          event.target.scrollIntoView?.({
            block: 'nearest',
            inline: 'nearest',
            behavior: 'instant',
          })
      }
    },
    { signal },
  )
  flow.addEventListener(
    'focusout',
    (event) => {
      if (pauses.has('zoom')) return
      if (!(event.relatedTarget instanceof Node) || !flow.contains(event.relatedTarget)) {
        manual = false
        pause('focus', false)
      }
    },
    { signal },
  )
  document.addEventListener('visibilitychange', () => pause('hidden', document.hidden), { signal })
  options.reducedMotion.addEventListener(
    'change',
    () => pause('reduced', options.reducedMotion.matches),
    {
      signal,
    },
  )
  pause('hidden', document.hidden)
  pause('reduced', options.reducedMotion.matches)
  pause('hover', flow.matches(':hover'))
  measure()

  return {
    pause,
    keyboard(): void {
      if (!flow.contains(document.activeElement)) return
      if (wall.contains(document.activeElement)) manual = true
      pause('focus', true)
    },
    pointer(target: EventTarget | null): void {
      // Do not reflow a keyboard-selected card between pointerdown and click.
      if (pauses.has('zoom') || (target instanceof Node && flow.contains(target))) return
      manual = false
      pause('focus', false)
    },
    dispose(): void {
      lifecycle.abort()
      resize?.disconnect()
      visibility?.disconnect()
      if (resizeFrame !== undefined) cancelAnimationFrame(resizeFrame)
      resizeFrame = undefined
      flow.dataset.running = 'false'
    },
  }
}
