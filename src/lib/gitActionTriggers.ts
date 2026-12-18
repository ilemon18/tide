import limits from './gitActionLimits.json'
import type {
  GitAction,
  GitActionTriggerCondition,
  GitActionTriggerConfig,
  GitActions,
} from './ipc'

export const gitActionOperationEvent = 'tide:git-operation-completed'
export const gitActionTriggerConditions =
  ['PUSH', 'PULL', 'FETCH'] as const satisfies readonly GitActionTriggerCondition[]
export const defaultGitActionTriggerCondition: GitActionTriggerCondition =
  gitActionLimitsConditions()[0] ?? 'PUSH'

function gitActionLimitsConditions(): GitActionTriggerCondition[] {
  return limits.triggerConditions as GitActionTriggerCondition[]
}

export type GitActionOperation = {
  id: string
  root: string
  condition: GitActionTriggerCondition
  branches: string[]
}

export type GitActionTriggerPrompt = {
  id: string
  root: string
  action: GitAction
  condition: GitActionTriggerCondition
  branches: string[]
  showOutput: boolean
  deadline: number
}

export function dispatchGitActionOperation(detail: GitActionOperation): void {
  if (typeof window !== 'undefined')
    window.dispatchEvent(new CustomEvent(gitActionOperationEvent, { detail }))
}

export function parseGitActionTriggerBranches(value: string): string[] {
  const branches: string[] = []
  let current = ''
  for (let index = 0; index < value.length; index += 1) {
    const character = value[index]
    if (character === '\\' && value[index + 1] === ';') {
      current += ';'
      index += 1
    } else if (character === ';' || character === '\n' || character === '\r') {
      branches.push(current.trim())
      current = ''
      if (character === '\r' && value[index + 1] === '\n') index += 1
    } else {
      current += character
    }
  }
  branches.push(current.trim())
  return [...new Set(branches.filter(Boolean))]
}

export function formatGitActionTriggerBranches(branches: string[]): string {
  return branches.map((branch) => branch.replace(/;/g, '\\;')).join('; ')
}

export function gitActionConfigByteLength(actions: readonly GitAction[], showOutput: boolean): number {
  return new TextEncoder().encode(JSON.stringify({ actions, showOutput })).length
}

export function gitActionTriggerSelectionCounts(value: GitActionTriggerConfig) {
  const conditions = Array.isArray(value.conditions) ? value.conditions.length : 0
  const projects = Array.isArray(value.projects) ? value.projects.length : 0
  const branches = Array.isArray(value.branches) ? value.branches.length : 0
  return {
    conditions,
    projects,
    branches,
    combinations: conditions * projects * branches,
    maxConditions: gitActionLimitsConditions().length,
    maxProjects: limits.limits.environmentProjects,
    maxBranches: limits.limits.triggerBranches,
    maxCombinations: limits.limits.triggerCombinations,
  }
}

export type GitActionTriggerIssue =
  | 'incomplete'
  | 'tooManyBranches'
  | 'tooManyCombinations'
  | 'invalidBranches'
  | 'invalid'

export function normalizeGitActionTrigger(value: unknown): GitActionTriggerConfig | undefined {
  if (value === undefined || value === null) return undefined
  if (typeof value !== 'object' || Array.isArray(value))
    throw new Error('Invalid Git Action trigger')

  const raw = value as Record<string, unknown>
  if (
    (raw.enabled !== undefined && typeof raw.enabled !== 'boolean') ||
    (raw.autoRun !== undefined && typeof raw.autoRun !== 'boolean') ||
    (raw.conditions !== undefined && !Array.isArray(raw.conditions)) ||
    (raw.projects !== undefined && !Array.isArray(raw.projects)) ||
    (raw.branches !== undefined && !Array.isArray(raw.branches)) ||
    (raw.promptTimeoutSeconds !== undefined && typeof raw.promptTimeoutSeconds !== 'number')
  )
    throw new Error('Invalid Git Action trigger')

  const trigger: GitActionTriggerConfig = {
    enabled: raw.enabled === true,
    conditions:
      Array.isArray(raw.conditions) && raw.conditions.length
        ? (raw.conditions as GitActionTriggerCondition[])
        : [defaultGitActionTriggerCondition],
    projects: Array.isArray(raw.projects) ? (raw.projects as string[]) : [],
    branches: Array.isArray(raw.branches) ? (raw.branches as string[]) : [],
    promptTimeoutSeconds:
      typeof raw.promptTimeoutSeconds === 'number' ? raw.promptTimeoutSeconds : 10,
    autoRun: raw.autoRun === true,
  }
  if (!isValidGitActionTrigger(trigger)) throw new Error('Invalid Git Action trigger')
  return trigger
}

export function normalizeGitActions(value: GitActions): GitActions {
  return {
    ...value,
    actions: value.actions.map((action) => {
      const trigger = normalizeGitActionTrigger(action.trigger)
      return trigger ? { ...action, trigger } : action
    }),
  }
}

function validGitActionTriggerBranch(branch: string): boolean {
  return (
    branch.length > 0 &&
    new TextEncoder().encode(branch).length <= limits.limits.triggerBranchBytes &&
    branch === branch.trim() &&
    !Array.from(branch).some((character) => {
      const codePoint = character.codePointAt(0) ?? 0
      return codePoint <= 0x20 || (codePoint >= 0x7f && codePoint <= 0x9f)
    }) &&
    !/[~^:?*]/.test(branch) &&
    !branch.includes('\\') &&
    !branch.includes('[')
  )
}

export function isValidGitActionTrigger(value: GitActionTriggerConfig): boolean {
  if (!value || typeof value !== 'object') return false
  const conditions = gitActionLimitsConditions()
  const unique = (values: string[]) => new Set(values).size === values.length
  const validProjectKey = (key: string) => /^(?:path|project)-[a-f0-9]{64}$/.test(key)

  if (
    typeof value.enabled !== 'boolean' ||
    typeof value.autoRun !== 'boolean' ||
    !Number.isInteger(value.promptTimeoutSeconds) ||
    value.promptTimeoutSeconds < limits.limits.triggerPromptSecondsMin ||
    value.promptTimeoutSeconds > limits.limits.triggerPromptSecondsMax ||
    !Array.isArray(value.conditions) ||
    value.conditions.length > conditions.length ||
    !unique(value.conditions) ||
    !value.conditions.every((condition) => conditions.includes(condition)) ||
    !Array.isArray(value.projects) ||
    value.projects.length > limits.limits.environmentProjects ||
    !unique(value.projects) ||
    !value.projects.every((project) => typeof project === 'string' && validProjectKey(project)) ||
    !Array.isArray(value.branches) ||
    value.branches.length > limits.limits.triggerBranches ||
    !unique(value.branches) ||
    !value.branches.every(
      (branch) => typeof branch === 'string' && validGitActionTriggerBranch(branch),
    )
  )
    return false

  const combinations =
    value.conditions.length * value.projects.length * value.branches.length
  return (
    combinations <= limits.limits.triggerCombinations &&
    (!value.enabled ||
      (value.conditions.length > 0 && value.projects.length > 0 && value.branches.length > 0))
  )
}

export function gitActionTriggerIssue(
  value: GitActionTriggerConfig,
): GitActionTriggerIssue | undefined {
  const counts = gitActionTriggerSelectionCounts(value)
  if (
    value.enabled &&
    (counts.conditions === 0 || counts.projects === 0 || counts.branches === 0)
  )
    return 'incomplete'
  if (counts.branches > counts.maxBranches) return 'tooManyBranches'
  if (
    Array.isArray(value.branches) &&
    value.branches.some((branch) => typeof branch !== 'string' || !validGitActionTriggerBranch(branch))
  )
    return 'invalidBranches'
  if (counts.combinations > counts.maxCombinations) return 'tooManyCombinations'
  return isValidGitActionTrigger(value) ? undefined : 'invalid'
}

/** Finds actions claiming the same enabled project, operation and local branch. */
export function findGitActionTriggerConflicts(actions: readonly GitAction[]): Set<string> {
  const owners = new Map<string, string>()
  const conflicts = new Set<string>()
  for (const action of actions) {
    const trigger = action.trigger
    if (!trigger?.enabled) continue
    for (const project of trigger.projects) {
      for (const condition of trigger.conditions) {
        for (const branch of trigger.branches) {
          const key = JSON.stringify([project, condition, branch])
          const owner = owners.get(key)
          if (owner) {
            conflicts.add(owner)
            conflicts.add(action.id)
          } else {
            owners.set(key, action.id)
          }
        }
      }
    }
  }
  return conflicts
}

export function matchingGitActionBranches(
  action: GitAction,
  projectKey: string,
  operation: GitActionOperation,
): string[] {
  const trigger = action.trigger
  if (
    !trigger?.enabled ||
    !trigger.conditions.includes(operation.condition) ||
    !trigger.projects.includes(projectKey)
  )
    return []
  const configured = new Set(trigger.branches)
  return [...new Set(operation.branches.filter((branch) => configured.has(branch)))]
}
