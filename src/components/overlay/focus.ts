const FOCUSABLE_SELECTOR = [
  'a[href]',
  'area[href]',
  'button:not([disabled])',
  'input:not([disabled]):not([type="hidden"])',
  'select:not([disabled])',
  'textarea:not([disabled])',
  'iframe',
  'object',
  'embed',
  '[contenteditable="true"]',
  '[tabindex]:not([tabindex="-1"])',
].join(',')

export function focusableElements(container: HTMLElement): HTMLElement[] {
  return Array.from(container.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR)).filter((element) => {
    if (element.closest('[inert]')) return false
    if (element.getAttribute('aria-hidden') === 'true') return false
    return !element.hasAttribute('disabled') && element.tabIndex >= 0
  })
}

export function focusElement(element: HTMLElement | null | undefined, preventScroll = true): boolean {
  if (!element || !element.isConnected || element.hasAttribute('disabled')) return false
  element.focus({ preventScroll })
  return document.activeElement === element
}

export type InitialFocusTarget = HTMLElement | { current: HTMLElement | null } | null | undefined

export function focusInitial(
  container: HTMLElement,
  preferred?: InitialFocusTarget,
  mode: 'first' | 'cancel' | 'none' = 'first',
): void {
  if (mode === 'none') return
  const preferredElement = preferred && 'current' in preferred ? preferred.current : preferred
  if (focusElement(preferredElement)) return

  if (mode === 'cancel') {
    if (focusElement(container.querySelector<HTMLElement>('[data-dialog-cancel]'))) return
  }

  const explicit = container.querySelector<HTMLElement>('[data-dialog-initial-focus]')
  if (focusElement(explicit)) return

  const field = container.querySelector<HTMLElement>(
    'input:not([disabled]):not([type="hidden"]), select:not([disabled]), textarea:not([disabled]), [contenteditable="true"]',
  )
  if (field && !field.closest('[inert]')) {
    if (focusElement(field)) return
  }

  const focusable = focusableElements(container)
  const first = focusable.find((element) => !element.hasAttribute('data-dialog-close')) ?? focusable[0]
  if (focusElement(first)) return

  container.focus({ preventScroll: true })
}

export function trapTabKey(container: HTMLElement, event: KeyboardEvent): void {
  const focusable = focusableElements(container)
  if (focusable.length === 0) {
    event.preventDefault()
    container.focus({ preventScroll: true })
    return
  }

  const first = focusable[0]!
  const last = focusable[focusable.length - 1]!
  const active = document.activeElement
  const current = active instanceof HTMLElement ? focusable.indexOf(active) : -1
  const next = event.shiftKey
    ? current <= 0 ? last : focusable[current - 1]!
    : current < 0 || current >= focusable.length - 1 ? first : focusable[current + 1]!
  event.preventDefault()
  next.focus()
}
