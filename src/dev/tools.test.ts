import { pretty, table } from './table'
import { Text } from '@codemirror/state'
import { expect, it, vi } from 'vitest'
import { enabled } from './modules'
import { edited, locations, offset, relative, uri } from './protocol'
import { environment, filtered, parseResults } from './runners'
import { api } from '../lib/ipc'
import { launch } from './process'

it('keeps projects opted out unless the exact module and dependencies are present', () => {
  expect(enabled('')).toEqual([])
  expect(enabled('true,unknown,problems')).toEqual([])
  expect(enabled('run,tests,problems')).toEqual(['tests', 'run'])
  expect(enabled('lsp,problems')).toEqual(['lsp', 'problems'])
})
it('round trips file URLs while rejecting absolute escapes, encoded traversal and siblings', () => {
  for (const root of ['/a b', 'C:\\projects\\one']) {
    expect(relative(root, uri(root, 'src/a #1.ts'))).toBe('src/a #1.ts')
    expect(relative(root, uri(root) + '/%2e%2e/secret')).toBeNull()
    expect(relative(root, uri(root) + '-copy/a')).toBeNull()
    expect(relative(root, uri(root) + '/a%5cb')).toBeNull()
  }
})
it('applies UTF-16 edits from the end and rejects stale or overlapping ranges', () => {
  const doc = Text.of(['🌊 Tide', 'x'])
  const change = (from: number, to: number) => ({
    range: { start: { line: 0, character: from }, end: { line: 0, character: to } },
    newText: '!',
  })
  expect(offset(doc, { line: 1, character: 0 })).toBe(8)
  expect(edited(doc, [change(0, 2), change(3, 7)])).toBe('! !\nx')
  expect(edited(doc, [change(0, 4), change(3, 7)])).toBeNull()
  expect(edited(doc, [change(0, 8)])).toBeNull()
})
it('parses supported test reports and never promotes shell expressions to filters', () => {
  const report = JSON.stringify({
    testResults: [
      {
        name: 'a.ts',
        assertionResults: [{ fullName: 'a name', status: 'failed', failureMessages: ['expected 1'] }],
      },
    ],
  })
  for (const name of ['Vitest', 'Jest'] as const) {
    const rows = parseResults(name, report)
    expect(rows[0]).toMatchObject({ status: 'failed', detail: 'expected 1' })
    expect(filtered(name, rows)).toContain('a name')
    expect(filtered(name, [{ ...rows[0], name: '$(whoami)' }])).toBeNull()
  }
  expect(parseResults('Cargo', 'test x::sample ... ok')[0].status).toBe('passed')
  expect(parseResults('Go', '{"Action":"fail","Test":"TestName","Package":"lib"}')[0].status).toBe('failed')
  expect(parseResults('Pytest', 'test_demo.py::test_one SKIPPED [100%]')[0].status).toBe('skipped')
  expect(environment('A=b=c')).toEqual({ A: 'b=c' })
  expect(environment('not an assignment')).toBeNull()
})
it('reaps a pending launch when the module is disabled before spawn returns', async () => {
  let resolve!: () => void
  const pending = new Promise<null>((done) => {
    resolve = () => done(null)
  })
  const call = vi
    .spyOn(api, 'devTool')
    .mockImplementation(async (_root, _id, action) => (action === 'start' ? pending : null))
  try {
    const job = launch('/repo', { server: 'gopls' }, vi.fn(), vi.fn())
    job.stop()
    resolve()
    await vi.waitFor(() => expect(call.mock.calls.map((c) => c[2])).toEqual(['start', 'stop']))
  } finally {
    call.mockRestore()
  }
})

it('maps workspace symbols, links and calls to project locations only', () => {
  const start = { line: 1, character: 3 }
  const item = { name: 'run', uri: 'file:///repo/a.ts', range: { start } }
  const hit = { label: 'run', rel: 'a.ts', line: 2, col: 4 }
  expect(locations('/repo', [
    { name: 'run', location: item }, { from: item }, { to: item },
    { ...item, uri: 'file:///repo/../private' }, { ...item, range: { start: { line: -1, character: 1 } } },
  ])).toEqual([hit, { ...hit, call: item }, { ...hit, call: item }])
  expect(locations('/repo', { targetUri: item.uri, targetSelectionRange: { start } })).toEqual([{ ...hit, label: '' }])
})

it('keeps quoted delimiters, escaped quotes and multiline cells within the table budget', () => {
  expect(table('a,"b,c",\r\n"x\ny","a""b"\n', ',')).toEqual([['a','b,c',''],['x\ny','a"b']])
  expect(table('a\tb', '\t')).toEqual([['a','b']])
  expect(table('"open', ',')).toBeNull()
  expect(table(','.repeat(100), ',')).toBeNull()
})

it('formats JSON without rounding IDs or dropping duplicate keys', () => {
  expect(pretty('{"x":9007199254740993,"x":"a,b"}')).toBe('{\n  "x": 9007199254740993,\n  "x": "a,b"\n}')
  expect(() => pretty('{')).toThrow()
})
