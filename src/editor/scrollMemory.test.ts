// @vitest-environment jsdom
import { EditorState } from '@codemirror/state'
import { EditorView } from '@codemirror/view'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  captureScrollSpot,
  restoreScrollSpot,
  scrollSnapshotExtension,
  withPreservedScroll,
  type ScrollSpot,
} from './scrollMemory'

type Line = { from: number; to: number; number: number }

/**
 * Minimal measured-view stand-in: every logical line is a block of equal height. `lineBlockAtHeight` maps the
 * visible top to the block under it and `lineBlockAt` maps a doc position back to its block.
 */
function fakeView(lines: string[], lineHeight: number, scrollTop: number, scrollLeft = 0) {
  const starts: number[] = []
  let pos = 0
  for (const line of lines) {
    starts.push(pos)
    pos += line.length + 1
  }
  const docLines: Line[] = lines.map((text, index) => ({
    from: starts[index],
    to: starts[index] + text.length,
    number: index + 1,
  }))
  const lineFor = (position: number) =>
    docLines.find((line) => position >= line.from && position <= line.to) ?? docLines[docLines.length - 1]
  const blockFor = (index: number) => ({
    from: docLines[index].from,
    top: index * lineHeight,
    height: lineHeight,
  })
  const view = {
    scrollDOM: {
      scrollTop,
      scrollLeft,
      scrollHeight: lines.length * lineHeight,
      clientHeight: lineHeight,
    },
    dom: { isConnected: true },
    state: {
      doc: {
        lines: docLines.length,
        lineAt: lineFor,
        line: (number: number) => docLines[Math.min(Math.max(1, number), docLines.length) - 1],
      },
    },
    lineBlockAtHeight: (height: number) =>
      blockFor(Math.min(lines.length - 1, Math.max(0, Math.floor(height / lineHeight)))),
    lineBlockAt: (position: number) => {
      const index = docLines.findIndex((line) => position <= line.to)
      return blockFor(index < 0 ? 0 : index)
    },
    requestMeasure: (request?: { write?: () => void }) => request?.write?.(),
  }
  return { view: view as unknown as EditorView, raw: view }
}

beforeEach(() => {
  vi.stubGlobal('requestAnimationFrame', () => 1)
  vi.stubGlobal('cancelAnimationFrame', () => {})
})

afterEach(() => {
  vi.unstubAllGlobals()
})

describe('captureScrollSpot', () => {
  it('records the top line, within-line offset and horizontal offset', () => {
    const { view } = fakeView(['aaa', 'bbb', 'ccc'], 20, 27, 13)
    expect(captureScrollSpot(view)).toEqual({ top: 27, left: 13, line: 2, offset: 7 })
  })

  it('falls back to raw pixels when the view cannot be measured', () => {
    const view = {
      scrollDOM: { scrollTop: 42, scrollLeft: 3 },
      state: { doc: { lineAt: () => ({ number: 1 }) } },
      lineBlockAtHeight: () => {
        throw new Error('not measured')
      },
      lineBlockAt: () => {
        throw new Error('not measured')
      },
    } as unknown as EditorView
    expect(captureScrollSpot(view)).toEqual({ top: 42, left: 3 })
  })
})

describe('restoreScrollSpot', () => {
  it('prefers the line anchor over the stored pixel offset', () => {
    const { view, raw } = fakeView(['aaa', 'bbb', 'ccc'], 20, 0)
    // top = 999 is stale; the anchor should win: block top (20) + offset (7).
    const spot: ScrollSpot = { top: 999, left: 13, line: 2, offset: 7 }
    restoreScrollSpot(view, spot)
    expect(raw.scrollDOM.scrollTop).toBe(27)
    expect(raw.scrollDOM.scrollLeft).toBe(13)
  })

  it('clamps a line past the end to the last line', () => {
    const { view, raw } = fakeView(['aaa', 'bbb', 'ccc'], 20, 0)
    restoreScrollSpot(view, { top: 0, left: 0, line: 99, offset: 0 })
    expect(raw.scrollDOM.scrollTop).toBe(40)
  })
})

function recordEffects() {
  // True per transaction that carried a CodeMirror scroll *snapshot* effect (isSnapshot), not a plain reveal.
  const snapshots: boolean[] = []
  const state = EditorState.create({
    doc: 'a\nb\nc',
    extensions: [
      scrollSnapshotExtension,
      EditorView.updateListener.of((update) => {
        for (const tr of update.transactions) {
          snapshots.push(
            tr.effects.some((effect) => (effect.value as { isSnapshot?: boolean } | undefined)?.isSnapshot === true),
          )
        }
      }),
    ],
  })
  return { view: new EditorView({ state, parent: document.body }), snapshots }
}

describe('withPreservedScroll', () => {
  it('adds a snapshot effect to the next doc-changing transaction only', () => {
    const { view, snapshots } = recordEffects()
    try {
      withPreservedScroll(view, () => view.dispatch({ changes: { from: 0, to: 0, insert: 'x' } }))
      // A later, unwrapped transaction must not receive the snapshot.
      view.dispatch({ changes: { from: 0, to: 0, insert: 'y' } })
      expect(snapshots).toEqual([true, false])
    } finally {
      view.destroy()
    }
  })

  it('drops the snapshot when the command makes no document change', () => {
    const { view, snapshots } = recordEffects()
    try {
      withPreservedScroll(view, () => view.dispatch({ selection: { anchor: 1 } }))
      view.dispatch({ changes: { from: 0, to: 0, insert: 'z' } })
      expect(snapshots).toEqual([false, false])
    } finally {
      view.destroy()
    }
  })
})
