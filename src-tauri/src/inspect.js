(action, owner) => {
  if (window !== top || !/^https?:$/.test(location.protocol) || location.username || location.password || !['localhost', '127.0.0.1', '[::1]'].includes(location.hostname)) return ''
  const key = '__tideLocalInspection'
  const previous = window[key]
  if (action === 'read') return previous?.owner === owner ? previous.read() : ''
  if (action === 'stop') {
    if (previous?.owner === owner) previous.stop()
    return ''
  }
  previous?.stop?.()
  const listeners = new AbortController()
  const options = { capture: true, signal: listeners.signal }
  const href = location.href
  const errors = new Map()
  let paused = false
  let selected, snapshot, overlay, original, wrapper, timer
  const clean = text => text.slice(0, 1024)
    .replace(/[?#][^\s]*/g, '')
    .replace(/(?:authorization|bearer|cookie|token|password|secret|api[-_]?key)\b.*/ig, '[…]')
  const capture = value => {
    if (paused || typeof value !== 'string' || href !== location.href) return
    const line = clean(value).slice(0, 360)
    if (errors.size >= 20 && !errors.has(line)) errors.delete(errors.keys().next().value)
    errors.set(line, (errors.get(line) || 0) + 1)
  }
  const stop = () => {
    clearTimeout(timer)
    listeners.abort()
    overlay?.remove()
    if (wrapper && console.error === wrapper) console.error = original
    delete window[key]
  }
  window[key] = { owner, stop, read() {
    if (location.href !== href || (selected && !selected.isConnected)) return ''
    paused = true
    return JSON.stringify({ page: location.origin + location.pathname, element: snapshot, errors: [...errors] })
  } }
  addEventListener('pagehide', stop, options)
  timer = setTimeout(() => { if (window[key]?.stop === stop) stop() }, 300000)
  if (action === 'errors' || action === 'both') {
    addEventListener('error', e => capture(e.message), options)
    addEventListener('unhandledrejection', e => capture(e.reason instanceof Error ? e.reason.stack : e.reason), options)
    original = console.error
    wrapper = function (...args) {
      original.apply(console, args)
      for (const arg of args.slice(0, 4)) capture(arg instanceof Error ? arg.stack : arg)
    }
    console.error = wrapper
  }
  if (action === 'pick' || action === 'both') {
    overlay = document.createElement('div')
    overlay.style.cssText = 'position:fixed;pointer-events:none;z-index:2147483647;outline:2px solid #369cff;background:#369cff22'
    document.documentElement.append(overlay)
    let pending = false
    let target = document.activeElement
    const highlight = node => {
      if (!(node instanceof Element) || node === overlay || selected) return
      target = node
      if (pending) return
      pending = true
      requestAnimationFrame(() => {
        pending = false
        if (!target.isConnected || selected) return
        const r = target.getBoundingClientRect()
        Object.assign(overlay.style, { left:r.x+'px', top:r.y+'px', width:r.width+'px', height:r.height+'px' })
      })
    }
    const select = (e, node) => {
      if (selected || !(node instanceof Element)) return
      e.preventDefault()
      e.stopImmediatePropagation()
      selected = node
      overlay.remove()
      const style = getComputedStyle(selected)
      snapshot = { tag: selected.localName, classes: [...selected.classList].slice(0,5).map(clean),
        role: clean(selected.getAttribute('role') || ''), style: {} }
      for (const prop of ['width','height','padding','margin','display','gap','fontSize','fontWeight','color','backgroundColor'])
        snapshot.style[prop] = clean(style[prop])
    }
    addEventListener('pointermove', e => highlight(e.target), options)
    addEventListener('focusin', e => highlight(e.target), options)
    addEventListener('keydown', e => {
      if (e.isComposing) return
      if (e.key === 'Escape') { stop(); return }
      if (selected) return
      if (e.key === 'Enter') { select(e,target); return }
      if (!['ArrowUp','ArrowDown','ArrowLeft','ArrowRight'].includes(e.key)) return
      e.preventDefault()
      e.stopImmediatePropagation()
      highlight(({ ArrowUp:target?.parentElement, ArrowDown:target?.firstElementChild,
        ArrowLeft:target?.previousElementSibling, ArrowRight:target?.nextElementSibling })[e.key])
    }, options)
    for (const kind of ['pointerdown','mousedown','pointerup','mouseup','submit']) {
      addEventListener(kind,e => {
        if (!selected) { e.preventDefault(); e.stopImmediatePropagation() }
      },options)
    }
    addEventListener('click', e => select(e,e.target), options)
  }
  return 'ready'
}
