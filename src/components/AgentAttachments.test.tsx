// @vitest-environment jsdom
import React from 'react'
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
const { grantFile, readImage, createObjectURL, revokeObjectURL } = vi.hoisted(() => ({
  grantFile: vi.fn(),
  readImage: vi.fn(),
  createObjectURL: vi.fn(),
  revokeObjectURL: vi.fn(),
}))
vi.mock('../lib/ipc', () => ({
  api: { grantFile, readImage },
  errorText: (error: unknown) => error instanceof Error ? error.message : String(error),
}))
vi.mock('../i18n', () => ({ useT: () => (key: string) => key }))
vi.mock('./CopyButton', () => ({ CopyButton: ({ text }: { text: string }) => <button data-copy={text}>copy</button> }))
vi.mock('./FileIcon', () => ({ FileIcon: ({ name }: { name: string }) => <span data-icon={name} /> }))
import { AgentAttachments } from './AgentAttachments'
const drawImage = vi.fn()
const decode = vi.fn()
beforeEach(() => {
  drawImage.mockReset()
  decode.mockReset().mockResolvedValue(undefined)
  vi.stubGlobal('Image', class {
    naturalWidth = 800
    naturalHeight = 600
    decode = decode
    removeAttribute() {}
  })
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue({ drawImage } as unknown as CanvasRenderingContext2D)
  grantFile.mockReset().mockImplementation(async (path: string) => ({ path, exists: true, size: 1, mtime: 1 }))
  readImage.mockReset().mockResolvedValue(new ArrayBuffer(1))
  createObjectURL.mockReset().mockReturnValue('blob:preview')
  revokeObjectURL.mockReset()
  Object.defineProperty(URL, 'createObjectURL', { configurable: true, writable: true, value: createObjectURL })
  Object.defineProperty(URL, 'revokeObjectURL', { configurable: true, writable: true, value: revokeObjectURL })
})
afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
  grantFile.mockReset()
  readImage.mockReset()
  createObjectURL.mockReset()
  revokeObjectURL.mockReset()
})

it('previews literal snapshot text and removes by id without editing the capture', () => {
  const remove = vi.fn()
  const item = { id: 'one', kind: 'editor-selection' as const, sourceRoot: '/repo', capturedAt: 10,
    text: '<script>alert(1)</script>', label: 'a.ts', rel: 'a.ts', unsaved: true,
    startLine: 2, startColumn: 1, endLine: 3, endColumn: 4 }
  const { container } = render(<AgentAttachments attachments={[item]} onRemove={remove} />)
  expect(screen.getByText('a.ts · 2:1–3:4')).toBeTruthy()
  expect(container.querySelector('script')).toBeNull()
  fireEvent.click(container.querySelector('summary')!)
  expect(screen.getByText(item.text)).toBeTruthy()
  expect(container.querySelector('[data-copy]')?.getAttribute('data-copy')).toBe(item.text)
  fireEvent.click(screen.getByRole('button', { name: 'agent.context.remove' }))
  expect(remove).toHaveBeenCalledWith('one')
  expect(item.text).toContain('<script>')
})

it('renders pasted text as a compact line-count chip without its body', () => {
  const remove = vi.fn()
  const item = { id: 'paste', kind: 'pasted-text' as const, sourceRoot: '/repo', capturedAt: 10,
    text: 'secret pasted body\nline two', label: 'Pasted text' }
  const { container } = render(<AgentAttachments attachments={[item]} onRemove={remove} />)
  expect(screen.getByText('agent.context.pastedText')).toBeTruthy()
  expect(screen.queryByText(item.text)).toBeNull()
  expect(container.querySelector('details')).toBeNull()
  fireEvent.click(screen.getByRole('button', { name: 'agent.context.remove' }))
  expect(remove).toHaveBeenCalledWith('paste')
})

it('renders a file attachment by its name, with the full cache path on hover', () => {
  const remove = vi.fn()
  const path = '/Users/me/Library/Caches/com.aitify.tide/attachments/abc/shot-6chars.png'
  const item = { id: 'file', kind: 'file' as const, sourceRoot: '/repo', capturedAt: 10,
    text: '', label: 'shot.png', path }
  const { container } = render(<AgentAttachments attachments={[item]} onRemove={remove} />)
  // The chip stays compact; the full path is still reachable.
  const chip = screen.getByTitle(path)
  expect(chip.textContent).toBe('shot.png')
  expect(screen.queryByRole('button', { name: 'agent.context.previewImage' })).toBeNull()
  expect(readImage).not.toHaveBeenCalled()
  // No body to expand: the payload is the path the model opens.
  expect(container.querySelector('details')).toBeNull()
  fireEvent.click(screen.getByRole('button', { name: 'agent.context.remove' }))
  expect(remove).toHaveBeenCalledWith('file')
})

const shot = { id: 'image', kind: 'file' as const, sourceRoot: '/repo', capturedAt: 10,
  text: '', label: 'shot.png', path: '/cache/shot.png' }

it('crops only composer images, releases the source and removes by id without opening the viewer', async () => {
  const second = { ...shot, id: 'second', path: '/cache/second.JPG' }
  const text = { ...shot, id: 'text', path: '/cache/notes.txt', label: 'notes.txt' }
  const remove = vi.fn()
  const view = render(<AgentAttachments attachments={[shot, text, second]} onRemove={remove} previewImages />)
  await waitFor(() => expect(drawImage).toHaveBeenCalledTimes(2))
  expect(drawImage.mock.calls[0].slice(1, 5)).toEqual([100, 0, 600, 600])
  expect(readImage.mock.calls).toEqual([[shot.path, ''], [second.path, '']])
  expect(grantFile).not.toHaveBeenCalled()
  expect(revokeObjectURL).toHaveBeenCalledTimes(2)
  expect(screen.getByText('notes.txt')).toBeTruthy()
  const previews = screen.getAllByRole('button', { name: 'agent.context.previewImage' })
  expect(previews).toHaveLength(2)
  fireEvent.click(screen.getAllByRole('button', { name: 'agent.context.remove' })[1])
  expect(remove).toHaveBeenCalledExactlyOnceWith('second')
  expect(screen.queryByRole('dialog')).toBeNull()
  view.rerender(<AgentAttachments attachments={[shot, text]} onRemove={remove} previewImages />)
  fireEvent.keyDown(previews[0], { key: 'Delete', repeat: true })
  expect(remove).toHaveBeenCalledOnce()
  fireEvent.keyDown(previews[0], { key: 'Backspace' })
  expect(remove).toHaveBeenLastCalledWith('image')
  expect(readImage).toHaveBeenCalledTimes(2)
})

it('discards late reads after removal and skips removed images waiting for a decoder', async () => {
  let finish!: (bytes: ArrayBuffer) => void
  readImage.mockReturnValueOnce(new Promise<ArrayBuffer>(resolve => { finish = resolve }))
  const view = render(<AgentAttachments attachments={[shot, { ...shot, id: 'other' }]} previewImages />)
  await waitFor(() => expect(readImage).toHaveBeenCalledOnce())
  view.rerender(<AgentAttachments attachments={[]} previewImages />)
  await act(async () => finish(new ArrayBuffer(1)))
  expect(createObjectURL).not.toHaveBeenCalled()
  expect(readImage).toHaveBeenCalledOnce()
})

it('keeps an undecodable image removable by name and releases its source', async () => {
  decode.mockRejectedValueOnce(new Error('bad image'))
  const remove = vi.fn()
  render(<AgentAttachments attachments={[shot]} onRemove={remove} previewImages />)
  expect(await screen.findByText(shot.label)).toBeTruthy()
  expect(revokeObjectURL).toHaveBeenCalledWith('blob:preview')
  fireEvent.click(screen.getByRole('button', { name: 'agent.context.remove' }))
  expect(remove).toHaveBeenCalledWith(shot.id)
})

it('loads and closes a viewport-fitted image preview with exact-file authorization', async () => {
  const item = { id: 'image', kind: 'file' as const, sourceRoot: '/repo', capturedAt: 10,
    text: '', label: 'shot.png', path: '/cache/shot.png' }
  readImage.mockRejectedValueOnce(new Error('missing grant'))
  grantFile.mockResolvedValue({ path: '/canonical/shot.png', exists: true, size: 1, mtime: 1 })
  render(<AgentAttachments attachments={[item]} previewImages />)
  const trigger = screen.getByRole('button', { name: 'agent.context.previewImage' })
  expect(await screen.findByText(item.label)).toBeTruthy()
  expect(grantFile).not.toHaveBeenCalled()
  expect(readImage).toHaveBeenCalledExactlyOnceWith(item.path, '')
  trigger.focus()
  fireEvent.click(trigger)

  await waitFor(() => {
    expect(grantFile).toHaveBeenCalledWith(item.path)
    expect(readImage).toHaveBeenCalledWith('/canonical/shot.png', '')
  })
  const dialog = await screen.findByRole('dialog')
  expect(dialog.getAttribute('aria-modal')).toBe('true')
  expect(dialog.hasAttribute('data-shortcut-dialog')).toBe(true)
  const image = await screen.findByRole('img', { name: 'shot.png' }) as HTMLImageElement
  expect(image.getAttribute('src')).toBe('blob:preview')
  Object.defineProperties(image, { naturalWidth: { value: 200 }, naturalHeight: { value: 300 } })
  fireEvent.load(image)
  expect(drawImage).toHaveBeenCalledOnce()
  expect(screen.queryByText(item.label)).toBeNull()
  await waitFor(() => expect(document.activeElement).toBe(screen.getByRole('button', { name: 'tabs.close' })))

  fireEvent.click(screen.getByRole('button', { name: 'tabs.close' }))
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
  expect(document.activeElement).toBe(trigger)
  await waitFor(() => expect(revokeObjectURL).toHaveBeenCalledWith('blob:preview'))

  fireEvent.click(trigger)
  const reopened = await screen.findByRole('dialog')
  fireEvent.keyDown(reopened, { key: 'Escape' })
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
  expect(document.activeElement).toBe(trigger)

  fireEvent.click(trigger)
  const reopenedDialog = await screen.findByRole('dialog')
  fireEvent.mouseDown(reopenedDialog.parentElement!)
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
  expect(document.activeElement).toBe(trigger)
})

it('reports preview read and decode failures inside the dialog', async () => {
  const item = { id: 'image', kind: 'file' as const, sourceRoot: '/repo', capturedAt: 10,
    text: '', label: 'shot.png', path: '/cache/shot.png' }
  readImage.mockRejectedValue(new Error('Image is too large'))
  render(<AgentAttachments attachments={[item]} previewImages />)
  const trigger = screen.getByRole('button', { name: 'agent.context.previewImage' })
  fireEvent.click(trigger)
  expect((await screen.findByRole('alert')).textContent).toBe('Image is too large')
  fireEvent.keyDown(screen.getByRole('dialog'), { key: 'Escape' })

  readImage.mockResolvedValue(new ArrayBuffer(1))
  fireEvent.click(trigger)
  fireEvent.error(await screen.findByRole('img', { name: 'shot.png' }))
  expect(screen.getByRole('alert').textContent).toBe('image.previewFailed')
})
