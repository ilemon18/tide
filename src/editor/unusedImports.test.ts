// @vitest-environment jsdom
import { history, undoDepth } from '@codemirror/commands'
import { java } from '@codemirror/lang-java'
import { javascript } from '@codemirror/lang-javascript'
import { python } from '@codemirror/lang-python'
import { rust } from '@codemirror/lang-rust'
import { forceParsing } from '@codemirror/language'
import { EditorState, type Extension } from '@codemirror/state'
import { EditorView } from '@codemirror/view'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import type { DocTier } from './largeFile'
import {
  configureUnusedImports,
  unusedImportRanges,
  unusedImportsForTier,
} from './unusedImports'

function extensionFor(langKey: string): Extension {
  switch (langKey) {
    case 'ts':
      return javascript({ typescript: true })
    case 'tsx':
      return javascript({ typescript: true, jsx: true })
    case 'jsx':
      return javascript({ jsx: true })
    case 'js':
    case 'mjs':
    case 'cjs':
      return javascript()
    case 'py':
      return python()
    case 'rs':
      return rust()
    case 'java':
      return java()
    default:
      throw new Error(`unsupported test language ${langKey}`)
  }
}

function mount(doc: string, langKey: string, tier: DocTier = 'full'): EditorView {
  const state = EditorState.create({
    doc,
    extensions: [history(), extensionFor(langKey), unusedImportsForTier(tier, langKey)],
  })
  const view = new EditorView({ parent: document.body, state })
  forceParsing(view, view.state.doc.length, 1000)
  return view
}

function unusedText(view: EditorView, langKey: string): string[] {
  return unusedImportRanges(view.state, langKey).map((range) =>
    view.state.doc.sliceString(range.from, range.to),
  )
}

function marks(view: EditorView): string[] {
  return Array.from(view.dom.querySelectorAll('.cm-unused-import'), (node) => node.textContent ?? '')
}

let measure: ReturnType<typeof vi.spyOn>
beforeEach(() => {
  measure = vi.spyOn(EditorView.prototype, 'requestMeasure').mockImplementation(() => {})
})
afterEach(() => {
  measure.mockRestore()
})

it('dims unused TSX imports while JSX and type uses stay active', () => {
  const view = mount(
    [
      "import { Button, Card } from './ui'",
      "import type { Kind } from './kind'",
      "import { useMemo } from 'react'",
      'export function Page({ kind }: { kind: Kind }) {',
      '  return <Button>{useMemo(() => kind, [])}</Button>',
      '}',
    ].join('\n'),
    'tsx',
  )
  try {
    expect(unusedText(view, 'tsx')).toEqual(['Card'])
  } finally {
    view.destroy()
  }
})

it('does not count the module path or import statement as use', () => {
  const view = mount("import { Button } from './Button'\nconst value = 1", 'ts')
  try {
    expect(unusedText(view, 'ts')).toEqual(['Button'])
  } finally {
    view.destroy()
  }
})

it('treats comments and strings as conservative use', () => {
  const view = mount("import { Button } from './ui'\n// Button\nconst label = 'Button'", 'ts')
  try {
    expect(unusedText(view, 'ts')).toEqual([])
  } finally {
    view.destroy()
  }
})

it('dims unused Python, Rust and Java imports', () => {
  const pythonView = mount('import os\nimport sys\nos.getcwd()', 'py')
  const rustView = mount('use std::io::{self, Read};\nuse std::fmt::Debug;\nfn f(r: Read) {}', 'rs')
  const javaView = mount(
    'import java.util.List;\nimport java.util.Map;\nclass A { List<String> xs; }',
    'java',
  )
  try {
    expect(unusedText(pythonView, 'py')).toEqual(['sys'])
    expect(unusedText(rustView, 'rs')).toEqual(['self', 'Debug'])
    expect(unusedText(javaView, 'java')).toEqual(['Map'])
  } finally {
    pythonView.destroy()
    rustView.destroy()
    javaView.destroy()
  }
})

it('skips documents above the bounded scan size', () => {
  const doc = 'x'.repeat(260_000)
  const state = EditorState.create({ doc, extensions: [extensionFor('ts')] })
  expect(unusedImportRanges(state, 'ts')).toEqual([])
})

it('follows a small document synchronously while typing', () => {
  const view = mount("import { Button } from './ui'\nconst value = 1", 'ts')
  try {
    expect(marks(view)).toEqual(['Button'])
    view.dispatch({ changes: { from: view.state.doc.length, insert: '\nButton()' } })
    expect(marks(view)).toEqual([])
  } finally {
    view.destroy()
  }
})

it('defers the full rescan of a large document until typing pauses', async () => {
  const body = 'const value = 1\n'.repeat(3000)
  const view = mount(`import { Button } from './ui'\n${body}`, 'ts')
  try {
    expect(view.state.doc.length).toBeGreaterThan(32_000)
    expect(marks(view)).toEqual(['Button'])
    view.dispatch({ changes: { from: view.state.doc.length, insert: 'Button()\n' } })
    // Previous marks stay aligned with the edit; the document-wide scan waits for the input to settle.
    expect(marks(view)).toEqual(['Button'])
    await new Promise((resolve) => setTimeout(resolve, 300))
    expect(marks(view)).toEqual([])
    expect(undoDepth(view.state)).toBe(1)
  } finally {
    view.destroy()
  }
})

it('dims only full-tier files and toggles decorations without adding undo steps', () => {
  const view = mount("import { Button } from './ui'\nconst value = 1", 'ts')
  try {
    expect(marks(view)).toEqual(['Button'])
    expect(view.dom.querySelector('.cm-unused-import')?.getAttribute('data-tip')).toBeTruthy()

    view.dispatch({ changes: { from: view.state.doc.length, insert: '\n' } })
    expect(undoDepth(view.state)).toBe(1)
    configureUnusedImports(view, false)
    expect(marks(view)).toEqual([])
    configureUnusedImports(view, true)
    expect(marks(view)).toEqual(['Button'])
    expect(undoDepth(view.state)).toBe(1)

    // Already enabled: the toggle is a no-op, so no rebuild and no dispatch.
    const dispatch = vi.spyOn(view, 'dispatch')
    configureUnusedImports(view, true)
    expect(dispatch).not.toHaveBeenCalled()
    dispatch.mockRestore()
    expect(marks(view)).toEqual(['Button'])
  } finally {
    view.destroy()
  }

  const large = mount("import { Button } from './ui'\nconst value = 1", 'ts', 'large')
  try {
    expect(marks(large)).toEqual([])
  } finally {
    large.destroy()
  }
})
