import { AgentAttachments } from './AgentAttachments'
import { AgentProviderIcon } from './AgentProviderIcon'
import { serializeInlineAttachments } from '../lib/agentContext'
import { hasUnsentDraft } from '../lib/agentRecovery'
import { expandPasteTokens, topAttachments } from '../lib/agentPaste'
import { memo, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent as ReactKeyboardEvent } from 'react'
import type { AgentItem, AgentMessage as Message } from '../store/agent'
import type { AgentMention, AgentPlanAction } from '../lib/ipc'
import { useTabs } from '../store/tabs'
import { useAgent } from '../store/agent'
import { useUi } from '../store/ui'
import { openLinkInBrowser, revealInExplorer } from '../lib/actions'
import { basename } from '../lib/paths'
import { currentLocale, useT } from '../i18n'
import { errorText } from '../lib/ipc'
import { AgentStreamText } from './AgentStreamText'
import { AgentInlineText } from './AgentInlineText'
import { AgentTurnStatus, formatMessageDateTime } from './AgentTurnStatus'
import { AgentChangeWarning, AgentTurnChanges } from './AgentTurnChanges'
import { AgentReplyActions } from './AgentReplyActions'
import { AgentSpinner } from './AgentSpinner'
import { CommandChip, SkillChip, commandOptionLabel } from './AgentTags'
import { CopyButton } from './CopyButton'
import { FileIcon } from './FileIcon'
import { Icon } from './Icon'
import { useOverflowMeasure } from './useOverflowMeasure'
import { serializeReplyQuote } from '../lib/agentReplyContext'

function openMention(root: string, mention: AgentMention) {
  // '.' is how the explorer's project row is mentioned; the reveal target is the root itself
  if (mention.isDir) revealInExplorer(root, mention.rel === '.' ? '' : mention.rel, true)
  else void useTabs.getState().openFile(root, mention.rel)
}

function MentionRow({ root, mentions }: { root: string; mentions: AgentMention[] }) {
  return (
    <div className="flex flex-wrap gap-1">
      {mentions.map((mention) => (
        <button
          key={mention.rel}
          type="button"
          onClick={() => openMention(root, mention)}
          className="flex max-w-[280px] items-center gap-1 rounded-[var(--r-row)] border border-line-soft bg-agent-block px-1 py-0.5 text-2xs text-fg/80 transition-colors duration-fast hover:bg-hover hover:text-fg"
        >
          <FileIcon name={basename(mention.rel)} isDir={mention.isDir} size={12} />
          <span className="min-w-0 whitespace-pre-wrap break-all font-mono text-2xs">{mention.rel}</span>
        </button>
      ))}
    </div>
  )
}

/** Plain-text user turn, including the command, skills, mentions and prompt. */
export function serializeUserMessage(message: Message): string {
  const parts: string[] = []
  if (message.quote) parts.push(serializeReplyQuote(message.quote))
  if (message.command) {
    const optionLabel = commandOptionLabel(message.command, message.commandOption)
    parts.push(optionLabel ? `/${message.command} · ${optionLabel}` : `/${message.command}`)
  }
  for (const skill of message.skills ?? []) parts.push(`$${skill.name} (${skill.path})`)
  for (const mention of message.mentions ?? []) parts.push(`@${mention.rel}`)
  const attachments = serializeInlineAttachments(message.text ?? '', message.attachments)
  if (attachments) parts.push(attachments)
  if (message.text) parts.push(expandPasteTokens(message.text, message.attachments))
  return parts.join('\n')
}

/** Plain-text assistant turn with every content block, tool/question details and diagnostic item. */
export function serializeAssistantMessage(message: Message): string {
  const parts: string[] = []
  for (const item of message.items ?? []) {
    if (item.type === 'tool') {
      if (item.title) parts.push(item.title)
      if (item.detail) parts.push(item.detail)
      if (item.output && !message.items?.some(part => part.type === 'tool-output' && part.toolId === item.id)) parts.push(item.output)
    } else if (item.type === 'permission') {
      parts.push([item.title, item.detail, item.text, item.permissionState].filter(Boolean).join('\n'))
    } else if (item.type === 'question') {
      const question: string[] = []
      if (item.header) question.push(item.header)
      if (item.question) question.push(item.question)
      if (item.options?.length) {
        question.push(
          item.options
            .map((option) => `${option.label}\n${option.description}`)
            .join('\n'),
        )
      }
      if (item.answer) question.push(item.answer)
      if (question.length > 0) parts.push(question.join('\n'))
    } else if (item.text) {
      parts.push(item.text)
    }
  }
  return parts.join('\n\n')
}

function ToolStatus({ status }: { status?: AgentItem['status'] }) {
  if (status === 'running') {
    return <AgentSpinner />
  }
  if (status === 'error') {
    return <Icon name="alert-circle" size={12} className="shrink-0 text-danger" />
  }
  return <Icon name="check" size={12} className="shrink-0 text-success" />
}

const itemControlClass =
  'h-[22px] w-[22px] pointer-events-none group-hover/item:pointer-events-auto group-focus-within/item:pointer-events-auto opacity-0 transition-opacity duration-fast group-hover/item:opacity-100 group-focus-within/item:opacity-100'

const userActionClass =
  'inline-flex h-[22px] w-[22px] shrink-0 items-center justify-center rounded-[var(--r-row)] text-subtle transition-colors duration-fast hover:bg-hover hover:text-fg focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-accent disabled:cursor-not-allowed disabled:opacity-40'

const optionCardShellClass = 'relative overflow-hidden rounded-popup border border-line bg-agent-block'
const optionCardHeaderClass = 'flex items-start gap-2.5 border-b border-line-soft bg-agent-field px-3 py-2.5'
const permissionShellClass = 'relative overflow-hidden rounded-popup border'
const permissionActionClass = 'flex h-7 items-center justify-center gap-1.5 rounded-inline border px-2.5 text-2xs font-medium transition-colors duration-fast disabled:cursor-not-allowed disabled:opacity-40'
const permissionAllowClass = `${permissionActionClass} border-accent ui-filled bg-accent text-accent-fg hover:opacity-90`
const permissionDenyClass = `${permissionActionClass} border-danger/30 bg-agent-field text-danger hover:border-danger/50 hover:bg-danger/10`
const optionRowBaseClass =
  'flex w-full gap-2 rounded-inline border px-2.5 py-2 text-left text-xs font-medium text-fg/85 transition-colors duration-fast disabled:cursor-not-allowed disabled:opacity-40'
const questionOptionClass = `${optionRowBaseClass} items-start border-line-soft bg-agent-field enabled:hover:border-line enabled:hover:bg-hover`
const questionOptionSelectedClass = `${optionRowBaseClass} items-start border-accent/75 bg-accent/10`
const planOptionClass = `${optionRowBaseClass} items-center border-line-soft bg-agent-field enabled:hover:border-line enabled:hover:bg-hover`
const planPrimaryOptionClass = `${optionRowBaseClass} items-center border-accent/65 bg-accent/10 enabled:hover:border-accent enabled:hover:bg-accent/20`
/** Some WebKit IMEs emit compositionend before the candidate-confirming Enter keydown. */
const COMPOSITION_ENTER_GUARD_MS = 100

/** Prefer the executable command/path over the provider's generic tool name or JSON input. */
export function toolCommand(item: AgentItem): string {
  if (item.detail) {
    try {
      const input = JSON.parse(item.detail) as Record<string, unknown>
      for (const key of ['command', 'file_path', 'path', 'filePath', 'query']) {
        if (typeof input[key] === 'string') return input[key]
      }
    } catch { if (!item.detail.trimStart().startsWith('{')) return item.detail }
  }
  return item.title ?? ''
}

export function toolPreview(text: string, lines: number): { text: string; clipped: boolean } {
  const maxChars = lines * 180
  // The card re-renders on every streamed batch; splitting a megabyte of tool output just to show the
  // first lines is wasted work. Count only the leading newlines, then slice a bounded prefix.
  const prefix = text.slice(0, maxChars * 2)
  let cursor = 0
  let newlines = 0
  while (newlines < lines) {
    const next = prefix.indexOf('\n', cursor)
    if (next < 0) break
    newlines += 1
    cursor = next + 1
  }
  const head = newlines >= lines ? prefix.slice(0, cursor) : prefix
  const chars = Array.from(head)
  const clipped = newlines >= lines || chars.length > maxChars || head.length < text.length
  const shown = chars.slice(0, maxChars).join('')
  return { text: (shown.endsWith('\n') ? shown.slice(0, -1) : shown) + (clipped ? '\n…' : ''), clipped }
}

function ToolCard({ item, separateOutput = false }: { item: AgentItem; separateOutput?: boolean }) {
  const t = useT()
  const [expanded, setExpanded] = useState(false)
  const commandRef = useRef<HTMLPreElement>(null)
  const outputRef = useRef<HTMLPreElement>(null)
  // detail/title stay referentially stable while only output streams, so the JSON parse and the command
  // preview run once per tool rather than once per batch.
  const command = useMemo(() => toolCommand(item) || t('agent.tool'), [item.detail, item.title, t])
  const input = useMemo(() => toolPreview(command, 2), [command])
  const outputText = separateOutput ? '' : item.output ?? ''
  const output = useMemo(() => toolPreview(outputText, 3), [outputText])
  const inputWrapped = useOverflowMeasure(commandRef, !expanded && !input.clipped, input.text)
  const outputWrapped = useOverflowMeasure(outputRef, !expanded && !separateOutput && !output.clipped, output.text)
  const canExpand = input.clipped || output.clipped || inputWrapped || outputWrapped ||
    Boolean(item.detail && item.detail !== command)
  return <div className="group/item min-w-0 text-xs">
    <div className="flex items-start gap-2">
      <ToolStatus status={item.status} />
      <pre ref={commandRef} className="min-w-0 flex-1 whitespace-pre-wrap break-words font-mono text-2xs text-fg/85"
        style={expanded ? undefined : { display: '-webkit-box', WebkitLineClamp: 2, WebkitBoxOrient: 'vertical', overflow: 'hidden' }}>{expanded ? command : input.text.replace(/\n…$/, '')}</pre>
      <CopyButton getText={() => [command, item.detail, item.output].filter(Boolean).join('\n\n')}
        label={t('agent.copy.toolInput')} tip={t('agent.copy.toolInput')} iconOnly className={itemControlClass} />
    </div>
    {!expanded && (input.clipped || inputWrapped) ? <div className="text-muted">…</div> : null}
    {expanded && item.detail && item.detail !== command ? <pre className="mt-1 whitespace-pre-wrap break-words font-mono text-2xs text-muted">{item.detail}</pre> : null}
    {!separateOutput && item.output ? <pre ref={outputRef} className="mt-1 whitespace-pre-wrap break-words font-mono text-2xs text-muted"
      style={expanded ? undefined : { display: '-webkit-box', WebkitLineClamp: 3, WebkitBoxOrient: 'vertical', overflow: 'hidden' }}>{expanded ? item.output : output.text.replace(/\n…$/, '')}</pre> : null}
    {!expanded && (output.clipped || outputWrapped) ? <div className="text-muted">…</div> : null}
    {canExpand ? <button type="button" aria-expanded={expanded} onClick={() => setExpanded(value => !value)}
      className="mt-1 cursor-pointer rounded-[var(--r-row)] px-1 text-2xs text-accent transition-colors duration-fast hover:bg-hover hover:text-fg">{t(expanded ? 'agent.output.collapse' : 'agent.output.expand')}</button> : null}
  </div>
}

function ToolOutputCard({ item, fullOutput }: { item: AgentItem; fullOutput?: string }) {
  const t = useT()
  const [expanded, setExpanded] = useState(false)
  const ref = useRef<HTMLPreElement>(null)
  const preview = toolPreview(item.text, 3)
  const wrapped = useOverflowMeasure(ref, !expanded && !preview.clipped, preview.text)
  if (!item.text) return null
  return <div className="group/item min-w-0 text-xs text-muted">
    <div className="flex items-start gap-2">
      <pre ref={ref} className="min-w-0 flex-1 whitespace-pre-wrap break-words font-mono text-2xs"
        style={expanded ? undefined : { display: '-webkit-box', WebkitLineClamp: 3, WebkitBoxOrient: 'vertical', overflow: 'hidden' }}>{expanded ? item.text : preview.text.replace(/\n…$/, '')}</pre>
      <CopyButton text={fullOutput ?? item.text} label={t('agent.copy.toolOutput')} tip={t('agent.copy.toolOutput')} iconOnly className={itemControlClass} />
    </div>
    {!expanded && (preview.clipped || wrapped) ? <div>…</div> : null}
    {preview.clipped || wrapped ? <button type="button" aria-expanded={expanded} onClick={() => setExpanded(value => !value)}
      className="mt-1 cursor-pointer rounded-[var(--r-row)] px-1 text-2xs text-accent transition-colors duration-fast hover:bg-hover hover:text-fg">{t(expanded ? 'agent.output.collapse' : 'agent.output.expand')}</button> : null}
  </div>
}

function PermissionCard({ chatId, item, running }: { chatId: string; item: AgentItem; running: boolean }) {
  const t = useT()
  const state = item.permissionState
  const pending = running && state === 'pending'
  const denied = state === 'denied'
  const allowed = state === 'allowed'
  const submitting = state === 'submitting'
  const expired = !denied && !allowed && !submitting && !pending
  const tone = denied ? 'border-danger/40 bg-danger/5' : allowed ? 'border-success/30 bg-success/5' : expired ? 'border-warning/30 bg-warning/5' : 'border-line bg-agent-block'
  const icon = item.title === 'command' ? 'terminal' as const : item.title === 'fileChange' ? 'pen' as const : 'settings' as const
  const iconTone = denied ? 'text-danger' : allowed ? 'text-success' : expired ? 'text-warning' : 'text-accent'
  const title = item.title === 'command' ? t('agent.permission.command') : item.title === 'fileChange' ? t('agent.permission.fileChange') : item.title === 'permissions' ? t('agent.local.permissions.label') : item.title
  const status = submitting
    ? { icon: 'spinner' as const, spin: true, tone: 'text-muted', label: t('agent.permission.waiting') }
    : allowed
      ? { icon: 'check-circle' as const, spin: false, tone: 'text-success', label: t('agent.permission.allowed') }
      : denied
        ? { icon: 'alert-circle' as const, spin: false, tone: 'text-danger', label: t('agent.permission.denied') }
        : { icon: 'clock' as const, spin: false, tone: 'text-warning', label: t('agent.permission.expired') }
  const respond = (allow: boolean) => void useAgent.getState().respondPermission(chatId, item.requestId!, allow)
  return <div className={`${permissionShellClass} ${tone}`} data-permission-state={state ?? 'pending'}>
    <div className={optionCardHeaderClass}>
      <Icon name={icon} size={13} className={`mt-0.5 shrink-0 ${iconTone}`} />
      <div className="min-w-0 flex-1">
        <div className="font-medium text-fg/90">{title}</div>
        {item.text ? <div className="mt-0.5 whitespace-pre-wrap break-words text-xs leading-relaxed text-muted">{item.text}</div> : null}
        {item.title === 'permissions' ? <div className="mt-1 text-2xs text-muted/80">{t('agent.permission.turnScope')}</div> : null}
      </div>
    </div>
    {item.detail ? <pre className="mx-3 mt-3 max-h-44 overflow-auto whitespace-pre-wrap break-words rounded-inline border border-line-soft bg-bg/60 px-2.5 py-2 font-mono text-2xs leading-relaxed text-fg/85">{item.detail}</pre> : null}
    <div className={`flex min-h-[42px] items-center gap-2 px-3 py-2.5 ${denied ? 'bg-danger/5' : ''}`}>
      {pending ? (
        <div className="ml-auto flex items-center gap-2">
          <button type="button" className={permissionDenyClass} onClick={() => respond(false)}>{t('agent.permission.deny')}</button>
          <button type="button" className={permissionAllowClass} onClick={() => respond(true)}>{t('agent.permission.allow')}</button>
        </div>
      ) : (
        <div role="status" aria-live="polite" className={`flex items-center gap-1.5 text-xs font-medium ${status.tone}`}>
          <Icon name={status.icon} size={13} className={status.spin ? 'animate-spin' : 'shrink-0'} />
          <span>{status.label}</span>
        </div>
      )}
    </div>
  </div>
}

function QuestionCard({
  chatId,
  item,
  running,
  pendingQuestionId,
}: {
  chatId: string
  item: AgentItem
  running: boolean
  pendingQuestionId: string | null
}) {
  const t = useT()
  const multi = item.multiSelect === true
  const answered = Boolean(item.answer?.trim())
  const [selected, setSelected] = useState<string[]>([])
  const [custom, setCustom] = useState('')
  const [submitting, setSubmitting] = useState(false)
  const submitted = useRef(false)
  const composing = useRef(false)
  const compositionEnter = useRef(false)
  const compositionEndedAt = useRef(-Infinity)
  const active = pendingQuestionId === item.id
  const ready = !running && item.complete !== false
  const locked = answered || submitting || !active || !ready
  // The agent often answers "this page needs a login" with the link in the question body. Offering
  // the window right here saves copying that URL into the palette just to sign in.
  const link: string | null = /https?:\/\/[^\s)>\]]+/i.exec(item.question ?? '')?.[0] ?? null
  const answerParts = multi
    ? [...selected, custom.trim()].filter(Boolean)
    : [custom.trim() || selected[0]].filter(Boolean)
  const canSubmit = !running && !locked && answerParts.length > 0

  const toggleOption = (label: string) => {
    if (locked) return
    if (multi) {
      setSelected((current) =>
        current.includes(label)
          ? current.filter((value) => value !== label)
          : [...current, label],
      )
      return
    }
    setCustom('')
    setSelected((current) => (current[0] === label ? [] : [label]))
  }

  const submit = async () => {
    if (!canSubmit || submitted.current) return
    submitted.current = true
    setSubmitting(true)
    try {
      await useAgent.getState().answerQuestion(chatId, item.id, answerParts.join('\n'))
    } catch {
      // The store reports launch errors; keep the card retryable on any rejected submission.
    } finally {
      submitted.current = false
      setSubmitting(false)
    }
  }

  const handleCustomAnswerKeyDown = (event: ReactKeyboardEvent<HTMLInputElement>) => {
    const enter = event.key === 'Enter'
    const ime = composing.current || event.nativeEvent.isComposing || event.keyCode === 229
    if (enter && ime) {
      // Candidate confirmation belongs to the IME; do not prevent its default commit.
      compositionEnter.current = true
      compositionEndedAt.current = -Infinity
      return
    }
    if (enter && performance.now() - compositionEndedAt.current < COMPOSITION_ENTER_GUARD_MS) {
      // WKWebView can emit compositionend before the keydown that confirms the candidate.
      compositionEndedAt.current = -Infinity
      event.preventDefault()
      return
    }
    if (!enter) return
    event.preventDefault()
    void submit()
  }

  return (
    <div className={optionCardShellClass}>
      <div className={optionCardHeaderClass}>
        <Icon name="message-question" size={13} className="mt-0.5 shrink-0 text-muted" />
        <div className="flex min-w-0 flex-1 flex-col gap-1">
          <div className="text-2xs font-semibold tracking-wide text-muted">{item.header}</div>
          <div className="whitespace-pre-wrap break-words text-sm leading-relaxed text-fg/90">
            {item.question}
          </div>
          {link ? (
            <button
              type="button"
              onClick={() => void openLinkInBrowser(link)}
              className="mt-0.5 flex w-fit items-center gap-1.5 rounded-inline border border-line-soft bg-agent-field px-2 py-1 text-2xs text-fg/80 transition-colors duration-fast hover:border-line hover:bg-hover hover:text-fg"
            >
              <Icon name="external" size={11} />
              {t('browser.openInWindow')}
            </button>
          ) : null}
        </div>
        {multi && ready ? (
          <span className="shrink-0 text-2xs text-muted">
            {t('agent.question.multi')}
          </span>
        ) : null}
      </div>

      {answered ? (
        <div className="flex items-start gap-2.5 bg-success/5 px-3.5 py-3">
          <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-row bg-success/10 text-success">
            <Icon name="check-circle" />
          </span>
          <div className="flex min-w-0 flex-1 flex-col gap-1">
            <div className="text-2xs font-semibold text-success">
              {t('agent.question.answered')}
            </div>
            <div className="whitespace-pre-wrap break-words rounded-row border border-success/15 bg-agent-field/70 px-3 py-2 text-sm leading-relaxed text-fg/90">
              {item.answer}
            </div>
          </div>
        </div>
      ) : ready ? (
        <div className="flex flex-col gap-1.5 px-3 pb-3 pt-0.5">
          <div
            role={multi ? 'group' : 'radiogroup'}
            aria-label={multi ? t('agent.question.multi') : t('agent.question.single')}
            className="flex flex-col gap-1.5"
          >
            {(item.options ?? []).map((option, index) => {
              const checked = selected.includes(option.label)
              return (
                <button
                  key={option.label}
                  type="button"
                  role={multi ? 'checkbox' : 'radio'}
                  aria-checked={checked}
                  disabled={locked}
                  onClick={() => toggleOption(option.label)}
                  className={checked ? questionOptionSelectedClass : questionOptionClass}
                >
                  <span
                    aria-hidden
                    className={`mt-0.5 flex h-4 w-4 shrink-0 items-center justify-center border text-[9px] font-semibold transition-colors ${
                      multi ? 'rounded-inline' : 'rounded-full'
                    } ${
                      checked ? 'border-accent bg-accent text-accent-fg' : 'border-line-soft text-muted'
                    }`}
                  >
                    {checked ? <Icon name="check" size={9} /> : String.fromCharCode(65 + index)}
                  </span>
                  <span className="flex min-w-0 flex-1 flex-col gap-0.5">
                    <span className="break-words leading-snug text-fg/85">
                      {option.label}
                    </span>
                    <span className="break-words text-2xs leading-relaxed text-muted">
                      {option.description}
                    </span>
                  </span>
                </button>
              )
            })}
          </div>

          <label className="flex items-center gap-2 rounded-inline border border-line-soft bg-agent-field px-2.5 transition-colors duration-fast focus-within:border-accent">
            <span aria-hidden className="shrink-0 text-muted">
              <Icon name="edit" size={12} />
            </span>
            <span className="sr-only">{t('agent.question.custom')}</span>
            <input
              type="text"
              value={custom}
              disabled={locked}
              placeholder={t('agent.question.customPlaceholder')}
              onChange={(event) => {
                const value = event.target.value
                setCustom(value)
                if (!multi && value.trim()) setSelected([])
              }}
              onKeyDown={handleCustomAnswerKeyDown}
              onCompositionStart={() => {
                composing.current = true
                compositionEnter.current = false
                compositionEndedAt.current = -Infinity
              }}
              onCompositionEnd={() => {
                composing.current = false
                compositionEndedAt.current = compositionEnter.current ? -Infinity : performance.now()
                compositionEnter.current = false
              }}
              onBlur={() => {
                composing.current = false
                compositionEnter.current = false
                compositionEndedAt.current = -Infinity
              }}
              className="h-8 min-w-0 flex-1 border-0 bg-transparent text-xs text-fg outline-none placeholder:text-muted disabled:cursor-not-allowed disabled:opacity-40"
            />
          </label>

          <div className="flex items-center justify-end gap-2">
            <button
              type="button"
              disabled={!canSubmit}
              onClick={() => void submit()}
              className={`flex h-8 shrink-0 items-center gap-1.5 rounded-inline border px-2.5 text-xs font-medium transition-colors duration-fast disabled:cursor-not-allowed disabled:opacity-40 ${
                canSubmit
                  ? 'border-accent ui-filled bg-accent text-accent-fg hover:opacity-90'
                  : 'border-line-soft bg-agent-block text-muted'
              }`}
            >
              <Icon name="arrow-up-right" size={12} />
              {t('agent.question.submit')}
            </button>
          </div>
        </div>
      ) : null}
    </div>
  )
}

function PlanCard({
  chatId,
  root,
  item,
  running,
}: {
  chatId: string
  root: string
  item: AgentItem
  running: boolean
}) {
  const t = useT()
  const resolved = item.resolved === true
  const [instructions, setInstructions] = useState('')
  const [submitting, setSubmitting] = useState(false)
  const submitted = useRef(false)
  const locked = running || resolved || submitting

  const handleAction = async (action: AgentPlanAction) => {
    if (locked || submitted.current) return
    submitted.current = true
    setSubmitting(true)
    try {
      await useAgent.getState().resolvePlanAction(chatId, item.id, action, instructions)
    } finally {
      submitted.current = false
      setSubmitting(false)
    }
  }

  const actions = [
    {
      action: 'implement-current',
      label: t('agent.plan.implementCurrent'),
      icon: 'play',
    },
    {
      action: 'implement-fresh',
      label: t('agent.plan.implementFresh'),
      icon: 'rotate-ccw',
    },
    {
      action: 'continue-planning',
      label: t('agent.plan.continuePlanning'),
      icon: 'message-circle',
    },
  ] as const

  return (
    <div className={optionCardShellClass}>
      <div className={optionCardHeaderClass}>
        <Icon name="list-check" size={13} className="mt-0.5 shrink-0 text-accent" />
        <div className="flex min-w-0 flex-1 flex-col gap-1">
          <div className="text-2xs font-semibold tracking-wide text-accent">
            {t('agent.plan.header')}
          </div>
          {item.text ? (
            <div className="whitespace-pre-wrap break-words text-sm leading-relaxed text-fg/90">
              <AgentStreamText root={root} text={item.text} live={running && !item.complete} />
            </div>
          ) : null}
        </div>
      </div>

      {!resolved ? (
        <div className="flex flex-col gap-1.5 px-3 pb-3 pt-0.5">
          {/* Codex plan_implementation.rs: keep official option copy/order; action IDs stay persisted. */}
          {actions.map(({ action, label, icon }, index) => (
            <button
              key={action}
              type="button"
              disabled={locked}
              onClick={() => handleAction(action)}
              className={index === 0 ? planPrimaryOptionClass : planOptionClass}
            >
              <Icon name={icon} size={12} className={`shrink-0 ${index === 0 ? 'text-accent' : 'text-muted'}`} />
              <span className="min-w-0 flex-1">{label}</span>
            </button>
          ))}
          <textarea
            value={instructions}
            onChange={event => setInstructions(event.target.value)}
            disabled={locked}
            aria-label={t('agent.plan.instructions')}
            placeholder={t('agent.plan.instructions')}
            rows={2}
            className="mt-1 w-full resize-y rounded-inline border border-line-soft bg-agent-field px-2.5 py-2 text-xs text-fg outline-none transition-colors duration-fast placeholder:text-muted focus:border-accent/50 disabled:opacity-40"
          />
        </div>
      ) : (
        <div className="flex items-center gap-2 px-3 py-2.5 text-success">
          <Icon name="check-circle" size={13} className="shrink-0" />
          <span className="text-xs font-semibold">{t('agent.plan.resolved')}</span>
        </div>
      )}
    </div>
  )
}

function ItemBody({
  chatId,
  providerLabel,
  root,
  item,
  running,
  pendingQuestionId,
  separateOutput = false,
  outputOf,
}: {
  chatId: string
  providerLabel: string
  root: string
  item: AgentItem
  running: boolean
  pendingQuestionId: string | null
  /** A separate output row follows this tool, so its own output stays collapsed there */
  separateOutput?: boolean
  /** Full output of the tool that produced a `tool-output` row */
  outputOf?: string
}) {
  const t = useT()
  switch (item.type) {
    case 'text':
      return (
        <div className="group/item relative pr-6">
          <div className="absolute right-0 top-0 z-10">
            <CopyButton
              text={item.text}
              label={t('agent.copy.text')}
              tip={t('agent.copy.text')}
              iconOnly
              className={itemControlClass}
            />
          </div>
          <AgentStreamText root={root} text={item.text} live={running && !item.complete} />
        </div>
      )
    case 'thinking':
      return <div className="group/item text-xs text-muted">
        <AgentStreamText root={root} text={item.text} live={running && !item.complete} />
      </div>
    case 'permission':
      return <PermissionCard chatId={chatId} item={item} running={running} />
    case 'tool':
      return <ToolCard item={item} separateOutput={separateOutput} />
    case 'tool-output':
      return <ToolOutputCard item={item} fullOutput={outputOf} />
    case 'question':
      return (
        <QuestionCard
          chatId={chatId}
          item={item}
          running={running}
          pendingQuestionId={pendingQuestionId}
        />
      )
    case 'plan':
      return (
        <PlanCard
          root={root}
          chatId={chatId}
          item={item}
          running={running}
        />
      )
    case 'error':
      return (
        <div className="group/item flex items-start gap-2 rounded-[var(--r-popup)] border border-danger/30 bg-danger/10 px-2.5 py-2 text-xs text-danger">
          <Icon name="alert-circle" size={13} className="mt-0.5 shrink-0" />
          <div className="min-w-0 flex-1 whitespace-pre-wrap break-words">{item.text}</div>
          <CopyButton
            text={item.text}
            label={t('agent.copy.error')}
            tip={t('agent.copy.error')}
            iconOnly
            className={itemControlClass}
          />
        </div>
      )
    case 'log':
      return (
        <details className="group/item text-xs text-muted">
          <summary className="flex cursor-pointer list-none items-center gap-1 hover:text-fg/80">
            <Icon name="terminal" size={11} />
            <span className="flex-1">{providerLabel}</span>
            <CopyButton
              text={item.text}
              label={t('agent.copy.logs')}
              tip={t('agent.copy.logs')}
              iconOnly
              className={itemControlClass}
            />
          </summary>
          <pre className="mt-1 max-h-[220px] overflow-auto whitespace-pre-wrap break-words rounded-inline bg-agent-field px-2 py-1 font-mono text-2xs leading-relaxed">
            {item.text}
          </pre>
        </details>
      )
    case 'notice':
      return (
        <div className="group/item flex min-h-[22px] items-center gap-1.5 text-xs text-muted">
          <Icon name="info" size={11} className="shrink-0" />
          <span className="min-w-0 flex-1 whitespace-pre-wrap break-words">{item.text}</span>
          <CopyButton
            text={item.text}
            label={t('agent.copy.notice')}
            tip={t('agent.copy.notice')}
            iconOnly
            className={itemControlClass}
          />
        </div>
      )
    default:
      return null
  }
}

/**
 * A streamed turn replaces one item object per event. Memoizing here keeps the other hundreds of
 * rows out of React's diff: without it every token re-renders the whole transcript.
 */
const Item = memo(ItemBody, (previous, next) =>
  previous.item === next.item &&
  previous.running === next.running &&
  previous.pendingQuestionId === next.pendingQuestionId &&
  previous.separateOutput === next.separateOutput &&
  previous.outputOf === next.outputOf &&
  previous.chatId === next.chatId &&
  previous.providerLabel === next.providerLabel &&
  previous.root === next.root,
)

/** Rows that only describe what the turn did; consecutive ones fold into one activity block. */
const ACTIVITY_TYPES = new Set<AgentItem['type']>(['thinking', 'tool', 'tool-output'])
/** Below this a run stays inline: folding two rows only adds a click. */
const FOLD_THRESHOLD = 4

/** One rendered transcript row: a single item plus the lookup results it needs. */
type Row = { id: string; item: AgentItem; separateOutput: boolean; outputOf?: string }
type RowGroup =
  | { kind: 'item'; id: string; row: Row }
  | { kind: 'activity'; id: string; rows: Row[] }

/**
 * Fold each run of reasoning/tool rows into one block. A long turn runs hundreds of commands; showing
 * them as hundreds of separate cards costs thousands of DOM nodes and dozens of layout observers, and
 * the reader only ever scans the few text answers between them. Text, questions, plans and errors stay
 * top-level: they are what the turn actually said.
 */
export function groupActivity(items: AgentItem[], previous?: { items: AgentItem[]; groups: RowGroup[] }): RowGroup[] {
  // A streaming answer replaces only the last text item. Tool/output pairs can
  // affect earlier rows, so any other edit recomputes the full grouping.
  const tail = items.at(-1)
  const last = previous?.groups.at(-1)
  if (previous && tail?.type === 'text' && last?.kind === 'item' && last.row.item.type === 'text' &&
      last.id === tail.id && previous.items.length === items.length &&
      items.every((item, i) => i === items.length - 1 || item === previous.items[i])) {
    const groups = previous.groups.slice()
    groups[groups.length - 1] = { ...last, row: { ...last.row, item: tail } }
    return groups
  }
  const outputs = new Map<string, string>()
  const withOutputRow = new Set<string>()
  for (const item of items) {
    if (item.type === 'tool' && item.output) outputs.set(item.id, item.output)
    else if (item.type === 'tool-output') withOutputRow.add(item.toolId ?? '')
  }
  const row = (item: AgentItem): Row => ({
    id: item.id,
    item,
    separateOutput: item.type === 'tool' && withOutputRow.has(item.id),
    outputOf: item.type === 'tool-output' ? outputs.get(item.toolId ?? '') : undefined,
  })
  const groups: RowGroup[] = []
  let run: Row[] = []
  const flushRun = () => {
    if (!run.length) return
    // Short runs stay inline, in their original positions.
    if (run.length < FOLD_THRESHOLD) groups.push(...run.map(entry => ({ kind: 'item' as const, id: entry.id, row: entry })))
    else groups.push({ kind: 'activity', id: `activity-${run[0].id}`, rows: run })
    run = []
  }
  for (const item of items) {
    if (ACTIVITY_TYPES.has(item.type)) {
      run.push(row(item))
      continue
    }
    flushRun()
    const entry = row(item)
    groups.push({ kind: 'item', id: entry.id, row: entry })
  }
  flushRun()
  return groups
}

/** Counts what a folded run did, so the one visible line still says something specific. */
function activitySummary(rows: Row[], t: ReturnType<typeof useT>) {
  let tools = 0
  let reasoning = 0
  let failed = 0
  for (const row of rows) {
    if (row.item.type === 'tool') {
      tools += 1
      if (row.item.status === 'error') failed += 1
    } else if (row.item.type === 'thinking') reasoning += 1
  }
  return [
    tools ? t('agent.activitySummary.tools', { count: tools }) : '',
    reasoning ? t('agent.activitySummary.reasoning', { count: reasoning }) : '',
    failed ? t('agent.activitySummary.failed', { count: failed }) : '',
  ].filter(Boolean).join(' · ')
}

/**
 * One summary line per run of reasoning/tool rows. The full list mounts only on demand; a live run
 * mounts its newest row so the folded turn costs one card instead of one per command.
 */
const ActivityGroup = memo(function ActivityGroup({
  chatId,
  providerLabel,
  root,
  rows,
  running,
  live,
  pendingQuestionId,
}: {
  chatId: string
  providerLabel: string
  root: string
  rows: Row[]
  running: boolean
  /** This is the turn's last group and the turn is still streaming. */
  live: boolean
  pendingQuestionId: string | null
}) {
  const t = useT()
  const [expanded, setExpanded] = useState(false)
  // Keep only the newest activity visible while streaming. Opening the whole run whenever a tool
  // starts made every tool boundary expand and collapse hundreds of rows, which read as flicker.
  // A tool-output row is paired with the tool that produced it so the live preview keeps context.
  const previewRows = live && !expanded
    ? rows[rows.length - 1]?.item.type === 'tool-output' ? rows.slice(-2) : rows.slice(-1)
    : []
  const open = expanded || previewRows.length > 0
  return (
    <div className="group/item min-w-0 rounded-[var(--r-row)] bg-agent-block/60 focus-within:ring-1 focus-within:ring-inset focus-within:ring-accent/50">
      <button
        type="button"
        aria-expanded={expanded}
        onClick={() => setExpanded(value => !value)}
        className="flex w-full items-center gap-1.5 px-2 py-1 text-left text-2xs text-muted transition-colors duration-fast hover:text-fg"
      >
        <Icon name={open ? 'chevron-down' : 'chevron-right'} size={11} className="shrink-0" />
        <span className="min-w-0 flex-1 truncate">{activitySummary(rows, t)}</span>
        {!expanded ? (
          <span className="shrink-0 text-subtle">{t('agent.activitySummary.show')}</span>
        ) : null}
      </button>
      {previewRows.length > 0 ? (
        <div className="flex flex-col gap-2 border-t border-line-soft px-2 py-2">
          {previewRows.map(row => <Item key={row.item.id} root={root} chatId={chatId} providerLabel={providerLabel}
            item={row.item} running={running} pendingQuestionId={pendingQuestionId}
            separateOutput={row.separateOutput} outputOf={row.outputOf} />)}
        </div>
      ) : expanded ? (
        <div className="flex flex-col gap-2 border-t border-line-soft px-2 py-2">
          {rows.map(row => <Item key={row.item.id} root={root} chatId={chatId} providerLabel={providerLabel}
            item={row.item} running={running} pendingQuestionId={pendingQuestionId}
            separateOutput={row.separateOutput} outputOf={row.outputOf} />)}
        </div>
      ) : null}
    </div>
  )
})

export const UserMessage = memo(function UserMessage({
  chatId,
  root,
  message,
}: {
  chatId: string
  root: string
  message: Message
}) {
  const t = useT()
  const locale = currentLocale()
  const [forking, setForking] = useState(false)
  const sentAtDate = new Date(message.at)
  const sentAt = Number.isFinite(sentAtDate.getTime()) ? formatMessageDateTime(message.at, locale) : ''
  const fork = () => {
    if (forking) return
    setForking(true)
    void useAgent.getState().forkChatFrom(chatId, message.id).then((id) => {
      if (!id) useUi.getState().toast(t('agent.reply.failed'), 'error')
    }).catch((error) => {
      useUi.getState().toast(errorText(error) || t('agent.reply.failed'), 'error')
    }).finally(() => setForking(false))
  }
  return (
    <div className="group/user ml-auto flex w-fit min-w-0 max-w-[85%] flex-col items-end gap-1 text-left">
      <div className="flex min-h-[22px] max-w-full flex-wrap items-center justify-end gap-x-1 gap-y-0.5 text-2xs text-muted select-none">
        <div className="pointer-events-none flex items-center gap-0.5 opacity-0 transition-opacity duration-fast group-hover/user:pointer-events-auto group-hover/user:opacity-100 group-focus-within/user:pointer-events-auto group-focus-within/user:opacity-100">
          <CopyButton
            getText={() => serializeUserMessage(message)}
            label={t('agent.copy.userTurn')}
            tip={t('agent.copy.userTurn')}
            iconOnly
            className={userActionClass}
          />
          <button
            type="button"
            aria-label={t('agent.fork.userTurn')}
            data-tip={t('agent.fork.userTurn')}
            disabled={forking}
            onClick={fork}
            className={userActionClass}
          >
            <Icon name="fork" size={13} />
          </button>
          {sentAt ? (
            <time
              dateTime={sentAtDate.toISOString()}
              className="ml-0.5 whitespace-nowrap tabular-nums text-2xs text-muted/80"
            >
              {sentAt}
            </time>
          ) : null}
        </div>
        <span className="shrink-0 font-medium">{t('agent.you')}</span>
      </div>
      <div className="min-w-0 max-w-full rounded-[var(--r-popup)] bg-agent-user px-3 py-2">
        <div className="flex min-w-0 flex-col gap-1.5">
          {message.quote ? (
            <div className="flex min-w-0 items-start gap-1.5 rounded-[var(--r-row)] border border-line-soft bg-agent-block px-2 py-1 text-2xs text-muted">
              <Icon name="reply" size={11} className="mt-0.5 shrink-0 text-accent" />
              <div className="min-w-0">
                <div className="font-medium text-fg/70">
                  {t(message.quote.author === 'assistant' ? 'agent.reply.assistant' : 'agent.you')}
                </div>
                <div className="whitespace-pre-wrap break-words" style={{ display: '-webkit-box', WebkitLineClamp: 2, WebkitBoxOrient: 'vertical', overflow: 'hidden' }}>{message.quote.text}</div>
              </div>
            </div>
          ) : null}
          {message.command || (message.skills && message.skills.length > 0) ? (
            <div className="flex flex-wrap gap-1">
              {message.command ? <CommandChip id={message.command} optionLabel={commandOptionLabel(message.command, message.commandOption)} /> : null}
              {(message.skills ?? []).map((skill) => (
                <SkillChip key={skill.path} skill={skill} />
              ))}
            </div>
          ) : null}
          {message.mentions && message.mentions.length > 0 ? (
            <MentionRow root={root} mentions={message.mentions} />
          ) : null}
          <AgentAttachments attachments={topAttachments(message.text ?? '', message.attachments)} />
          {message.text ? (
            <AgentInlineText
              text={message.text}
              attachments={message.attachments}
              className="whitespace-pre-wrap break-words text-sm leading-relaxed text-fg/90"
            />
          ) : null}
        </div>
      </div>
    </div>
  )
})

// Only the live footer needs event timestamps. History rows have no clock subscription.
const LiveTurnStatus = memo(function LiveTurnStatus({ chatId, waiting }: { chatId: string; waiting: boolean }) {
  const startedAt = useAgent(s => s.running[chatId])
  const lastEventAt = useAgent(s => s.chats[chatId]?.lastEventAt)
  return <AgentTurnStatus running waiting={waiting} startedAt={startedAt} lastEventAt={lastEventAt} />
})

function UnsentWrite({ chatId, messageId }: { chatId: string; messageId: string }) {
  const t = useT()
  const busy = useAgent(s => hasUnsentDraft(s.chatDrafts[chatId]) || s.chats[chatId]?.status === 'running')
  return <button type="button" className="self-start text-xs text-accent hover:underline disabled:text-muted"
    disabled={busy} onClick={() => useAgent.getState().restoreWriteDraft(chatId, messageId)}>
    {t(busy ? 'agent.write.restoreBusy' : 'agent.write.restore')}
  </button>
}

export const AssistantMessage = memo(function AssistantMessage({
  chatId,
  provider = '',
  providerLabel,
  root = '',
  message,
  running,
  pendingQuestionId,
  latest = false,
  openReview,
}: {
  chatId: string
  provider?: string
  providerLabel: string
  root?: string
  message: Message
  running: boolean
  pendingQuestionId: string | null
  /** The current change card stays actionable across read-only reviews */
  latest?: boolean
  openReview?: boolean
}) {
  const t = useT()
  const items = message.items ?? []
  const waiting = items.some(item => item.type === 'permission' &&
    (item.permissionState === 'pending' || item.permissionState === 'submitting'))
  // One pass instead of a scan per row: a long turn carries hundreds of tool rows.
  const previous = useRef<{ items: AgentItem[]; groups: RowGroup[] } | undefined>(undefined)
  const groups = useMemo(() => groupActivity(items, previous.current), [items])
  useLayoutEffect(() => { previous.current = running ? { items, groups } : undefined }, [items, groups, running])
  // A successful reply folds its completion line into the Orca-style action row. Failures, stops and
  // live status keep the full text because it carries recovery information.
  const hasActionRow = items.length > 0 || Boolean(message.text)
  const footerTime = hasActionRow && !running && message.completion === 'completed' &&
    message.completedAt !== undefined && Number.isFinite(message.completedAt)
  if (running && message.writePending) return null
  return (
    <div className="group/reply flex gap-2">
      {/* 22px box = one 22px reply line: the avatar centre and the first line centre coincide */}
      <div className="flex h-[22px] w-[22px] shrink-0 items-center justify-center text-accent">
        <AgentProviderIcon provider={provider} size={13} className="text-accent" />
      </div>
      <div className="relative flex min-w-0 flex-1 flex-col gap-2 pr-5">
        {groups.map((group, index) => group.kind === 'activity' ? (
          <ActivityGroup key={group.id} chatId={chatId} providerLabel={providerLabel} root={root}
            rows={group.rows} running={running} live={running && index === groups.length - 1}
            pendingQuestionId={pendingQuestionId} />
        ) : (
          <Item key={group.id} root={root} chatId={chatId} providerLabel={providerLabel} item={group.row.item}
            running={running} pendingQuestionId={pendingQuestionId} separateOutput={group.row.separateOutput}
            outputOf={group.row.outputOf} />
        ))}
        {message.changeWarning && <AgentChangeWarning root={root} reason={message.changeWarning} />}
        {message.changes ? (
          <AgentTurnChanges
            chatId={chatId}
            root={root}
            messageId={message.id}
            changes={message.changes}
            incomplete={!!message.changeWarning}
            latest={latest && !running}
            openReview={openReview}
          />
        ) : null}
        {message.writePending && message.completion === 'stopped' ? (
          <UnsentWrite chatId={chatId} messageId={message.id} />
        ) : running ? (
          <LiveTurnStatus chatId={chatId} waiting={waiting} />
        ) : footerTime ? null : (
          <AgentTurnStatus
            completion={message.completion}
            durationMs={message.durationMs}
            completedAt={message.completedAt}
            waiting={waiting}
            running={false}
          />
        )}
        {hasActionRow && !running ? (
          <AgentReplyActions
            chatId={chatId}
            message={message}
            chatProvider={provider}
            getText={() => serializeAssistantMessage(message)}
          />
        ) : null}
      </div>
    </div>
  )
})
