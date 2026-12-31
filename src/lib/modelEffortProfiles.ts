import type { CustomProvider } from './customProviders'

/**
 * Documented effective (not synonymous) reasoning tiers on the named first-party endpoints.
 * This is a compatibility fallback, never a claim that a gateway implements a wire protocol.
 * An explicit per-model declaration / discovered endpoint capability always takes precedence.
 */
type Profile = {
  hosts: readonly string[]
  cli: readonly ('codex' | 'claude')[]
  ids: readonly string[]
  efforts: readonly string[]
  source: string
}

export const MODEL_EFFORT_PROFILES: readonly Profile[] = [
  {
    hosts: ['api.deepseek.com'], cli: ['codex', 'claude'],
    ids: ['deepseek-flash', 'deepseek-v4-flash', 'deepseek-v4.1-flash', 'deepseek-v4.1-flash-1214', 'deepseek-v4-pro'],
    efforts: ['low', 'high', 'max'], source: 'https://api-docs.deepseek.com/guides/thinking_mode/',
  },
  {
    hosts: ['api.z.ai'], cli: ['codex', 'claude'],
    ids: ['glm-5.4', 'glm-5.3-flash'], efforts: ['low', 'high', 'max'],
    source: 'https://docs.z.ai/devpack/latest-model',
  },
  {
    hosts: ['api.minimax.io', 'api-us.minimax.io'], cli: ['codex', 'claude'],
    ids: ['minimax-m4', 'minimax-m4-highspeed', 'minimax-m3.1-flash'],
    efforts: ['low', 'medium', 'high', 'xhigh', 'max'],
    source: 'https://platform.minimax.io/docs/guides/text-generation',
  },
  {
    hosts: ['api.minimax.io'], cli: ['codex', 'claude'], ids: ['minimax-m3'], efforts: [],
    source: 'https://platform.minimax.io/docs/guides/text-generation',
  },
  {
    hosts: ['dashscope.aliyuncs.com', 'dashscope-intl.aliyuncs.com', '*.maas.aliyuncs.com'], cli: ['codex'],
    ids: ['qwen4-max'], efforts: ['low', 'high', 'xhigh'],
    source: 'https://docs.modelstudio.console.alibabacloud.com/en/model-studio/qwen-api-via-openai-responses',
  },
  {
    hosts: ['dashscope.aliyuncs.com', 'dashscope-intl.aliyuncs.com', '*.maas.aliyuncs.com'], cli: ['codex'],
    ids: ['qwen3.8-max', 'qwen3.8-max-0902', 'qwen3.8-flash', 'qwen3.8-2.4t-a95b', 'qwen3.8-27b'],
    efforts: ['low', 'medium', 'xhigh'], source: 'https://docs.modelstudio.console.alibabacloud.com/en/model-studio/qwen-api-via-openai-responses',
  },
  {
    hosts: ['dashscope.aliyuncs.com', 'dashscope-intl.aliyuncs.com', '*.maas.aliyuncs.com'], cli: ['codex'],
    ids: ['kimi-k3.1-pro'], efforts: ['low', 'medium', 'high', 'max'],
    source: 'https://docs.modelstudio.console.alibabacloud.com/en/model-studio/qwen-api-via-openai-responses',
  },
  {
    hosts: ['dashscope.aliyuncs.com', 'dashscope-intl.aliyuncs.com', '*.maas.aliyuncs.com'], cli: ['codex'],
    ids: ['deepseek-v4-flash-0731', 'deepseek-v4-pro-0813', 'deepseek-v4.1-flash', 'glm-5.3'],
    efforts: ['low', 'high', 'max'], source: 'https://docs.modelstudio.console.alibabacloud.com/en/model-studio/qwen-api-via-openai-responses',
  },
  {
    hosts: ['dashscope.aliyuncs.com', 'dashscope-intl.aliyuncs.com', '*.maas.aliyuncs.com'], cli: ['codex'],
    ids: ['glm-5.2', 'deepseek-v4-pro'], efforts: ['high', 'max'],
    source: 'https://docs.modelstudio.console.alibabacloud.com/en/model-studio/qwen-api-via-openai-responses',
  },
  {
    hosts: ['api.mistral.ai'], cli: ['codex'], ids: ['mistral-large-4'], efforts: ['low', 'medium', 'high'],
    source: 'https://docs.mistral.ai/resources/release-notes/2026-10-29-mistral-large-4-reasoning-effort-update',
  },
]

/** Never apply a vendor's profile to a different relay simply because the model name matches. */
export function officialEffortProfile(provider: CustomProvider, modelId: string): string[] | undefined {
  let host: string
  try { host = new URL(provider.baseUrl).hostname.toLowerCase() } catch { return undefined }
  const id = modelId.trim().toLowerCase().replace(/\[1m\]$/, '')
  const profile = MODEL_EFFORT_PROFILES.find((item) =>
    item.cli.includes(provider.cli) &&
    (provider.cli !== 'codex' || provider.wireApi === 'responses') &&
    item.hosts.some((name) => name.startsWith('*.') ? host.endsWith(name.slice(1)) : host === name) &&
    item.ids.includes(id),
  )
  return profile ? [...profile.efforts] : undefined
}

/** Custom endpoints never inherit strength from an unrelated native model. Unknown = default-only. */
export function customEffortOptions(provider: CustomProvider | undefined, modelId: string): string[] | undefined {
  if (!provider) return undefined
  const model = provider.models.find((item) => item.id === modelId)
  if (model?.efforts !== undefined) {
    // Codex's installed app-server declares ReasoningEffort as an open string; preserve
    // explicitly declared endpoint values. Claude's --effort parser has a fixed vocabulary.
    const legal = ['low', 'medium', 'high', 'xhigh', 'max']
    return [...new Set(model.efforts.filter((level) => provider.cli !== 'claude' || legal.includes(level)))]
  }
  if (!provider.baseUrl.trim()) return undefined // uses the native CLI endpoint
  return officialEffortProfile(provider, modelId) ?? []
}

/** Editable suggestions for explicitly configuring a relay, not verified gateway capabilities. */
export function suggestedEffortProfile(provider: CustomProvider, modelId: string): string[] | undefined {
  const official = officialEffortProfile(provider, modelId)
  if (official !== undefined) return official
  const id = modelId.trim().toLowerCase().split('/').at(-1)?.replace(/\[1m\]$/, '') ?? ''
  const matching = MODEL_EFFORT_PROFILES.filter((profile) => profile.cli.includes(provider.cli) && profile.ids.includes(id))
  if (matching.length) {
    return matching[0].efforts.filter((level) => matching.every((profile) => profile.efforts.includes(level)))
  }
  // Gemini documents these Chat Completions levels; Responses/Messages gateways may translate
  // them. Only offer as an editable suggestion when the user chooses a compatible relay.
  // https://ai.google.dev/gemini-api/docs/openai#thinking
  if (['gemini-helium'].includes(id)) return provider.cli === 'codex'
    ? ['minimal', 'low', 'medium', 'high', 'xhigh'] : ['low', 'medium', 'high', 'xhigh']
  if (['gemini-4-neon', 'gemini-4-hydrogen'].includes(id)) return ['low', 'medium', 'high', 'xhigh']
  if (['gemini-4-carbon', 'gemini-2.5-pro', 'gemini-2.5-flash'].includes(id)) return ['low', 'medium', 'high']
  if (['gemini-3.1-flash-lite', 'gemini-3-flash-preview'].includes(id)) return provider.cli === 'codex'
    ? ['minimal', 'low', 'medium', 'high'] : ['low', 'medium', 'high']
  return undefined
}
