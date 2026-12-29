// @vitest-environment jsdom
import React from 'react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import TerminalTools from './TerminalTools'

const calls = vi.hoisted(() => ({
  read: vi.fn(), open: vi.fn(), close: vi.fn(), analyze: vi.fn(), openAt: vi.fn(), maximize: vi.fn(),
}))
vi.mock('../lib/ipc', () => ({ errorText: String, api: {
  statFile: async () => ({ size: 20 }), readFile: async () => {
    await calls.read()
    return { content: JSON.stringify({ packageManager: 'pnpm@9', scripts: { dev: 'vite' } }), size: 100, binary: false }
  },
} }))
vi.mock('../store/workspace', () => ({ useWorkspace: { getState: () => ({ roots: [{ id: '/repo' }] }) } }))
vi.mock('../store/terminal', () => ({ useTerminal: { getState: () => ({ open: calls.open, setMaximized: calls.maximize }) } }))
vi.mock('../store/agent', () => ({ useAgent: { getState: () => ({ analyzeTerminal: calls.analyze }) } }))
vi.mock('../store/tabs', () => ({ useTabs: { getState: () => ({ openAt: calls.openAt }) } }))
vi.mock('../store/ui', () => ({ useUi: { getState: () => ({ toast: vi.fn() }) } }))
vi.mock('../i18n', () => ({ useT: () => (key: string) => key }))
vi.mock('./Icon', () => ({ Icon: () => null }))

const proto = HTMLDialogElement.prototype
const original = { showModal: proto.showModal, close: proto.close }
const props = { root: '/repo', startup: '', agentEnabled: true, close: calls.close }
const output = { kind: 'output' as const, snapshot: { text: 'src/app.ts:12:3 secret', clipped: true } }

beforeEach(() => {
  vi.clearAllMocks()
  calls.analyze.mockResolvedValue('new-chat')
  proto.showModal = function (this: HTMLDialogElement) { this.open = true }
  proto.close = function (this: HTMLDialogElement) { this.open = false }
})
afterEach(() => { cleanup(); Object.assign(proto, original); localStorage.clear() })

it('retries script reads without losing or executing the command draft', async () => {
  calls.read.mockRejectedValueOnce('read failed')
  render(<TerminalTools {...props} tool={{ kind: 'commands' }} />)
  expect((await screen.findByRole('alert')).textContent).toContain('read failed')
  expect(screen.queryByText('terminal.noScripts')).toBeNull()
  fireEvent.change(screen.getByRole('textbox', { name: 'terminal.command' }), { target: { value: 'pnpm test' } })
  fireEvent.click(screen.getByText('common.retry'))
  await screen.findByText('pnpm run dev')
  expect(screen.getByDisplayValue('pnpm test')).toBeTruthy()
  expect(calls.open).not.toHaveBeenCalled()
})

it('requires an explicit run even when selecting or saving a package script', async () => {
  render(<TerminalTools {...props} tool={{ kind: 'commands' }} />)
  fireEvent.click(await screen.findByText('pnpm run dev'))
  fireEvent.click(screen.getByText('terminal.save'))
  expect(calls.open).not.toHaveBeenCalled()
  const field = screen.getByRole('textbox', { name: 'terminal.command' })
  fireEvent.change(field, { target: { value: 'pnpm run dev\nsecond command' } })
  fireEvent.click(screen.getByText('terminal.run'))
  expect(calls.open).not.toHaveBeenCalled()
  fireEvent.change(field, { target: { value: 'pnpm run dev' } })
  fireEvent.click(screen.getByText('terminal.run'))
  expect(calls.open).toHaveBeenCalledExactlyOnceWith('/repo', '', 'pnpm run dev')
})

it('sends only the edited preview after the user requests analysis', () => {
  render(<TerminalTools {...props} tool={output} />)
  expect(screen.getByText('terminal.clipped')).toBeTruthy()
  const field = screen.getByRole('textbox', { name: 'terminal.output' })
  fireEvent.change(field, { target: { value: '' } })
  fireEvent.click(screen.getByText('terminal.analyze'))
  expect(calls.analyze).not.toHaveBeenCalled()
  fireEvent.change(field, { target: { value: 'reviewed output' } })
  expect(screen.queryByText('src/app.ts:12:3')).toBeNull()
  fireEvent.click(screen.getByText('terminal.analyze'))
  expect(calls.analyze).toHaveBeenCalledExactlyOnceWith('/repo', 'reviewed output')
})

it('keeps file navigation local and available when the agent is off', () => {
  render(<TerminalTools {...props} tool={output} agentEnabled={false} />)
  expect(screen.queryByText('terminal.analyze')).toBeNull()
  fireEvent.click(screen.getByText('src/app.ts:12:3'))
  expect(calls.openAt).toHaveBeenCalledWith('/repo', 'src/app.ts', 12, 3)
  expect(calls.analyze).not.toHaveBeenCalled()
})
