// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { defaultVoice, type VoiceSettings } from '../lib/agentVoice'
import { setVoiceDraft } from '../lib/agentVoiceDraft'
import { AgentVoiceSettings } from './AgentVoiceSettings'

const store = {
  agentVoice: defaultVoice,
  customProviders: [],
  patch: ({ agentVoice }: { agentVoice: VoiceSettings }) => { store.agentVoice = agentVoice },
  flushAsync: vi.fn(async () => {}),
}
const voiceKey = vi.fn()
vi.mock('../store/settings', () => ({
  useSettings: Object.assign((select: (state: typeof store) => unknown) => select(store), { getState: () => store }),
}))
vi.mock('../lib/ipc', () => ({ api: { voiceKey: () => voiceKey() }, errorText: () => 'save failed' }))
vi.mock('../lib/useVoiceInput', () => ({ useVoiceInput: () => ({ state: { phase: 'idle' } }) }))
vi.mock('../i18n', () => ({ useT: () => (key: string) => key }))
vi.mock('./AgentVoiceInput', () => ({ AgentVoiceInput: () => null }))
vi.mock('./Icon', () => ({ Icon: () => null }))

afterEach(() => {
  cleanup()
  setVoiceDraft('settings')
  vi.clearAllMocks()
})

it.each(['write', 'clear', 'superseded'])('handles a failed voice key operation (%s)', async action => {
  const previous = {
    ...defaultVoice, showButton: true, model: 'whisper-1',
    service: { id: 'local', name: '', baseUrl: 'https://example.org', hasApiKey: action === 'clear' },
  }
  const newer = { ...previous, model: 'gpt-transcribe' }
  store.agentVoice = previous
  voiceKey.mockImplementationOnce(async () => {
    if (action === 'superseded') store.agentVoice = newer
    throw new Error('keychain')
  })
  render(<AgentVoiceSettings />)
  if (action === 'clear') fireEvent.click(screen.getByText('settings.agent.custom.keyClear'))
  else {
    fireEvent.change(screen.getByLabelText('settings.agent.custom.apiKey'), { target: { value: 'test' } })
    fireEvent.click(screen.getByText('common.save'))
  }
  await screen.findByText('save failed')
  expect(voiceKey).toHaveBeenCalledOnce()
  expect(store.agentVoice).toBe(action === 'superseded' ? newer : previous)
  expect(store.flushAsync).toHaveBeenCalledTimes(action === 'superseded' ? 1 : 2)
})
