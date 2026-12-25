// @vitest-environment jsdom
import React from 'react'
import { cleanup, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { useSettings } from '../store/settings'

const { instances, nextInstance } = vi.hoisted(() => ({
  instances: new Map<string, number>(),
  nextInstance: { value: 0 },
}))

vi.mock('./AgentChat', async () => {
  const { useState } = await import('react')
  return {
    AgentChat: ({ chatId, visible }: { chatId: string; visible: boolean }) => {
      const [instance] = useState(() => {
        const next = ++nextInstance.value
        instances.set(chatId, next)
        return next
      })
      return <div
        data-testid={`chat-${chatId}`}
        data-instance={instance}
        data-visible={String(visible)}
      />
    },
  }
})

import { ChatPaneHost } from './ChatPaneHost'

beforeEach(() => {
  instances.clear()
  nextInstance.value = 0
  useSettings.setState({ agentEnabled: true })
})
afterEach(() => {
  cleanup()
  useSettings.setState({ agentEnabled: true })
})

it('mounts only the active chat and releases it when another tab is active', async () => {
  const openTabIds = ['chat:a', 'chat:b', 'file:src/main.ts']
  const { rerender } = render(
    <ChatPaneHost activeTab={{ id: 'chat:a', kind: 'chat' }} openTabIds={openTabIds} />,
  )
  const chat = await screen.findByTestId('chat-a')
  expect(chat.getAttribute('data-visible')).toBe('true')
  expect(instances.get('a')).toBe(1)
  expect(screen.queryByTestId('chat-b')).toBeNull()

  rerender(<ChatPaneHost activeTab={{ id: 'file:src/main.ts', kind: 'file' }} openTabIds={openTabIds} />)
  expect(screen.queryByTestId('chat-a')).toBeNull()

  rerender(<ChatPaneHost activeTab={{ id: 'chat:a', kind: 'chat' }} openTabIds={openTabIds} />)
  const restored = await screen.findByTestId('chat-a')
  expect(restored).not.toBe(chat)
  expect(instances.get('a')).toBe(2)
})

it('unmounts the previous chat when switching to another chat', async () => {
  const openTabIds = ['chat:a', 'chat:b', 'chat:c']
  const { rerender } = render(
    <ChatPaneHost activeTab={{ id: 'chat:a', kind: 'chat' }} openTabIds={openTabIds} />,
  )
  rerender(<ChatPaneHost activeTab={{ id: 'chat:b', kind: 'chat' }} openTabIds={openTabIds} />)
  await screen.findByTestId('chat-b')
  expect(screen.queryByTestId('chat-a')).toBeNull()

  rerender(<ChatPaneHost activeTab={{ id: 'chat:c', kind: 'chat' }} openTabIds={openTabIds} />)
  await screen.findByTestId('chat-c')
  expect(screen.queryByTestId('chat-b')).toBeNull()
})

it('does not mount chat UI when the agent feature is disabled', async () => {
  useSettings.setState({ agentEnabled: false })
  const { rerender } = render(
    <ChatPaneHost activeTab={{ id: 'chat:a', kind: 'chat' }} openTabIds={['chat:a']} />,
  )
  expect(screen.queryByTestId('chat-a')).toBeNull()

  useSettings.setState({ agentEnabled: true })
  rerender(<ChatPaneHost activeTab={{ id: 'chat:a', kind: 'chat' }} openTabIds={['chat:a']} />)
  expect(await screen.findByTestId('chat-a')).toBeTruthy()
})

it('unmounts chat UI when its tab leaves the pane', async () => {
  const { rerender } = render(
    <ChatPaneHost activeTab={{ id: 'chat:a', kind: 'chat' }} openTabIds={['chat:a', 'chat:b']} />,
  )
  expect(await screen.findByTestId('chat-a')).toBeTruthy()
  rerender(<ChatPaneHost activeTab={{ id: 'chat:a', kind: 'chat' }} openTabIds={['chat:b']} />)
  expect(screen.queryByTestId('chat-a')).toBeNull()
})
