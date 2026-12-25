// @vitest-environment jsdom
import React from 'react'
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
const { api } = vi.hoisted(() => ({ api: { gitGraphBlame: vi.fn(), gitCancelRead: vi.fn() } }))
vi.mock('../lib/ipc', () => ({ api, errorCode: () => '', errorText: String }))
vi.mock('../i18n', () => ({ useT: () => (key: string) => key }))
vi.mock('../store/tabs', () => ({ useTabs: { getState: () => ({ openGitGraph: vi.fn() }) } }))
vi.mock('../store/settings', () => ({ useSettings: (select: (state: unknown) => unknown) => select({ fontSize: 13 }) }))
import { GitPatchPreview } from './GitPatchPreview'
import { GitBlameView } from './GitBlameView'
let frames: Map<number, FrameRequestCallback> = new Map()
beforeEach(() => {
  vi.stubGlobal('ResizeObserver', class { observe() {} disconnect() {} })
  frames = new Map()
  let id = 0
  vi.stubGlobal('requestAnimationFrame', (callback: FrameRequestCallback) => {
    frames.set(++id, callback)
    return id
  })
  vi.stubGlobal('cancelAnimationFrame', (frame: number) => { frames.delete(frame) })
  api.gitCancelRead.mockResolvedValue(undefined)
})

function paint() {
  act(() => {
    for (const id of [...frames.keys()]) {
      const callback = frames.get(id)
      frames.delete(id)
      callback?.(0)
    }
  })
}
afterEach(() => { cleanup(); vi.unstubAllGlobals() })
it('expands virtual rows past the automatic cap and resets for a different patch', () => {
  const patch = '@@ -0,0 +1,4000 @@\n' + '+same\n'.repeat(3999) + '+last\n'
  const view = render(<GitPatchPreview patch={patch} />)
  fireEvent.click(screen.getByRole('button', { name: 'diff.loadLarge' }))
  fireEvent.scroll(view.container.firstElementChild!, { target: { scrollTop: 4000 * 22 } })
  paint()
  expect(screen.getByText('last')).toBeTruthy()
  view.rerender(<GitPatchPreview patch={'+too large\n'.repeat(10001)} />)
  fireEvent.click(screen.getByRole('button', { name: 'diff.loadLarge' }))
  expect(screen.getByRole('status').textContent).toBe('diff.previewTooLarge')
  expect(screen.queryByRole('button')).toBeNull()
})

it('survives batched rapid diff scrolling after each event has been released', () => {
  const patch = '@@ -0,0 +1,1000 @@\n' + Array.from({ length: 1000 }, (_, index) => `+line-${index + 1}\n`).join('')
  const view = render(<GitPatchPreview patch={patch} />)
  const scroll = view.container.firstElementChild!
  act(() => { fireEvent.scroll(scroll, { target: { scrollTop: 4400 } }); fireEvent.scroll(scroll, { target: { scrollTop: 8800 } }) })
  paint()
  expect(screen.getByText('line-400')).toBeTruthy()
  expect(screen.queryByText('line-1')).toBeNull()
})

it('reports the worktree line at the unified viewport top', () => {
  const context = Array.from({ length: 60 }, (_, index) => ` context-${index + 1}`)
  const patch = ['@@ -1,63 +1,63 @@', ...context, '-old', '+new', ' tail', ''].join('\n')
  const onViewportLine = vi.fn()
  const view = render(<GitPatchPreview patch={patch} onViewportLine={onViewportLine} />)
  const scroll = view.container.firstElementChild as HTMLElement
  // fontSize 13 -> rowHeight 22; header is 22px, so 220px puts line 10 at the viewport top.
  act(() => { fireEvent.scroll(scroll, { target: { scrollTop: 220 } }) })
  paint()
  expect(onViewportLine).toHaveBeenLastCalledWith(10)
})

it('survives batched rapid blame scrolling and keeps the viewport bounded', async () => {
  api.gitGraphBlame.mockResolvedValue({ lines: Array.from({ length: 1000 }, (_, index) => `line-${index + 1}`), ranges: [], truncated: false })
  const view = render(<GitBlameView root="/repo" rel="file.txt" />)
  await screen.findByText('line-1')
  const scroll = view.container.firstElementChild!.firstElementChild!
  act(() => { fireEvent.scroll(scroll, { target: { scrollTop: 4800 } }); fireEvent.scroll(scroll, { target: { scrollTop: 9600 } }) })
  paint()
  expect(screen.getByText('line-401')).toBeTruthy()
  expect(screen.queryByText('line-1')).toBeNull()
})

it('anchors a unified preview to its first change when an explicit open asks for it', () => {
  const context = Array.from({ length: 60 }, (_, index) => ` context-${index + 1}`)
  const patch = ['@@ -1,63 +1,63 @@', ...context, '-old', '+new', ' tail', ''].join('\n')
  const view = render(<GitPatchPreview patch={patch} reveal={1} />)
  const scroll = view.container.firstElementChild as HTMLElement
  // fontSize 13 -> rowHeight 22; a hunk header row plus 60 context rows above the change, minus 3 context rows.
  expect(scroll.scrollTop).toBe((61 - 3) * 22)
  expect(screen.getByText('new')).toBeTruthy()
})

it('does not re-anchor on a refresh that keeps the same reveal request', () => {
  const context = Array.from({ length: 60 }, (_, index) => ` context-${index + 1}`)
  const patch = ['@@ -1,63 +1,63 @@', ...context, '-old', '+new', ' tail', ''].join('\n')
  const view = render(<GitPatchPreview patch={patch} reveal={1} />)
  const scroll = view.container.firstElementChild as HTMLElement
  act(() => { fireEvent.scroll(scroll, { target: { scrollTop: 100 } }) })
  view.rerender(<GitPatchPreview patch={patch + ' same'} reveal={1} />)
  expect(scroll.scrollTop).toBe(100)
})

it('pins line-number prefixes in unified and split previews', () => {
  const patch = '@@ -1,2 +1,2 @@\n context\n-old\n+new\n'
  const unified = render(<GitPatchPreview patch={patch} />)
  const unifiedPins = [...unified.container.querySelectorAll<HTMLElement>('.code-line-pin')]
  expect(unifiedPins.length).toBeGreaterThan(0)
  for (const pin of unifiedPins) {
    const row = pin.closest<HTMLElement>('[role="row"]')
    expect(row?.classList.contains('w-max')).toBe(true)
    expect(row?.classList.contains('min-w-full')).toBe(true)
  }
  unified.unmount()
  const split = render(<GitPatchPreview patch={patch} split />)
  const splitPins = [...split.container.querySelectorAll<HTMLElement>('.code-line-pin')]
  expect(splitPins.length).toBeGreaterThan(0)
  for (const pin of splitPins) {
    expect(pin.closest<HTMLElement>('[role="row"]')?.classList.contains('w-max')).toBe(true)
  }
})

it('keeps full blame identity and commit information available on hover', async () => {
  const sha = 'a'.repeat(40), author = 'A long contributor name'
  api.gitGraphBlame.mockResolvedValue({ lines: ['text'], ranges: [{ startLine: 1, lineCount: 1, sha, author, authorEmail: 'author@example.invalid', summary: 'Complete subject', uncommitted: false }], truncated: false })
  const view = render(<GitBlameView root="/repo" rel="file.txt" />)
  await screen.findByText(author)
  expect(screen.getByRole('button').getAttribute('title')).toBe(`${sha}\n${author} <author@example.invalid>\nComplete subject`)
  const pinned = view.container.querySelector('.code-line-pin')
  expect(pinned?.contains(screen.getByRole('button'))).toBe(true)
  const row = pinned?.closest<HTMLElement>('.blame-row')
  expect(row?.classList.contains('w-max')).toBe(true)
  expect(row?.classList.contains('min-w-full')).toBe(true)
})

it('reports selected changed rows with both sides and clears them when the patch changes', () => {
  const selected = vi.fn()
  const view = render(<GitPatchPreview patch={'@@ -1,2 +1,2 @@\n-old\n+new\n same'} onSelectedRows={selected} />)
  fireEvent.click(screen.getByText('new'))
  expect(selected).toHaveBeenLastCalledWith([expect.objectContaining({
    oldLine: 1, newLine: 1, oldText: 'old', newText: 'new',
  })])
  fireEvent.click(screen.getByText('same'), { shiftKey: true })
  expect(selected.mock.calls.at(-1)?.[0]).toHaveLength(1)
  view.rerender(<GitPatchPreview patch={'@@ -1 +1 @@\n-other\n+changed'} onSelectedRows={selected} />)
  expect(selected).toHaveBeenLastCalledWith([])
})
