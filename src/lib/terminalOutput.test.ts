import { expect, it } from 'vitest'
import { budget } from './memoryBudget'
import { TerminalOutput, terminalWriteSize } from './terminalOutput'

it('retains the newest hidden output even when the limit falls inside a chunk', () => {
  const queue = new TerminalOutput()
  queue.push('abcd')
  queue.push('efg')
  queue.trim(5)
  expect(queue.length).toBe(5)
  expect(queue.take()).toBe('cdefg')

  queue.push('x'.repeat(200) + '😀tail')
  queue.trim(5)
  expect(queue.length).toBe(4)
  expect(queue.take()).toBe('tail')
})

it('never splits a surrogate pair across writes and makes progress with a one-unit budget', () => {
  const queue = new TerminalOutput()
  queue.push('ab')
  queue.push('😀')
  queue.push('yz')
  expect(queue.take(3)).toBe('ab')
  expect(queue.take(1)).toBe('😀')
  expect(queue.take()).toBe('yz')
  expect(queue.length).toBe(0)
})

it('keeps visible output in order across repeated compactions and queue reuse', () => {
  const queue = new TerminalOutput()
  const chunks = Array.from({ length: 5000 }, (_, i) => i + '😀' + 'x'.repeat(30))
  for (const chunk of chunks) queue.push(chunk)
  expect(queue.length).toBeGreaterThan(budget.terminalBacklogChars())
  const frames: string[] = []
  while (queue.length) {
    const frame = queue.take(113)
    expect(frame.length).toBeGreaterThan(0)
    frames.push(frame)
  }
  expect(frames.join('')).toBe(chunks.join(''))
  queue.push('stale')
  queue.clear()
  queue.push('fresh')
  expect(queue.take()).toBe('fresh')
})

it('coalesces receipts until a write completes or a hidden view trims its queue', () => {
  const queue = new TerminalOutput()
  const receipts: number[] = []
  queue.push('日志😀')
  queue.checkpoint(() => receipts.push(1))
  queue.acknowledge(2)
  expect(receipts).toEqual([])
  queue.checkpoint(() => receipts.push(2))
  expect(queue.take()).toBe('日志😀')
  expect(receipts).toEqual([])
  queue.acknowledge(2)
  queue.acknowledge(2)
  expect(receipts).toEqual([2])
  queue.push('tail')
  queue.checkpoint(() => receipts.push(3))
  queue.trim(2)
  queue.acknowledge(Infinity)
  expect(receipts).toEqual([2, 3])
  expect(queue.take()).toBe('il')
})

it('reduces slow WebView2 writes within bounds and recovers only on fast full writes', () => {
  const max = budget.terminalFrameChars(true)
  expect(terminalWriteSize(true, max, 1, 50)).toBe(max)
  let size = max
  for (let i = 0; i < 10; i++) size = terminalWriteSize(true, size, size, 20)
  expect(size).toBe(max / 8)
  expect(terminalWriteSize(true, size, 2, 1)).toBe(size)
  expect(terminalWriteSize(true, size, size, 12)).toBe(size)
  for (let i = 0; i < 10; i++) size = terminalWriteSize(true, size, size - 1, 5)
  expect(size).toBe(max)
  expect(terminalWriteSize(false, max, max, 30)).toBe(budget.terminalFrameChars(false))
})
