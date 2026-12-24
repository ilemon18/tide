import type { AgentTurnChangeFile, AgentTurnChanges, GitFile, GitStatus } from './ipc'
import type { AgentMessage } from '../store/agent'

/** Local notices (e.g. switching CLI) do not start a turn. */
export function lastTurnIndex(messages: AgentMessage[], from = messages.length - 1): number {
  let index = from
  while (index >= 0) {
    const message = messages[index]
    if (message.role !== 'assistant' || message.completion || message.changes || message.text != null ||
        !message.items?.length || message.items.some(item => item.type !== 'notice')) break
    index--
  }
  return index
}

/** Only a read-only review pair may follow the card without displacing its actions. */
export function latestChangeMessage(messages: AgentMessage[]): AgentMessage | undefined {
  let index = lastTurnIndex(messages)
  while (index >= 1) {
    const reply = messages[index]
    const request = messages[index - 1]
    if (reply.role !== 'assistant' || !reply.readOnly || reply.changes?.files.length ||
      request.role !== 'user' || request.command !== 'review') break
    index = lastTurnIndex(messages, index - 2)
  }
  return messages[index]
}

/** Maximum number of paths listed inline on a card or in a confirmation. */
export const VISIBLE_TURN_FILES = 6

export function fileLabel(file: Pick<AgentTurnChangeFile, 'path' | 'oldPath'>): string {
  return file.oldPath ? file.oldPath + ' → ' + file.path : file.path
}

export type TurnFilter = { root: string; chatId: string; messageId: string }

/** Git may show a rename as a deletion and an untracked file. Never infer line ownership. */
export function turnFileScope(changes: AgentTurnChanges) {
  const reverted = new Set(changes.revertedPaths)
  const files = changes.revertedAt ? [] : changes.files.filter(file => !reverted.has(file.path))
  const paths = new Set(files.flatMap(file => file.oldPath ? [file.oldPath, file.path] : [file.path]))
  const includes = (file: GitFile) => paths.has(file.path) &&
    (file.status !== 'R' || !!file.oldPath && paths.has(file.oldPath))
  return { files, paths, includes }
}

export function outsideStaged(status: Pick<GitStatus, 'staged' | 'stagedOutsideRoot'>, scope: ReturnType<typeof turnFileScope>) {
  return status.staged.reduce((count, file) => scope.includes(file) ? count : count + 1, status.stagedOutsideRoot ?? 0)
}

/** Keep original indices for rename pairs, filtered navigation and per-file undo. */
export function reviewProgress(changes: AgentTurnChanges) {
  const reviewed = new Set(changes.reviewedPaths)
  const reverted = new Set(changes.revertedPaths)
  const pending: number[] = []
  let total = 0
  changes.files.forEach((file, index) => {
    if (changes.revertedAt || reverted.has(file.path)) return
    total++
    if (!reviewed.has(file.path)) pending.push(index)
  })
  return { pending, total, reviewed: total - pending.length }
}

/** Resume at the next outstanding file. A later selection may wrap once to earlier skipped files. */
export function nextOutstanding(pending: number[], current: number): number | undefined {
  return pending.find(index => index > current) ?? pending.find(index => index < current)
}
