import type { AgentDraft } from './agentCommand'
import { stripPasteTokens } from './agentPaste'
import type { AgentContextAttachment, AgentMenuBarTaskDisplay } from './ipc'

export type { AgentMenuBarTaskDisplay } from './ipc'

export const AGENT_MENU_BAR_SUMMARY_MAX = 120
export const AGENT_MENU_BAR_PROJECT_MAX = 160

let lastRevision = 0

/** Window-local ordering token: delayed queue/start IPC must not recreate a closed tab row. */
export function nextAgentMenuBarRevision(): number {
  const now = Date.now() * 1000
  lastRevision = Math.max(lastRevision + 1, now)
  return lastRevision
}

function cleanSummary(value: string, max: number): string {
  const text = value.replace(/\s+/g, ' ').trim()
  if (!text) return ''
  const characters = Array.from(text)
  return characters.length > max ? `${characters.slice(0, max - 1).join('')}…` : text
}

/** Derive the one-line menu-bar summary from visible user input, never provider instructions or replies. */
export function agentMenuBarSummary(
  draft: Pick<AgentDraft, 'text' | 'attachments'>,
  fallback = '',
): string {
  const pasted = (draft.attachments ?? []).find(
    (item): item is Extract<AgentContextAttachment, { kind: 'pasted-text' }> => item.kind === 'pasted-text',
  )?.text ?? ''
  const firstLine = (value: string) => value.split(/\r?\n/).find((line) => line.trim()) ?? ''
  const typed = firstLine(stripPasteTokens(draft.text))
  return cleanSummary(typed || firstLine(pasted) || fallback, AGENT_MENU_BAR_SUMMARY_MAX)
}

export function agentMenuBarTaskDisplay(
  id: string,
  draft: Pick<AgentDraft, 'text' | 'attachments'>,
  fallbackSummary: string,
  projectName: string,
  revision: number,
): AgentMenuBarTaskDisplay {
  const project = cleanSummary(projectName, AGENT_MENU_BAR_PROJECT_MAX) || '·'
  const summary = agentMenuBarSummary(draft, fallbackSummary)
  return {
    id,
    summary,
    projectName: project,
    title: cleanSummary(fallbackSummary, AGENT_MENU_BAR_SUMMARY_MAX) || summary,
    revision,
  }
}
