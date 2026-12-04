// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createPtyWriteQueue, installTerminalInputBridge } from './terminalInput'

function createHarness() {
  const host = document.createElement('div')
  const textarea = document.createElement('textarea')
  host.appendChild(textarea)
  document.body.appendChild(host)
  const sent: string[] = []
  const onUserInput = vi.fn()
  const bridge = installTerminalInputBridge({
    host,
    getTextarea: () => textarea,
    writePty: (data) => sent.push(data),
    onUserInput,
  })
  return { host, textarea, sent, onUserInput, bridge }
}

function dispatchInsertText(textarea: HTMLTextAreaElement, data: string, isComposing = false) {
  textarea.value += data
  const event = new InputEvent('input', {
    data,
    inputType: 'insertText',
    isComposing,
    bubbles: true,
    cancelable: true,
  })
  textarea.dispatchEvent(event)
  return event
}

function keyDownEvent(init: KeyboardEventInit & { keyCode?: number }) {
  const event = new KeyboardEvent('keydown', { bubbles: true, cancelable: true, ...init })
  if (init.keyCode !== undefined) {
    Object.defineProperty(event, 'keyCode', { value: init.keyCode })
  }
  return event
}

describe('installTerminalInputBridge', () => {
  beforeEach(() => {
    vi.useFakeTimers()
  })

  afterEach(() => {
    vi.useRealTimers()
    document.body.innerHTML = ''
  })

  it('delivers every character of fast rollover typing (git stash) when WKWebView fires input before keydown(229)', () => {
    const { textarea, sent, bridge } = createHarness()
    for (const ch of 'git stash') {
      dispatchInsertText(textarea, ch)
      const kd = keyDownEvent({ key: ch, code: ch === ' ' ? 'Space' : `Key${ch.toUpperCase()}`, keyCode: 229 })
      expect(bridge.handleKeyDown(kd)).toBe(false)
      expect(kd.defaultPrevented).toBe(true)
    }
    expect(sent.join('')).toBe('git stash')
    expect(textarea.value).toBe('')
    bridge.dispose()
  })

  it('prevents duplication when WKWebView fires input before keydown with a real keyCode (fast rollover)', () => {
    const { textarea, sent, bridge } = createHarness()
    for (const [ch, code, kc] of [['l', 'KeyL', 76], ['l', 'KeyL', 76]] as const) {
      dispatchInsertText(textarea, ch)
      const kd = keyDownEvent({ key: ch, code, keyCode: kc })
      expect(bridge.handleKeyDown(kd)).toBe(false)
      expect(kd.defaultPrevented).toBe(true)
    }
    expect(sent.join('')).toBe('ll')
    bridge.dispose()
  })

  it('delivers shifted CJK punctuation on the first press without waiting for Shift keyup', () => {
    const { textarea, sent, bridge } = createHarness()
    expect(bridge.handleKeyDown(keyDownEvent({ key: 'Shift', code: 'ShiftLeft', shiftKey: true, keyCode: 16 }))).toBe(true)
    dispatchInsertText(textarea, '！')
    const kd = keyDownEvent({ key: '！', code: 'Digit1', shiftKey: true, keyCode: 229 })
    expect(bridge.handleKeyDown(kd)).toBe(false)
    expect(sent).toEqual(['！'])
    bridge.dispose()
  })

  it('does not double-send Space or uppercase letters already emitted by xterm _keyPress', () => {
    const { textarea, sent, bridge } = createHarness()
    // Simulate xterm handling Space in keypress and firing onData synchronously before trailing input.
    textarea.addEventListener(
      'keypress',
      () => {
        bridge.noteXtermData(' ')
        sent.push(' ')
      },
      true,
    )
    textarea.dispatchEvent(new KeyboardEvent('keypress', { key: ' ', bubbles: true, cancelable: true }))
    dispatchInsertText(textarea, ' ')
    expect(sent).toEqual([' '])
    expect(textarea.value).toBe('')
    bridge.dispose()
  })

  it('preserves CJK IME composition without intercepting or clearing textarea during composition', () => {
    const { textarea, sent, bridge } = createHarness()
    // Initial keydown(229) before compositionstart must NOT preventDefault so IME can open.
    const kd = keyDownEvent({ key: 'Process', code: 'KeyN', keyCode: 229 })
    expect(bridge.handleKeyDown(kd)).toBe(false)
    expect(kd.defaultPrevented).toBe(false)

    const cjk = '\u4f60\u597d'
    textarea.dispatchEvent(new CompositionEvent('compositionstart', { bubbles: true }))
    textarea.value = cjk
    textarea.dispatchEvent(
      new InputEvent('input', {
        data: cjk,
        inputType: 'insertCompositionText',
        isComposing: true,
        bubbles: true,
      }),
    )
    textarea.dispatchEvent(new CompositionEvent('compositionend', { data: cjk, bubbles: true }))
    // Trailing WebKit insertText right after compositionend is ignored while CompositionHelper flushes.
    dispatchInsertText(textarea, cjk)
    expect(sent).toEqual([])
    expect(textarea.value).toBe(cjk + cjk)

    vi.advanceTimersByTime(0)
    // After composition settles, subsequent direct insertText works normally.
    textarea.value = ''
    dispatchInsertText(textarea, 'a')
    expect(sent).toEqual(['a'])
    bridge.dispose()
  })

  it('never sends Enter while the IME is still composing', () => {
    const { textarea, sent, bridge } = createHarness()
    textarea.dispatchEvent(new CompositionEvent('compositionstart', { bubbles: true }))

    for (const keyCode of [229, 13]) {
      const kd = keyDownEvent({ key: 'Enter', code: 'Enter', keyCode, isComposing: true })
      expect(bridge.handleKeyDown(kd)).toBe(false)
      expect(kd.defaultPrevented).toBe(false)
    }

    expect(sent).toEqual([])
    bridge.dispose()
  })

  it.each([229, 13])(
    'swallows the first candidate-confirming Enter when WebKit ends composition first (keyCode %i)',
    (keyCode) => {
      const { textarea, sent, bridge } = createHarness()
      const cjk = '\u4f60\u597d'
      textarea.dispatchEvent(new CompositionEvent('compositionstart', { bubbles: true }))
      textarea.value = cjk
      textarea.dispatchEvent(new CompositionEvent('compositionend', { data: cjk, bubbles: true }))

      const kd = keyDownEvent({ key: 'Enter', code: 'Enter', keyCode })
      expect(bridge.handleKeyDown(kd)).toBe(false)
      expect(kd.defaultPrevented).toBe(true)
      expect(sent).toEqual([])
      bridge.dispose()
    },
  )

  it('submits on the second Enter after candidate confirmation', () => {
    const { textarea, sent, bridge } = createHarness()
    textarea.dispatchEvent(new CompositionEvent('compositionstart', { bubbles: true }))
    textarea.dispatchEvent(new CompositionEvent('compositionend', { bubbles: true }))

    expect(bridge.handleKeyDown(keyDownEvent({ key: 'Enter', code: 'Enter', keyCode: 229 }))).toBe(false)
    expect(sent).toEqual([])

    expect(bridge.handleKeyDown(keyDownEvent({ key: 'Enter', code: 'Enter', keyCode: 229 }))).toBe(false)
    expect(sent).toEqual(['\r'])
    bridge.dispose()
  })

  it('sends Enter normally when the standard order already delivered the confirming keydown', () => {
    const { textarea, sent, bridge } = createHarness()
    textarea.dispatchEvent(new CompositionEvent('compositionstart', { bubbles: true }))

    const confirming = keyDownEvent({ key: 'Enter', code: 'Enter', keyCode: 229, isComposing: true })
    expect(bridge.handleKeyDown(confirming)).toBe(false)
    expect(textarea.dispatchEvent(new CompositionEvent('compositionend', { bubbles: true }))).toBe(true)

    expect(bridge.handleKeyDown(keyDownEvent({ key: 'Enter', code: 'Enter', keyCode: 229 }))).toBe(false)
    expect(sent).toEqual(['\r'])
    bridge.dispose()
  })

  it('expires the composition Enter guard quickly and clears it on intervening input', () => {
    const first = createHarness()
    first.textarea.dispatchEvent(new CompositionEvent('compositionstart', { bubbles: true }))
    first.textarea.dispatchEvent(new CompositionEvent('compositionend', { bubbles: true }))
    vi.advanceTimersByTime(100)
    expect(first.bridge.handleKeyDown(keyDownEvent({ key: 'Enter', code: 'Enter', keyCode: 229 }))).toBe(false)
    expect(first.sent).toEqual(['\r'])
    first.bridge.dispose()

    document.body.innerHTML = ''
    const second = createHarness()
    second.textarea.dispatchEvent(new CompositionEvent('compositionstart', { bubbles: true }))
    second.textarea.dispatchEvent(new CompositionEvent('compositionend', { bubbles: true }))
    second.bridge.handleKeyDown(keyDownEvent({ key: 'a', code: 'KeyA', keyCode: 229 }))
    second.bridge.handleKeyDown(keyDownEvent({ key: 'Enter', code: 'Enter', keyCode: 229 }))
    expect(second.sent).toEqual(['\r'])
    second.bridge.dispose()
  })

  it('leaves ordinary non-composing Enter to xterm', () => {
    const { sent, bridge } = createHarness()
    expect(bridge.handleKeyDown(keyDownEvent({ key: 'Enter', code: 'Enter', keyCode: 13 }))).toBe(true)
    expect(sent).toEqual([])
    bridge.dispose()
  })

  it('sends non-composing keyCode=229 control keys directly to PTY', () => {
    const { sent, bridge } = createHarness()
    for (const [key, code, shiftKey] of [
      ['Tab', 'Tab', false],
      ['Tab', 'Tab', true],
      ['Enter', 'Enter', false],
      ['Backspace', 'Backspace', false],
      ['Escape', 'Escape', false],
    ] as const) {
      const kd = keyDownEvent({ key, code, shiftKey, keyCode: 229 })
      expect(bridge.handleKeyDown(kd)).toBe(false)
      expect(kd.defaultPrevented).toBe(true)
    }
    expect(sent).toEqual(['\t', '\x1b[Z', '\r', '\x7f', '\x1b'])
    bridge.dispose()
  })
})

describe('createPtyWriteQueue', () => {
  it('serializes and coalesces rapid writes in strict FIFO order', async () => {
    const writes: string[] = []
    let resolveFirst!: () => void
    const send = vi.fn((data: string) => {
      writes.push(data)
      if (writes.length === 1) {
        return new Promise<void>((resolve) => {
          resolveFirst = resolve
        })
      }
      return Promise.resolve()
    })

    const queue = createPtyWriteQueue(send)
    queue.push('g')
    queue.push('i')
    queue.push('t')
    queue.push(' ')
    queue.push('s')
    queue.push('t')
    queue.push('a')
    queue.push('s')
    queue.push('h')

    expect(writes).toEqual(['g'])
    resolveFirst()
    await Promise.resolve()
    await Promise.resolve()
    expect(writes).toEqual(['g', 'it stash'])
    expect(writes.join('')).toBe('git stash')
  })
})
