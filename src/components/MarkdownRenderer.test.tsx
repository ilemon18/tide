// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { MarkdownRenderer } from './MarkdownRenderer'
import { Text } from '@codemirror/state'
import { publishMarkdownDoc } from '../editor/markdownDocs'
import { createImageCache, MarkdownPreview, previewDelay } from './MarkdownPreview'
import { api } from '../lib/ipc'
import { budget } from '../lib/memoryBudget'

vi.mock('../lib/ipc', () => ({ api: { readImage: vi.fn() } }))
vi.mock('../editor/stateCache', () => ({ getEditorState: vi.fn() }))

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

it('renders a README header with a local image and keeps links inside the preview', async () => {
  const source = `<p align="center"><img src="assets/icon.png" width="88" alt="Tide app icon" /></p>
<h1 align="center">Tide</h1>
<p align="center"><strong>Lightweight</strong><br />Code with AI.</p>
<p align="center">English · <a href="README.zh-CN.md">简体中文</a></p>

- [x] Done`
  const loadImage = async (src: string) => src === 'assets/icon.png' ? 'blob:icon' : null
  render(<MarkdownRenderer source={source} loadImage={loadImage} />)

  expect(screen.getByRole('heading', { name: 'Tide', level: 1 }).getAttribute('align')).toBe('center')
  expect(screen.getByText('Lightweight')).toBeTruthy()
  const icon = await screen.findByAltText('Tide app icon')
  expect(icon.getAttribute('src')).toBe('blob:icon')
  expect(icon.getAttribute('width')).toBe('88')
  expect(fireEvent.click(screen.getByRole('link', { name: '简体中文' }))).toBe(false)
  expect((screen.getByRole('checkbox') as HTMLInputElement).checked).toBe(true)
})

it('blocks active HTML and alternate image URLs even when the local image loads', async () => {
  const source = `<picture><source srcset="https://remote.test/a.png">
<img src="icon.png" alt="Icon" srcset="https://remote.test/b.png" onerror="alert(1)" /></picture>
<script>alert(1)</script><iframe src="https://remote.test"></iframe>
<a href="javascript:alert(1)" style="position:fixed">Unsafe</a>`
  const { container } = render(<MarkdownRenderer source={source} loadImage={async () => 'blob:icon'} />)
  await waitFor(() => expect(screen.getByAltText('Icon').getAttribute('src')).toBe('blob:icon'))
  expect(container.querySelector('script, iframe, [srcset], [onerror], [style]')).toBeNull()
  expect(screen.getByText('Unsafe').getAttribute('href')).toBeFalsy()
})

it('defers reading an image until it approaches the viewport', async () => {
  let notify!: (near: boolean) => void
  vi.stubGlobal('IntersectionObserver', class {
    constructor(callback: IntersectionObserverCallback) {
      notify = near => callback([{ isIntersecting: near } as IntersectionObserverEntry], this as unknown as IntersectionObserver)
    }
    observe() {}
    disconnect() {}
  })
  const load = vi.fn().mockResolvedValue('blob:near')
  render(<MarkdownRenderer source="![Photo](pic.png)" loadImage={load} />)
  expect(load).not.toHaveBeenCalled()
  act(() => notify(true))
  expect((await screen.findByAltText('Photo')).getAttribute('src')).toBe('blob:near')
})

it('shares reads, skips abandoned requests and releases idle or invalidated image URLs', async () => {
  const revoke = vi.fn()
  vi.stubGlobal('URL', { createObjectURL: vi.fn().mockReturnValueOnce('blob:a').mockReturnValueOnce('blob:b'), revokeObjectURL: revoke })
  vi.spyOn(budget, 'markdownImageReads').mockReturnValue(1)
  vi.spyOn(budget, 'markdownImageBytes').mockReturnValue(1)
  vi.mocked(api.readImage).mockResolvedValue(new ArrayBuffer(2))
  const cache = createImageCache('/repo', 'README.md')
  const first = new AbortController()
  const second = new AbortController()
  const cancelled = new AbortController()
  const refresh = vi.fn()
  const a = cache.load('a.png', first.signal, refresh)
  const duplicate = cache.load('a.png', second.signal, refresh)
  const skipped = cache.load('skip.png', cancelled.signal, refresh)
  cancelled.abort()
  expect(await a).toBe('blob:a')
  expect(await duplicate).toBe('blob:a')
  expect(await skipped).toBeNull()
  expect(api.readImage).toHaveBeenCalledTimes(1)
  first.abort()
  expect(revoke).not.toHaveBeenCalled()
  second.abort()
  expect(revoke).toHaveBeenCalledWith('blob:a')
  expect(await cache.load('dir/b.png', new AbortController().signal, refresh)).toBe('blob:b')
  cache.invalidate('/repo', ['dir'])
  expect(refresh).toHaveBeenCalledOnce()
  expect(revoke).toHaveBeenCalledWith('blob:b')
  cache.dispose()
})

it('throttles longer previews progressively', () => {
  expect([1, 60, 400, 1100].map(kb => previewDelay(kb * 1024))).toEqual([80, 150, 300, 500])
})

it('coalesces hidden edits and renders the latest text upon return', async () => {
  const hidden = vi.spyOn(document, 'hidden', 'get').mockReturnValue(true)
  vi.stubGlobal('IntersectionObserver', undefined)
  render(<MarkdownPreview root="/repo" rel="README.md" tabId="readme" stateKey="readme" stateEpoch={1} />)
  const old = Text.of(['old'])
  const latest = Text.of(['# latest'])
  const serialize = vi.spyOn(old, 'toString')
  act(() => {
    publishMarkdownDoc('readme', old)
    publishMarkdownDoc('readme', latest)
  })
  expect(screen.queryByRole('heading')).toBeNull()
  hidden.mockReturnValue(false)
  fireEvent(document, new Event('visibilitychange'))
  expect(await screen.findByRole('heading', { name: 'latest' })).toBeTruthy()
  expect(serialize).not.toHaveBeenCalled()
})
