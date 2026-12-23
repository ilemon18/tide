import type { MessageKey } from '../i18n'
import type { AgentContextAttachment, AgentMention, AgentPermissionMode, AgentReplyQuote, AgentSkillInfo, AgentSkillSource } from './ipc'
import { pasteReferences } from './agentPaste'

export type { AgentSkillInfo, AgentSkillSource }

/** Prompt commands are wrapped into the turn and sent to the provider. */
export type AgentPromptCommandId = 'plan' | 'goal' | 'review' | 'test' | 'explain'
/** Local commands are executed by Tide and never reach the provider. */
export type AgentLocalCommandId =
  | 'new'
  | 'resume'
  | 'fork'
  | 'compact'
  | 'status'
  | 'model'
  | 'permissions'
  | 'help'
export type AgentCommandId = AgentPromptCommandId | AgentLocalCommandId

export const AGENT_PROMPT_COMMANDS: readonly AgentPromptCommandId[] = [
  'plan',
  'goal',
  'review',
  'test',
  'explain',
]
export const AGENT_LOCAL_COMMANDS: readonly AgentLocalCommandId[] = [
  'new',
  'resume',
  'fork',
  'compact',
  'status',
  'model',
  'permissions',
  'help',
]
export const AGENT_COMMANDS: readonly AgentCommandId[] = [
  ...AGENT_PROMPT_COMMANDS,
  ...AGENT_LOCAL_COMMANDS,
]

/** Slash picker/help order. Keep the most frequently used chat/session actions first. */
export const AGENT_COMMAND_ORDER: readonly AgentCommandId[] = [
  'new',
  'resume',
  'fork',
  'compact',
  'status',
  'model',
  'permissions',
  'plan',
  'goal',
  'review',
  'test',
  'explain',
  'help',
]

/**
 * A choice offered by a prompt command before its chip is committed. `prompt` is sent to the
 * provider ahead of the composer text; an empty prompt means the choice only keeps the command
 * chip and lets the typed text spell out the request.
 */
export type AgentCommandOption = {
  id: string
  labelKey: MessageKey
  descriptionKey: MessageKey
  prompt: string
}

/** Prompt commands that ask the user to pick an intent; commands without entries stay free-form. */
export const AGENT_COMMAND_OPTIONS: Partial<Record<AgentPromptCommandId, readonly AgentCommandOption[]>> = {
  review: [
    { id: 'uncommitted', labelKey: 'agent.command.review.option.uncommitted.label', descriptionKey: 'agent.command.review.option.uncommitted.desc', prompt: 'Review the uncommitted changes in the working tree.' },
    { id: 'branch', labelKey: 'agent.command.review.option.branch.label', descriptionKey: 'agent.command.review.option.branch.desc', prompt: 'Review the changes on the current branch against its base branch.' },
    { id: 'commit', labelKey: 'agent.command.review.option.commit.label', descriptionKey: 'agent.command.review.option.commit.desc', prompt: 'Review the specified commit.' },
    { id: 'custom', labelKey: 'agent.command.review.option.custom.label', descriptionKey: 'agent.command.review.option.custom.desc', prompt: '' },
  ],
  test: [
    { id: 'changes', labelKey: 'agent.command.test.option.changes.label', descriptionKey: 'agent.command.test.option.changes.desc', prompt: 'Write tests covering the current changes.' },
    { id: 'failing', labelKey: 'agent.command.test.option.failing.label', descriptionKey: 'agent.command.test.option.failing.desc', prompt: 'Find and fix the failing tests.' },
    { id: 'edge', labelKey: 'agent.command.test.option.edge.label', descriptionKey: 'agent.command.test.option.edge.desc', prompt: 'Add tests for edge cases around the relevant code.' },
  ],
  explain: [
    { id: 'changes', labelKey: 'agent.command.explain.option.changes.label', descriptionKey: 'agent.command.explain.option.changes.desc', prompt: 'Explain the current changes.' },
    { id: 'code', labelKey: 'agent.command.explain.option.code.label', descriptionKey: 'agent.command.explain.option.code.desc', prompt: 'Explain the relevant code.' },
    { id: 'flow', labelKey: 'agent.command.explain.option.flow.label', descriptionKey: 'agent.command.explain.option.flow.desc', prompt: 'Explain how the relevant flow works end to end.' },
  ],
}

export function agentCommandOptions(command: AgentPromptCommandId | undefined): readonly AgentCommandOption[] {
  return command ? (AGENT_COMMAND_OPTIONS[command] ?? []) : []
}

/** Resolve a stored option id; only preset options with a prompt are valid persisted choices. */
export function agentCommandOption(
  command: AgentPromptCommandId | undefined,
  optionId: string | undefined,
): AgentCommandOption | undefined {
  if (!optionId) return undefined
  return agentCommandOptions(command).find(option => option.id === optionId && option.prompt.length > 0)
}

export function isAgentCommandOption(
  command: AgentPromptCommandId | undefined,
  optionId: unknown,
): optionId is string {
  return typeof optionId === 'string' && agentCommandOption(command, optionId) !== undefined
}

/** A skill chip: `path` is what the prompt points the agent at. */
export type AgentSkillRef = Pick<AgentSkillInfo, 'name' | 'path' | 'source'>

export type AgentDraft = {
  text: string
  mentions: AgentMention[]
  attachments?: AgentContextAttachment[]
  command?: AgentPromptCommandId
  /** Preset choice picked for `command`, e.g. what a review should target. */
  commandOption?: string
  skills?: AgentSkillRef[]
  /** Reply strip above the composer; cleared when the turn is sent or cancelled. */
  quote?: AgentReplyQuote
}

export function isAgentPromptCommandId(value: unknown): value is AgentPromptCommandId {
  return typeof value === 'string' && (AGENT_PROMPT_COMMANDS as readonly string[]).includes(value)
}

export function isAgentLocalCommandId(value: unknown): value is AgentLocalCommandId {
  return typeof value === 'string' && (AGENT_LOCAL_COMMANDS as readonly string[]).includes(value)
}

export function isAgentCommandId(value: unknown): value is AgentCommandId {
  return (
    isAgentPromptCommandId(value) ||
    isAgentLocalCommandId(value)
  )
}

/** Commands that inspect only; runTurn sends them with the provider's read-only mode. */
export function isReadOnlyAgentCommand(command: AgentPromptCommandId | undefined): boolean {
  return command === 'plan' || command === 'review'
}

/** Parse a slash command typed as the whole message. Local commands never carry arguments. */
export function parseAgentLocalCommand(value: string): {
  id: AgentLocalCommandId
  args: string
} | null {
  const match = /^\/([a-z][a-z-]*)(?:\s+([\s\S]*))?$/.exec(value.trim())
  if (!match || !isAgentLocalCommandId(match[1])) return null
  return { id: match[1], args: (match[2] ?? '').trim() }
}

export function isAgentSkillSource(value: unknown): value is AgentSkillSource {
  return value === 'project' || value === 'user'
}

export function isAgentSkillRef(value: unknown): value is AgentSkillRef {
  if (!value || typeof value !== 'object') return false
  const ref = value as Partial<AgentSkillRef>
  return (
    typeof ref.name === 'string' &&
    ref.name.length > 0 &&
    typeof ref.path === 'string' &&
    ref.path.length > 0 &&
    isAgentSkillSource(ref.source)
  )
}

const PLAN_INSTRUCTIONS = `
Planning mode:
This turn is strictly read-only: inspect the repository, but do not modify files or run commands with side effects.
Ask only about critical decisions that cannot be inferred. Otherwise return a complete, decision-ready plan with implementation files and steps.
After an answer, continue the same plan; ask again only if another critical decision remains.
`.trim()

const READ_ONLY_CONTINUATION = `
Read-only mode:
Answer the request; inspect as needed. Do not modify files or run commands with side effects. Implement only after the user explicitly switches to writable mode.
`.trim()

const QUESTION_PROTOCOL = `
Structured questions: inspect the repository for facts first. Ask only when the user must decide, at most once per turn; never mark status updates or unneeded confirmations as questions.
Emit one plain-text marker outside code fences, with a non-empty header and question and 2–4 options with non-empty labels and descriptions. Set multiSelect true only when multiple choices can apply; the UI allows a custom answer:
<TIDE_QUESTION>{"header":"Short title","question":"The decision needed","multiSelect":false,"options":[{"label":"Option A","description":"What this choice means"},{"label":"Option B","description":"What this choice means"}]}</TIDE_QUESTION>
`.trim()

/** The user text with the command tag, skill pointers and shared prompt guidance the CLI agent reads. */
export function buildAgentPrompt(
  draft: AgentDraft,
  readOnly = isReadOnlyAgentCommand(draft.command),
): string {
  const skills = draft.skills ?? []
  const option = agentCommandOption(draft.command, draft.commandOption)
  const text = [option?.prompt, pasteReferences(draft.text, draft.attachments)].filter(Boolean).join('\n\n')
  const body =
    draft.command === 'plan'
      ? `<plan>\n${text}\n\n${PLAN_INSTRUCTIONS}\n</plan>`
      : draft.command
        ? `<${draft.command}>\n${text}\n</${draft.command}>`
        : text
  const planning = readOnly && draft.command !== 'plan' ? `\n\n${READ_ONLY_CONTINUATION}` : ''
  const questionProtocol = `\n\n${QUESTION_PROTOCOL}`
  const prompt = `${body}${planning}${questionProtocol}`
  const lines = skills.map((skill) => `Use the skill "${skill.name}" (SKILL.md: ${skill.path}).`)
  if (lines.length === 0) return prompt
  return `${lines.join('\n')}\n\n${prompt}`
}

/**
 * A draft typed without letting the space commit the tag still works: a leading exact
 * `/command` is stripped and sent as the wrapped tag.
 */
export function normalizeAgentDraft(draft: AgentDraft): AgentDraft {
  const text = draft.text
  if (draft.command) {
    return isAgentCommandOption(draft.command, draft.commandOption)
      ? { ...draft, text }
      : { ...draft, text, commandOption: undefined }
  }
  const match = /^\/([a-z][a-z-]*)(?:[ \t]|\r?\n|$)/.exec(text)
  if (!match || !isAgentPromptCommandId(match[1])) return { ...draft, text, commandOption: undefined }
  return {
    ...draft,
    text: text.slice(match[0].length),
    command: match[1],
    commandOption: undefined,
  }
}

/** Shared by the sending gate and the on-demand draft preview. Attachment text has its own byte budget. */
export type AgentPromptContext = {
  sessionId: string | null
  compactSummary?: string
  carryContext?: string
  planning?: boolean
  permissionMode?: AgentPermissionMode
}

// Avoid allocating one array entry per character in large prompts.
function codePoints(text = '') {
  let count = 0
  for (const _ of text) count++
  return count
}

export function prepareAgentRequest(
  chat: AgentPromptContext,
  draft: AgentDraft,
  { compact = false, readOnlyOverride, transientContext }: {
    compact?: boolean; readOnlyOverride?: boolean; transientContext?: string
  } = {},
) {
  const planning = !compact && draft.command !== 'review' &&
    (draft.command === 'plan' || (readOnlyOverride !== false && chat.planning === true))
  const readOnly = planning || isReadOnlyAgentCommand(draft.command) || readOnlyOverride === true ||
    (readOnlyOverride !== false && chat.permissionMode === 'read-only')
  // Transient patches belong only to the request, never to the persisted draft or the transcript.
  const promptDraft = transientContext && readOnly
    ? { ...draft, text: draft.text + '\n\n' + transientContext } : draft
  const summary = !compact && !chat.sessionId ? chat.compactSummary : undefined
  const body = compact ? draft.text
    : buildAgentPrompt(planning ? { ...promptDraft, command: 'plan' } : promptDraft, readOnly)
  const prefix = summary ? `Previous conversation summary:\n${summary}\n\n` : ''
  const parts = {
    body: codePoints(body), summary: codePoints(prefix),
    carry: codePoints(chat.carryContext), quote: codePoints(draft.quote?.text),
  }
  const requestChars = parts.body + parts.summary + parts.carry + parts.quote
  return { planning, readOnly, requestPrompt: prefix + body, requestChars, parts, body }
}

export type ComposerTrigger = {
  kind: 'mention' | 'command' | 'skill'
  /** Start of the `@` / `/` / `$` token in the value */
  start: number
  end: number
  /** Text after the trigger character, up to the caret */
  text: string
}

const MENTION_RE = /(?:^|\s)@([^\s@]*)$/
const COMMAND_RE = /(?:^|\s)\/([a-z][a-z-]*|)$/
/** `$` must survive Chinese input: only a preceding word character suppresses the trigger */
const SKILL_RE = /(?:^|[^A-Za-z0-9_$])\$([^\s$]*)$/

function matchTrigger(
  before: string,
  caret: number,
  kind: ComposerTrigger['kind'],
  re: RegExp,
): ComposerTrigger | null {
  const match = re.exec(before)
  if (!match) return null
  const text = match[1]
  return { kind, start: caret - text.length - 1, end: caret, text }
}

/** The trigger closest to the caret wins when two patterns somehow overlap. */
export function triggerAt(value: string, caret: number): ComposerTrigger | null {
  const before = value.slice(0, caret)
  const skill = matchTrigger(before, caret, 'skill', SKILL_RE)
  // `$5` is a price, not a skill query
  const skillHit = skill && !/^\d/.test(skill.text) ? skill : null
  return [
    matchTrigger(before, caret, 'mention', MENTION_RE),
    matchTrigger(before, caret, 'command', COMMAND_RE),
    skillHit,
  ].reduce<ComposerTrigger | null>(
    (best, current) => (!best || (current && current.start > best.start) ? current : best),
    null,
  )
}

/** Filter the fixed command list; an empty query shows every command. */
export function matchCommands(query: string): AgentCommandId[] {
  const q = query.trim().toLowerCase()
  return AGENT_COMMAND_ORDER.filter((id) => !q || id.startsWith(q) || id.includes(q))
}

function skillScore(query: string, skill: AgentSkillInfo): number {
  const name = skill.name.toLowerCase()
  const description = skill.description.toLowerCase()
  let score = 0
  for (const term of query.split(/\s+/).filter(Boolean)) {
    if (name === term) score += 100
    else if (name.startsWith(term)) score += 80
    else if (name.includes(term)) score += 60
    else if (description.includes(term)) score += 20
    else return -1
  }
  return score - name.length * 0.01
}

/** Project skills first, then by name; a query ranks name hits above description hits. */
export function rankSkills(
  query: string,
  skills: AgentSkillInfo[],
  limit = 8,
): AgentSkillInfo[] {
  const q = query.trim().toLowerCase()
  const ordered = skills.slice().sort((a, b) => {
    if (a.source !== b.source) return a.source === 'project' ? -1 : 1
    return a.name.localeCompare(b.name)
  })
  if (!q) return ordered.slice(0, limit)
  return ordered
    .map((skill) => ({ skill, score: skillScore(q, skill) }))
    .filter((hit) => hit.score >= 0)
    .sort((a, b) => b.score - a.score)
    .slice(0, limit)
    .map((hit) => hit.skill)
}
