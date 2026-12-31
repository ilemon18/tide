// @vitest-environment jsdom
import { act, renderHook, waitFor } from '@testing-library/react'
import { expect, it, vi } from 'vitest'
import { useVoicePreview } from './agentVoiceDraft'
import { defaultVoice } from './agentVoice'
import { useVoiceInput } from './useVoiceInput'

const flushAsync = vi.fn(async () => {})
const api = vi.hoisted(() => ({
  voiceStart: vi.fn(),
  voiceFinish: vi.fn().mockResolvedValue(undefined),
  voiceCancel: vi.fn().mockResolvedValue(undefined),
}))
vi.mock('./ipc', () => ({ api, errorCode: (error: { code?: string }) => error.code ?? 'voice.network', errorText: () => 'network' }))
vi.mock('../i18n', () => ({ t: (key: string) => key }))
vi.mock('../store/ui', () => ({ useUi: { getState: () => ({ confirm: async () => true }) } }))
vi.mock('../store/settings', () => ({
  useSettings: {
    getState: () => ({
      agentVoice: {
        ...defaultVoice,
        showButton: true,
        model: 'gpt-transcribe',
        service: { id: 'test', baseUrl: 'https://example.org/v1' },
      },
      customProviders: [],
      flushAsync,
    }),
  },
}))
let progress: (event: { payload: Record<string, unknown> }) => void
vi.mock('@tauri-apps/api/event', () => ({
  listen: async (_event: string, callback: typeof progress) => {
    progress = callback
    return () => {}
  },
}))

it('keeps setup through focus loss and remount only in its original tab until cancelled', () => {
  const useChatVoice = (tab: string) => useVoiceInput(tab, undefined, tab || 'chat:one')
  const first = renderHook(useChatVoice, { initialProps: 'chat:one' })
  act(() => first.result.current.setup())
  first.rerender('')
  expect(first.result.current.state.phase).toBe('setup')
  first.rerender('chat:two')
  expect(first.result.current.state.phase).toBe('idle')
  first.unmount()

  const restored = renderHook(useChatVoice, { initialProps: 'chat:one' })
  expect(restored.result.current.state.phase).toBe('setup')
  act(() => restored.result.current.cancel())
  expect(restored.result.current.state.phase).toBe('idle')
  restored.unmount()
})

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
  const id = api.voiceStart.mock.calls[0][0]
  expect(api.voiceStart.mock.calls[0][4]).toBe(false)
  act(() => {
    progress({ payload: { id, ms: 100, level: 0.2 } })
    progress({ payload: { id, preview: 'unexpected' } })
  })
  expect(hook.result.current.state.preview).toBeUndefined()
  hook.rerender('chat2')
  expect(api.voiceCancel).toHaveBeenCalledWith(api.voiceStart.mock.calls[0][0])
  await act(async () => resolve('wrong chat'))
  expect(insert).not.toHaveBeenCalled()
  hook.unmount()
})

it.each(['voice.network', 'voice.rateLimit'])('retries %s only on request with the original session', async (code) => {
  api.voiceStart.mockClear().mockRejectedValueOnce({ code }).mockResolvedValueOnce('recovered')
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

it('previews only the current session and inserts only the complete transcript', async () => {
  let resolve!: (value: string) => void
  api.voiceStart.mockClear().mockReturnValueOnce(new Promise<string>((done) => { resolve = done }))
  useVoicePreview.setState({ enabled: true })
  const insert = vi.fn(() => true)
  const hook = renderHook(() => useVoiceInput('chat', insert))
  try {
    act(() => { void hook.result.current.start() })
    await waitFor(() => expect(api.voiceStart).toHaveBeenCalledOnce())
    const id = api.voiceStart.mock.calls[0][0]
    expect(api.voiceStart.mock.calls[0][4]).toBe(true)
    act(() => {
      progress({ payload: { id, ms: 100, level: 0.1 } })
      progress({ payload: { id: 'other', preview: 'wrong' } })
      progress({ payload: { id, preview: 'draft' } })
      progress({ payload: { id, ms: 4200, level: 0.2 } })
    })
    expect(hook.result.current.state.preview).toBe('draft')
    expect(insert).not.toHaveBeenCalled()
    act(() => {
      hook.result.current.finish()
      progress({ payload: { id, preview: 'late' } })
    })
    expect(hook.result.current.state.preview).toBeUndefined()
    await act(async () => resolve('final'))
    expect(insert).toHaveBeenCalledExactlyOnceWith('final', false)
  } finally {
    hook.unmount()
    useVoicePreview.setState({ enabled: false })
  }
})

it('keeps model context and offers no retry of discarded audio on billing failure', async () => {
  api.voiceStart.mockRejectedValueOnce({ code: 'voice.billing' })
  const hook = renderHook(() => useVoiceInput('chat'))
  await act(async () => hook.result.current.start())
  expect(hook.result.current.state).toMatchObject({
    phase: 'failed', model: 'gpt-transcribe', retry: false, recordAgain: false,
  })
  hook.unmount()
})

it('releases retained audio when retry setup fails before IPC', async () => {
  api.voiceStart.mockClear().mockRejectedValueOnce({ code: 'voice.network' })
  api.voiceCancel.mockClear()
  const hook = renderHook(() => useVoiceInput('chat'))
  await act(async () => hook.result.current.start())
  flushAsync.mockRejectedValueOnce({ code: 'io.other' })
  await act(async () => hook.result.current.start(true))
  expect(api.voiceStart).toHaveBeenCalledOnce()
  expect(api.voiceCancel).toHaveBeenCalledWith(api.voiceStart.mock.calls[0][0])
  expect(hook.result.current.state.retry).toBe(false)
  hook.unmount()
})

it.each(['voice.focusLost', 'voice.interrupted'])('offers another recording for %s without permission prompts', async code => {
  api.voiceStart.mockRejectedValueOnce({ code })
  const hook = renderHook(() => useVoiceInput('chat'))
  await act(async () => hook.result.current.start())
  expect(hook.result.current.state).toMatchObject({ device: false, recordAgain: true, retry: false })
  hook.unmount()
})

it('keeps the transcript and updates the reason until insertion succeeds', async () => {
  api.voiceStart.mockResolvedValueOnce('words')
  const insert = vi.fn().mockReturnValueOnce('voice.composing').mockReturnValueOnce('voice.pasteSelection').mockReturnValueOnce(true)
  const hook = renderHook(() => useVoiceInput('chat', insert))
  await act(async () => hook.result.current.start())
  expect(hook.result.current.state).toMatchObject({ text: 'words', error: 'voice.composing' })
  act(() => hook.result.current.manual())
  expect(hook.result.current.state).toMatchObject({ text: 'words', error: 'voice.pasteSelection' })
  act(() => hook.result.current.manual())
  expect(hook.result.current.state.phase).toBe('idle')
  hook.unmount()
})
