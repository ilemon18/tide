import { listen } from '@tauri-apps/api/event'
import { api, type GitAction } from './ipc'
import { branchMutation, useGit } from '../store/git'
import { useUi } from '../store/ui'
import { t } from '../i18n'

type QuietTaskExit = { id: string; code: number | null; success: boolean; output?: string }

/** Run a task without adding an execution or output to the Tasks UI. */
export async function runQuietGitTask(root: string, command: string): Promise<QuietTaskExit> {
  const id = `git-action-${crypto.randomUUID()}`
  let resolveExit!: (result: QuietTaskExit) => void
  const exited = new Promise<QuietTaskExit>(resolve => { resolveExit = resolve })
  const unlisten = await listen<QuietTaskExit>('task:exit', ({ payload }) => {
    if (payload.id === id) resolveExit(payload)
  })
  try {
    await api.taskRun(root, id, command, '', true, true)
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
    const result = await runQuietGitTask(root, action.command)
    if (!result.success) throw { code: 'message', params: { root, command: action.command, exitCode: String(result.code ?? ''), message: result.output ?? '' } }
  }, true)
}
