import { useId } from 'react'
import { setVoiceDraft, useVoiceDrafts, useVoicePreview } from '../lib/agentVoiceDraft'
import { useT } from '../i18n'
import { useSettings } from '../store/settings'
import {
  defaultVoice,
  disabledVoiceModel,
  modes,
  normalizeVoice,
  protocols,
  voiceBase,
  voiceProtocol,
  type VoiceSettings,
} from '../lib/agentVoice'
import { api, errorText } from '../lib/ipc'
import { useVoiceInput } from '../lib/useVoiceInput'
import { Button } from './Button'
import { AgentVoiceInput } from './AgentVoiceInput'
import { settingsInput, Toggle } from './SettingsControls'

export function AgentVoiceSettings({
  tabId = 'settings',
  providerId,
  onRecord,
  onCancel,
}: {
  tabId?: string
  providerId?: string
  onRecord?: () => void
  onCancel?: () => void
}) {
  const t = useT()
  const saved = useSettings((s) => s.agentVoice) ?? defaultVoice
  const providers = useSettings((s) => s.customProviders ?? []).filter((p) => p.enabled && p.baseUrl)
  const draft = useVoiceDrafts((drafts) => drafts.get(tabId))
  const { edit, key = '', error, busy } = draft ?? {}
  const preview = useVoicePreview((s) => s.enabled)
  const test = useVoiceInput('settings')
  const list = useId()
  const preferred = providers.find((p) => p.id === providerId) ?? providers[0]
  const initial =
    saved.model || saved.service.id || saved.providerId
      ? saved
      : {
          ...saved,
          providerId: preferred?.id ?? '',
          model:
            preferred?.models.find((m) => m.enabled !== false && voiceProtocol({ ...saved, model: m.id }))
              ?.id ?? 'gpt-transcribe',
        }
  const v = edit ?? initial
  const provider = providers.find((p) => p.id === v.providerId)
  const change = (patch: Partial<VoiceSettings>, apiKey = key) => {
    setVoiceDraft(tabId, { edit: { ...v, ...patch }, key: apiKey })
  }
  async function save(record: boolean, clear = false) {
    const custom = !v.providerId
    const next = normalizeVoice({
      ...v,
      showButton: saved.showButton,
      service: custom
        ? {
            ...v.service,
            id: v.service.id || crypto.randomUUID(),
            hasApiKey: !clear && (!!key.trim() || v.service.hasApiKey),
          }
        : v.service,
    })
    const base = voiceBase(next, providers)
    if (!base) {
      setVoiceDraft(tabId, { ...draft, error: disabledVoiceModel(next, providers) ? t('voice.disabledModel') : t('error.voice.config') })
      return
    }
    const pending = { edit: v, key, busy: true }
    setVoiceDraft(tabId, pending)
    try {
      const store = useSettings.getState()
      const previous = store.agentVoice
      store.patch({ agentVoice: next })
      try {
        // Rust checks the persisted target before touching the keychain.
        await store.flushAsync()
        if (custom && (key.trim() || clear)) await api.voiceKey(next, base, clear ? '' : key.trim())
      } catch (error) {
        // A newer local or synchronized edit owns its own save.
        if (useSettings.getState().agentVoice === next) {
          store.patch({ agentVoice: previous })
          await store.flushAsync()
        }
        throw error
      }
      if (useVoiceDrafts.getState().get(tabId) !== pending) return
      setVoiceDraft(tabId, clear && onRecord ? {} : undefined)
      if (record) {
        if (onRecord) onRecord()
        else void test.start()
      }
    } catch (e) {
      if (useVoiceDrafts.getState().get(tabId) === pending)
        setVoiceDraft(tabId, { edit: v, key, error: errorText(e) })
    }
  }
  if (test.state.phase !== 'idle')
    return (
      <div className="p-3">
        <AgentVoiceInput voice={test} test />
      </div>
    )
  return (
    <fieldset disabled={busy} className="min-w-0 p-3 text-xs">
      {onRecord && <div className="mb-2 font-medium text-fg">{t('voice.configure')}</div>}
      <div className={onRecord ? 'grid max-h-[min(36vh,18rem)] gap-3 overflow-y-auto p-0.5' : 'grid gap-3'}>
        <div className="grid min-w-0 gap-2 [grid-template-columns:repeat(auto-fit,minmax(min(100%,10rem),1fr))]">
          <label>
            {t('voice.provider')}
            <select
              className={settingsInput}
              value={v.providerId}
              onChange={(e) => {
                change({ providerId: e.target.value }, '')
              }}
            >
              {v.providerId && !provider && (
                <option disabled value={v.providerId}>
                  {t('error.voice.config')}
                </option>
              )}
              {providers.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name || p.id}
                </option>
              ))}
              <option value="">{t('voice.custom')}</option>
            </select>
          </label>
          <label>
            {t('settings.agent.custom.modelId')}
            <input
              className={settingsInput}
              list={list}
              value={v.model}
              onChange={(e) => change({ model: e.target.value })}
            />
            <datalist id={list}>
              {Array.from(
                new Set([
                  'gpt-transcribe',
                  'gpt-6.3-astra',
                  ...(provider?.models.filter((m) => m.enabled !== false).map((m) => m.id) ?? []),
                ]),
              ).map((m) => (
                <option key={m} value={m} />
              ))}
            </datalist>
          </label>
        </div>
        <div className="flex items-center justify-between gap-2">
          {t('voice.preview')}
          <Toggle
            ariaLabel={t('voice.preview')}
            value={preview}
            onChange={(enabled) => useVoicePreview.setState({ enabled })}
          />
        </div>
        <details key={v.providerId} open={!onRecord || !voiceBase(saved, providers) || (!v.providerId && !v.service.baseUrl)}>
          <summary className="cursor-pointer text-muted hover:text-fg">{t('voice.options')}</summary>
          <div className="mt-2 grid min-w-0 gap-2">
            {!v.providerId && (
              <>
                <label>
                  {t('settings.agent.custom.name')}
                  <input
                    className={settingsInput}
                    maxLength={60}
                    value={v.service.name}
                    onChange={(e) => change({ service: { ...v.service, name: e.target.value } })}
                  />
                </label>
                <label>
                  {t('settings.agent.custom.baseUrl')}
                  <input
                    className={settingsInput}
                    placeholder="https://api.openai.com/v1"
                    value={v.service.baseUrl}
                    onChange={(e) => {
                      change({ service: { ...v.service, baseUrl: e.target.value, hasApiKey: false } }, '')
                    }}
                  />
                </label>
                <label>
                  {t('settings.agent.custom.apiKey')}
                  <input
                    className={settingsInput}
                    type="password"
                    autoComplete="off"
                    maxLength={4096}
                    placeholder={v.service.hasApiKey ? t('settings.agent.custom.keyStored') : ''}
                    value={key}
                    onChange={(e) => change({}, e.target.value)}
                  />
                </label>
                {v.service.hasApiKey && (
                  <button onClick={() => void save(false, true)}>{t('settings.agent.custom.keyClear')}</button>
                )}
              </>
            )}
            <label>
              {t('settings.agent.custom.wireApi')}
              <select
                className={settingsInput}
                value={v.protocol}
                onChange={(e) => change({ protocol: e.target.value as VoiceSettings['protocol'] })}
              >
                {protocols.map((p) => (
                  <option key={p} value={p}>
                    {p === 'auto'
                      ? t('voice.auto')
                      : p === 'transcriptions'
                        ? 'Audio Transcriptions'
                        : p === 'chat'
                          ? 'Chat Completions'
                          : 'Responses'}
                  </option>
                ))}
              </select>
            </label>
            <label>
              {t('voice.language')}
              <input
                className={settingsInput}
                list={list + '-lang'}
                value={v.language}
                onChange={(e) => change({ language: e.target.value })}
              />
              <datalist id={list + '-lang'}>
                {['auto', 'zh', 'en', 'ja', 'ko'].map((l) => (
                  <option key={l} value={l} />
                ))}
              </datalist>
            </label>
            {voiceProtocol(v) !== 'transcriptions' && (
              <label>
                {t('voice.mode')}
                <select
                  className={settingsInput}
                  value={v.textMode}
                  onChange={(e) => change({ textMode: e.target.value as VoiceSettings['textMode'] })}
                >
                  {modes.map((m) => (
                    <option key={m} value={m}>
                      {t(`voice.${m}`)}
                    </option>
                  ))}
                </select>
              </label>
            )}
          </div>
        </details>
      </div>
      {error && (
        <span role="status" className="block break-words text-danger">
          {error}
        </span>
      )}
      <div className="mt-3 flex flex-wrap justify-end gap-1">
        {onCancel && <Button size="sm" variant="quiet" className="mr-auto" onClick={onCancel}>{t('common.cancel')}</Button>}
        <Button size="sm" variant="outline" onClick={() => void save(false)}>{t('common.save')}</Button>
        <Button size="sm" variant="primary" onClick={() => void save(true)}>
          {onRecord ? t('voice.saveRecord') : t('voice.test')}
        </Button>
      </div>
    </fieldset>
  )
}
