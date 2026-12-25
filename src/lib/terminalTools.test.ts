import { afterEach, expect, it, vi } from 'vitest'
import type { Terminal } from '@xterm/xterm'
import { budget } from './memoryBudget'
import { looksLikeError, outputTail, projectScripts, sourceLocations, trackTerminalOutput } from './terminalTools'

const buffer = (...lines: string[]) => ({
  type: 'normal', baseY: 0, cursorY: lines.length - 1,
  getLine: vi.fn((index: number) => ({
    isWrapped: lines[index].startsWith('~'),
    translateToString: () => lines[index].replace(/^~/, ''),
  })),
})
afterEach(() => vi.useRealTimers())

it('reads only the latest marked screen range, rejoins wrapped rows and caps a clipped tail', () => {
  const screen = buffer('previous secret', '$ npm run dev', 'src/long', '~name.ts:1:3')
  expect(outputTail(screen, 1)).toEqual({ text: '$ npm run dev\nsrc/longname.ts:1:3', clipped: false })
  expect(screen.getLine).not.toHaveBeenCalledWith(0)
  const max = budget.terminalSnapshotChars()
  const clipped = outputTail(buffer('😀' + 'x'.repeat(max - 1)), -1)
  expect(clipped).toEqual({ text: 'x'.repeat(max - 1), clipped: true })
  const many = buffer(...Array(budget.terminalSnapshotRows() + 1).fill('log'))
  expect(outputTail(many).clipped).toBe(true)
  expect(many.getLine).toHaveBeenCalledTimes(budget.terminalSnapshotRows())
})

it('prefers the reported exit code over noisy error text and stops scanning when hidden or disposed', () => {
  vi.useFakeTimers()
  let handler!: (data: string) => boolean
  const dispose = vi.fn()
  const screen = buffer('$ build', 'error TS123: failed')
  const report = vi.fn()
  let visible = true
  const tracker = trackTerminalOutput({
    buffer: { active: screen },
    registerMarker: () => ({ line: 0, dispose }),
    parser: { registerOscHandler: (_id: number, callback: typeof handler) => { handler = callback; return { dispose } } },
  } as unknown as Terminal, report, () => visible)
  tracker.submit()
  tracker.written()
  handler('D;0')
  vi.runAllTimers()
  expect(report).not.toHaveBeenCalledWith(true)
  tracker.submit()
  handler('D;2')
  expect(report).toHaveBeenLastCalledWith(true)
  tracker.submit()
  tracker.written()
  visible = false
  vi.runAllTimers()
  expect(screen.getLine).not.toHaveBeenCalled()
  visible = true
  tracker.written()
  vi.runAllTimers()
  expect(report).toHaveBeenLastCalledWith(true)
  tracker.written()
  tracker.dispose()
  expect(vi.getTimerCount()).toBe(0)
  expect(dispose).toHaveBeenCalled()
  expect(looksLikeError('0 errors, 12 passed')).toBe(false)
})

it('maps supported stack locations to project files and rejects traversal and other projects', () => {
  expect(sourceLocations([
    'src/app.ts(10,3): error TS2304', '--> /repo/lib.rs:9:2',
    'File "src/tool.py", line 5', 'at fn (/repo/lib.rs:9:2)',
    '../../secret.ts:4:1', '/repo-2/lib.rs:9:2', 'x.ts:0:2',
  ].join('\n'), '/repo', 'ui')).toEqual([
    { rel: 'ui/src/app.ts', line: 10, column: 3 }, { rel: 'lib.rs', line: 9, column: 2 },
    { rel: 'ui/src/tool.py', line: 5, column: 1 },
  ])
  expect(sourceLocations('at fn (C:\\repo\\src\\a.ts:12:2)', 'C:\\repo', '')).toEqual([
    { rel: 'src/a.ts', line: 12, column: 2 },
  ])
})

it('uses only supported managers and safe script names, never the body as terminal input', async () => {
  const manifest = { packageManager: 'pnpm@9', scripts: { 'dev:web': 'node a.js && echo foo', 'bad;name': 'skip', '--bad': 'skip' } }
  const api = {
    statFile: vi.fn(async (_root: string, path: string) => {
      if (!['package.json', 'yarn.lock'].includes(path)) throw new Error('not found')
      return { size: 200, mtime: 1 }
    }),
    readFile: vi.fn(async () => ({ size: 200, mtime: 1, binary: false, content: JSON.stringify(manifest) })),
  }
  expect(await projectScripts('/repo', api)).toEqual({
    partial: true, scripts: [{ command: 'pnpm run dev:web', body: 'node a.js && echo foo' }],
  })
  expect(api.statFile).toHaveBeenCalledOnce()
  manifest.packageManager = 'pnpm && other@1'
  expect((await projectScripts('/repo', api))?.scripts[0].command).toBe('yarn run dev:web')
  api.statFile.mockResolvedValueOnce({ size: budget.packageManifestBytes() + 1, mtime: 1 })
  api.readFile.mockClear()
  expect(await projectScripts('/repo', api)).toBeNull()
  expect(api.readFile).not.toHaveBeenCalled()
})

it('keeps Windows stack paths with spaces intact, including outside paths', () => {
  expect(sourceLocations([
    'at fn (C:/My Project/src/a.ts:12:2)',
    'File "c:/My Project/my script.py", line 5',
    'at fn (D:/Other Project/src/a.ts:1:1)',
  ].join('\n'), 'C:/My Project', 'ui')).toEqual([
    { rel: 'src/a.ts', line: 12, column: 2 },
    { rel: 'my script.py', line: 5, column: 1 },
  ])
})
