import type { AgentChat, AgentQueuedMessage } from '../store/agent'
import type { AgentChatPage } from './ipc'
import { isAgentCommandOption, isAgentPromptCommandId, isAgentSkillRef, type AgentDraft } from './agentCommand'
import { validateAttachments } from './agentContext'
import { hasAgentDraftContent, referencedPasteIds } from './agentPaste'
import { budget } from './memoryBudget'

const prefix = 'tide.agent.recovery.v1:'
const validId = (id: unknown): id is string => typeof id === 'string' && /^[a-zA-Z0-9][a-zA-Z0-9_-]{0,63}$/.test(id)
export type ComposerRange = { anchor: number; head: number }
export type AgentWork = {
  draft?: AgentDraft
  selection?: ComposerRange
  queue: AgentQueuedMessage[]
  paused: boolean
}

export function validDraft(value: unknown, root: string): value is AgentDraft {
  if (!value || typeof value !== 'object') return false
  const draft = value as AgentDraft
  if (typeof draft.text !== 'string' || draft.text.length > budget.agentRecoveryChars(true) ||
      !Array.isArray(draft.mentions) ||
      draft.mentions.some(m => !m || typeof m.isDir !== 'boolean' || typeof m.rel !== 'string' ||
        !m.rel || /[\\:\0]/.test(m.rel) || m.rel.startsWith('/') || m.rel.split('/').includes('..'))) return false
  if (draft.command !== undefined && !isAgentPromptCommandId(draft.command)) return false
  if (draft.commandOption !== undefined && !isAgentCommandOption(draft.command, draft.commandOption)) return false
  if (draft.skills !== undefined && (!Array.isArray(draft.skills) || !draft.skills.every(isAgentSkillRef))) return false
  const quote = draft.quote
  if (quote !== undefined && (!quote || !validId(quote.messageId) ||
      (quote.author !== 'assistant' && quote.author !== 'user') ||
      typeof quote.text !== 'string' || !quote.text.trim())) return false
  if (draft.attachments !== undefined && (!Array.isArray(draft.attachments) || validateAttachments(root, draft.attachments))) return false
  const pasted = new Set(draft.attachments?.filter(a => a.kind === 'pasted-text').map(a => a.id))
  return referencedPasteIds(draft.text).every(id => pasted.has(id))
}

function validQueueItem(item: AgentQueuedMessage, root: string) {
  if (!validDraft(item, root) || !validId(item.id) || !hasAgentDraftContent(item)) return false
  if (item.action === undefined) return true
  if (item.action !== 'reset-chat' && item.action !== 'restart-session') return false
  return (item.action !== 'reset-chat' || item.text === '/new') &&
    !item.attachments?.length && !item.mentions.length && !item.skills?.length && !item.command && !item.quote
}

function validWork(work: AgentWork, root: string) {
  if (!Array.isArray(work.queue) || work.queue.length > budget.agentRecoveryQueue() ||
      typeof work.paused !== 'boolean' || !work.queue.every(item => validQueueItem(item, root)) ||
      new Set(work.queue.map(item => item.id)).size !== work.queue.length) return false
  if (work.draft !== undefined && (!validDraft(work.draft, root) || 'action' in work.draft || 'id' in work.draft)) return false
  const range = work.selection
  if (range !== undefined && (!range || !work.draft ||
      ![range.anchor, range.head].every(n => Number.isSafeInteger(n) && n >= 0 && n <= work.draft!.text.length))) return false
  return true
}

export function hasUnsentDraft(draft?: AgentDraft) {
  return !!(draft && (draft.text || draft.mentions.length || draft.skills?.length ||
    draft.attachments?.length || draft.command || draft.quote))
}

export type AgentRecoveryError = 'limit' | 'invalid' | 'storage'

/** Each key is replaced atomically. Never truncate a queue, text snapshot or inline paste. */
export function writeAgentWork(id: string, root: string, work: AgentWork): 'saved' | AgentRecoveryError {
  if (!validId(id)) return 'invalid'
  if (!hasUnsentDraft(work.draft) && !work.queue.length) return discardAgentWork(id) ? 'saved' : 'storage'
  // A stale entry could otherwise bring back a prompt that has already been sent.
  const reject = (reason: AgentRecoveryError) => {
    discardAgentWork(id)
    return reason
  }
  let raw: string
  try {
    const limit = budget.agentRecoveryChars()
    if (work.queue.length > budget.agentRecoveryQueue() || (work.draft?.text.length ?? 0) > limit ||
        work.queue.some(item => item.text.length > limit)) return reject('limit')
    if (!validWork(work, root)) return reject('invalid')
    raw = JSON.stringify({ v: 1, id, root, ...work })
    if (raw.length > limit) return reject('limit')
  } catch {
    return reject('invalid')
  }
  try {
    localStorage.setItem(prefix + id, raw)
    return 'saved'
  } catch {
    return reject('storage')
  }
}

export function readAgentWork(id: string, root: string): AgentWork | undefined {
  if (!validId(id)) return
  const raw = localStorage.getItem(prefix + id)
  if (raw === null) return
  if (raw.length > budget.agentRecoveryChars(true)) throw new Error('oversized')
  const value = JSON.parse(raw)
  if (!value || value.v !== 1 || value.id !== id || value.root !== root || !validWork(value, root)) {
    throw new Error('invalid')
  }
  const { draft, queue, selection, paused } = value
  return { draft, queue, selection, paused }
}

export function discardAgentWork(id: string) {
  try {
    localStorage.removeItem(prefix + id)
    return true
  } catch { return false }
}

/** Remove only work copies. Preferences, editor checkpoints and chat history have other owners. */
export function clearAgentWork(keep: ReadonlySet<string> = new Set()) {
  try {
    for (let i = localStorage.length - 1; i >= 0; i--) {
      const key = localStorage.key(i)
      if (key?.startsWith(prefix) && !keep.has(key.slice(prefix.length))) localStorage.removeItem(key)
    }
    return true
  } catch { return false }
}

/** Only a persisted live turn without a terminal event represents an interruption. */
export function interruptedTurn(chat: AgentChat, page?: AgentChatPage) {
  if (chat.status !== 'cancelled' || chat.activeRunId || !page || page.hasLater ||
      page.header?.status !== 'running' || page.header.id !== chat.id || page.header.root !== chat.root) return
  const last = chat.messages.at(-1)
  if (last?.role === 'assistant' && !last.completion && !last.compact) return last
}
