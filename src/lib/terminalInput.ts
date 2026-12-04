/**
 * WebKit / WKWebView keyboard & IME input coordinator for xterm.js 5.x, plus a FIFO PTY write queue.
 *
 * In macOS WKWebView, fast touch-typing (key rollover) and CJK IMEs in English passthrough mode
 * (Apple Pinyin, Doubao, Baidu, etc.) deliver `beforeinput` -> `input(insertText)` BEFORE
 * `keydown(keyCode=229)` without a `keypress`. xterm 5.5's `_inputEvent` rejects the `input`
 * because `_keyDownSeen` / `_keyPressHandled` from the previous still-held key are not cleared
 * until `keyup`, and `CompositionHelper._handleAnyTextareaChanges` then diffs an unchanged textarea
 * value, silently dropping characters (e.g. `git stash` -> `git sts`).
 */

export type TerminalInputBridgeOptions = {
  host: HTMLElement
  getTextarea: () => HTMLTextAreaElement | undefined
  writePty: (data: string) => void
  onUserInput?: () => void
}

export type TerminalInputBridge = {
  /** Call inside `term.onData` so characters already emitted by `_keyPress` do not double-send on trailing `input`. */
  noteXtermData: (data: string) => void
  /**
   * Call near the top of `term.attachCustomKeyEventHandler` (for `keydown` events).
   * Returns `false` if this bridge handled/bypassed xterm's keydown path, `true` to let xterm run.
   */
  handleKeyDown: (event: KeyboardEvent) => boolean
  dispose: () => void
}

const INSERT_KEY_PAIR_WINDOW_MS = 30
const COMPOSITION_ENTER_GUARD_MS = 100

function isPlainEnter(event: KeyboardEvent): boolean {
  return (
    (event.key === 'Enter' || event.code === 'Enter' || event.code === 'NumpadEnter') &&
    !event.shiftKey &&
    !event.altKey &&
    !event.metaKey &&
    !event.ctrlKey
  )
}

function nonComposing229ControlSequence(event: KeyboardEvent): string | null {
  if (event.metaKey || event.ctrlKey) return null
  if (event.key === 'Tab' || event.code === 'Tab') {
    if (event.altKey) return null
    return event.shiftKey ? '\x1b[Z' : '\t'
  }
  if (event.key === 'Enter' || event.code === 'Enter' || event.code === 'NumpadEnter') {
    if (event.shiftKey) return null
    return event.altKey ? '\x1b\r' : '\r'
  }
  if (event.key === 'Backspace' || event.code === 'Backspace') {
    return event.altKey ? '\x1b\x7f' : '\x7f'
  }
  if (event.key === 'Escape' || event.code === 'Escape') {
    return event.altKey ? '\x1b\x1b' : '\x1b'
  }
  if (event.key === 'Delete' || event.code === 'Delete') {
    return event.altKey ? '\x1b[3;3~' : '\x1b[3~'
  }
  return null
}

export function installTerminalInputBridge(options: TerminalInputBridgeOptions): TerminalInputBridge {
  const { host, getTextarea, writePty, onUserInput } = options
  let inComposition = false
  let justEndedComposition = false
  let compositionEndTimer: ReturnType<typeof setTimeout> | null = null
  let compositionEnterKeyDown = false
  let pendingCompositionEnter = false
  let compositionEnterTimer: ReturnType<typeof setTimeout> | null = null

  let inKeyPress = false
  let keyPressSentData: string | null = null
  let keyPressClearTimer: ReturnType<typeof setTimeout> | null = null

  let consumedInsert: { data: string; at: number } | null = null
  let consumedInsertTimer: ReturnType<typeof setTimeout> | null = null

  const clearTimer = (timer: ReturnType<typeof setTimeout> | null) => {
    if (timer !== null) clearTimeout(timer)
  }

  const clearPendingCompositionEnter = () => {
    pendingCompositionEnter = false
    clearTimer(compositionEnterTimer)
    compositionEnterTimer = null
  }

  const armPendingCompositionEnter = () => {
    pendingCompositionEnter = true
    clearTimer(compositionEnterTimer)
    compositionEnterTimer = setTimeout(() => {
      compositionEnterTimer = null
      pendingCompositionEnter = false
    }, COMPOSITION_ENTER_GUARD_MS)
  }

  const onCompositionStart = () => {
    inComposition = true
    justEndedComposition = false
    compositionEnterKeyDown = false
    clearPendingCompositionEnter()
    clearTimer(compositionEndTimer)
    compositionEndTimer = null
  }

  const onCompositionEnd = () => {
    inComposition = false
    justEndedComposition = true
    // WebKit can fire compositionend before the Enter keydown that confirms a candidate. When the
    // Enter was already seen during composition, compositionend is its trailing event and must not
    // arm a guard that would swallow the user's next real Enter.
    if (compositionEnterKeyDown) {
      compositionEnterKeyDown = false
    } else {
      armPendingCompositionEnter()
    }
    clearTimer(compositionEndTimer)
    // xterm's CompositionHelper reads the textarea in setTimeout(0); ignore any trailing input in that window.
    compositionEndTimer = setTimeout(() => {
      compositionEndTimer = null
      justEndedComposition = false
    }, 0)
  }

  const onKeyPressCapture = (event: KeyboardEvent) => {
    if (inComposition || event.isComposing) return
    inKeyPress = true
    keyPressSentData = null
    clearTimer(keyPressClearTimer)
    keyPressClearTimer = setTimeout(() => {
      keyPressClearTimer = null
      inKeyPress = false
      keyPressSentData = null
    }, 0)
  }

  const onKeyPressBubble = () => {
    inKeyPress = false
  }

  const onInputCapture = (event: Event) => {
    const input = event as InputEvent
    if (input.inputType !== 'insertText' || !input.data) return
    if (inComposition || justEndedComposition || input.isComposing) return

    const textarea = getTextarea()
    if (textarea && event.target !== textarea) return

    // Space and uppercase A-Z go through xterm's `_keyPress` without preventDefault, which triggers
    // a follow-up `input(insertText)` for the exact same character. Swallow it so it never doubles.
    if (keyPressSentData !== null && keyPressSentData === input.data) {
      keyPressSentData = null
      if (textarea) textarea.value = ''
      event.stopImmediatePropagation()
      return
    }

    // Direct non-composing text insertion (WKWebView key rollover, IME English mode, shifted CJK
    // punctuation, or emoji picker): emit immediately and bypass xterm's stale `_keyDownSeen` gate.
    event.stopImmediatePropagation()
    if (textarea) textarea.value = ''
    consumedInsert = { data: input.data, at: performance.now() }
    clearTimer(consumedInsertTimer)
    consumedInsertTimer = setTimeout(() => {
      consumedInsertTimer = null
      consumedInsert = null
    }, INSERT_KEY_PAIR_WINDOW_MS)
    onUserInput?.()
    writePty(input.data)
  }

  host.addEventListener('compositionstart', onCompositionStart, true)
  host.addEventListener('compositionend', onCompositionEnd, true)
  host.addEventListener('keypress', onKeyPressCapture, true)
  host.addEventListener('keypress', onKeyPressBubble, false)
  host.addEventListener('input', onInputCapture, true)

  return {
    noteXtermData(data: string) {
      if (inKeyPress && data) {
        keyPressSentData = data
      }
    },

    handleKeyDown(event: KeyboardEvent): boolean {
      if (event.type !== 'keydown') return true

      // Composition Enter belongs to the IME. Stop xterm from turning it into PTY input, but keep
      // the browser default so the IME can confirm the candidate and fire compositionend/input.
      if (isPlainEnter(event) && (inComposition || event.isComposing)) {
        compositionEnterKeyDown = true
        return false
      }

      // Some WebKit IMEs fire compositionend before the confirming keydown, with isComposing=false.
      // Consume only that first Enter; a second Enter immediately afterwards is a real submit.
      if (pendingCompositionEnter) {
        if (isPlainEnter(event)) {
          clearPendingCompositionEnter()
          event.preventDefault()
          event.stopPropagation()
          return false
        }
        if (!['Shift', 'Control', 'Alt', 'Meta', 'CapsLock'].includes(event.key)) {
          clearPendingCompositionEnter()
        }
      }

      // Paired keydown arriving immediately after an `input(insertText)` we already emitted.
      if (consumedInsert && !inComposition && !event.isComposing) {
        const fresh = performance.now() - consumedInsert.at <= INSERT_KEY_PAIR_WINDOW_MS
        const matches =
          event.keyCode === 229 ||
          (event.key.length > 0 && event.key === consumedInsert.data)
        if (fresh && matches) {
          consumedInsert = null
          clearTimer(consumedInsertTimer)
          consumedInsertTimer = null
          event.preventDefault()
          event.stopPropagation()
          return false
        }
      }

      // Non-composing keyCode=229 keydown arriving BEFORE `input` or `compositionstart`:
      // 1. Control keys (Tab / Enter / Backspace / Escape / Delete) produce no `insertText`, so emit directly.
      // 2. Printable/Process keys: return `false` WITHOUT preventDefault so xterm's buggy deferred
      //    textarea diff (`_handleAnyTextareaChanges`) never runs, while the browser still fires
      //    either `compositionstart` (CJK composition) or `input(insertText)` (captured above).
      if (event.keyCode === 229 && !event.isComposing && !inComposition && !event.metaKey && !event.ctrlKey) {
        const control = nonComposing229ControlSequence(event)
        if (control !== null) {
          event.preventDefault()
          event.stopPropagation()
          onUserInput?.()
          writePty(control)
          return false
        }
        if (event.key === 'Process' || event.key.length === 1) {
          return false
        }
      }

      return true
    },

    dispose() {
      clearTimer(compositionEndTimer)
      clearTimer(compositionEnterTimer)
      clearTimer(keyPressClearTimer)
      clearTimer(consumedInsertTimer)
      host.removeEventListener('compositionstart', onCompositionStart, true)
      host.removeEventListener('compositionend', onCompositionEnd, true)
      host.removeEventListener('keypress', onKeyPressCapture, true)
      host.removeEventListener('keypress', onKeyPressBubble, false)
      host.removeEventListener('input', onInputCapture, true)
    },
  }
}

/**
 * Serialize PTY writes in strict FIFO order per terminal, coalescing chunks queued while one IPC
 * write is in flight so rapid keystrokes never race across Rust's async command pool.
 */
export function createPtyWriteQueue(send: (data: string) => Promise<unknown>) {
  let pending = ''
  let flushing = false
  let disposed = false

  const drain = () => {
    if (disposed || flushing || !pending) return
    flushing = true
    const chunk = pending
    pending = ''
    void Promise.resolve(send(chunk))
      .catch(() => {})
      .finally(() => {
        flushing = false
        if (!disposed && pending) drain()
      })
  }

  return {
    push(data: string) {
      if (disposed || !data) return
      pending += data
      drain()
    },
    dispose() {
      disposed = true
      pending = ''
    },
  }
}
