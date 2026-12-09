import { listen } from '@tauri-apps/api/event'
import { api, type GitAction } from './ipc'
import { branchMutation, useGit } from '../store/git'
import { useUi } from '../store/ui'
import { t } from '../i18n'

type QuietActionExit = { id: string; code: number | null; success: boolean; output?: string }

/** Run a Git action without adding an execution or output to any UI. */
export async function runQuietGitAction(root: string, command: string): Promise<QuietActionExit> {
  const id = `git-action-${crypto.randomUUID()}`
  let resolveExit!: (result: QuietActionExit) => void
  const exited = new Promise<QuietActionExit>(resolve => { resolveExit = resolve })
  const unlisten = await listen<QuietActionExit>('git-action:exit', ({ payload }) => {
    if (payload.id === id) resolveExit(payload)
  })
  try {
    await api.gitActionRun(root, id, command)
    return await exited
  } finally {
    unlisten()
  }
}

/** Confirm once, then execute invisibly; only a failed command opens the Git error dialog. */
export async function runGitAction(root: string, action: GitAction): Promise<boolean> {
  if (useGit.getState().busy) return false
  const confirmed = await useUi.getState().confirm({ title: action.name, message: t('git.actions.runConfirm', { command: action.command }), danger: true })
  if (!confirmed) return false
  return branchMutation(root, action.name, async () => {
    if (!(await api.gitStatus(root)).isRepo) throw { code: 'git.notRepo', params: {} }
    const result = await runQuietGitAction(root, action.command)
    if (!result.success) throw { code: 'message', params: { root, command: action.command, exitCode: String(result.code ?? ''), message: result.output ?? '' } }
  }, true)
}
