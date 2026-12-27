import type { CustomProvider } from './customProviders'

export const protocols = ['auto', 'transcriptions', 'responses', 'chat'] as const
export const modes = ['verbatim', 'punctuation', 'polish'] as const
export type VoiceSettings = {
  showButton: boolean
  providerId: string
  service: { id: string; name: string; baseUrl: string; hasApiKey: boolean }
  model: string
  protocol: (typeof protocols)[number]
  language: string
  textMode: (typeof modes)[number]
}

export const defaultVoice: VoiceSettings = {
  showButton: true,
  providerId: '',
  model: '',
  protocol: 'auto',
  language: 'auto',
  textMode: 'punctuation',
  service: { id: '', name: '', baseUrl: '', hasApiKey: false },
}

export function normalizeVoice(value?: Partial<VoiceSettings>): VoiceSettings {
  const clean = (v: unknown, max = 200) => (typeof v === 'string' && v.length <= max ? v.trim() : '')
  const service = value?.service
  return {
    showButton: value?.showButton !== false,
    providerId: clean(value?.providerId, 80),
    model: clean(value?.model),
    protocol: protocols.find((p) => p === value?.protocol) ?? 'auto',
    textMode: modes.find((p) => p === value?.textMode) ?? 'punctuation',
    language: clean(value?.language, 16) || 'auto',
    service: {
      id: clean(service?.id, 80),
      name: clean(service?.name, 60),
      baseUrl: clean(service?.baseUrl, 2048),
      hasApiKey: service?.hasApiKey === true,
    },
  }
}

export function voiceProtocol(v: VoiceSettings) {
  if (v.protocol !== 'auto') return v.protocol
  if (v.model === 'gpt-6.3-astra') return 'responses'
  if (['gpt-transcribe', 'whisper-1', 'gpt-4o-transcribe', 'gpt-4o-mini-transcribe'].includes(v.model))
    return 'transcriptions'
}

export function voiceBase(v: VoiceSettings, providers: CustomProvider[]) {
  const source = v.providerId ? providers.find((p) => p.enabled && p.id === v.providerId) : v.service
  if (!source?.id || !v.model || !voiceProtocol(v) || !/^[a-z-]{1,16}$/i.test(v.language)) return ''
  const base = source.baseUrl.trim().replace(/\/+$/, '')
  try {
    const u = new URL(base)
    if (u.username || u.password || u.search || u.hash) return ''
    if (
      u.protocol === 'https:' ||
      (u.protocol === 'http:' && ['localhost', '127.0.0.1', '[::1]'].includes(u.hostname))
    )
      return base
  } catch {
    return ''
  }
  return ''
}
