import { focusInitial, trapTabKey } from './focus'

export type OverlayDismissReason = 'escape' | 'backdrop'
export type OverlayKind = 'modal' | 'alert' | 'quick' | 'media' | 'popover' | 'menu'

type Entry = {
  id: number
  order: number
  kind: OverlayKind
  modal: boolean
  layer: HTMLElement
  content: () => HTMLElement | null
  previousFocus: HTMLElement | null
  requestClose: (reason: OverlayDismissReason) => void
  trapFocus: boolean
  restoreFocus: boolean
}

const entries: Entry[] = []
const managedInert = new Map<HTMLElement, boolean>()
let nextId = 1
let nextOrder = 1
let listening = false

function setManagedInert(element: HTMLElement, inert: boolean): void {
  if (!managedInert.has(element)) managedInert.set(element, element.hasAttribute('inert'))
  element.toggleAttribute('inert', inert)
}

function restoreManagedInert(element: HTMLElement): void {
  if (!managedInert.has(element)) return
  const original = managedInert.get(element)!
  element.toggleAttribute('inert', original)
  managedInert.delete(element)
}

function syncLayers(): void {
  const appRoot = document.getElementById('root')
  const modalEntries = entries.filter((entry) => entry.modal)
  const topModal = modalEntries[modalEntries.length - 1]

  if (appRoot) {
    if (modalEntries.length > 0) setManagedInert(appRoot, true)
    else restoreManagedInert(appRoot)
  }

  // Modal layers form their own inert stack; non-modal popovers only participate in Escape ordering.
  modalEntries.forEach((entry, index) => {
    entry.layer.style.setProperty('--overlay-depth', String(index))
    if (entry === topModal) {
      restoreManagedInert(entry.layer)
    } else {
      setManagedInert(entry.layer, true)
    }
  })
}

function topEntry(): Entry | undefined {
  return entries[entries.length - 1]
}

function onKeyDown(event: KeyboardEvent): void {
  if (event.isComposing || event.keyCode === 229) return
  const top = topEntry()
  if (!top) return

  if (event.key === 'Escape') {
    event.preventDefault()
    event.stopImmediatePropagation()
    top.requestClose('escape')
    return
  }

  if (event.key === 'Tab' && top.trapFocus) {
    const content = top.content()
    if (!content) return
    trapTabKey(content, event)
  }
}

function updateListener(): void {
  const shouldListen = entries.length > 0
  if (shouldListen && !listening) {
    window.addEventListener('keydown', onKeyDown, true)
    listening = true
  } else if (!shouldListen && listening) {
    window.removeEventListener('keydown', onKeyDown, true)
    listening = false
  }
}

export function nextOverlayOrder(): number {
  return nextOrder++
}

export function registerOverlay(args: Omit<Entry, 'id' | 'previousFocus' | 'modal'> & { modal?: boolean; previousFocus?: HTMLElement | null }): number {
  const id = nextId++
  entries.push({
    ...args,
    modal: args.modal ?? true,
    id,
    previousFocus: args.previousFocus ?? (document.activeElement instanceof HTMLElement && document.activeElement !== document.body ? document.activeElement : null),
  })
  entries.sort((left, right) => left.order - right.order || left.id - right.id)
  updateListener()
  syncLayers()
  return id
}

export function unregisterOverlay(id: number): void {
  const index = entries.findIndex((entry) => entry.id === id)
  if (index < 0) return
  const [entry] = entries.splice(index, 1)
  if (!entry) return

  const active = document.activeElement
  const content = entry.content()
  const closingOwnsFocus = active === null || active === document.body || Boolean(content && active && content.contains(active))
  restoreManagedInert(entry.layer)
  syncLayers()
  updateListener()

  if (entry.restoreFocus && closingOwnsFocus) {
    const previous = entry.previousFocus
    if (previous?.isConnected && !previous.closest('[inert]')) {
      previous.focus({ preventScroll: true })
    } else {
      const remainingTop = topEntry()
      if (remainingTop?.modal) {
        const content = remainingTop.content()
        if (content) focusInitial(content)
      }
    }
  }
}

export function isTopOverlay(id: number): boolean {
  return topEntry()?.id === id
}

export function hasOpenOverlay(): boolean {
  return entries.length > 0
}

export function hasOpenModal(): boolean {
  return entries.length > 0
}
