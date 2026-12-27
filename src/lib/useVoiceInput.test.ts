// @vitest-environment jsdom
import { act, renderHook, waitFor } from '@testing-library/react'
import { expect, it, vi } from 'vitest'
import { defaultVoice } from './agentVoice'
import { useVoiceInput } from './useVoiceInput'

const api = vi.hoisted(() => ({
  voiceStart: vi.fn(),
  voiceFinish: vi.fn().mockResolvedValue(undefined),
  voiceCancel: vi.fn().mockResolvedValue(undefined),
}))
vi.mock('./ipc', () => ({ api, errorCode: () => 'voice.network', errorText: () => 'network' }))
vi.mock('../i18n', () => ({ t: (key: string) => key }))
vi.mock('../store/ui', () => ({ useUi: { getState: () => ({ confirm: async () => true }) } }))
vi.mock('../store/settings', () => ({
  useSettings: {
    getState: () => ({
      agentVoice: {
        ...defaultVoice,
        model: 'gpt-transcribe',
        service: { id: 'test', baseUrl: 'https://example.org/v1' },
      },
      customProviders: [],
      flushAsync: async () => {},
    }),
  },
}))
vi.mock('@tauri-apps/api/event', () => ({ listen: async () => () => {} }))

it('cancels the owning session on a chat switch and ignores a late transcript', async () => {
  let resolve!: (value: string) => void
  api.voiceStart.mockReturnValueOnce(
    new Promise<string>((done) => {
      resolve = done
    }),
  )
  const insert = vi.fn(() => true)
  const hook = renderHook((owner) => useVoiceInput(owner, insert), { initialProps: 'chat1' })
  act(() => {
    void hook.result.current.start()
  })
  await waitFor(() => expect(api.voiceStart).toHaveBeenCalledOnce())
  hook.rerender('chat2')
  expect(api.voiceCancel).toHaveBeenCalledWith(api.voiceStart.mock.calls[0][0])
  await act(async () => resolve('wrong chat'))
  expect(insert).not.toHaveBeenCalled()
  hook.unmount()
})

it('retries only on request and keeps the original session for the retry', async () => {
  api.voiceStart.mockClear().mockRejectedValueOnce(new Error()).mockResolvedValueOnce('recovered')
  const insert = vi.fn(() => true)
  const hook = renderHook(() => useVoiceInput('chat', insert))
  await act(async () => hook.result.current.start())
  expect(hook.result.current.state.retry).toBe(true)
  expect(api.voiceStart).toHaveBeenCalledOnce()
  await act(async () => hook.result.current.start(true))
  expect(api.voiceStart.mock.calls[1][0]).toBe(api.voiceStart.mock.calls[0][0])
  expect(insert).toHaveBeenCalledWith('recovered', false)
  hook.unmount()
})
