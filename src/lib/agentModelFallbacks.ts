import type { AgentCatalog } from './ipc'

const CODEX_EFFORT_FALLBACK = ['low', 'medium', 'high', 'xhigh'] as const
const CLAUDE_EFFORT_FALLBACK = ['low', 'medium', 'high', 'xhigh', 'max'] as const

/** Conservative levels shown when a CLI catalog cannot be read. */
export function fallbackEfforts(provider: string): string[] {
  return [...(provider === 'claude' ? CLAUDE_EFFORT_FALLBACK : CODEX_EFFORT_FALLBACK)]
}

/** Prefer model-specific catalog data; unknown Codex models stay on conservative common levels. */
export function effortOptions(
  provider: string,
  model: string,
  catalog?: AgentCatalog | null,
  customEfforts?: readonly string[],
): string[] {
  if (customEfforts !== undefined) return [...customEfforts]
  if (!model && provider === 'claude' && catalog?.models.length) return [...catalog.efforts]
  const resolvedModel = model || catalog?.defaultModel
  const modelInfo = catalog?.models.find((item) => item.id === resolvedModel)
  if (modelInfo) return [...modelInfo.efforts]
  if (provider === 'codex') return fallbackEfforts(provider)
  return catalog?.efforts.length ? [...catalog.efforts] : fallbackEfforts(provider)
}

/** Drop stale persisted values before a turn can pass an unsupported effort to a CLI. */
export function normalizeEffort(
  provider: string,
  model: string,
  catalog: AgentCatalog | null | undefined,
  effort: string,
  customEfforts?: readonly string[],
): string {
  if (!effort) return ''
  const options = effortOptions(provider, model, catalog, customEfforts)
  if (options.includes(effort)) return effort
  if (customEfforts !== undefined) return ''
  const resolvedModel = model || catalog?.defaultModel
  const fallback = catalog?.models.find((item) => item.id === resolvedModel)?.defaultEffort
  return fallback && options.includes(fallback) ? fallback : ''
}
