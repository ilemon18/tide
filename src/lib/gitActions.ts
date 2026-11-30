import { api, type GitAction } from './ipc'
import { branchMutation } from '../store/git'
import { useTaskStore, type TaskExecution } from '../store/tasks'

function waitForTask(id: string): Promise<TaskExecution> {
  const current = useTaskStore.getState().executions[id]
  if (current && current.reaped !== false && !['starting', 'running'].includes(current.status)) return Promise.resolve(current)
  return new Promise((resolve, reject) => {
    const stop = useTaskStore.subscribe(state => {
      const execution = state.executions[id]
      if (!execution) { stop(); reject({ code: 'git.readCancelled', params: {} }); return }
      if (execution.reaped !== false && !['starting', 'running'].includes(execution.status)) { stop(); resolve(execution) }
    })
  })
}
/** Keep the Git/index/edit lock until the managed process has exited, including stop/failure. */
export async function runGitAction(root: string, action: GitAction, started: (id: string) => void): Promise<boolean> {
  return branchMutation(root, action.name, async () => {
    if (!(await api.gitStatus(root)).isRepo) throw { code: 'git.notRepo', params: {} }
    const tasks = useTaskStore.getState()
    const id = await tasks.run(root, { id: `git-action:${action.id}`, label: action.name, command: action.command, source: 'Git', cwd: '' })
    if (!id) throw { code: 'git.readCancelled', params: {} }
    started(id)
    const execution = await waitForTask(id)
    if (execution.status === 'failed') throw { code: 'message', params: { root, command: action.command, exitCode: String(execution.code ?? ''), message: execution.output } }
  }, true)
}
