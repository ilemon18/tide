import { useState } from 'react'
import { useSettings } from '../store/settings'
import { useUi } from '../store/ui'
import { useAgent } from '../store/agent'
import { api, errorText } from '../lib/ipc'
import { Icon } from './Icon'
import { Card, Row, Toggle } from './SettingsControls'
import { AgentModelDialog } from './AgentModelDialog'
import { useT, type MessageKey } from '../i18n'
import {
  CUSTOM_PROVIDER_CLIS,
  PROVIDER_LIMITS,
  isValidBaseUrl,
  enabledCustomModels,
  normalizeCustomProviders,
  type CustomModel,
  type CustomProvider,
  type CustomProviderCli,
  type CustomProviderWireApi,
} from '../lib/customProviders'

const CLI_LABELS: Record<CustomProviderCli, MessageKey> = {
  claude: 'settings.agent.custom.claude',
  codex: 'settings.agent.custom.codex',
}

const WIRE_LABELS: Record<CustomProviderWireApi, MessageKey> = {
  responses: 'settings.agent.custom.wireResponses',
  chat: 'settings.agent.custom.wireChat',
  messages: 'settings.agent.custom.wireMessages',
}

function newProviderId(): string {
  return `cp-${Math.random().toString(36).slice(2, 10)}`
}

/**
 * Saved endpoints and their models. Keys go to the OS keychain, so the form shows only whether one
 * is stored and offers replace/clear — never the value itself.
 */
export function AgentProvidersSettings() {
  const t = useT()
  const providers = useSettings((s) => s.customProviders) ?? []
  const patch = useSettings((s) => s.patch)
  const [selected, setSelected] = useState<string | null>(null)
  // The key input is write-only: it is empty on load and cleared after a save.
  const [keyDraft, setKeyDraft] = useState('')
  // Hidden by default: a pasted key is visible only while the user asks for it.
  const [keyVisible, setKeyVisible] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [testing, setTesting] = useState(false)
  const [testResult, setTestResult] = useState<{ ok: boolean; detail: string } | null>(null)
  // Per-model results, keyed by `${providerId}:${modelId}`
  const [modelResults, setModelResults] = useState<Record<string, { ok: boolean; detail: string }>>({})
  const [testingModel, setTestingModel] = useState<string | null>(null)
  /**
   * Models being edited. A freshly added row has no id yet, and settings normalization drops
   * empty ids, so the row has to live here until the user types something into it.
   */
  const [modelDrafts, setModelDrafts] = useState<Record<string, CustomModel[]>>({})
  /** Model row open in the limits dialog; -1 or null when closed. */
  const [editingModel, setEditingModel] = useState<number | null>(null)

  const current = providers.find((provider) => provider.id === selected) ?? providers[0]
  // Keep the draft in sync when switching providers or when settings change elsewhere.
  const currentId = current?.id
  const storedModels = current?.models ?? []
  const draftModels = (currentId && modelDrafts[currentId]) || storedModels

  const save = (next: CustomProvider[]) => patch({ customProviders: normalizeCustomProviders(next) })

  const update = (id: string, change: Partial<CustomProvider>) => {
    save(providers.map((provider) => (provider.id === id ? { ...provider, ...change } : provider)))
  }

  /** Commit only rows that can be persisted; a blank row stays in the draft. */
  const commitModels = (id: string, models: CustomModel[]) => {
    setModelDrafts((drafts) => ({ ...drafts, [id]: models }))
    update(id, { models: models.filter((model) => model.id.trim()) })
  }

  const add = () => {
    if (providers.length >= PROVIDER_LIMITS.providers) return
    const provider: CustomProvider = {
      id: newProviderId(),
      name: t('settings.agent.custom.newName'),
      cli: 'claude',
      enabled: true,
      baseUrl: '',
      hasApiKey: false,
      wireApi: 'responses',
      models: [],
    }
    save([...providers, provider])
    setSelected(provider.id)
    setKeyDraft('')
    setKeyVisible(false)
    setError('')
  }

  const remove = async (id: string) => {
    save(providers.filter((provider) => provider.id !== id))
    setSelected(null)
    // Drop the secret with the provider; otherwise an orphan key would outlive its entry.
    await api.agentSecretDelete(id).catch(() => {})
  }

  const commitKey = async (provider: CustomProvider) => {
    const key = keyDraft.trim()
    if (!key) return
    setBusy(true)
    setError('')
    try {
      await api.agentSecretSet(provider.id, key)
      update(provider.id, { hasApiKey: true })
      setKeyDraft('')
    } catch (e) {
      setError(errorText(e))
    } finally {
      setBusy(false)
    }
  }

  const clearKey = async (provider: CustomProvider) => {
    setBusy(true)
    setError('')
    try {
      await api.agentSecretDelete(provider.id)
      update(provider.id, { hasApiKey: false })
    } catch (e) {
      setError(errorText(e))
    } finally {
      setBusy(false)
    }
  }

  const runTest = async (provider: CustomProvider) => {
    setTesting(true)
    setTestResult(null)
    try {
      const result = await api.agentProviderTest(provider.id)
      setTestResult({
        ok: result.ok,
        detail: result.ok
          ? t('settings.agent.custom.testOk', { status: String(result.status ?? '') })
          : result.status
            ? `${result.status} ${result.detail}`
            : result.detail,
      })
    } catch (e) {
      setTestResult({ ok: false, detail: errorText(e) })
    } finally {
      setTesting(false)
    }
  }

  const testModel = async (provider: CustomProvider, model: CustomModel) => {
    const key = `${provider.id}:${model.id}`
    setTestingModel(key)
    try {
      const result = await api.agentProviderTest(provider.id, model.id)
      setModelResults((current) => ({
        ...current,
        [key]: {
          ok: result.ok,
          detail: result.ok
            ? t('settings.agent.custom.testOk', { status: String(result.status ?? '') })
            : result.status
              ? `${result.status} ${result.detail}`
              : result.detail,
        },
      }))
    } catch (e) {
      setModelResults((current) => ({ ...current, [key]: { ok: false, detail: errorText(e) } }))
    } finally {
      setTestingModel(null)
    }
  }

  const editEfforts = async (provider: CustomProvider, index: number, model: CustomModel) => {
    const next = await useUi.getState().askText({
      title: t('settings.agent.custom.editEfforts'),
      message: t('settings.agent.custom.effortsHint'),
      value: (model.efforts ?? []).join(', '),
      confirmText: t('common.continue'),
    })
    if (next === null) return
    const efforts = next
      .split(',')
      .map((level) => level.trim())
      .filter(Boolean)
    commitModels(
      provider.id,
      draftModels.map((item, at) => (at === index ? { ...item, efforts } : item)),
    )
  }

  const addModel = (provider: CustomProvider) => {
    if (draftModels.length >= PROVIDER_LIMITS.models) return
    // Open the dialog on the new row: that is where an id, a window and a ceiling all live now.
    setEditingModel(draftModels.length)
    commitModels(provider.id, [...draftModels, { id: '' }])
  }

  const setModel = (provider: CustomProvider, index: number, change: Partial<CustomModel>) => {
    commitModels(
      provider.id,
      draftModels.map((model, at) => (at === index ? { ...model, ...change } : model)),
    )
  }

  const removeModel = (provider: CustomProvider, index: number) => {
    commitModels(provider.id, draftModels.filter((_, at) => at !== index))
  }

  const urlInvalid = current ? !isValidBaseUrl(current.baseUrl) : false

  return (
    <>
      <Card title={t('settings.agent.custom.card')}>
        <div className="flex items-center justify-between gap-2 border-b border-line/60 px-4 py-2">
          <span className="min-w-0 text-2xs text-muted">{t('settings.agent.custom.hint')}</span>
          <button
            type="button"
            onClick={add}
            disabled={providers.length >= PROVIDER_LIMITS.providers}
            className="flex shrink-0 items-center gap-1 rounded-[var(--r-control)] border border-line-soft px-2 py-0.5 text-2xs text-fg/80 transition-colors duration-fast hover:bg-hover disabled:cursor-not-allowed disabled:opacity-70 disabled:hover:bg-transparent"
          >
            <Icon name="plus" size={11} />
            {t('settings.agent.custom.add')}
          </button>
        </div>

        {providers.length === 0 ? (
          <div className="px-4 py-3 text-2xs text-muted">{t('settings.agent.custom.empty')}</div>
        ) : (
          <div className="flex flex-wrap gap-1 border-b border-line/60 px-4 py-2">
            {providers.map((provider) => {
              const active = provider.id === current?.id
              return (
                <button
                  key={provider.id}
                  type="button"
                  onClick={() => {
                    setSelected(provider.id)
                    setKeyDraft('')
                    setKeyVisible(false)
                    setError('')
                    setTestResult(null)
                  }}
                  aria-pressed={active}
                  className={`flex items-center gap-1.5 rounded-[var(--r-control)] border px-2 py-1 text-xs ${
                    active
                      ? 'border-accent bg-accent/12 text-accent'
                      : 'border-line text-muted hover:bg-hover hover:text-fg'
                  }`}
                >
                  <span
                    className={`h-1.5 w-1.5 shrink-0 rounded-full ${
                      provider.enabled ? 'bg-success' : 'bg-muted/50'
                    }`}
                  />
                  <span className="max-w-[140px] truncate">{provider.name || provider.id}</span>
                </button>
              )
            })}
          </div>
        )}

        {current ? (
          <>
            <Row label={t('settings.agent.custom.name')}>
              <input
                value={current.name}
                maxLength={PROVIDER_LIMITS.nameChars}
                placeholder={current.id}
                onChange={(e) => update(current.id, { name: e.target.value })}
                className="w-[220px] rounded-[var(--r-control)] border border-line bg-bg px-2 py-1 text-xs text-fg outline-none focus:border-accent"
              />
            </Row>
            <Row label={t('settings.agent.custom.cli')} hint={t('settings.agent.custom.cliHint')}>
              <Picker onClick={(cli) => update(current.id, { cli })} value={current.cli} />
            </Row>
            {current.cli === 'codex' ? (
              // A one-option picker is furniture. Codex 0.172 rejects `chat` at startup and never
              // spoke `messages`, so state the fact instead of offering a choice that cannot work.
              <Row label={t('settings.agent.custom.wireApi')} hint={t('settings.agent.custom.wireApiFixed')}>
                <span className="text-2xs text-muted">{t(WIRE_LABELS.responses)}</span>
              </Row>
            ) : null}
            <Row label={t('settings.agent.custom.baseUrl')} hint={urlInvalid ? t('settings.agent.custom.baseUrlInvalid') : undefined}>
              <input
                value={current.baseUrl}
                maxLength={PROVIDER_LIMITS.urlChars}
                placeholder="https://api.example.com/v1"
                onChange={(e) => update(current.id, { baseUrl: e.target.value })}
                className={`w-[260px] rounded-[var(--r-control)] border bg-bg px-2 py-1 text-xs text-fg outline-none focus:border-accent ${
                  urlInvalid ? 'border-danger' : 'border-line'
                }`}
              />
            </Row>
            <Row label={t('settings.agent.custom.apiKey')} hint={t('settings.agent.custom.apiKeyHint')}>
              <div className="flex items-center gap-1">
                {current.hasApiKey ? (
                  <>
                    <span className="flex items-center gap-1 text-2xs text-success">
                      <Icon name="check" size={11} />
                      {t('settings.agent.custom.keyStored')}
                    </span>
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => void clearKey(current)}
                      className="rounded-[var(--r-control)] px-1.5 py-0.5 text-2xs text-muted hover:bg-hover hover:text-danger disabled:opacity-50"
                    >
                      {t('settings.agent.custom.keyClear')}
                    </button>
                  </>
                ) : (
                  <>
                    <input
                      type={keyVisible ? 'text' : 'password'}
                      value={keyDraft}
                      maxLength={PROVIDER_LIMITS.keyChars}
                      placeholder={t('settings.agent.custom.apiKeyPlaceholder')}
                      onChange={(e) => setKeyDraft(e.target.value)}
                      className="w-[200px] rounded-[var(--r-control)] border border-line bg-bg px-2 py-1 text-xs text-fg outline-none focus:border-accent"
                    />
                    <button
                      type="button"
                      aria-label={t(keyVisible ? 'settings.agent.custom.keyHide' : 'settings.agent.custom.keyShow')}
                      data-tip={t(keyVisible ? 'settings.agent.custom.keyHide' : 'settings.agent.custom.keyShow')}
                      onClick={() => setKeyVisible((visible) => !visible)}
                      className="flex h-6 w-6 items-center justify-center rounded-[var(--r-control)] text-muted hover:bg-hover hover:text-fg"
                    >
                      <Icon name="eye" size={13} />
                    </button>
                    <button
                      type="button"
                      disabled={busy || !keyDraft.trim()}
                      onClick={() => void commitKey(current)}
                      className="rounded-[var(--r-control)] px-1.5 py-0.5 text-2xs text-accent hover:bg-accent/10 disabled:cursor-not-allowed disabled:opacity-50"
                    >
                      {t('settings.agent.custom.keySave')}
                    </button>
                  </>
                )}
              </div>
            </Row>
            <Row label={t('settings.agent.custom.enabled')}>
              <Toggle
                ariaLabel={t('settings.agent.custom.enabled')}
                value={current.enabled}
                onChange={(value) => update(current.id, { enabled: value })}
              />
            </Row>
            <div className="border-b border-line/60 px-4 py-2">
              <div className="flex items-center justify-between gap-2">
                <span className="text-sm text-fg">{t('settings.agent.custom.models')}</span>
                <button
                  type="button"
                  onClick={() => addModel(current)}
                  disabled={draftModels.length >= PROVIDER_LIMITS.models}
                  className="flex shrink-0 items-center gap-1 rounded-[var(--r-control)] border border-line-soft px-2 py-0.5 text-2xs text-fg/80 transition-colors duration-fast hover:bg-hover disabled:cursor-not-allowed disabled:opacity-70 disabled:hover:bg-transparent"
                >
                  <Icon name="plus" size={11} />
                  {t('settings.agent.custom.addModel')}
                </button>
              </div>
              {draftModels.length === 0 ? (
                <div className="mt-1 text-2xs text-muted">{t('settings.agent.custom.modelsEmpty')}</div>
              ) : (
                <div className="mt-2 flex flex-col gap-1">
                  {draftModels.map((model, index) => (
                    <div key={index} className="flex items-center gap-1.5">
                      <input
                        value={model.id}
                        maxLength={PROVIDER_LIMITS.modelIdChars}
                        placeholder={t('settings.agent.custom.modelId')}
                        onChange={(e) => setModel(current, index, { id: e.target.value })}
                        className="min-w-0 flex-1 rounded-[var(--r-control)] border border-line bg-bg px-2 py-1 font-mono text-xs text-fg outline-none focus:border-accent"
                      />
                      <input
                        value={model.label ?? ''}
                        maxLength={PROVIDER_LIMITS.nameChars}
                        placeholder={t('settings.agent.custom.modelLabel')}
                        onChange={(e) => setModel(current, index, { label: e.target.value })}
                        className="min-w-0 flex-1 rounded-[var(--r-control)] border border-line bg-bg px-2 py-1 text-xs text-fg outline-none focus:border-accent"
                      />
                      {/* Limits need a labelled field each, so they live in a dialog; the row keeps
                          only what identifies the model. */}
                      <button
                        type="button"
                        aria-label={`${t('settings.agent.custom.modelLimits')} ${model.id || index + 1}`}
                        data-tip={t('settings.agent.custom.modelLimits')}
                        onClick={() => setEditingModel(index)}
                        className={`ml-0.5 flex h-6 w-6 shrink-0 items-center justify-center rounded-[var(--r-control)] hover:bg-hover ${
                          model.contextWindow || model.maxOutputTokens ? 'text-accent' : 'text-muted'
                        }`}
                      >
                        <Icon name="settings" size={12} />
                      </button>
                      {/* Reasoning levels are rarely edited, so they live behind one prompt. */}
                      <button
                        type="button"
                        aria-label={t('settings.agent.custom.editEfforts')}
                        data-tip={t('settings.agent.custom.editEfforts')}
                        onClick={() => void editEfforts(current, index, model)}
                        className={`ml-0.5 flex h-6 w-6 shrink-0 items-center justify-center rounded-[var(--r-control)] hover:bg-hover ${
                          model.efforts?.length ? 'text-accent' : 'text-muted'
                        }`}
                      >
                        <Icon name="edit" size={12} />
                      </button>
                      <button
                        type="button"
                        aria-label={t('settings.agent.custom.testModel')}
                        data-tip={modelResults[`${current.id}:${model.id}`]?.detail || t('settings.agent.custom.testModel')}
                        disabled={testingModel === `${current.id}:${model.id}` || !model.id.trim()}
                        onClick={() => void testModel(current, model)}
                        className={`flex h-6 w-6 shrink-0 items-center justify-center rounded-[var(--r-control)] hover:bg-hover disabled:cursor-not-allowed disabled:opacity-40 ${
                          modelResults[`${current.id}:${model.id}`]
                            ? modelResults[`${current.id}:${model.id}`].ok
                              ? 'text-success'
                              : 'text-danger'
                            : 'text-muted'
                        }`}
                      >
                        <Icon
                          name={testingModel === `${current.id}:${model.id}` ? 'spinner' : 'play'}
                          size={12}
                          className={testingModel === `${current.id}:${model.id}` ? 'animate-spin' : ''}
                        />
                      </button>
                      <button
                        type="button"
                        aria-label={t('settings.agent.custom.removeModel')}
                        onClick={() => removeModel(current, index)}
                        className="flex h-6 w-6 shrink-0 items-center justify-center rounded-[var(--r-control)] text-muted hover:bg-hover hover:text-danger"
                      >
                        <Icon name="trash" size={12} />
                      </button>
                      <Toggle
                        role="switch"
                        ariaLabel={`${t('settings.agent.custom.modelEnabled')} ${model.id || index + 1}`}
                        value={model.enabled !== false}
                        onChange={(value) => setModel(current, index, { enabled: value })}
                      />
                    </div>
                  ))}
                </div>
              )}
            </div>

            <Row label={t('settings.agent.custom.test')} hint={t('settings.agent.custom.testHint')}>
              <div className="flex items-center gap-2">
                {testResult ? (
                  <span
                    className={`max-w-[240px] truncate text-2xs ${
                      testResult.ok ? 'text-success' : 'text-danger'
                    }`}
                    title={testResult.detail}
                  >
                    {testResult.detail}
                  </span>
                ) : null}
                <button
                  type="button"
                  disabled={testing || !current.baseUrl.trim() || enabledCustomModels(current).length === 0}
                  onClick={() => void runTest(current)}
                  className="flex shrink-0 items-center gap-1 rounded-[var(--r-control)] border border-line-soft px-2 py-0.5 text-2xs text-fg/80 transition-colors duration-fast hover:bg-hover disabled:cursor-not-allowed disabled:opacity-70 disabled:hover:bg-transparent"
                >
                  {testing ? (
                    <>
                      <Icon name="spinner" size={11} className="animate-spin" />
                      {t('settings.agent.custom.testing')}
                    </>
                  ) : (
                    t('settings.agent.custom.testRun')
                  )}
                </button>
              </div>
            </Row>

            <div className="flex justify-end px-4 py-2">
              <button
                type="button"
                onClick={() => void remove(current.id)}
                className="rounded-[var(--r-control)] px-1.5 py-0.5 text-2xs text-muted hover:bg-hover hover:text-danger"
              >
                {t('settings.agent.custom.remove')}
              </button>
            </div>
          </>
        ) : null}

        {error ? <div className="px-4 pb-2 text-2xs text-danger">{error}</div> : null}
      </Card>
      {current && editingModel !== null && draftModels[editingModel] ? (
        <AgentModelDialog
          providerId={current.id}
          cli={current.cli}
          model={draftModels[editingModel]}
          onSave={(next) => setModel(current, editingModel, next)}
          onClose={() => setEditingModel(null)}
          onReset={() => setModel(current, editingModel, {
            id: draftModels[editingModel].id, label: undefined,
            contextWindow: undefined, maxOutputTokens: undefined,
          })}
        />
      ) : null}
    </>
  )
}

function pill(active: boolean) {
  return `rounded-[var(--r-control)] px-2 py-[3px] text-xs ${
    active ? 'bg-accent/20 text-accent' : 'text-muted hover:bg-hover hover:text-fg'
  }`
}

/** Two-option CLI switch; a dropdown would be heavier than the choice warrants. */
function Picker({ value, onClick }: { value: CustomProviderCli; onClick: (cli: CustomProviderCli) => void }) {
  const t = useT()
  return (
    <div className="flex flex-wrap justify-end gap-1">
      {CUSTOM_PROVIDER_CLIS.map((cli) => (
        <button
          key={cli}
          type="button"
          onClick={() => onClick(cli)}
          aria-pressed={value === cli}
          className={pill(value === cli)}
        >
          {t(CLI_LABELS[cli])}
        </button>
      ))}
    </div>
  )
}
