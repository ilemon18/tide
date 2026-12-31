/**
 * Custom model providers: a saved endpoint (base URL + API key) plus the model ids it serves.
 *
 * Tide drives the installed CLIs and never issues HTTP itself, so a provider is only a set of
 * environment overrides applied when a turn spawns: `ANTHROPIC_BASE_URL`/`ANTHROPIC_AUTH_TOKEN` for
 * Claude, `-c model_provider=…` for Codex. `cli` therefore decides both the protocol and the
 * injection path, and the user never picks a wire format for Claude.
 *
 * The API key is deliberately absent from this type: `hasApiKey` records only whether one is
 * stored, so `settings.json`, config export and backups never carry a secret.
 */

export type CustomProviderCli = 'claude' | 'codex'

/** Codex-only: the wire protocol its `model_providers` entry speaks. Claude always uses Messages. */
export type CustomProviderWireApi = 'responses' | 'chat' | 'messages'

export type CustomModel = {
  /** Model id passed to the CLI, e.g. `glm-5.2` */
  id: string
  /** Display name; the id when empty */
  label?: string
  /** Reasoning levels this model accepts; absent auto-detects, empty disables explicit control */
  efforts?: string[]
  /**
   * Tokens this model holds. Both CLIs under-report a model they do not know: Codex falls back to
   * 200k for anything outside its catalog, and Claude Code clamps unknown models to 200k too, so the
   * ring warned at 87% of a limit the relay never had.
   *
   * The two CLIs honour it differently, because that is all they offer — Codex takes an exact number
   * (`-c model_context_window`), while Claude Code only distinguishes 200k from 1M, so a value of a
   * million or more switches it to 1M and anything less leaves the CLI to decide.
   */
  contextWindow?: number
  /**
   * Reply token ceiling. Claude Code forwards `CLAUDE_CODE_MAX_OUTPUT_TOKENS`; Codex has no such
   * setting (its `tool_output_token_limit` caps tool output, not replies), so this is Claude-only.
   */
  maxOutputTokens?: number
  /** Off keeps the entry saved but hides it from the pickers */
  enabled?: boolean
}

export type CustomProvider = {
  /** Stable id, also the keychain account name for its secret */
  id: string
  name: string
  cli: CustomProviderCli
  enabled: boolean
  /** Empty = the CLI's own default endpoint */
  baseUrl: string
  /** Whether a key is in the OS keychain; the key itself is never stored here */
  hasApiKey: boolean
  /** Codex only; `messages` is not valid for Codex but keeps a typed union */
  wireApi: CustomProviderWireApi
  models: CustomModel[]
}

export const PROVIDER_LIMITS = {
  /** Providers kept; the settings page lists all of them */
  providers: 12,
  /** Models per provider */
  models: 40,
  nameChars: 60,
  urlChars: 2048,
  modelIdChars: 200,
  /** Key length ceiling; real keys are far shorter but never truncate silently */
  keyChars: 4096,
} as const

export const CUSTOM_PROVIDER_CLIS: readonly CustomProviderCli[] = ['claude', 'codex']

export function isCustomProviderCli(value: unknown): value is CustomProviderCli {
  return value === 'claude' || value === 'codex'
}

export function isCustomProviderWireApi(value: unknown): value is CustomProviderWireApi {
  return value === 'responses' || value === 'chat' || value === 'messages'
}

function trimmed(value: unknown, max: number): string {
  if (typeof value !== 'string') return ''
  return value.trim().slice(0, max)
}

/**
 * Accept only absolute http(s) URLs. A provider URL reaches a spawned CLI process, so `file:` or a
 * bare host would either fail confusingly or point somewhere unintended; block both.
 */
export function isValidBaseUrl(value: string): boolean {
  const text = value.trim()
  if (!text) return true
  try {
    const url = new URL(text)
    return (url.protocol === 'https:' || url.protocol === 'http:') && !!url.hostname
  } catch {
    return false
  }
}

/** Largest context window accepted; well past any current model, small enough to stay a sane integer. */
const MAX_CONTEXT_WINDOW = 10_000_000
/** Below this the value is a typo (a per-mille, or an output limit) rather than a real window. */
const MIN_CONTEXT_WINDOW = 1_000

/**
 * A context window from settings. Absent or unusable means "let the CLI decide", which is the only
 * safe default: guessing a bigger window than the model has makes the CLI skip its own compaction
 * and fail mid-turn, so an invalid value is dropped rather than clamped to something plausible.
 */
export function normalizeContextWindow(value: unknown): number | undefined {
  const parsed = typeof value === 'string' ? Number(value.trim()) : value
  if (typeof parsed !== 'number' || !Number.isFinite(parsed)) return undefined
  const window = Math.round(parsed)
  return window >= MIN_CONTEXT_WINDOW && window <= MAX_CONTEXT_WINDOW ? window : undefined
}

/** Below this a reply ceiling is a typo, not a real limit; above it nothing is plausible yet. */
const MIN_OUTPUT_TOKENS = 256
const MAX_OUTPUT_TOKENS = 1_000_000

/** A reply token ceiling, or undefined to leave the CLI's own default in place. */
export function normalizeMaxOutputTokens(value: unknown): number | undefined {
  const parsed = typeof value === 'string' ? Number(value.trim()) : value
  if (typeof parsed !== 'number' || !Number.isFinite(parsed)) return undefined
  const tokens = Math.round(parsed)
  return tokens >= MIN_OUTPUT_TOKENS && tokens <= MAX_OUTPUT_TOKENS ? tokens : undefined
}

/** Normalize one model, or null when it has no usable id. */
export function normalizeCustomModel(value: unknown): CustomModel | null {
  if (!value || typeof value !== 'object') return null
  const raw = value as Record<string, unknown>
  const id = trimmed(raw.id, PROVIDER_LIMITS.modelIdChars)
  if (!id) return null
  const label = trimmed(raw.label, PROVIDER_LIMITS.nameChars)
  const contextWindow = normalizeContextWindow(raw.contextWindow)
  const maxOutputTokens = normalizeMaxOutputTokens(raw.maxOutputTokens)
  const efforts = Array.isArray(raw.efforts)
    ? Array.from(
        new Set(
          raw.efforts
            .filter((effort): effort is string => typeof effort === 'string')
            .map((effort) => effort.trim())
            .filter(Boolean),
        ),
      )
    : []
  return {
    id,
    ...(label ? { label } : {}),
    ...(Array.isArray(raw.efforts) ? { efforts } : {}),
    ...(contextWindow ? { contextWindow } : {}),
    ...(maxOutputTokens ? { maxOutputTokens } : {}),
    // Only an explicit `false` disables the entry; anything else stays selectable.
    ...(raw.enabled === false ? { enabled: false } : {}),
  }
}

/** Normalize one provider; a provider without a name or id is dropped. */
export function normalizeCustomProvider(
  value: unknown,
  fallbackId: () => string,
): CustomProvider | null {
  if (!value || typeof value !== 'object') return null
  const raw = value as Record<string, unknown>
  const name = trimmed(raw.name, PROVIDER_LIMITS.nameChars)
  const id = trimmed(raw.id, 80) || fallbackId()
  if (!name && !id) return null
  const models: CustomModel[] = []
  if (Array.isArray(raw.models)) {
    for (const item of raw.models) {
      if (models.length >= PROVIDER_LIMITS.models) break
      const model = normalizeCustomModel(item)
      // Duplicate ids would make the picker ambiguous; the first wins.
      if (model && !models.some((known) => known.id === model.id)) models.push(model)
    }
  }
  const baseUrl = trimmed(raw.baseUrl, PROVIDER_LIMITS.urlChars)
  return {
    id,
    // An empty name stays empty: the user may be mid-edit, and the UI falls back to the id for
    // display. Writing the id back here would refill a field the user just cleared.
    name,
    cli: isCustomProviderCli(raw.cli) ? raw.cli : 'claude',
    enabled: raw.enabled !== false,
    baseUrl: isValidBaseUrl(baseUrl) ? baseUrl : '',
    hasApiKey: raw.hasApiKey === true,
    wireApi: isCustomProviderWireApi(raw.wireApi) ? raw.wireApi : 'responses',
    models,
  }
}

/**
 * Normalize the whole list: bound the count, drop duplicate ids and keep each provider's models.
 * Order is preserved so the settings list and the pickers stay stable across reloads.
 */
export function normalizeCustomProviders(
  value: unknown,
  fallbackId: () => string = () => `cp-${Math.random().toString(36).slice(2, 10)}`,
): CustomProvider[] {
  if (!Array.isArray(value)) return []
  const result: CustomProvider[] = []
  for (const item of value) {
    if (result.length >= PROVIDER_LIMITS.providers) break
    const provider = normalizeCustomProvider(item, fallbackId)
    if (provider && !result.some((known) => known.id === provider.id)) result.push(provider)
  }
  return result
}

/** Providers a chat can actually use: enabled, with at least one model. */
export function usableCustomProviders(
  providers: readonly CustomProvider[],
  cli: string,
): CustomProvider[] {
  return providers.filter((provider) => provider.enabled && provider.cli === cli)
}

export function findCustomProvider(
  providers: readonly CustomProvider[],
  id: string | undefined | null,
): CustomProvider | undefined {
  if (!id) return undefined
  return providers.find((provider) => provider.id === id)
}

/**
 * The model list a custom provider contributes to the picker. The picker shows the label but sends
 * the id, matching how the built-in catalog behaves.
 */
/** Models a picker should offer: the entry is on and the model itself is not disabled. */
export function enabledCustomModels(provider: CustomProvider): CustomModel[] {
  return provider.models.filter((model) => model.enabled !== false)
}

export function customProviderModels(provider: CustomProvider): CustomModel[] {
  return provider.models
}

/** Structural equality for settings comparison and cross-window echo detection. */
export function customProvidersEqual(
  a: readonly CustomProvider[],
  b: readonly CustomProvider[],
): boolean {
  if (a === b) return true
  if (a.length !== b.length) return false
  return a.every((left, index) => {
    const right = b[index]
    if (
      left.id !== right.id ||
      left.name !== right.name ||
      left.cli !== right.cli ||
      left.enabled !== right.enabled ||
      left.baseUrl !== right.baseUrl ||
      left.hasApiKey !== right.hasApiKey ||
      left.wireApi !== right.wireApi ||
      left.models.length !== right.models.length
    ) {
      return false
    }
    return left.models.every((model, modelIndex) => {
      const other = right.models[modelIndex]
      const leftEfforts = model.efforts ?? []
      const rightEfforts = other.efforts ?? []
      return (
        model.id === other.id &&
        (model.label ?? '') === (other.label ?? '') &&
        (model.enabled !== false) === (other.enabled !== false) &&
        (model.contextWindow ?? 0) === (other.contextWindow ?? 0) &&
        (model.maxOutputTokens ?? 0) === (other.maxOutputTokens ?? 0) &&
        (model.efforts === undefined) === (other.efforts === undefined) &&
        leftEfforts.length === rightEfforts.length &&
        leftEfforts.every((effort, effortIndex) => effort === rightEfforts[effortIndex])
      )
    })
  })
}