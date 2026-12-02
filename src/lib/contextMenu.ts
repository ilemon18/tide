/** Suppress the webview menu while allowing component contextmenu handlers to run. */
const nativeTextInputTypes = new Set(['text', 'search', 'url', 'tel', 'email', 'password', 'number'])

export function suppressDefaultContextMenu(target: Document) {
  const preventDefault = (event: MouseEvent) => {
    const element = event.target instanceof Element ? event.target.closest('input, textarea') : null
    if (element instanceof HTMLTextAreaElement) {
      if (!element.disabled) return
    } else if (element instanceof HTMLInputElement) {
      if (!element.disabled && nativeTextInputTypes.has(element.type)) return
    }
    event.preventDefault()
  }
  target.addEventListener('contextmenu', preventDefault, true)
  return () => target.removeEventListener('contextmenu', preventDefault, true)
}
