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
beforeEach(() => { vi.stubGlobal('ResizeObserver', class { observe() {} disconnect() {} }); api.gitCancelRead.mockResolvedValue(undefined) })
afterEach(() => { cleanup(); vi.unstubAllGlobals() })
it('survives batched rapid diff scrolling after each event has been released', () => {
  const patch = '@@ -0,0 +1,1000 @@\n' + Array.from({ length: 1000 }, (_, index) => `+line-${index + 1}\n`).join('')
  const view = render(<GitPatchPreview patch={patch} />)
  const scroll = view.container.firstElementChild!
  act(() => { fireEvent.scroll(scroll, { target: { scrollTop: 4400 } }); fireEvent.scroll(scroll, { target: { scrollTop: 8800 } }) })
  expect(screen.getByText('line-400')).toBeTruthy()
  expect(screen.queryByText('line-1')).toBeNull()
})
it('survives batched rapid blame scrolling and keeps the viewport bounded', async () => {
  api.gitGraphBlame.mockResolvedValue({ lines: Array.from({ length: 1000 }, (_, index) => `line-${index + 1}`), ranges: [], truncated: false })
  const view = render(<GitBlameView root="/repo" rel="file.txt" />)
  await screen.findByText('line-1')
  const scroll = view.container.firstElementChild!.firstElementChild!
  act(() => { fireEvent.scroll(scroll, { target: { scrollTop: 4800 } }); fireEvent.scroll(scroll, { target: { scrollTop: 9600 } }) })
  expect(screen.getByText('line-401')).toBeTruthy()
  expect(screen.queryByText('line-1')).toBeNull()
})

it('pins line-number prefixes in unified and split previews', () => {
  const patch = '@@ -1,2 +1,2 @@\n context\n-old\n+new\n'
  const unified = render(<GitPatchPreview patch={patch} />)
  expect(unified.container.querySelectorAll('.code-line-pin').length).toBeGreaterThan(0)
  unified.unmount()
  const split = render(<GitPatchPreview patch={patch} split />)
  expect(split.container.querySelectorAll('.code-line-pin').length).toBeGreaterThan(0)
})

it('keeps full blame identity and commit information available on hover', async () => {
  const sha = 'a'.repeat(40), author = 'A long contributor name'
  api.gitGraphBlame.mockResolvedValue({ lines: ['text'], ranges: [{ startLine: 1, lineCount: 1, sha, author, authorEmail: 'author@example.invalid', summary: 'Complete subject', uncommitted: false }], truncated: false })
  const view = render(<GitBlameView root="/repo" rel="file.txt" />)
  await screen.findByText(author)
  expect(screen.getByRole('button').getAttribute('title')).toBe(`${sha}\n${author} <author@example.invalid>\nComplete subject`)
  const pinned = view.container.querySelector('.code-line-pin')
  expect(pinned?.contains(screen.getByRole('button'))).toBe(true)
})
