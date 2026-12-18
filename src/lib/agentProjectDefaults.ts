import { PROVIDER_LIMITS } from './customProviders'

/** This allowlist deliberately excludes credentials, endpoints, permissions and prompt text. */
export type ProjectAgentChoice = {
  provider: string
  model: string
  effort: string
  customProviderId?: string
}

const keyFor = (root: string) => 'tide.agent.defaults.v1:' + root
const listeners = new Set<() => void>()

export function subscribeProjectChoices(listener: () => void) {
  listeners.add(listener)
  window.addEventListener('storage', listener)
  return () => {
    listeners.delete(listener)
    window.removeEventListener('storage', listener)
  }
}

function normalize(value: unknown): ProjectAgentChoice | null {
  if (!value || typeof value !== 'object') return null
  const { provider, model, effort, customProviderId } = value as Partial<ProjectAgentChoice>
  const valid = (field: unknown): field is string => typeof field === 'string' &&
    field.length <= PROVIDER_LIMITS.modelIdChars && !/[\x00-\x1f\x7f]/.test(field)
  if (!valid(provider) || !provider || !valid(model) || !valid(effort) ||
    (customProviderId !== undefined && (!valid(customProviderId) || !customProviderId))) return null
  return { provider, model, effort, ...(customProviderId ? { customProviderId } : {}) }
}

export function projectChoice(root: string): ProjectAgentChoice | null {
  if (!root) return null
  try {
    const raw = localStorage.getItem(keyFor(root))
    return raw ? normalize(JSON.parse(raw)) : null
  } catch { return null }
}

export function saveProjectChoice(root: string, choice: ProjectAgentChoice | null): boolean {
  if (!root) return false
  try {
    if (choice === null) localStorage.removeItem(keyFor(root))
    else {
      const safe = normalize(choice)
      if (!safe) return false
      localStorage.setItem(keyFor(root), JSON.stringify(safe))
    }
  } catch { return false }
  listeners.forEach(listener => listener())
  return true
}
