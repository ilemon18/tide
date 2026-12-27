import { useId, useState } from 'react'
import { useT } from '../i18n'
import { useSettings } from '../store/settings'
import {
  defaultVoice,
  modes,
  normalizeVoice,
  protocols,
  voiceBase,
  voiceProtocol,
  type VoiceSettings,
} from '../lib/agentVoice'
import { api, errorText } from '../lib/ipc'
import { useVoiceInput } from '../lib/useVoiceInput'
import { AgentVoiceInput } from './AgentVoiceInput'
import { settingsInput, Toggle } from './SettingsControls'

export function AgentVoiceSettings({
  providerId,
  onRecord,
  onCancel,
}: {
  providerId?: string
  onRecord?: () => void
  onCancel?: () => void
}) {
  const t = useT()
  const saved = useSettings((s) => s.agentVoice) ?? defaultVoice
  const providers = useSettings((s) => s.customProviders ?? []).filter((p) => p.enabled && p.baseUrl)
  const [edit, setEdit] = useState<VoiceSettings>()
  const [key, setKey] = useState('')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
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
  const change = (patch: Partial<VoiceSettings>) => {
    setEdit({ ...v, ...patch })
    setError('')
  }
  async function save(record: boolean, clear = false) {
    const custom = !v.providerId
    const next = normalizeVoice({
      ...v,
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
      setError(t('error.voice.config'))
      return
    }
    setBusy(true)
    try {
      const store = useSettings.getState()
      store.patch({ agentVoice: next })
      await store.flushAsync()
      if (custom && (key.trim() || clear)) await api.voiceKey(next, base, clear ? '' : key.trim())
      setKey('')
      setError('')
      setEdit(undefined)
      if (record) {
        if (onRecord) onRecord()
        else void test.start()
      }
    } catch (e) {
      setError(errorText(e))
    } finally {
      setBusy(false)
    }
  }
  if (test.state.phase !== 'idle')
    return (
      <div className="p-3">
        <AgentVoiceInput voice={test} test />
      </div>
    )
  return (
    <fieldset disabled={busy} className="grid min-w-0 gap-2 p-3 text-xs">
      {!onRecord && (
        <div className="flex items-center justify-between">
          {t('voice.show')}
          <Toggle
            ariaLabel={t('voice.show')}
            value={v.showButton}
            onChange={(showButton) => {
              useSettings.getState().patch({ agentVoice: { ...saved, showButton } })
              if (edit) change({ showButton })
            }}
          />
        </div>
      )}
      <label>
        {t('voice.provider')}
        <select
          className={settingsInput}
          value={v.providerId}
          onChange={(e) => {
            setKey('')
            change({ providerId: e.target.value })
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
                setKey('')
                change({ service: { ...v.service, baseUrl: e.target.value, hasApiKey: false } })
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
              onChange={(e) => setKey(e.target.value)}
            />
          </label>
          {v.service.hasApiKey && (
            <button onClick={() => void save(false, true)}>{t('settings.agent.custom.keyClear')}</button>
          )}
        </>
      )}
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
      {error && (
        <span role="alert" className="text-danger">
          {error}
        </span>
      )}
      <div className="flex justify-end gap-3">
        {onCancel && <button onClick={onCancel}>{t('common.cancel')}</button>}
        {!onRecord && <button onClick={() => void save(false)}>{t('common.save')}</button>}
        <button className="rounded bg-accent px-3 py-1 text-accent-fg" onClick={() => void save(true)}>
          {onRecord ? t('voice.saveRecord') : t('voice.test')}
        </button>
      </div>
    </fieldset>
  )
}
