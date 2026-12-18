import { EditorState, StateEffect } from '@codemirror/state'
import { javascript } from '@codemirror/lang-javascript'
import { markdown } from '@codemirror/lang-markdown'
import { describe, expect, it } from 'vitest'
import { clearOutlineCache, computeOutline, flattenOutline, outlineFor, symbolPathAt } from './outline'

const doc = [
  'const first = 1; const second = 2',
  'function run(input: string) {',
  '  const local = input',
  '  return local',
  '}',
  'class Alpha {',
  '  beta = 2',
  '  gamma() {',
  '    const inner = this.beta',
  '    return inner',
  '  }',
  '}',
  '',
].join('\n')

function outline(text = doc) {
  const state = EditorState.create({
    doc: text,
    extensions: [javascript({ typescript: true })],
  })
  return computeOutline(state, 'ts').symbols
}

const names = (path: ReturnType<typeof symbolPathAt>) => path.map((symbol) => symbol.name)
const at = (text: string, needle: string) => {
  const index = text.indexOf(needle)
  expect(index).toBeGreaterThanOrEqual(0)
  return index
}

describe('outline symbol ranges', () => {
  it('keeps top-level functions and variables, plus one class member level', () => {
    const symbols = outline()
    expect(symbols.map((symbol) => [symbol.kind, symbol.name])).toEqual([
      ['variable', 'first'],
      ['variable', 'second'],
      ['function', 'run'],
      ['class', 'Alpha'],
    ])
    const alpha = symbols.find((symbol) => symbol.name === 'Alpha')
    expect(alpha?.children.map((symbol) => [symbol.kind, symbol.name])).toEqual([
      ['property', 'beta'],
      ['method', 'gamma'],
    ])
    for (const symbol of symbols) {
      expect(symbol.from).toBeLessThan(symbol.to)
    }
  })

  it('does not expose method locals or nested declarations', () => {
    const rows = flattenOutline(outline()).map((row) => row.path)
    expect(rows).toContain('Alpha/gamma')
    expect(rows).not.toContain('run/local')
    expect(rows).not.toContain('Alpha/gamma/inner')
    expect(rows.some((path) => path.endsWith('/local') || path.endsWith('/inner'))).toBe(false)
  })
})

describe('symbolPathAt', () => {
  it('resolves a top-level symbol', () => {
    expect(names(symbolPathAt(outline(), at(doc, 'first')))).toEqual(['first'])
  })

  it('resolves the class and member under a method body', () => {
    expect(names(symbolPathAt(outline(), at(doc, 'inner')))).toEqual(['Alpha', 'gamma'])
  })

  it('resolves a property declaration', () => {
    expect(names(symbolPathAt(outline(), at(doc, 'beta = 2')))).toEqual(['Alpha', 'beta'])
  })

  it('stops at the function around a local variable', () => {
    expect(names(symbolPathAt(outline(), at(doc, 'local = input')))).toEqual(['run'])
  })

  it('returns no path in whitespace outside every declaration', () => {
    const blank = doc.indexOf('\nfunction')
    expect(symbolPathAt(outline(), blank)).toEqual([])
    expect(symbolPathAt(outline(), doc.length - 1)).toEqual([])
  })

  it('distinguishes two symbols on the same line', () => {
    const text = 'const first = 1; const second = 2\n'
    const symbols = outline(text)
    expect(names(symbolPathAt(symbols, text.indexOf('1')))).toEqual(['first'])
    expect(names(symbolPathAt(symbols, text.indexOf('2')))).toEqual(['second'])
  })

  it('fills exact ranges for Markdown headings', () => {
    const text = '# Alpha\n\ntext\n\n## Beta\n'
    const state = EditorState.create({ doc: text, extensions: [markdown()] })
    const symbols = computeOutline(state, 'md').symbols
    expect(symbols.map((symbol) => symbol.name)).toEqual(['Alpha'])
    expect(names(symbolPathAt(symbols, text.indexOf('Alpha')))).toEqual(['Alpha'])
    expect(symbols[0].from).toBe(0)
    expect(symbols[0].to).toBeGreaterThan(text.indexOf('Alpha'))
  })
})

it('shares an outline across selection changes but not new text, trees or language keys', () => {
  const state = EditorState.create({ doc, extensions: [javascript({ typescript: true })] })
  const first = outlineFor(state, 'ts')
  expect(first.symbols.length).toBeGreaterThan(0)
  const moved = state.update({ selection: { anchor: at(doc, 'local') } }).state
  expect(outlineFor(moved, 'ts')).toBe(first)
  const edited = moved.update({ changes: { from: 0, insert: 'const before = 0\n' } }).state
  expect(outlineFor(edited, 'ts').symbols[0].name).toBe('before')
  const plain = moved.update({ effects: StateEffect.reconfigure.of([]) }).state
  expect(plain.doc).toBe(moved.doc)
  expect(outlineFor(plain, 'ts').symbols).toEqual([])
  expect(outlineFor(moved, 'ts').symbols).toEqual(first.symbols)
  expect(outlineFor(moved, null).supported).toBe(false)
  const fresh = outlineFor(moved, 'ts')
  clearOutlineCache()
  expect(outlineFor(moved, 'ts')).not.toBe(fresh)
})
