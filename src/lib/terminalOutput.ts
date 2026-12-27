import { budget } from './memoryBudget'

/** Each native message is valid Unicode. Never split its surrogate pairs between xterm writes. */
function insidePair(text: string, offset: number) {
  const code = text.charCodeAt(offset)
  return code >= 0xdc00 && code <= 0xdfff
}

/** Release consumed chunks without shifting the entire backlog on every PTY message. */
export class TerminalOutput {
  private chunks: string[] = []
  private first = 0
  private size = 0
  private receipt?: () => void

  /** Receipts are cumulative. Defer only the latest until xterm catches up or the view hides. */
  checkpoint(acknowledge: () => void) {
    this.receipt = acknowledge
  }

  acknowledge(limit: number) {
    if (!this.receipt || this.size > limit) return
    const receipt = this.receipt
    this.receipt = undefined
    receipt()
  }

  get length() { return this.size }

  push(data: string) {
    if (!data) return
    this.chunks.push(data)
    this.size += data.length
  }

  private dropHead() {
    this.size -= this.chunks[this.first].length
    this.chunks[this.first++] = ''
    if (this.size === 0) this.clear()
    else if (this.first >= 64 && this.first * 2 >= this.chunks.length) {
      this.chunks = this.chunks.slice(this.first)
      this.first = 0
    }
  }

  trim(limit = budget.terminalBacklogChars()) {
    while (this.size > limit && this.size > 0) {
      const head = this.chunks[this.first]
      let discard = this.size - limit
      if (discard < head.length && insidePair(head, discard)) discard++
      if (discard >= head.length) this.dropHead()
      else {
        this.chunks[this.first] = head.slice(discard)
        this.size -= discard
      }
    }
  }

  take(limit = this.size): string {
    const parts: string[] = []
    while (limit > 0 && this.size > 0) {
      const head = this.chunks[this.first]
      if (head.length <= limit) {
        parts.push(head)
        limit -= head.length
        this.dropHead()
        continue
      }
      let end = insidePair(head, limit) ? limit - 1 : limit
      if (end === 0) {
        if (parts.length) break
        end = 2
      }
      parts.push(head.slice(0, end))
      if (end === head.length) this.dropHead()
      else {
        this.size -= end
        this.chunks[this.first] = head.slice(end)
      }
      break
    }
    return parts.join('')
  }

  clear() {
    this.first = 0
    this.size = 0
    this.chunks = []
  }
}

/** WebView2: adapt to recent xterm write latency, without dropping visible output.
 * This measures queue + parse time, not the browser paint duration. */
export function terminalWriteSize(windows: boolean, current: number, written: number, elapsed: number) {
  const max = budget.terminalFrameChars(windows)
  if (!windows) return max
  // A slow keystroke echo does not predict the cost of the next full write.
  if (elapsed >= 16 && written >= current / 2) return Math.max(max / 8, current / 2)
  if (elapsed <= 8 && written >= current - 1) return Math.min(max, current * 2)
  return current
}
