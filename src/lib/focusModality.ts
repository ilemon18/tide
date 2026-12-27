/** WebViews can carry :focus-visible from a text field into a pointer-opened dialog. */
export function trackFocusModality(target: Window) {
  const root = target.document.documentElement
  const pointer = () => root.toggleAttribute('data-pointer-focus', true)
  const keyboard = (event: KeyboardEvent) => {
    if (event.isComposing || ['Shift', 'Control', 'Alt', 'Meta'].includes(event.key)) return
    root.removeAttribute('data-pointer-focus')
  }

  // Run before shortcut handlers and focus traps move focus, including into portals.
  target.addEventListener('pointerdown', pointer, true)
  target.addEventListener('keydown', keyboard, true)
  return () => {
    target.removeEventListener('pointerdown', pointer, true)
    target.removeEventListener('keydown', keyboard, true)
    root.removeAttribute('data-pointer-focus')
  }
}
