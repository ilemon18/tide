import type { MouseEvent as ReactMouseEvent } from 'react'
import { getCurrentWindow } from '@tauri-apps/api/window'

export function hasTauriWindow(): boolean {
  return typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window
}

const WINDOW_DRAG_IGNORE_SELECTOR = [
  'a',
  'button',
  'input',
  'select',
  'textarea',
  'label',
  'summary',
  '[contenteditable]:not([contenteditable="false"])',
  '[tabindex]:not([tabindex="-1"])',
  '[role="button"]',
  '[role="link"]',
  '[role="menuitem"]',
  '[role="tab"]',
  '[role="checkbox"]',
  '[role="radio"]',
  '[role="switch"]',
  '[role="option"]',
  '[data-tab-id]',
  '[data-terminal-tab]',
].join(', ')

/**
 * Move the native window from blank chrome while leaving controls to their own gestures.
 * This is explicit rather than a Tauri drag region so blank double-clicks can still open the tab menu.
 */
export function startWindowDragFromBlank(event: ReactMouseEvent<HTMLElement>): void {
  if (
    event.button !== 0 ||
    event.detail > 1 ||
    event.defaultPrevented ||
    !hasTauriWindow()
  ) {
    return
  }
  if (event.target instanceof Element && event.target.closest(WINDOW_DRAG_IGNORE_SELECTOR)) return
  event.preventDefault()
  try {
    void getCurrentWindow().startDragging().catch(() => {})
  } catch {
    /* Plain browser preview: there is no native window to drag */
  }
}
