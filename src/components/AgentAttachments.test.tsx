// @vitest-environment jsdom
import React from 'react'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
vi.mock('../i18n', () => ({ useT: () => (key: string) => key }))
vi.mock('./CopyButton', () => ({ CopyButton: ({ text }: { text: string }) => <button data-copy={text}>copy</button> }))
vi.mock('./FileIcon', () => ({ FileIcon: ({ name }: { name: string }) => <span data-icon={name} /> }))
import { AgentAttachments } from './AgentAttachments'
afterEach(cleanup)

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
  // No body to expand: the payload is the path the model opens.
  expect(container.querySelector('details')).toBeNull()
  fireEvent.click(screen.getByRole('button', { name: 'agent.context.remove' }))
  expect(remove).toHaveBeenCalledWith('file')
})
