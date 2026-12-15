// @vitest-environment jsdom
import React from 'react'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import type { AgentMessage } from '../store/agent'

const { setReplyTarget, forkChatFrom, handOffChatFrom, toast, providers } = vi.hoisted(() => ({
  setReplyTarget: vi.fn(),
  forkChatFrom: vi.fn(),
  handOffChatFrom: vi.fn(),
  toast: vi.fn(),
  providers: { list: [
    { id: 'codex', name: 'Codex', installed: true, supported: true },
    { id: 'claude', name: 'Claude Code', installed: true, supported: true },
  ] as Array<{ id: string; name: string; installed: boolean; supported: boolean }> },
}))

vi.mock('../i18n', () => ({ useT: () => (key: string, params?: Record<string, string>) =>
  params?.name ? `${key}:${params.name}` : key }))
vi.mock('../store/agent', () => ({
  useAgent: Object.assign(
    (select: (state: { providers: unknown[] }) => unknown) => select({ providers: providers.list }),
    { getState: () => ({ setReplyTarget, forkChatFrom, handOffChatFrom }) },
  ),
}))
vi.mock('../store/ui', () => ({ useUi: { getState: () => ({ toast }) } }))
vi.mock('./CopyButton', () => ({ CopyButton: ({ tip, className }: { tip: string; className: string }) =>
  <button type="button" aria-label={tip} className={className} /> }))
vi.mock('./Icon', () => ({ Icon: () => <svg /> }))
vi.mock('./ContextMenu', () => ({ ContextMenu: ({ items }: { items: Array<{ label: string; onClick: () => void }> }) =>
  <div>{items.map(item => <button key={item.label} type="button" onClick={item.onClick}>{item.label}</button>)}</div> }))
import { AgentReplyActions } from './AgentReplyActions'

const message: AgentMessage = {
  id: 'a1', role: 'assistant', at: 1, provider: 'codex', completion: 'completed',
  completedAt: new Date(2026, 0, 1, 17, 30).getTime(), durationMs: 65_000,
  items: [{ id: 't', type: 'text', text: 'Finished the change' }],
}

const view = (overrides: Partial<AgentMessage> = {}, running = false) => (
  <AgentReplyActions
    chatId="chat"
    chatProvider="codex"
    message={{ ...message, ...overrides }}
    running={running}
    getText={() => 'finished'}
  />
)

beforeEach(() => {
  setReplyTarget.mockReset(); forkChatFrom.mockReset(); forkChatFrom.mockReturnValue(new Promise(() => {}))
  handOffChatFrom.mockReset(); handOffChatFrom.mockReturnValue(new Promise(() => {})); toast.mockReset()
  providers.list = [
    { id: 'codex', name: 'Codex', installed: true, supported: true },
    { id: 'claude', name: 'Claude Code', installed: true, supported: true },
  ]
})
afterEach(cleanup)

it('shows copy, reply, fork, hand off, and the local completion time', () => {
  render(view())
  expect(screen.getByRole('button', { name: 'agent.reply.copy' })).toBeTruthy()
  expect(screen.getByRole('button', { name: 'agent.reply.reply' })).toBeTruthy()
  expect(screen.getByRole('button', { name: 'agent.reply.fork' })).toBeTruthy()
  expect(screen.getByRole('button', { name: 'agent.reply.handOff' })).toBeTruthy()
  expect(screen.getByText('17:30')).toBeTruthy()
})

it('quotes this reply into the composer', () => {
  render(view())
  fireEvent.click(screen.getByRole('button', { name: 'agent.reply.reply' }))
  expect(setReplyTarget).toHaveBeenCalledWith('chat', {
    messageId: 'a1', author: 'assistant', text: 'Finished the change',
  })
})

it('forks a completed reply', () => {
  render(view())
  fireEvent.click(screen.getByRole('button', { name: 'agent.reply.fork' }))
  expect(forkChatFrom).toHaveBeenCalledWith('chat', 'a1')
})

it('hands off to another installed provider', () => {
  render(view())
  fireEvent.click(screen.getByRole('button', { name: 'agent.reply.handOff' }))
  fireEvent.click(screen.getByRole('button', { name: 'Claude Code' }))
  expect(handOffChatFrom).toHaveBeenCalledWith('chat', 'a1', 'claude')
})

it('shows only copy while running and hides branch actions after a failure', () => {
  const running = render(view({ completion: undefined }, true))
  expect(screen.getByRole('button', { name: 'agent.reply.copy' })).toBeTruthy()
  expect(screen.queryByRole('button', { name: 'agent.reply.reply' })).toBeNull()
  expect(screen.queryByRole('button', { name: 'agent.reply.fork' })).toBeNull()
  expect(screen.queryByRole('button', { name: 'agent.reply.handOff' })).toBeNull()
  running.unmount()
  render(view({ completion: 'failed' }))
  expect(screen.getByRole('button', { name: 'agent.reply.copy' })).toBeTruthy()
  expect(screen.getByRole('button', { name: 'agent.reply.reply' })).toBeTruthy()
  expect(screen.queryByRole('button', { name: 'agent.reply.fork' })).toBeNull()
  expect(screen.queryByRole('button', { name: 'agent.reply.handOff' })).toBeNull()
})

it('gives a readable reason when no other provider is available', () => {
  providers.list = [{ id: 'codex', name: 'Codex', installed: true, supported: true }]
  render(view())
  expect((screen.getByRole('button', { name: 'agent.reply.handOffEmpty' }) as HTMLButtonElement).disabled).toBe(true)
})
