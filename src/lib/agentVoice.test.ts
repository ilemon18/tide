import { expect, it } from 'vitest'
import { defaultVoice, normalizeVoice, voiceBase, voiceProtocol } from './agentVoice'

it('allows only explicit formats for unknown models and never imports credentials', () => {
  const raw = {
    ...defaultVoice,
    model: 'gpt-other',
    service: { ...defaultVoice.service, id: 'local', baseUrl: 'http://127.0.0.1:8080/v1/', key: 'private' },
  }
  const voice = normalizeVoice(raw)
  expect(JSON.stringify(voice)).not.toContain('private')
  expect(voiceBase(voice, [])).toBe('')
  expect(voiceBase({ ...voice, protocol: 'chat' }, [])).toBe('http://127.0.0.1:8080/v1')
  expect(voiceProtocol({ ...voice, model: 'gpt-6.3-astra' })).toBe('responses')
  expect(voiceProtocol({ ...voice, model: 'gpt-transcribe' })).toBe('transcriptions')
  for (const baseUrl of [
    'http://example.com',
    'https://user:pass@example.com',
    'https://example.com/?key=x',
  ]) {
    expect(voiceBase({ ...voice, protocol: 'chat', service: { ...voice.service, baseUrl } }, [])).toBe('')
  }
})

it('rejects a disabled model even when typed directly', () => {
  const provider = {
    id: 'p', name: 'p', cli: 'codex', enabled: true, hasApiKey: false, wireApi: 'responses',
    baseUrl: 'https://example.org', models: [{ id: 'whisper-1', enabled: false }],
  } satisfies import('./customProviders').CustomProvider
  const voice = { ...defaultVoice, providerId: 'p', model: 'whisper-1' }
  expect(voiceBase(voice, [provider])).toBe('')
  expect(voiceBase(voice, [{ ...provider, models: [] }])).toBe(provider.baseUrl)
})
