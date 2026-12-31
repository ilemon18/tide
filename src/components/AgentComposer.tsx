import { AgentVoiceSettings } from './AgentVoiceSettings'
import { AgentVoiceInput } from './AgentVoiceInput'
import { useVoiceInput } from '../lib/useVoiceInput'
import { registerCommandHandlers } from '../lib/commandRuntime'
import { useMemoryProfile } from '../lib/useMemoryProfile'
import { budget } from '../lib/memoryBudget'
import type { VoiceRange } from './AgentComposerEditor'
import { type ReactNode, type RefObject, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { AgentComposerEditor, type AgentComposerEditorHandle } from './AgentComposerEditor'
import { errorText, type AgentContextAttachment, type AgentMention, type AgentPermissionMode, type DirEntryInfo } from '../lib/ipc'
import { AgentAttachments, isImageAttachment } from './AgentAttachments'
import type { AgentCommandId, AgentCommandOption, AgentPromptCommandId, AgentSkillRef, ComposerTrigger } from '../lib/agentCommand'
import {
  prepareAgentRequest,
  agentCommandOptions,
  isAgentPromptCommandId,
  matchCommands,
  normalizeAgentDraft,
  rankSkills,
  triggerAt,
} from '../lib/agentCommand'
import { basename } from '../lib/paths'
import { mentionDirectory, createMentionIndex, type MentionCandidate } from '../lib/agentMentions'
import { readDirectoryEntries, readWorkspaceEntry } from '../lib/workspaceEntries'
import { contextBytes } from '../lib/agentContext'
import { hasAgentDraftContent, topAttachments } from '../lib/agentPaste'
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
import { AgentPicker, ModelReasoningPicker, PermissionPicker, CustomProviderPicker } from './AgentPickers'
import { COMMAND_DESCRIPTIONS, CommandChip, SkillChip, commandLabel, commandOptionLabel } from './AgentTags'
import { useAgentDropHover } from '../lib/agentDrop'

const roundActionButton = 'flex h-8 w-8 shrink-0 items-center justify-center rounded-full p-1.5'
const subActionButton = `${roundActionButton} bg-agent-block text-muted transition-colors duration-fast enabled:hover:bg-danger/10 enabled:active:bg-danger/15`
const primaryActionButton = `${roundActionButton} ui-filled bg-accent text-accent-fg transition-opacity duration-fast enabled:hover:opacity-90 enabled:active:opacity-80 disabled:cursor-not-allowed disabled:opacity-40`

type Props = {
  root: string
  /** Chat this composer writes to; marks the native file-drop zone for this tab. */
  dropChatId: string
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
  commandOption?: string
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
  queueState?: 'paused' | 'pending'
  disabled?: boolean
  /** An unanswered structured question owns the next turn */
  pendingQuestion?: boolean
  /** A completed plan needs an explicit next action before sending or draining the queue. */
  pendingPlan?: boolean
  /** The loaded plan card can be continued with the composer draft. */
  canContinuePlan?: boolean
  /** The current agent is missing: keep the agent picker usable so the user can switch */
  blocked?: boolean
  blockedReason?: string
  /** Bumped when the panel opens or the active chat changes: the editor takes focus */
  autoFocusKey?: number | string
  /** Chats keep the agent that started them: hide the picker there */
  showAgentPicker?: boolean
  onDraft: (text: string) => void
  onMentions: (mentions: AgentMention[]) => void
  /** `option` is the chosen preset for commands with options; omitted clears it. */
  onCommand: (command: AgentPromptCommandId | undefined, option?: string) => void
  onSkills: (skills: AgentSkillRef[]) => void
/** Capture a clipboard snapshot at the caret; null inserts the plain-text paste. */
  onPasteText?: (text: string, from: number, to: number) => { token: string; text: string } | null
  onRemovePastedText?: (id: string) => void
  /** A pasted image: stored outside the draft, so it never enters the editor text. Dropped files
   * arrive through the window's native drop handler, not through the editor. */
  onAttachFile?: (file: File) => Promise<boolean>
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
    <span className="flex max-w-[240px] items-center gap-1 rounded-[var(--r-row)] border border-line-soft bg-agent-block py-0.5 pl-1 pr-0.5 text-xs">
      <FileIcon name={basename(label)} isDir={mention.isDir} size={13} />
      <span className="min-w-0 truncate font-mono text-2xs text-fg/80">{label}</span>
      <button
        type="button"
        aria-label={t('agent.mentionRemove')}
        onClick={onRemove}
        className="flex h-4 w-4 items-center justify-center rounded-inline text-muted/70 hover:bg-hover hover:text-fg"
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
  dropChatId,
  outlined = false,
  contextUsage,
  popupBoundaryRef,
  draft,
  mentions,
  attachments,
  onRemoveAttachment,
  command,
  commandOption,
  skills,
  provider,
  customProviderId,
  onCustomProvider,
  model,
  effort,
  permissionMode = 'workspace-write',
  onPermission,
  running,
  queueState,
  disabled,
  pendingQuestion,
  pendingPlan,
  canContinuePlan,
  blocked,
  blockedReason,
  autoFocusKey,
  showAgentPicker = true,
  onDraft,
  onMentions,
  onCommand,
  onSkills,
  onPasteText,
  onRemovePastedText,
  onAttachFile,
  onProvider,
  onModel,
  onEffort,
  onSend,
  onStop,
}: Props) {
  const t = useT()
  const composingRef = useRef(false)
  const editorRef = useRef<AgentComposerEditorHandle>(null)
  const composerRef = useRef<HTMLDivElement>(null)
  const popupRef = useRef<HTMLDivElement>(null)
  const [popupMaxHeight, setPopupMaxHeight] = useState(POPUP_MAX_HEIGHT)
  const [trigger, setTrigger] = useState<ComposerTrigger | null>(null)
  const [choice, setChoice] = useState<{ command: AgentPromptCommandId; highlight: number } | null>(null)
  const selectionRef = useRef({ root, draft, trigger })
  selectionRef.current = { root, draft, trigger }
  // A native file drag hovers this zone (useWindowEvents hit-tests `data-agent-drop`): show that the drop
  // will attach rather than open the file.
  const dropHover = useAgentDropHover((state) => state.chatId)
  const dropActive = dropHover === dropChatId
  const pickingMentionRef = useRef(false)
  const [directoryEntries, setDirectoryEntries] = useState<{ root: string; rel: string; entries: DirEntryInfo[] } | null>(null)
  const [highlight, setHighlight] = useState(0)
  const agentComposerHeight = useSettings((s) => s.agentComposerHeight)
  const [maxComposerHeight, setMaxComposerHeight] = useState(composerMaxHeight)
  const query = trigger?.kind === 'mention' ? trigger.text : null
  const directory = query === null ? null : mentionDirectory(query)
  const picking = directory !== null
  const files = useFileIndex(s => picking && root ? s.byRoot[root]?.files : undefined)
  const indexing = useFileIndex(s => picking && !!root && !!s.byRoot[root]?.building)
  const tree = useWorkspace(s => picking ? s.roots.find(node => node.id === root)?.tree : undefined)
  const needIndex = useMemoryProfile() !== 'light' || picking
  const skillCatalog = useAgent((s) => (root ? s.skillsByRoot[root] : undefined))
  const skillsLoading = useAgent((s) => (root ? s.skillsLoading[root] : false))

  useEffect(() => {
    if (root && needIndex) void useFileIndex.getState().ensure(root)
  }, [root, needIndex])

  // Display-only clamp: a height saved in a larger window is restored when the window grows again.
  useEffect(() => {
    const updateMaxHeight = () => setMaxComposerHeight(composerMaxHeight())
    updateMaxHeight()
    window.addEventListener('resize', updateMaxHeight)
    return () => window.removeEventListener('resize', updateMaxHeight)
  }, [])

  const effectiveComposerHeight = clamp(agentComposerHeight, AGENT_COMPOSER_MIN_HEIGHT, maxComposerHeight)

  // Skills are scanned lazily: most chats never open the `$` picker
  useEffect(() => {
    if (trigger?.kind === 'skill' && root) void useAgent.getState().loadSkills(root)
  }, [trigger?.kind, root])

  useEffect(() => {
    if (!root || directory === null) {
      setDirectoryEntries(null)
      return
    }
    let current = true
    void readDirectoryEntries(root, directory, () => current).then(entries => {
      if (current) setDirectoryEntries({ root, rel: directory, entries })
    }).catch(() => {
      if (current) setDirectoryEntries({ root, rel: directory, entries: [] })
    })
    return () => { current = false }
  }, [root, directory])

  const mentionIndex = useMemo(() => {
    if (directory === null) return null
    const groups = Object.values(tree ?? {}).map(state => state.entries)
    if (directoryEntries?.root === root && directoryEntries.rel === directory) groups.push(directoryEntries.entries)
    return createMentionIndex(files ?? [], groups)
  }, [directory, files, tree, directoryEntries, root])
  const search = useMemo(() => query === null ? null : mentionIndex?.(query), [mentionIndex, query])
  const [finished, setFinished] = useState<{ token: symbol; hits: MentionCandidate[] }>()
  useEffect(() => {
    if (!search?.start) return
    const { token } = search
    return search.start(hits => setFinished({ token, hits }))
  }, [search])
  const searching = !!search?.start && finished?.token !== search.token
  const mentionHits = search?.immediate ?? (search?.start && !searching ? finished?.hits ?? [] : [])

  const readingDirectory = picking && !!root && (directoryEntries?.root !== root || directoryEntries.rel !== directory)
  const waitingForMention = searching || (!mentionHits.length && (indexing || readingDirectory))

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

  const replaceDraft = (text: string, caret: number) => {
    onDraft(text)
    editorRef.current?.setValue(text, caret)
  }

  const removeToken = (token: ComposerTrigger) => {
    const text = selectionRef.current.draft
    return text.slice(0, token.start) + text.slice(token.end)
  }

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
      replaceDraft(removeToken(trigger), trigger.start)
      if (!mentions.some(mention => mention.rel === hit.path)) {
        onMentions([...mentions, { rel: hit.path, isDir: hit.isDir }])
      }
      setTrigger(null)
    } catch (error) {
      if (current()) useUi.getState().toast(errorText(error), 'error')
    } finally {
      pickingMentionRef.current = false
    }
  }

  const pickCommandOption = (command: AgentPromptCommandId, option: AgentCommandOption) => {
    onCommand(command, option.prompt ? option.id : undefined)
    setChoice(null)
    editorRef.current?.focus()
  }

  const pickCommand = (id: AgentCommandId) => {
    if (!trigger || trigger.kind !== 'command') return
    if (isAgentPromptCommandId(id)) {
      onCommand(id)
      replaceDraft(removeToken(trigger), trigger.start)
      if (agentCommandOptions(id).length > 0) setChoice({ command: id, highlight: 0 })
    } else {
      onCommand(undefined)
      replaceDraft('/' + id + ' ' + removeToken(trigger).trim(), id.length + 2)
      setChoice(null)
    }
    setTrigger(null)
  }

  const pickSkill = (skill: AgentSkillRef) => {
    if (!trigger || trigger.kind !== 'skill') return
    if (!skills.some((item) => item.path === skill.path)) {
      onSkills([...skills, { name: skill.name, path: skill.path, source: skill.source }])
    }
    replaceDraft(removeToken(trigger), trigger.start)
    setTrigger(null)
  }

  const showPopup =
    trigger?.kind === 'mention'
      ? mentionHits.length > 0
      : trigger?.kind === 'command'
        ? commandHits.length > 0
        : trigger?.kind === 'skill'

  const choiceOptions = choice && command === choice.command ? agentCommandOptions(choice.command) : []
  const showChoice = choiceOptions.length > 0

  const popupCount =
    trigger?.kind === 'mention'
      ? mentionHits.length
      : trigger?.kind === 'command'
        ? commandHits.length
        : skillHits.length

  useLayoutEffect(() => {
    if (!showPopup && !showChoice) return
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
  }, [showPopup, showChoice, popupBoundaryRef, outlined, draft, mentions, attachments, skills, command, effectiveComposerHeight, maxComposerHeight])

  // `/plan` typed without committing the chip still counts as a command, not as text.
  // A pending plan may only send when the loaded card can be continued and the draft has real content.
  const pending = normalizeAgentDraft({ text: draft, mentions, command, skills, attachments })
  const hasContent = hasAgentDraftContent(pending)
  const showVoice = useSettings(s => s.agentVoice?.showButton === true)
  const range = useRef<VoiceRange | undefined>(undefined)
  const original = useRef<unknown>(undefined)
  const voiceTab = `chat:${dropChatId}`
  const voice = useVoiceInput(showVoice && autoFocusKey && !disabled ? JSON.stringify([root,dropChatId]) : '', (text,manual) => {
    const state = useAgent.getState()
    const chat = state.chats[dropChatId]
    const current = state.chatDrafts[dropChatId]
    const target = manual ? editorRef.current?.voiceRange() : range.current
    if (!target || !chat || chat.root !== root || (!manual && original.current !== current) ||
      target.doc.toString() !== (current?.text ?? '')) return false
    const inserted = editorRef.current?.insertVoice(target,text,next =>
      prepareAgentRequest(chat,{...current,mentions:current?.mentions ?? [],text:next}).requestChars <= budget.agentCompactChars())
    if (inserted === true) setTrigger(null)
    return inserted ?? false
  }, showVoice ? voiceTab : undefined)
  const phase = showVoice ? voice.state.phase : 'idle'
  const activeVoice = phase !== 'idle'
  function record() {
    if (composingRef.current) return
    range.current = editorRef.current?.voiceRange()
    original.current = useAgent.getState().chatDrafts[dropChatId]
    setTrigger(null)
    setChoice(null)
    void voice.start()
  }
  useEffect(() => {
    if (!autoFocusKey || disabled || !showVoice || (activeVoice && phase !== 'recording')) return
    return registerCommandHandlers({'agent.voice': {
      available: () => !document.activeElement?.closest('.xterm, [data-history-drawer]'),
      run: phase === 'recording' ? voice.finish : record,
    }})
  }, [autoFocusKey,disabled,showVoice,activeVoice,phase,dropChatId,root])
  useEffect(() => {
    if (!activeVoice || !autoFocusKey || disabled) return
    function escape(e: KeyboardEvent) {
      if (e.key !== 'Escape' || e.isComposing || composingRef.current || useUi.getState().confirmReq) return
      e.preventDefault()
      e.stopPropagation()
      voice.cancel()
      editorRef.current?.focus()
    }
    window.addEventListener('keydown',escape,true)
    return () => window.removeEventListener('keydown',escape,true)
  }, [activeVoice, autoFocusKey, disabled, voiceTab])
  const canSend = !activeVoice &&
    (hasContent || (!pendingPlan && pending.command === 'plan')) &&
    Boolean(root) &&
    Boolean(provider) &&
    !disabled &&
    !blocked &&
    !pendingQuestion &&
    (!pendingPlan || canContinuePlan === true)

  const unavailable = disabled ? t('agent.disabled')
    : blocked ? blockedReason ?? t('agent.noAgentsHint')
    : !root ? t('explorer.noProject') : !provider ? t('agent.noAgentsHint') : undefined
  const waiting = pendingQuestion ? t('agent.question.pendingHint')
    : pendingPlan && !canContinuePlan ? t('agent.plan.pendingHint') : undefined
  const queueAction = queueState === 'paused' ? t('agent.queue.enqueuePaused')
    : running ? t('agent.queue.enqueue')
    : queueState === 'pending' ? t('agent.queue.enqueueResume') : undefined
  const action = unavailable ?? waiting ?? (pendingPlan ? t('agent.plan.continueAction') : queueAction)
  const placeholderText = disabled ? '' : waiting ?? (pendingPlan
    ? t('agent.plan.continuePlaceholder') : t('agent.composer.placeholder'))

  const refreshTrigger = (text: string, head: number, composing = false) => {
    // CodeMirror's composition flag keeps the ref from sticking after a missed compositionend.
    composingRef.current = composing
    if (!composing) setTrigger(triggerAt(text, head))
  }

  // Keep the drawn CodeMirror caret visible after footer actions that take focus. The editor is the
  // only place a caret can live in a chat input, so a send/stop click must hand focus back.
  const sendAndFocus = () => {
    onSend()
    editorRef.current?.focus()
  }

  const stopAndFocus = () => {
    onStop()
    editorRef.current?.focus()
  }

  const handleEditorChange = (text: string, head: number, composing?: boolean) => {
    onDraft(text)
    if (choice) setChoice(null)
    refreshTrigger(text, head, composing)
  }

  const handleEditorSelection = (text: string, head: number, composing?: boolean) => {
    refreshTrigger(text, head, composing)
  }

  const handlePasteText = (text: string, from: number, to: number) => {
    if (disabled || !shouldCapturePaste(text)) return null
    setTrigger(null)
    return onPasteText?.(text, from, to) ?? null
  }

  const handleEditorKeyDown = (event: KeyboardEvent, text: string, _from: number, _to: number) => {
    // CodeMirror owns composition filtering and Safari's post-composition Enter guard. These
    // flags keep synthetic/native composition events from reaching composer actions.
    const composing = composingRef.current || event.isComposing || event.keyCode === 229
    if (composing) return false
    if (event.key === 'Enter' && event.repeat) return true
    if (activeVoice && event.key === 'Enter' && !event.shiftKey) {
      voice.finish()
      return true
    }
    const choiceOptions = choice && command === choice.command ? agentCommandOptions(choice.command) : []
    if (choice && choiceOptions.length > 0) {
      if (event.key === 'Escape') {
        setChoice(null)
        return true
      }
      if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
        setChoice(current => {
          if (!current) return current
          const next = event.key === 'ArrowDown' ? current.highlight + 1 : current.highlight - 1
          return { ...current, highlight: (next + choiceOptions.length) % choiceOptions.length }
        })
        return true
      }
      if (event.key === 'Enter' && !event.shiftKey) {
        const option = choiceOptions[Math.min(choice.highlight, choiceOptions.length - 1)]
        if (option) pickCommandOption(choice.command, option)
        return true
      }
    }
    if (event.key === 'Escape' && trigger) {
      setTrigger(null)
      return true
    }
    if (trigger && popupCount > 0 && (event.key === 'ArrowDown' || event.key === 'ArrowUp')) {
      setHighlight((current) => {
        const next = event.key === 'ArrowDown' ? current + 1 : current - 1
        return (next + popupCount) % popupCount
      })
      return true
    }
    if (event.key === 'Enter' && (event.metaKey || event.ctrlKey)) {
      if (canSend) sendAndFocus()
      return true
    }
    // A space after an exact command, or after picking a skill, commits the chip
    if (event.key === ' ' && trigger) {
      if (trigger.kind === 'command' && isAgentPromptCommandId(trigger.text)) {
        pickCommand(trigger.text)
        return true
      }
      if (trigger.kind === 'skill' && trigger.text.length > 0 && skillHits.length > 0) {
        const hit = skillHits[Math.min(highlight, skillHits.length - 1)]
        if (hit) pickSkill(hit)
        return true
      }
    }
    if (waitingForMention && event.key === 'Enter' && !event.shiftKey) return true
    if (trigger && popupCount > 0 && event.key === 'Enter' && !event.shiftKey) {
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
      return true
    }
    if (event.key === 'Enter' && !event.shiftKey) {
      if (canSend) sendAndFocus()
      return true
    }
    if (event.key === 'Backspace' && !text) {
      if (mentions.length > 0) {
        onMentions(mentions.slice(0, -1))
        return true
      }
      if (skills.length > 0) {
        onSkills(skills.slice(0, -1))
        return true
      }
      if (command) {
        onCommand(undefined)
        return true
      }
    }
    return false
  }

  const top = topAttachments(draft, attachments)
  // Existing conversations are bottom-aligned. Balance the extra row in a centered new chat
  // so its editor and send button also stay put while the top edge moves up.
  const balanceImages = outlined && top.some(isImageAttachment)
  return (
    // `data-agent-drop` belongs to the whole chat panel (see AgentChat): one marker per chat, so a
    // nested one here would let the hit test disagree with itself. This frame only renders the
    // highlight for a drop the panel already claimed.
    <div ref={composerRef}
      data-drop-active={dropActive ? 'true' : undefined}
      className={`tide-composer relative flex min-w-0 flex-col gap-1.5 [--photo-size:clamp(64px,14vh,120px)] ${outlined ? 'rounded-[var(--r-popup)] border border-line bg-agent-field p-3' : ''} ${balanceImages ? 'mb-[calc(var(--photo-size)+0.75rem)]' : ''}`}>
      <AgentAttachments attachments={top} previewImages onRemove={onRemoveAttachment && (id => {
        onRemoveAttachment(id)
        editorRef.current?.focus()
      })} />
      {command || skills.length > 0 || mentions.length > 0 ? (
        <div className="flex flex-wrap gap-1">
          {command ? (
            <CommandChip
              id={command}
              optionLabel={commandOptionLabel(command, commandOption)}
              onClick={agentCommandOptions(command).length > 0 ? () => setChoice({ command, highlight: 0 }) : undefined}
              onRemove={() => { setChoice(null); onCommand(undefined) }}
            />
          ) : null}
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
        <div ref={popupRef} data-agent-suggestions className="overlay-popover-surface absolute bottom-full left-0 z-20 mb-1 flex w-full flex-col overflow-hidden py-1"
          style={{ maxHeight: popupMaxHeight, visibility: popupMaxHeight > 0 ? undefined : 'hidden' }}>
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
                    <span className="truncate font-mono text-2xs">{hit.path}{hit.isDir ? '/' : ''}</span>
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
                    <span className="shrink-0 font-mono text-2xs">/{id}</span>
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
                      <span className="truncate font-mono text-2xs text-fg/90">{skill.name}</span>
                      <span className="truncate text-2xs text-muted">{skill.description}</span>
                    </span>
                    <span
                      className={`shrink-0 rounded-full border px-1.5 py-px text-2xs leading-none ${
                        skill.source === 'project'
                          ? 'border-accent/35 bg-accent/12 text-accent'
                          : 'border-warning/35 bg-warning/12 text-warning'
                      }`}
                    >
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

      {showChoice && choice ? (
        <div data-agent-choices className="overlay-popover-surface absolute bottom-full left-0 z-20 mb-1 flex w-full flex-col overflow-hidden py-1"
          style={{ maxHeight: popupMaxHeight, visibility: popupMaxHeight > 0 ? undefined : 'hidden' }}>
          <div role="listbox" aria-label={commandLabel(choice.command)} className="min-h-0 overflow-y-auto">
            {choiceOptions.map((option, i) => (
              <button
                key={option.id}
                type="button"
                role="option"
                aria-selected={i === choice.highlight}
                data-choice-index={i}
                onMouseEnter={() => setChoice(current => current ? { ...current, highlight: i } : current)}
                onMouseDown={(e) => {
                  e.preventDefault()
                  pickCommandOption(choice.command, option)
                }}
                className={`flex w-full flex-col items-start gap-0.5 px-2 py-1 text-left ${
                  i === choice.highlight ? 'bg-row-selected text-fg' : 'text-fg/80 hover:bg-hover'
                }`}
              >
                <span className="text-xs">{t(option.labelKey)}</span>
                <span className="text-2xs text-muted">{t(option.descriptionKey)}</span>
              </button>
            ))}
          </div>
        </div>
      ) : null}

      <div className="relative flex flex-col">
        <AgentComposerEditor
          key={dropChatId}
          chatId={dropChatId}
          ref={editorRef}
          value={draft}
          attachments={attachments}
          disabled={disabled}
placeholder={placeholderText}
          minHeight={effectiveComposerHeight}
          maxHeight={maxComposerHeight}
          autoFocusKey={autoFocusKey}
          onChange={handleEditorChange}
          onSelection={handleEditorSelection}
          onPasteText={handlePasteText}
          onAttachFile={onAttachFile}
          onRemovePastedText={onRemovePastedText ?? onRemoveAttachment ?? (() => {})}
          onKeyDown={handleEditorKeyDown}
          onCompositionStart={() => { composingRef.current = true; setTrigger(null) }}
          onCompositionEnd={() => {
            composingRef.current = false
            // The committed text may have changed before compositionend fired (WebKit ordering).
            editorRef.current?.refreshSelection()
          }}
          onBlur={() => { composingRef.current = false; setTrigger(null) }}
        />
      </div>

      <div className="agent-input-tools flex min-w-0 flex-wrap items-center gap-1">
        {phase === 'setup' ? <div className="min-w-0 flex-1 rounded-lg bg-panel-alt">
          <AgentVoiceSettings tabId={voiceTab} providerId={customProviderId} onRecord={record} onCancel={voice.cancel}/>
        </div> : activeVoice ? <AgentVoiceInput voice={voice} onRecord={record}/> :
        <div className="flex min-w-0 flex-[1_1_13rem] flex-wrap items-center gap-0.5"
          data-tip={unavailable ?? waiting ?? (running ? t('agent.tasks.running') : undefined)}>
          {showAgentPicker ? (
            <AgentPicker value={provider} onPick={onProvider} disabled={running || disabled} />
          ) : null}
          <CustomProviderPicker
            provider={provider}
            value={customProviderId}
            onPick={onCustomProvider ?? (() => {})}
            disabled={running || disabled || blocked}
          />
          <ModelReasoningPicker
            provider={provider}
            customProviderId={customProviderId}
            model={model}
            effort={effort}
            onModel={onModel}
            onEffort={onEffort}
            disabled={running || disabled || blocked}
          />
          {onPermission ? (
            <PermissionPicker provider={provider} value={permissionMode} onPick={onPermission}
              disabled={running || disabled || blocked} />
          ) : null}
        </div>}
        <div className="ml-auto flex shrink-0 items-center gap-1">
          {!activeVoice && contextUsage}
          {!activeVoice && showVoice && <div className="flex items-center rounded-full bg-panel-alt text-fg">
            <button type="button" disabled={disabled}
              onMouseDown={e=>e.preventDefault()} onClick={record} aria-label={t('voice.title')}
              data-tip={t('voice.title')} className={roundActionButton + ' text-muted hover:bg-hover hover:text-fg'}>
              <Icon name="microphone" size={16}/>
            </button>
            <button type="button" disabled={disabled} onClick={voice.setup}
              aria-label={t('voice.configure')} data-tip={t('voice.configure')}
              className="flex h-8 w-6 items-center justify-center rounded-full text-muted hover:bg-hover hover:text-fg">
              <Icon name="chevron-down" size={12}/>
            </button>
          </div>}
          <div className="flex shrink-0 items-center gap-1">
            {running ? (
              <button
                type="button"
                onClick={stopAndFocus}
                data-tip={t('agent.stopHint')}
                aria-label={t('agent.stopHint')}
                className={subActionButton}
              >
                <Icon name="stop" size={20} className="shrink-0 text-danger" />
              </button>
            ) : null}
            {!activeVoice && <button
              type="button"
              onClick={sendAndFocus}
              disabled={!canSend}
              data-tip={action ?? (canSend ? t('agent.composer.sendHint') : t('agent.send'))}
              aria-label={action ?? t('agent.send')}
              className={primaryActionButton}
            >
              <Icon name="arrow-up" size={16} className="shrink-0" />
            </button>}
          </div>
        </div>
      </div>
    </div>
  )
}
