/** Recognize two complete, unmodified taps. A selection chord must never count. */
export function doubleShift(open: () => void) {
  let down: number | undefined
  let first: number | undefined
  const reset = () => { down = undefined; first = undefined }
  const key = (event: KeyboardEvent) => {
    const target = event.target instanceof Element ? event.target : null
    if (event.key !== 'Shift' || event.repeat || event.defaultPrevented || event.isComposing ||
        event.keyCode === 229 || event.metaKey || event.ctrlKey || event.altKey ||
        (target?.closest('input,textarea,[contenteditable=true]') && !target.closest('.cm-editor'))) {
      reset()
      return
    }
    if (event.type === 'keydown') {
      if (down !== undefined) reset()
      else down = event.timeStamp
      return
    }
    if (down === undefined || event.timeStamp - down > 350) {
      reset()
      return
    }
    down = undefined
    if (first !== undefined && event.timeStamp - first < 350) {
      reset()
      open()
    } else first = event.timeStamp
  }
  window.addEventListener('keydown', key, true)
  window.addEventListener('keyup', key, true)
  window.addEventListener('pointerdown', reset, true)
  window.addEventListener('blur', reset)
  return () => {
    window.removeEventListener('keydown', key, true)
    window.removeEventListener('keyup', key, true)
    window.removeEventListener('pointerdown', reset, true)
    window.removeEventListener('blur', reset)
  }
}
