import { listen } from '@tauri-apps/api/event'
import { t } from '../i18n'
import {
  api,
  type GitAction,
  type GitActionTitleColor,
  type GitActionRunResult,
} from './ipc'
import { findGitActionTriggerConflicts, isValidGitActionTrigger } from './gitActionTriggers'

const titleColors: Record<GitActionTitleColor, string> = {
  default: '',
  accent: 'text-accent',
  success: 'text-success',
  warning: 'text-warning',
  danger: 'text-danger',
}

export function gitActionTitleClass(color?: GitActionTitleColor): string {
  return titleColors[color ?? 'default']
}

export function validateGitActions(actions: GitAction[], limits: {
  actions: number
  nameBytes: number
  commandBytes: number
}): boolean {
  if (actions.length > limits.actions) return false
  const ids = new Set<string>()
  return actions.every((action) => {
    if (
      !action || typeof action !== 'object' ||
      !/^[A-Za-z0-9_-]{1,64}$/.test(action.id) ||
      ids.has(action.id) ||
      !action.name.trim() ||
      !action.command.trim() ||
      action.command.includes('\0') ||
      new TextEncoder().encode(action.name).length > limits.nameBytes ||
      new TextEncoder().encode(action.command).length > limits.commandBytes ||
      (action.titleColor !== undefined && !Object.hasOwn(titleColors, action.titleColor)) ||
      (action.showOutput !== undefined && typeof action.showOutput !== 'boolean') ||
      (action.trigger !== undefined && !isValidGitActionTrigger(action.trigger))
    )
      return false
    ids.add(action.id)
    return true
  }) && findGitActionTriggerConflicts(actions).size === 0
}

export async function runGitAction(
  root: string,
  executionId: string,
  actionId: string,
  onOutput: (data: string) => void,
): Promise<GitActionRunResult> {
  const unlisten = await listen<{ executionId: string; data: string; truncated: boolean }>(
    'git:action-output',
    (event) => {
      if (event.payload.executionId === executionId) {
        onOutput(event.payload.truncated ? t('git.actions.outputTruncated') : event.payload.data)
      }
    },
  )
  try {
    return await api.gitActionRun(root, executionId, actionId)
  } finally {
    unlisten()
  }
}
