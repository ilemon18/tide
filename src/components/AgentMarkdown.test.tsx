// @vitest-environment jsdom
import React from 'react'
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'

const { readAudio, openFile, openAt, openAgentPath, openLinkInBrowser } = vi.hoisted(() => ({
  readAudio: vi.fn(),
  openFile: vi.fn(),
  openAt: vi.fn(),
  openAgentPath: vi.fn(),
  openLinkInBrowser: vi.fn(),
}))
vi.mock('../lib/ipc', () => ({ api: { readAudio }, errorText: String }))
vi.mock('../store/tabs', () => ({ useTabs: { getState: () => ({ openFile, openAt }) } }))
vi.mock('../lib/actions', () => ({ openAgentPath, openLinkInBrowser }))
vi.mock('../i18n', () => ({ useT: () => (key: string) => key }))
vi.mock('./CopyButton', () => ({ CopyButton: ({ text }: { text: string }) => <button data-copy={text}>Copy</button> }))
import { AgentMarkdown, streamingBlocks } from './AgentMarkdown'

beforeEach(() => { openAgentPath.mockResolvedValue('file') })
afterEach(() => { cleanup(); vi.restoreAllMocks(); vi.unstubAllGlobals(); vi.clearAllMocks() })

it('renders semantic GFM tables, nested lists, tasks, headings, quotes and inline formatting', () => {
  const { container } = render(<AgentMarkdown text={'# Summary\n\n| File | Result |\n| :--- | ---: |\n| **app.ts** | ~~old~~ *new* |\n\n- [x] Done\n  - Nested\n\n> Quote\n\n`inline`'} />)
  expect(screen.getByRole('heading', { level: 1 }).textContent).toBe('Summary')
  expect(screen.getAllByRole('columnheader')).toHaveLength(2)
  expect(screen.getAllByRole('cell')[1].style.textAlign).toBe('right')
  expect(container.querySelector('strong')?.textContent).toBe('app.ts')
  expect(container.querySelector('del')?.textContent).toBe('old')
  expect(container.querySelector('em')?.textContent).toBe('new')
  expect(container.querySelector('li ul li')?.textContent).toBe('Nested')
  expect((screen.getByRole('checkbox') as HTMLInputElement).disabled).toBe(true)
  expect((screen.getByRole('checkbox') as HTMLInputElement).checked).toBe(true)
  expect(container.querySelector('blockquote')?.textContent).toContain('Quote')
  const inlineCode = container.querySelector('code')!
  expect(inlineCode.textContent).toBe('inline')
})

it('opens relative and absolute file links with the owning root and optional position', async () => {
  render(<AgentMarkdown root="/repo" text={'[relative](src/main.ts) [absolute](/repo/README.md:8:2) [fragment](src/main.ts#L3)'} />)
  const relative = screen.getByRole('link', { name: 'relative' })
  expect(fireEvent.click(relative)).toBe(false)
  await waitFor(() => expect(openFile).toHaveBeenCalledWith('/repo', 'src/main.ts'))
  fireEvent.click(screen.getByRole('link', { name: 'absolute' }))
  await waitFor(() => expect(openAt).toHaveBeenCalledWith('/repo', 'README.md', 8, 2))
  fireEvent.click(screen.getByRole('link', { name: 'fragment' }))
  await waitFor(() => expect(openAt).toHaveBeenCalledWith('/repo', 'src/main.ts', 3, 1))
})

it('blocks navigation and remote content while retaining readable output', () => {
  const { container } = render(<AgentMarkdown root="/repo" text={'[outside](../secret) [web](https://example.com) [bad](javascript:123)\n\n![image alt](https://example.com/image.png)\n\n<script>alert(1)</script>\n\n<iframe src="https://example.com"></iframe>'} />)
  for (const link of container.querySelectorAll('a')) {
    expect(fireEvent.click(link)).toBe(false)
    expect(fireEvent(link, new MouseEvent('auxclick', { bubbles: true, cancelable: true, button: 1 }))).toBe(false)
  }
  expect(openFile).not.toHaveBeenCalled()
  expect(openAt).not.toHaveBeenCalled()
  expect(openAgentPath).not.toHaveBeenCalled()
  expect(screen.getByText('bad').getAttribute('href')).toBe('')
  expect(container.querySelector('script, iframe, img')).toBeNull()
  expect(screen.getByText('image alt')).toBeTruthy()
})

it('renders incomplete fences and links safely as streamed text grows', async () => {
  const { container, rerender } = render(<AgentMarkdown root="/repo" text={'```ts\nconst value = 1'} />)
  expect(container.querySelector('pre code')?.textContent).toBe('const value = 1')
  rerender(<AgentMarkdown root="/repo" text={'```ts\nconst value = 1\n```\n\n[File](src/main'} />)
  expect(screen.getByRole('button').getAttribute('data-copy')).toBe('const value = 1')
  expect(screen.queryByRole('link')).toBeNull()
  rerender(<AgentMarkdown root="/repo" text={'```ts\nconst value = 1\n```\n\n[File](src/main.ts)'} />)
  fireEvent.click(screen.getByRole('link', { name: 'File' }))
  await waitFor(() => expect(openFile).toHaveBeenCalledWith('/repo', 'src/main.ts'))
})

it('routes an http link to the agent browser instead of navigating Tide', () => {
  render(<AgentMarkdown text={'Read https://www.workbuddy.cn/space/d/x for the design.'} />)
  const link = screen.getByRole('link')
  fireEvent.click(link)
  expect(openLinkInBrowser).toHaveBeenCalledWith('https://www.workbuddy.cn/space/d/x')
  // Never fall back to opening a file or moving the editor webview.
  expect(openFile).not.toHaveBeenCalled()
  expect(openAt).not.toHaveBeenCalled()
})

it('opens inline-code file paths from replies at the recorded line', async () => {
  render(<AgentMarkdown root="/repo" text={'See `apps/ds/src/pages/AbnormalManagement/AddOrEditModal/index.service.ts:159` and `README.md`.'} />)
  const service = screen.getByRole('link', { name: 'apps/ds/src/pages/AbnormalManagement/AddOrEditModal/index.service.ts:159' })
  expect(service.getAttribute('title')).toBe('apps/ds/src/pages/AbnormalManagement/AddOrEditModal/index.service.ts:159')
  expect(fireEvent.click(service)).toBe(false)
  await waitFor(() => expect(openAt).toHaveBeenCalledExactlyOnceWith('/repo', 'apps/ds/src/pages/AbnormalManagement/AddOrEditModal/index.service.ts', 159, 1))

  const readme = screen.getByRole('link', { name: 'README.md' })
  fireEvent.click(readme)
  await waitFor(() => expect(openFile).toHaveBeenCalledExactlyOnceWith('/repo', 'README.md'))
  expect(openAt).toHaveBeenCalledTimes(1)
})

it('opens clickable markdown folders in the system file manager without opening a tab', async () => {
  openAgentPath.mockResolvedValueOnce('openedDirectory')
  render(<AgentMarkdown root="/repo" text={'[components](src/components)'} />)
  fireEvent.click(screen.getByRole('link', { name: 'components' }))
  await waitFor(() => expect(openAgentPath).toHaveBeenCalledExactlyOnceWith('/repo', 'src/components'))
  expect(openFile).not.toHaveBeenCalled()
  expect(openAt).not.toHaveBeenCalled()
})

it('opens inline-code folders in the system file manager', async () => {
  openAgentPath.mockResolvedValueOnce('openedDirectory')
  render(<AgentMarkdown root="/repo" text={'Open `README.md`.'} />)
  fireEvent.click(screen.getByRole('link', { name: 'README.md' }))
  await waitFor(() => expect(openAgentPath).toHaveBeenCalledExactlyOnceWith('/repo', 'README.md'))
  expect(openFile).not.toHaveBeenCalled()
  expect(openAt).not.toHaveBeenCalled()
})

it('does not fall back to the editor when the agent path action fails', async () => {
  openAgentPath.mockResolvedValueOnce(null)
  render(<AgentMarkdown root="/repo" text={'[README](README.md)'} />)
  fireEvent.click(screen.getByRole('link', { name: 'README' }))
  await waitFor(() => expect(openAgentPath).toHaveBeenCalledExactlyOnceWith('/repo', 'README.md'))
  expect(openFile).not.toHaveBeenCalled()
  expect(openAt).not.toHaveBeenCalled()
})

it('leaves routes, dotted identifiers and outside paths as plain inline code', () => {
  const { container } = render(<AgentMarkdown root="/repo" text={'Uses `/hermes/ent/empDriver/byVendor`, `console.log`, `v1.2.3` and `/etc/nginx/nginx.conf`.'} />)
  expect(screen.queryByRole('link')).toBeNull()
  expect(container.querySelectorAll('code')).toHaveLength(4)
})

it('keeps a code-styled path inside a markdown link as one link', async () => {
  const { container } = render(<AgentMarkdown root="/repo" text={'[`src/main.ts`](src/main.ts)'} />)
  const links = screen.getAllByRole('link')
  expect(links).toHaveLength(1)
  expect(container.querySelectorAll('a a')).toHaveLength(0)
  fireEvent.click(links[0]!)
  await waitFor(() => expect(openFile).toHaveBeenCalledExactlyOnceWith('/repo', 'src/main.ts'))
  expect(openAt).not.toHaveBeenCalled()
})

it('reuses only independent Markdown prefixes and preserves unfinished fences and references', () => {
  const prose = 'A long **paragraph**.\n\n'.repeat(200)
  const fence = '```ts\n' + prose
  expect(streamingBlocks(fence)).toEqual([fence])
  const linked = '[read][file]\n\n' + prose + '[file]: src/main.ts'
  expect(streamingBlocks(linked)).toEqual([linked])
  const parts = streamingBlocks(prose + fence)
  expect(parts.length).toBeGreaterThan(1)
  expect(parts.join('')).toBe(prose + fence)
  const prefix = parts.slice(0, -1)
  const appended = prose + fence + 'more'
  expect(streamingBlocks(appended, prefix)).toEqual(streamingBlocks(appended))
  expect(streamingBlocks(linked, prefix)).toEqual([linked])
  const { container, rerender } = render(<AgentMarkdown live text={prose + fence} />)
  const output = container.textContent
  rerender(<AgentMarkdown text={prose + fence} />)
  expect(container.textContent).toBe(output)
})

it('plays local sound links on demand and releases the previous clip when switching', async () => {
  const revoke = vi.fn()
  vi.stubGlobal('URL', class extends URL {
    static createObjectURL = vi.fn().mockReturnValueOnce('blob:first').mockReturnValueOnce('blob:second')
    static revokeObjectURL = revoke
  })
  const play = vi.spyOn(HTMLMediaElement.prototype, 'play').mockResolvedValue()
  vi.spyOn(HTMLMediaElement.prototype, 'pause').mockImplementation(() => {})
  readAudio.mockResolvedValue(new ArrayBuffer(8))
  render(<AgentMarkdown root="/repo" text={'[Listen](public/sounds/agent/plan.wav) and `sounds/test.MP3`'} />)
  expect(readAudio).not.toHaveBeenCalled()
  fireEvent.click(screen.getByRole('button', { name: 'Listen' }))
  await waitFor(() => expect(play).toHaveBeenCalledTimes(1))
  expect(readAudio).toHaveBeenCalledWith('/repo', 'public/sounds/agent/plan.wav')
  fireEvent.click(screen.getByRole('button', { name: 'sounds/test.MP3' }))
  await waitFor(() => expect(play).toHaveBeenCalledTimes(2))
  expect(revoke).toHaveBeenCalledWith('blob:first')
  fireEvent.click(screen.getByRole('button', { name: 'common.close' }))
  expect(revoke).toHaveBeenCalledWith('blob:second')
  expect(openFile).not.toHaveBeenCalled()
})

it('ignores late audio after closing and never reads web or escaping audio paths', async () => {
  const play = vi.spyOn(HTMLMediaElement.prototype, 'play').mockResolvedValue()
  vi.spyOn(HTMLMediaElement.prototype, 'pause').mockImplementation(() => {})
  let finish!: (bytes: ArrayBuffer) => void
  readAudio.mockReturnValueOnce(new Promise<ArrayBuffer>(resolve => { finish = resolve }))
  render(<AgentMarkdown root="/repo" text={'[Web](https://example.org/a.wav) [Outside](../a.wav) [Tone](audio/a.wav)'} />)
  fireEvent.click(screen.getByRole('link', { name: 'Web' }))
  fireEvent.click(screen.getByRole('link', { name: 'Outside' }))
  expect(openLinkInBrowser).toHaveBeenCalledWith('https://example.org/a.wav')
  fireEvent.click(screen.getByRole('button', { name: 'Tone' }))
  await waitFor(() => expect(readAudio).toHaveBeenCalledExactlyOnceWith('/repo', 'audio/a.wav'))
  fireEvent.click(screen.getByRole('button', { name: 'common.close' }))
  await act(async () => { finish(new ArrayBuffer(4)) })
  expect(play).not.toHaveBeenCalled()
  expect(openFile).not.toHaveBeenCalled()
})
