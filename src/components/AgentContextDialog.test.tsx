// @vitest-environment jsdom
import React from 'react'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import type { AgentDraft } from '../lib/agentCommand'
import AgentContextDialog from './AgentContextDialog'

const { state, onClose } = vi.hoisted(() => ({
  state: {
    chats: { a: { sessionId: null, compactSummary: 'Earlier summary', carryContext: 'From another chat', messages: [] } },
    chatDrafts: {} as Record<string, AgentDraft>,
    queues: { other: [{ text: 'Private queue', mentions: [] }] },
    removeDraftContext: vi.fn(),
  },
  onClose: vi.fn(),
}))
vi.mock('../store/agent', () => ({
  useAgent: Object.assign((select: (value: typeof state) => unknown) => select(state), { getState: () => state }),
}))
vi.mock('../store/settings', () => ({
  useSettings: (select: (value: unknown) => unknown) => select({ agentCustomPrompt: 'Workspace preference' }),
}))
vi.mock('../i18n', () => ({ useT: () => (key: string) => key }))
vi.mock('./Icon', () => ({ Icon: () => null }))
vi.mock('./AgentAttachmentsPreview', () => ({ AgentAttachmentsPreview: () => <div>image loaded</div> }))

beforeEach(() => {
  vi.clearAllMocks()
  state.removeDraftContext.mockReturnValue(true)
  state.chatDrafts = {
    a: { text: 'Analyze', mentions: [], attachments: ['a', 'b'].map(id => ({
      id, kind: 'terminal-selection', startupRel: '', sourceRoot: '/repo', label: 'Shell', text: '中', capturedAt: 1,
    })) },
    b: { text: 'Private draft', mentions: [] },
  }
})
afterEach(cleanup)

it('previews duplicate removal in UTF-8 bytes and leaves the draft untouched until confirmation', () => {
  render(<AgentContextDialog chatId="a" onClose={onClose} />)
  const meter = () => screen.getByRole('meter', { name: /agent.context.attachments/ }).getAttribute('aria-valuetext')
  expect(meter()).toMatch(/^6 B /)
  fireEvent.click(screen.getByText('agent.context.selectDuplicates'))
  expect(meter()).toMatch(/^3 B /)
  expect(state.removeDraftContext).not.toHaveBeenCalled()
  expect(state.chatDrafts.a.attachments).toHaveLength(2)
  fireEvent.click(screen.getByText('agent.context.removeSelected'))
  expect(state.removeDraftContext).toHaveBeenCalledWith('a', state.chatDrafts.a, new Set(['attachment:b']))
  expect(onClose).toHaveBeenCalledOnce()
})

it('invalidates selections after a draft change and never edits on cancel', () => {
  const view = <AgentContextDialog chatId="a" onClose={onClose} />
  const { rerender } = render(view)
  fireEvent.click(screen.getAllByRole('checkbox')[0])
  expect(screen.queryByText('agent.context.selectDuplicates')).toBeNull()
  state.chatDrafts.a = { ...state.chatDrafts.a, text: 'Newer' }
  rerender(<AgentContextDialog chatId="a" onClose={onClose} />)
  expect(screen.getByRole('alert').textContent).toContain('agent.context.changed')
  expect((screen.getByText('agent.context.removeSelected') as HTMLButtonElement).disabled).toBe(true)
  fireEvent.click(screen.getAllByRole('checkbox')[1])
  fireEvent.click(screen.getByText('common.cancel'))
  expect(onClose).toHaveBeenCalledOnce()
  expect(state.removeDraftContext).not.toHaveBeenCalled()
})

it('shows read-only sources on demand and opens image data only on explicit preview', () => {
  state.chatDrafts.a.attachments = [{ kind: 'file', id: 'p', sourceRoot: '/repo', capturedAt: 1,
    path: '/repo/image.png', text: '', label: 'image.png' }]
  render(<AgentContextDialog chatId="a" onClose={onClose} />)
  expect(screen.queryByText(/Private draft|Private queue/)).toBeNull()
  for (const [key, value] of [
    ['agent.context.historySummary', 'Earlier summary'], ['agent.context.carry', 'From another chat'],
    ['settings.agent.customPrompt', 'Workspace preference'],
  ]) {
    fireEvent.click(screen.getByRole('button', { name: new RegExp(key) }))
    expect(screen.getByText(value)).toBeTruthy()
  }
  expect(screen.getAllByRole('checkbox')).toHaveLength(1)
  fireEvent.click(screen.getByRole('button', { name: /image.png/ }))
  expect(screen.getByText('/repo/image.png')).toBeTruthy()
  expect(screen.queryByText('image loaded')).toBeNull()
  fireEvent.click(screen.getByText('agent.context.previewImage'))
  expect(screen.getByText('image loaded')).toBeTruthy()
})
