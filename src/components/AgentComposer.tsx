import { type ReactNode, type RefObject, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { errorText, type AgentContextAttachment, type AgentMention, type AgentPermissionMode, type DirEntryInfo } from '../lib/ipc'
import { AgentAttachments } from './AgentAttachments'
import type { AgentCommandId, AgentPromptCommandId, AgentSkillRef, ComposerTrigger } from '../lib/agentCommand'
import {
  isAgentPromptCommandId,
  matchCommands,
  normalizeAgentDraft,
  rankSkills,
  triggerAt,
} from '../lib/agentCommand'
import { basename } from '../lib/paths'
import { mentionDirectory, rankMentionCandidates, type MentionCandidate } from '../lib/agentMentions'
import { readDirectoryEntries, readWorkspaceEntry } from '../lib/workspaceEntries'
import { contextBytes } from '../lib/agentContext'
import { useFileIndex } from '../store/fileIndex'
import { useAgent } from '../store/agent'
import { useWorkspace } from '../store/workspace'
import { useUi } from '../store/ui'
import {
  AGENT_COMPOSER_MAX_HEIGHT,
  AGENT_COMPOSER_MIN_HEIGHT,
  useSettings,
} from '../store/settings'
import { useT } from '../i18n'
import { FileIcon } from './FileIcon'
import { Icon } from './Icon'
import { AgentPicker, EffortPicker, ModelPicker, PermissionPicker, CustomProviderPicker } from './AgentPickers'
import { COMMAND_DESCRIPTIONS, CommandChip, SkillChip, commandLabel } from './AgentTags'

type Props = {
  root: string
  /** Frame the complete composer in the initial conversation layout. */
  outlined?: boolean
  contextUsage?: ReactNode
  /** Content below the conversation header; suggestions stay inside this area. */
  popupBoundaryRef?: RefObject<HTMLDivElement | null>
  draft: string
  mentions: AgentMention[]
  attachments?: AgentContextAttachment[]
  onRemoveAttachment?: (id: string) => void
  command?: AgentPromptCommandId
  skills: AgentSkillRef[]
  provider: string
  /** Saved endpoint the chat spawns under; its models replace the CLI catalog in the pickers */
  customProviderId?: string
  onCustomProvider?: (id: string | null) => void
  model: string
  effort: string
  permissionMode?: AgentPermissionMode
  onPermission?: (mode: AgentPermissionMode) => void
  running: boolean
  disabled?: boolean
  /** An unanswered structured question owns the next turn */
  pendingQuestion?: boolean
  /** A completed plan needs an explicit next action before sending or draining the queue. */
  pendingPlan?: boolean
  /** The loaded plan card can be continued with the composer draft. */
  canContinuePlan?: boolean
  /** The current agent is missing: keep the agent picker usable so the user can switch */
  blocked?: boolean
  /** Bumped when the panel opens or the active chat changes: the textarea takes focus */
  autoFocusKey?: number | string
  /** Chats keep the agent that started them: hide the picker there */
  showAgentPicker?: boolean
  onDraft: (text: string) => void
  onMentions: (mentions: AgentMention[]) => void
  onCommand: (command: AgentPromptCommandId | undefined) => void
  onSkills: (skills: AgentSkillRef[]) => void
  /** A long clipboard snapshot accepted into the draft; false keeps native paste. */
  onPasteText?: (text: string) => boolean
  onProvider: (id: string) => void
  onModel: (id: string) => void
  onEffort: (id: string) => void
  onSend: () => void
  onStop: () => void
}

function MentionChip({
  root,
  mention,
  onRemove,
}: {
  root: string
  mention: AgentMention
  onRemove: () => void
}) {
  const t = useT()
  // The workspace root itself is mentioned as "."; show its folder name instead
  const label = mention.rel === '.' ? basename(root) : mention.rel
  return (
    <span className="flex max-w-[240px] items-center gap-1 rounded-[var(--r-row)] border border-line-soft bg-panel-alt py-0.5 pl-1 pr-0.5 text-xs">
      <FileIcon name={basename(label)} isDir={mention.isDir} size={13} />
      <span className="min-w-0 truncate font-mono text-[11px] text-fg/80">{label}</span>
      <button
        type="button"
        aria-label={t('agent.mentionRemove')}
        onClick={onRemove}
        className="flex h-4 w-4 items-center justify-center rounded-[3px] text-muted/70 hover:bg-hover hover:text-fg"
      >
        <Icon name="close" size={10} />
      </button>
    </span>
  )
}

const clamp = (value: number, min: number, max: number) =>
  Math.min(max, Math.max(min, value))

const POPUP_MAX_HEIGHT = 260
const COMMAND_PICKER_LIMIT = 8
const PASTE_CHIP_BYTES = 800

function shouldCapturePaste(text: string): boolean {
  return Boolean(text.trim()) && (/[\r\n]/.test(text) || contextBytes(text) >= PASTE_CHIP_BYTES)
}

function composerMaxHeight() {
  return Math.max(
    AGENT_COMPOSER_MIN_HEIGHT,
    Math.round(Math.min(AGENT_COMPOSER_MAX_HEIGHT, window.innerHeight * 0.5)),
  )
}

/**
 * A chat tab input: command / skill / mention chips, `@` / `/` / `$` pickers,
 * agent/model/complexity picks and one send/stop slot.
 */
export function AgentComposer({
  root,
  outlined = false,
  contextUsage,
  popupBoundaryRef,
  draft,
  mentions,
  attachments,
  onRemoveAttachment,
  command,
  skills,
  provider,
  customProviderId,
  onCustomProvider,
  model,
  effort,
  permissionMode = 'workspace-write',
  onPermission,
  running,
  disabled,
  pendingQuestion,
  pendingPlan,
  canContinuePlan,
  blocked,
  autoFocusKey,
  showAgentPicker = true,
  onDraft,
  onMentions,
  onCommand,
  onSkills,
  onPasteText,
  onProvider,
  onModel,
  onEffort,
  onSend,
  onStop,
}: Props) {
  const t = useT()
  const composingRef = useRef(false)
  const compositionEndedAt = useRef(-Infinity)
  const textareaRef = useRef<HTMLTextAreaElement>(null)
  const composerRef = useRef<HTMLDivElement>(null)
  const popupRef = useRef<HTMLDivElement>(null)
  const [popupMaxHeight, setPopupMaxHeight] = useState(POPUP_MAX_HEIGHT)
  const [trigger, setTrigger] = useState<ComposerTrigger | null>(null)
  const selectionRef = useRef({ root, draft, trigger })
  selectionRef.current = { root, draft, trigger }
  const pickingMentionRef = useRef(false)
  const [directoryEntries, setDirectoryEntries] = useState<{ root: string; rel: string; entries: DirEntryInfo[] } | null>(null)
  const [highlight, setHighlight] = useState(0)
  const agentComposerHeight = useSettings((s) => s.agentComposerHeight)
  const [maxComposerHeight, setMaxComposerHeight] = useState(composerMaxHeight)
  const index = useFileIndex((s) => (root ? s.byRoot[root] : undefined))
  const tree = useWorkspace(s => s.roots.find(node => node.id === root)?.tree)
  const skillCatalog = useAgent((s) => (root ? s.skillsByRoot[root] : undefined))
  const skillsLoading = useAgent((s) => (root ? s.skillsLoading[root] : false))

  useEffect(() => {
    if (root) void useFileIndex.getState().ensure(root)
  }, [root])

  // A chat tab mounts this on switch; autoFocusKey refocuses after an explicit open
  useEffect(() => {
    textareaRef.current?.focus()
  }, [])

  useEffect(() => {
    if (autoFocusKey === undefined) return
    textareaRef.current?.focus()
  }, [autoFocusKey])

  // Display-only clamp: a height saved in a larger window is restored when the window grows again.
  useEffect(() => {
    const updateMaxHeight = () => setMaxComposerHeight(composerMaxHeight())
    updateMaxHeight()
    window.addEventListener('resize', updateMaxHeight)
    return () => window.removeEventListener('resize', updateMaxHeight)
  }, [])

  const effectiveComposerHeight = clamp(agentComposerHeight, AGENT_COMPOSER_MIN_HEIGHT, maxComposerHeight)

  // The persisted height is the minimum; content grows the textarea until it scrolls at the window cap.
  useLayoutEffect(() => {
    const el = textareaRef.current
    if (!el) return
    el.style.height = '0px'
    el.style.height = `${clamp(el.scrollHeight, effectiveComposerHeight, maxComposerHeight)}px`
  }, [draft, effectiveComposerHeight, maxComposerHeight])

  // Skills are scanned lazily: most chats never open the `$` picker
  useEffect(() => {
    if (trigger?.kind === 'skill' && root) void useAgent.getState().loadSkills(root)
  }, [trigger?.kind, root])

  const directory = trigger?.kind === 'mention' ? mentionDirectory(trigger.text) : null
  useEffect(() => {
    if (!root || directory === null) return
    let current = true
    void readDirectoryEntries(root, directory, () => current).then(entries => {
      if (current) setDirectoryEntries({ root, rel: directory, entries })
    }).catch(() => {
      if (current) setDirectoryEntries(null)
    })
    return () => { current = false }
  }, [root, directory])

  const mentionHits = useMemo(() => {
    if (trigger?.kind !== 'mention' || directory === null) return []
    const entries = Object.values(tree ?? {}).flatMap(state => state.entries)
    if (directoryEntries?.root === root && directoryEntries.rel === directory) entries.push(...directoryEntries.entries)
    return rankMentionCandidates(trigger.text, index?.files ?? [], entries)
  }, [trigger, directory, index, tree, directoryEntries, root])

  const commandHits = useMemo(
    () => (trigger?.kind === 'command' ? matchCommands(trigger.text) : []),
    [trigger],
  )

  const skillHits = useMemo(
    () =>
      trigger?.kind === 'skill' ? rankSkills(trigger.text, skillCatalog ?? []) : [],
    [trigger, skillCatalog],
  )

  useEffect(() => {
    const active = popupRef.current
      ?.querySelector<HTMLElement>(`[data-candidate-index="${highlight}"]`)
    active?.scrollIntoView?.({ block: 'nearest' })
  }, [trigger, highlight, mentionHits, skillHits, popupMaxHeight])

  useEffect(() => {
    setHighlight(0)
  }, [trigger?.kind, trigger?.text])

  useEffect(() => () => { selectionRef.current = { root: '', draft: '', trigger: null } }, [])

  const focusAt = (position: number) => {
    requestAnimationFrame(() => {
      const el = textareaRef.current
      if (!el) return
      el.focus()
      el.setSelectionRange(position, position)
    })
  }

  const removeToken = (token: ComposerTrigger) =>
    draft.slice(0, token.start) + draft.slice(token.end)

  const pickMention = async (hit: MentionCandidate) => {
    if (!trigger || trigger.kind !== 'mention' || pickingMentionRef.current) return
    const selection = selectionRef.current
    const current = () => selectionRef.current.root === selection.root &&
      selectionRef.current.draft === selection.draft && selectionRef.current.trigger === selection.trigger
    pickingMentionRef.current = true
    try {
      if (hit.isDir) {
        const entry = await readWorkspaceEntry(root, hit.path, current)
        if (!current()) return
        if (!entry?.isDir || entry.isSymlink) {
          useUi.getState().toast(t('error.io.notFound', { path: hit.path }), 'error')
          return
        }
      }
      if (!current()) return
      onDraft(removeToken(trigger))
      if (!mentions.some(mention => mention.rel === hit.path)) {
        onMentions([...mentions, { rel: hit.path, isDir: hit.isDir }])
      }
      focusAt(trigger.start)
      setTrigger(null)
    } catch (error) {
      if (current()) useUi.getState().toast(errorText(error), 'error')
    } finally {
      pickingMentionRef.current = false
    }
  }

  const pickCommand = (id: AgentCommandId) => {
    if (!trigger || trigger.kind !== 'command') return
    if (isAgentPromptCommandId(id)) {
      onCommand(id)
      onDraft(removeToken(trigger))
      focusAt(trigger.start)
    } else {
      onCommand(undefined)
      onDraft('/' + id + ' ' + removeToken(trigger).trim())
      focusAt(id.length + 2)
    }
    setTrigger(null)
  }

  const pickSkill = (skill: AgentSkillRef) => {
    if (!trigger || trigger.kind !== 'skill') return
    if (!skills.some((item) => item.path === skill.path)) {
      onSkills([...skills, { name: skill.name, path: skill.path, source: skill.source }])
    }
    onDraft(removeToken(trigger))
    focusAt(trigger.start)
    setTrigger(null)
  }

  const showPopup =
    trigger?.kind === 'mention'
      ? mentionHits.length > 0
      : trigger?.kind === 'command'
        ? commandHits.length > 0
        : trigger?.kind === 'skill'

  const popupCount =
    trigger?.kind === 'mention'
      ? mentionHits.length
      : trigger?.kind === 'command'
        ? commandHits.length
        : skillHits.length

  useLayoutEffect(() => {
    if (!showPopup) return
    const composer = composerRef.current
    const boundary = popupBoundaryRef?.current
    if (!composer) return
    const measure = () => {
      const top = Math.max(0, boundary?.getBoundingClientRect().top ?? 0)
      // The overlay ends 4px above the composer and keeps another 4px below the header.
      setPopupMaxHeight(Math.max(0, Math.min(POPUP_MAX_HEIGHT, composer.getBoundingClientRect().top - top - 8)))
    }
    measure()
    const observer = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(measure)
    observer?.observe(composer)
    if (boundary) observer?.observe(boundary)
    window.addEventListener('resize', measure)
    window.addEventListener('scroll', measure, true)
    return () => {
      observer?.disconnect()
      window.removeEventListener('resize', measure)
      window.removeEventListener('scroll', measure, true)
    }
  }, [showPopup, popupBoundaryRef, outlined, draft, mentions, attachments, skills, command, effectiveComposerHeight, maxComposerHeight])

  // `/plan` typed without committing the chip still counts as a command, not as text.
  // A pending plan may only send when the loaded card can be continued and the draft has real content.
  const pending = normalizeAgentDraft({ text: draft, mentions, command, skills })
  const hasContent =
    Boolean(pending.text.trim()) ||
    (pending.skills?.length ?? 0) > 0 ||
    (pending.attachments?.length ?? 0) > 0
  const canSend =
    (hasContent || (!pendingPlan && pending.command === 'plan')) &&
    Boolean(root) &&
    Boolean(provider) &&
    !disabled &&
    !blocked &&
    !pendingQuestion &&
    (!pendingPlan || canContinuePlan === true)

  const sendTip = pendingQuestion
    ? t('agent.question.pendingHint')
    : pendingPlan
      ? t(canContinuePlan ? 'agent.plan.continueAction' : 'agent.plan.pendingHint')
      : running
        ? t('agent.queue.send')
        : t('agent.send')

  return (
    <div ref={composerRef} className={`relative flex min-w-0 flex-col gap-1.5 ${outlined ? 'rounded-[var(--r-popup)] border border-accent bg-panel p-3' : ''}`}>
      <AgentAttachments attachments={attachments} onRemove={onRemoveAttachment} />
      {command || skills.length > 0 || mentions.length > 0 ? (
        <div className="flex flex-wrap gap-1">
          {command ? <CommandChip id={command} onRemove={() => onCommand(undefined)} /> : null}
          {skills.map((skill) => (
            <SkillChip
              key={skill.path}
              skill={skill}
              onRemove={() => onSkills(skills.filter((item) => item.path !== skill.path))}
            />
          ))}
          {mentions.map((mention) => (
            <MentionChip
              key={mention.rel}
              root={root}
              mention={mention}
              onRemove={() => onMentions(mentions.filter((item) => item.rel !== mention.rel))}
            />
          ))}
        </div>
      ) : null}

      {showPopup && trigger ? (
        // Keep suggestions out of the composer flow so opening a picker cannot resize the chat footer.
        <div ref={popupRef} data-agent-suggestions className="absolute bottom-full left-0 z-20 mb-1 flex w-full flex-col overflow-hidden rounded-[var(--r-popup)] border border-line-soft bg-panel py-1 shadow-popup"
          style={{ maxHeight: popupMaxHeight, visibility: popupMaxHeight > 0 ? undefined : 'hidden' }}>
          <div className="shrink-0 px-2.5 pb-1 pt-0.5 text-2xs text-muted">
            {trigger.kind === 'mention'
              ? t('agent.mentionPick')
              : trigger.kind === 'command'
                ? t('agent.command.pick')
                : t('agent.skill.pick')}
          </div>

          <div className="min-h-0 overflow-y-auto" style={{ maxHeight: trigger.kind === 'command' ? COMMAND_PICKER_LIMIT * 28 : undefined }}>
            {trigger.kind === 'mention'
              ? mentionHits.map((hit, i) => (
                  <button
                    key={hit.path}
                    type="button"
                    data-candidate-index={i}
                    onMouseDown={(e) => {
                      e.preventDefault()
                      void pickMention(hit)
                    }}
                    className={`flex h-6 w-full items-center gap-1.5 px-2 text-left text-xs ${
                      i === highlight ? 'bg-row-selected text-fg' : 'text-fg/80 hover:bg-hover'
                    }`}
                  >
                    <FileIcon name={hit.name} isDir={hit.isDir} size={13} />
                    <span className="truncate font-mono text-[11px]">{hit.path}{hit.isDir ? '/' : ''}</span>
                  </button>
                ))
              : null}

            {trigger.kind === 'command'
              ? commandHits.map((id, i) => (
                  <button
                    key={id}
                    type="button"
                    data-candidate-index={i}
                    onMouseDown={(e) => {
                      e.preventDefault()
                      pickCommand(id)
                    }}
                    className={`flex h-7 w-full items-center gap-2 px-2 text-left text-xs ${
                      i === highlight ? 'bg-row-selected text-fg' : 'text-fg/80 hover:bg-hover'
                    }`}
                  >
                    <Icon name="command" size={12} className="shrink-0 text-accent" />
                    <span className="shrink-0 font-mono text-[11px]">/{id}</span>
                    <span className="min-w-0 flex-1 truncate text-2xs text-muted">
                      {commandLabel(id)}
                      {' · '}
                      {t(COMMAND_DESCRIPTIONS[id])}
                    </span>
                  </button>
                ))
              : null}

            {trigger.kind === 'skill' ? (
              skillsLoading ? (
                <div className="flex items-center gap-1.5 px-2.5 py-2 text-2xs text-muted">
                  <Icon name="spinner" size={11} className="animate-spin" />
                  {t('agent.skill.loading')}
                </div>
              ) : skillHits.length === 0 ? (
                <div className="px-2.5 py-2 text-2xs text-muted">{t('agent.skill.empty')}</div>
              ) : (
                skillHits.map((skill, i) => (
                  <button
                    key={skill.path}
                    type="button"
                    data-candidate-index={i}
                    onMouseDown={(e) => {
                      e.preventDefault()
                      pickSkill(skill)
                    }}
                    className={`flex w-full items-center gap-2 px-2 py-1 text-left ${
                      i === highlight ? 'bg-row-selected text-fg' : 'text-fg/80 hover:bg-hover'
                    }`}
                  >
                    <Icon name="sparkle" size={12} className="shrink-0 text-accent" />
                    <span className="flex min-w-0 flex-1 flex-col">
                      <span className="truncate font-mono text-[11px] text-fg/90">{skill.name}</span>
                      <span className="truncate text-2xs text-muted">{skill.description}</span>
                    </span>
                    <span className="shrink-0 rounded-[var(--r-row)] border border-line-soft px-1 text-2xs text-muted">
                      {skill.source === 'project'
                        ? t('agent.skill.project')
                        : t('agent.skill.user')}
                    </span>
                  </button>
                ))
              )
            ) : null}
          </div>
        </div>
      ) : null}

      <div className="relative flex flex-col">
        <textarea
          ref={textareaRef}
          value={draft}
          disabled={disabled}
          spellCheck={false}
          placeholder={
            disabled
              ? ''
              : pendingQuestion
                ? t('agent.question.pendingHint')
                : pendingPlan
                  ? t(canContinuePlan ? 'agent.plan.continuePlaceholder' : 'agent.plan.pendingHint')
                  : t('agent.composer.placeholder')
          }
          onChange={(e) => {
            const value = e.target.value
            onDraft(value)
            if (!composingRef.current) setTrigger(triggerAt(value, e.target.selectionStart ?? value.length))
          }}
          onPaste={(event) => {
            if (disabled || (event.clipboardData.files?.length ?? 0) > 0) return
            const text = event.clipboardData.getData('text/plain')
            if (!shouldCapturePaste(text) || !onPasteText?.(text)) return
            event.preventDefault()
            setTrigger(null)
          }}
          onCompositionStart={() => { composingRef.current = true; setTrigger(null) }}
          onCompositionEnd={() => { composingRef.current = false; compositionEndedAt.current = performance.now() }}
          onBlur={() => { composingRef.current = false; setTrigger(null) }}
          onKeyDown={(e) => {
            // WebKit can emit compositionend before the confirming Enter keydown.
            const composing = composingRef.current || e.nativeEvent.isComposing || e.nativeEvent.keyCode === 229
            if (composing) { e.stopPropagation(); return }
            if (e.key === 'Enter' && performance.now() - compositionEndedAt.current < 80) { e.preventDefault(); return }
            if (e.key === 'Enter' && e.repeat) { e.preventDefault(); return }
            if (e.key === 'Escape' && trigger) {
              e.preventDefault()
              e.stopPropagation()
              setTrigger(null)
              return
            }
            if (
              trigger &&
              popupCount > 0 &&
              (e.key === 'ArrowDown' || e.key === 'ArrowUp')
            ) {
              e.preventDefault()
              setHighlight((current) => {
                const next = e.key === 'ArrowDown' ? current + 1 : current - 1
                return (next + popupCount) % popupCount
              })
              return
            }
            if (!composing && e.key === 'Enter' && (e.metaKey || e.ctrlKey)) {
              e.preventDefault()
              if (canSend) onSend()
              return
            }
            // A space after an exact command, or after picking a skill, commits the chip
            if (!composing && e.key === ' ' && trigger) {
              if (trigger.kind === 'command' && isAgentPromptCommandId(trigger.text)) {
                e.preventDefault()
                pickCommand(trigger.text)
                return
              }
              if (trigger.kind === 'skill' && trigger.text.length > 0 && skillHits.length > 0) {
                e.preventDefault()
                const hit = skillHits[Math.min(highlight, skillHits.length - 1)]
                if (hit) pickSkill(hit)
                return
              }
            }
            if (!composing && trigger && popupCount > 0 && e.key === 'Enter' && !e.shiftKey) {
              e.preventDefault()
              if (trigger.kind === 'command') {
                const hit = commandHits[Math.min(highlight, commandHits.length - 1)]
                if (hit) pickCommand(hit)
              } else if (trigger.kind === 'skill') {
                const hit = skillHits[Math.min(highlight, skillHits.length - 1)]
                if (hit) pickSkill(hit)
              } else {
                const hit = mentionHits[Math.min(highlight, mentionHits.length - 1)]
                if (hit) void pickMention(hit)
              }
              return
            }
            if (e.key === 'Enter' && !e.shiftKey) {
              e.preventDefault()
              if (canSend) onSend()
              return
            }
            if (e.key === 'Backspace' && !draft) {
              if (mentions.length > 0) {
                e.preventDefault()
                onMentions(mentions.slice(0, -1))
                return
              }
              if (skills.length > 0) {
                e.preventDefault()
                onSkills(skills.slice(0, -1))
                return
              }
              if (command) {
                e.preventDefault()
                onCommand(undefined)
                return
              }
            }
          }}
          style={{ height: effectiveComposerHeight, maxHeight: maxComposerHeight }}
          className="w-full resize-none overflow-y-auto bg-transparent py-1 text-sm leading-relaxed text-fg outline-none placeholder:text-muted/60 disabled:cursor-not-allowed"
        />
      </div>

      <div className="flex min-w-0 items-center gap-0.5">
        <div className="flex min-w-0 flex-1 items-center gap-0.5">
          {showAgentPicker ? (
            <AgentPicker value={provider} onPick={onProvider} disabled={running || disabled} />
          ) : null}
          <CustomProviderPicker
            provider={provider}
            value={customProviderId}
            onPick={onCustomProvider ?? (() => {})}
            disabled={running || disabled || blocked}
          />
          <ModelPicker
            provider={provider}
            customProviderId={customProviderId}
            value={model}
            onPick={onModel}
            disabled={running || disabled || blocked}
          />
          <span className="min-w-0 max-w-full shrink-0">
            <EffortPicker
              provider={provider}
              customProviderId={customProviderId}
              model={model}
              value={effort}
              onPick={onEffort}
              disabled={running || disabled || blocked}
            />
          </span>
          {onPermission ? (
            <PermissionPicker provider={provider} value={permissionMode} onPick={onPermission}
              disabled={running || disabled || blocked} />
          ) : null}
        </div>
        <div className="ml-auto flex shrink-0 items-center gap-1">
          {contextUsage}
          {running ? (
            <button
              type="button"
              onClick={onStop}
              data-tip={t('agent.stopHint')}
              aria-label={t('agent.stopHint')}
              className="flex h-7 w-7 shrink-0 items-center justify-center rounded-[var(--r-control)] border border-line-soft text-muted transition-colors duration-fast hover:border-line hover:bg-hover hover:text-fg"
            >
              <Icon name="stop" size={14} className="text-danger" />
            </button>
          ) : null}
          <button
            type="button"
            onClick={onSend}
            disabled={!canSend}
            data-tip={t('agent.composer.sendHint')}
            aria-label={sendTip}
            className="flex h-7 w-7 shrink-0 items-center justify-center rounded-[var(--r-control)] bg-accent text-accent-fg transition-opacity duration-fast hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-35"
          >
            <Icon name="send" size={14} />
          </button>
        </div>
      </div>
    </div>
  )
}
