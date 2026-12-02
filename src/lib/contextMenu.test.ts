// @vitest-environment jsdom
import { expect, it, vi } from 'vitest'
import { suppressDefaultContextMenu } from './contextMenu'

it('keeps the native editing menu on text fields and suppresses it elsewhere without stopping propagation', () => {
  const stop = suppressDefaultContextMenu(document)
  const region = document.createElement('div')
  const customMenu = vi.fn()
  const bubbled = vi.fn()
  region.addEventListener('contextmenu', customMenu)
  document.body.addEventListener('contextmenu', bubbled)
  document.body.append(region)
  try {
    for (const tag of ['div', 'input', 'textarea', 'img']) {
      const element = document.createElement(tag)
      region.append(element)
      const event = new MouseEvent('contextmenu', { bubbles: true, cancelable: true })
      element.dispatchEvent(event)
      expect(event.defaultPrevented).toBe(tag === 'input' || tag === 'textarea' ? false : true)
    }
    expect(customMenu).toHaveBeenCalledTimes(4)
    expect(bubbled).toHaveBeenCalledTimes(4)
    const checkbox = document.createElement('input')
    checkbox.type = 'checkbox'
    region.append(checkbox)
    const checkboxMenu = new MouseEvent('contextmenu', { bubbles: true, cancelable: true })
    checkbox.dispatchEvent(checkboxMenu)
    expect(checkboxMenu.defaultPrevented).toBe(true)
    const disabled = document.createElement('textarea')
    disabled.disabled = true
    region.append(disabled)
    const disabledMenu = new MouseEvent('contextmenu', { bubbles: true, cancelable: true })
    disabled.dispatchEvent(disabledMenu)
    expect(disabledMenu.defaultPrevented).toBe(true)
    stop()
    const event = new MouseEvent('contextmenu', { bubbles: true, cancelable: true })
    region.dispatchEvent(event)
    expect(event.defaultPrevented).toBe(false)
  } finally {
    stop()
    document.body.removeEventListener('contextmenu', bubbled)
    region.remove()
  }
})
