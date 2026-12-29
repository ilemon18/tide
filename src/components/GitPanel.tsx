import { Splitter } from './Splitter'
import { IconButton } from './Button'
import { PanelError, PanelLoading } from './PanelState'
import { TideEmptyState } from './TideMark'
import { Checkbox } from './Checkbox'
import { useShortcut } from '../lib/useShortcut'
import {
  createContext,
  lazy,
  Suspense,
  memo,
  useCallback,
  useContext,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'react'
import { useWorkspace } from '../store/workspace'
import { GitSyncButton } from './GitSyncButton'
import { useGit } from '../store/git'
import { setGitCommitDraft, useGitCommitDraft } from '../store/gitCommitDraft'
import { useTabs } from '../store/tabs'
import { useBlame } from '../store/blame'
import { useAgent } from '../store/agent'
import { useUi } from '../store/ui'
import { useSettings } from '../store/settings'
import { Icon, type IconName } from './Icon'
import { FileIcon } from './FileIcon'
import { ContextMenu, type MenuItem } from './ContextMenu'
import {
  GitCommitProposal,
  GitReviewStagedAction,
  useGitStagedActions,
} from './GitStagedActions'
import { GitCommitHistory } from './GitCommitHistory'
import { GitPanelTurnFilter, isCurrentTurn, useGitPanelTurn, useTurnReview, type PanelTurn } from './GitPanelTurnFilter'
import { fileLabel, VISIBLE_TURN_FILES } from '../lib/agentTurnChanges'
import { GitDialogs, type GitDialog } from './GitDialogs'
import { OverlayScrollbar } from './OverlayScrollbar'
import { api, type DirEntryInfo, type GitFile } from '../lib/ipc'
import { basename, dirname, distinguishingParents, joinRel } from '../lib/paths'
import { revealInFileManagerKey } from '../lib/revealLabel'
import { readWorkspaceEntry } from '../lib/workspaceEntries'
import { openRemoteRepository, renameEntryFlow, revealEntry } from '../lib/actions'
import { copyText } from '../lib/clipboard'
import { beginFilePointerDrag, wasFileDragJustFinished } from '../lib/fileDragState'
import { useT, type MessageKey } from '../i18n'

const PullSummary = lazy(() => import('./GitPullSummary'))

const STATUS_COLOR: Record<string, string> = {
  M: 'text-git-modified',
  A: 'text-git-added',
  D: 'text-git-deleted',
  R: 'text-git-renamed',
  C: 'text-git-renamed',
  U: 'text-git-conflicted',
  '?': 'text-git-added',
  T: 'text-git-modified',
}

/** Both letters of a conflict XY turn red; AA (added on both sides) uses the modified color */
function conflictColor(code: string): string {
  return code === 'AA' ? 'text-git-modified' : 'text-git-conflicted'
}

const OP_SUBMIT_LABEL: Record<string, MessageKey> = {
  merge: 'git.op.merge',
  'cherry-pick': 'git.op.cherryPick',
  revert: 'git.op.revert',
  rebase: 'git.op.rebase',
  am: 'git.op.am',
}

const FILE_ROW_H = 28
const FILE_ROW_OVERSCAN = 10

/** Row hover actions, in display order. Staging is the primary one; discard sits before it. */
type RowAction = { icon: IconName; title: string; run: () => void; danger?: boolean; disabled?: boolean }
type RowActionFactory = (file: GitFile) => RowAction[]
type ClickFile = (file: GitFile) => void
type FileGroup = 'conflicts' | 'staged' | 'changes'
type OpenFileMenu = (file: GitFile, group: FileGroup, x: number, y: number) => void
type SelectFile = (file: GitFile, group: FileGroup, event: Pick<React.MouseEvent, 'shiftKey' | 'ctrlKey' | 'metaKey'>) => boolean
type FileSelection = { group: FileGroup | null; paths: string[]; anchor: string | null }
type GitScrollState = {
  scrollTop: number
  viewportHeight: number
  layoutVersion: number
  scrollerRef: React.RefObject<HTMLDivElement | null>
}

const GitScrollContext = createContext<GitScrollState | null>(null)

const COMMIT_ROWS_KEY = 'tide.git.commitRows'
const COMMIT_LINE_HEIGHT = 20

function readCommitRows() {
  try {
    const saved = localStorage.getItem(COMMIT_ROWS_KEY)
    return saved === '2' || saved === '3' ? Number(saved) : 1
  } catch { return 1 }
}

function GitCommitComposer({
  textareaRef, message, placeholder, onChange, canSubmit, submitHint, submitLabel,
  onSubmit, busy, generating, optionsOpen, onOptions,
}: {
  textareaRef: React.RefObject<HTMLTextAreaElement | null>
  message: string
  placeholder: string
  onChange: (value: string) => void
  canSubmit: boolean
  submitHint: string | undefined
  submitLabel: string
  onSubmit: () => void
  busy: boolean
  generating: boolean
  optionsOpen: boolean
  onOptions: (anchor: HTMLButtonElement) => void
}) {
  const t = useT()
  const [rows, setRows] = useState(readCommitRows)
  // Keep fractional motion across frames, including the final delta flushed on pointerup.
  const drag = useRef({ start: rows, delta: 0, next: rows })
  const resize = (delta: number) => {
    const state = drag.current
    state.delta += delta
    const steps = Math.sign(state.delta) * Math.round(Math.abs(state.delta) / COMMIT_LINE_HEIGHT)
    state.next = Math.max(1, Math.min(3, state.start + steps))
    setRows(state.next)
  }
  const saveRows = () => {
    const { next } = drag.current
    drag.current = { start: next, delta: 0, next }
    try { localStorage.setItem(COMMIT_ROWS_KEY, String(next)) } catch { /* storage unavailable */ }
  }

  return (
    <div className="relative flex items-end gap-1 rounded-[var(--r-control)] border border-line bg-bg p-1.5 focus-within:border-accent">
      <textarea
        ref={textareaRef}
        value={message}
        onChange={event => onChange(event.target.value)}
        onKeyDown={(e) => {
          if (!e.nativeEvent.isComposing && e.key === 'Enter' && (e.metaKey || e.ctrlKey)) {
            e.preventDefault()
            onSubmit()
          }
        }}
        placeholder={placeholder}
        rows={rows}
        style={{ lineHeight: `${COMMIT_LINE_HEIGHT}px` }}
        spellCheck={false}
        className="my-0.5 min-w-0 flex-1 resize-none overflow-y-auto bg-transparent text-sm outline-none placeholder:text-muted/60"
      />
      <div className="flex max-w-[55%] shrink-0 items-center gap-1">
        <button
          type="button"
          aria-label={t('git.commitOptions')}
          data-tip={t('git.commitOptions')}
          aria-haspopup="menu"
          aria-expanded={optionsOpen}
          disabled={busy}
          onClick={event => onOptions(event.currentTarget)}
          className="flex h-6 w-6 shrink-0 cursor-pointer items-center justify-center rounded-inline text-muted hover:bg-hover hover:text-fg aria-expanded:bg-hover disabled:cursor-not-allowed disabled:opacity-40"
        >
          {generating
            ? <Icon name="refresh" size={14} className="animate-spin text-accent" />
            : <Icon name="more" size={16} />}
        </button>
        <button
          data-tip={submitHint}
          aria-description={submitHint}
          disabled={!canSubmit}
          onClick={onSubmit}
          className="ui-filled min-w-0 cursor-pointer truncate rounded-inline bg-accent px-3 py-1 text-xs font-medium text-accent-fg enabled:hover:brightness-105 enabled:active:brightness-95 disabled:cursor-not-allowed disabled:opacity-40"
        >
          {submitLabel}
        </button>
      </div>
      <div className="absolute inset-x-2 -bottom-0.5 touch-none">
        <Splitter direction="h" onDrag={resize} onCommit={saveRows}
          resize={{
            label: t('layout.resize', { panel: t('git.commitPlaceholder') }),
            value: rows, min: 1, max: 3,
            reset: () => { drag.current.next = 1; setRows(1) },
          }}
        />
      </div>
    </div>
  )
}

function StatusBadge({ status, conflict }: { status: string; conflict?: boolean }) {
  const t = useT()
  return (
    <span
      className={`block text-center font-semibold ${
        conflict ? `w-5 ${conflictColor(status)}` : 'w-[18px]'
      } text-xs ${conflict ? '' : (STATUS_COLOR[status] ?? 'text-muted')}`}
      title={conflict ? t('git.conflictStatus', { status }) : undefined}
    >
      {conflict ? status : status === '?' ? 'A' : status}
    </span>
  )
}

function ActionButton({
  icon,
  tip,
  onClick,
  disabled,
}: {
  icon: IconName
  tip: string
  onClick: (event: React.MouseEvent<HTMLButtonElement>) => void
  disabled?: boolean
}) {
  return (
    <button
      data-tip={tip}
      aria-label={tip}
      disabled={disabled}
      onClick={onClick}
      className={icon === 'more' ? 'toolbar-icon w-7' : 'toolbar-icon'}
    >
      <Icon name={icon} size={14} className={icon === 'spinner' ? 'motion-safe:animate-spin' : undefined} />
    </button>
  )
}

const StagingCheckbox = Checkbox

type GitFileRowProps = {
  directory: string
  index: number
  needsReview: boolean
  file: GitFile
  active: boolean
  busy: boolean
  conflictGroup: boolean
  rootId: string
  rowActions: RowActionFactory
  onClickFile: ClickFile
  group: FileGroup
  onFileMenu: OpenFileMenu
  selected: boolean
  onSelectFile: SelectFile
  onToggleStaging: (file: GitFile, group: FileGroup) => void
}

/** A fixed-height row so only the visible slice needs to exist. Actions are created after hover/focus. */
const GitFileRow = memo(function GitFileRow({
  index,
  needsReview,
  file,
  directory,
  active,
  busy,
  conflictGroup,
  rootId,
  rowActions,
  onClickFile,
  group,
  onFileMenu,
  selected,
  onSelectFile,
  onToggleStaging,
}: GitFileRowProps) {
  const t = useT()
  const [hovered, setHovered] = useState(false)
  const [focused, setFocused] = useState(false)
  const actionsVisible = hovered || focused
  const hideStatus = hovered && !conflictGroup && file.status === 'M'
  const openMore = (event: React.MouseEvent<HTMLButtonElement>) => {
    event.stopPropagation()
    const rect = event.currentTarget.getBoundingClientRect()
    onFileMenu(file, group, rect.left, rect.bottom + 2)
  }
  const openFile = (event: Pick<React.MouseEvent, 'shiftKey' | 'ctrlKey' | 'metaKey'>) => {
    if (wasFileDragJustFinished()) return
    if (!onSelectFile(file, group, event)) return
    onClickFile(file)
  }

  return (
    <div
      onPointerDown={(event) => {
        if ((event.target as HTMLElement).closest('button,input') || event.shiftKey || event.ctrlKey || event.metaKey) return
        beginFilePointerDrag(event, { root: rootId, rel: file.path })
      }}
      onClick={event => { if (event.detail <= 1) openFile(event) }}
      onDoubleClick={event => {
        if ((event.target as HTMLElement).closest('button,input') || wasFileDragJustFinished()) return
        onFileMenu(file, group, event.clientX, event.clientY)
      }}
      onContextMenu={event => {
        event.preventDefault()
        if ((event.target as HTMLElement).closest('button,input')) return
        onFileMenu(file, group, event.clientX, event.clientY)
      }}
      onPointerEnter={() => setHovered(true)}
      onPointerLeave={() => setHovered(false)}
      onFocusCapture={() => setFocused(true)}
      onBlurCapture={(event) => setFocused(event.currentTarget.contains(event.relatedTarget))}
      onKeyDown={(event) => {
        if (event.target === event.currentTarget && (event.key === 'ContextMenu' || (event.shiftKey && event.key === 'F10'))) {
          event.preventDefault()
          const rect = event.currentTarget.getBoundingClientRect()
          onFileMenu(file, group, rect.left, rect.bottom)
          return
        }
        if (event.target !== event.currentTarget || (event.key !== 'Enter' && event.key !== ' ')) return
        event.preventDefault()
        openFile(event)
      }}
      tabIndex={0}
      role="option"
      aria-selected={selected}
      aria-current={active || undefined}
      data-active={active}
      className={`git-file-row group absolute left-0 right-0 top-0 flex h-7 cursor-pointer items-center gap-1.5 overflow-hidden pl-3 pr-2 text-sm text-fg/90 row-hover ${
        selected ? 'git-file-row-selected' : active ? 'git-file-row-active' : ''
      }`}
      style={{ transform: `translateY(${index * FILE_ROW_H}px)` }}
      data-focus-path={joinRel(rootId, file.path)}
      aria-description={joinRel(rootId, file.path)}
      title={fileLabel(file)}
    >
      <StagingCheckbox checked={group === 'staged'} label={t(group === 'staged' ? 'git.unstageFile' : 'git.stageFile', { path: file.path })} disabled={busy || file.path.endsWith('/')}
        onChange={() => onToggleStaging(file, group)} />
      <FileIcon name={basename(file.path)} size={14} className="shrink-0" />
      {needsReview && <span role="img" aria-label={t('git.turn.reviewFile')} data-tip={t('git.turn.reviewFile')}
        className="shrink-0 text-warning"><Icon name="warning" size={12} /></span>}
      {/* The name comes first and keeps priority: the directory only gets leftover room,
          shrinks away far sooner, and what stays visible is its closest segments */}
      <span className={`min-w-0 shrink truncate ${!conflictGroup && (file.status === 'A' || file.status === '?') ? 'text-success' : !conflictGroup && file.status === 'D' ? 'text-danger line-through decoration-danger/60' : ''}`}>{basename(file.path)}</span>
      {directory ? (
        <span className="path-suffix min-w-0 max-w-[60%] shrink-[999] text-2xs text-subtle">
          <span>{directory}</span>
        </span>
      ) : null}
      {!hideStatus && (
        <span className="ml-auto flex w-7 shrink-0 justify-center">
          <StatusBadge status={file.status} conflict={conflictGroup} />
        </span>
      )}
      {actionsVisible ? (
        <span className={`git-row-actions flex shrink-0 items-center gap-0.5 ${hideStatus ? 'ml-auto' : ''}`}>
          {rowActions(file).map((item) => (
            <IconButton size="xs"
              key={item.title}
              data-secondary={item.danger || undefined}
              disabled={busy || item.disabled || file.path.endsWith('/')}
              danger={item.danger}
              label={item.title}
              onClick={(event) => {
                event.stopPropagation()
                item.run()
              }}
              className={item.danger ? 'text-danger' : undefined}
            >
              <Icon name={item.icon} size={12} />
            </IconButton>
          ))}
          <button
            type="button"
            data-tip={t('git.moreActions')}
            aria-label={t('git.moreActions')}
            aria-haspopup="menu"
            onClick={openMore}
            className="flex h-5 w-7 shrink-0 cursor-pointer self-center items-center justify-center rounded-inline text-muted hover:bg-hover-strong hover:text-fg"
          >
            <Icon name="more" size={12} />
          </button>
        </span>
      ) : null}
    </div>
  )
})

type VirtualFileRowsProps = {
  rootId: string
  reviewPaths: ReadonlySet<string>
  files: GitFile[]
  sourceFiles: GitFile[]
  busy: boolean
  conflictGroup: boolean
  rowActions: RowActionFactory
  onClickFile: ClickFile
  group: FileGroup
  onFileMenu: OpenFileMenu
  selectedPaths: ReadonlySet<string>
  onSelectFile: SelectFile
  onToggleStaging: (file: GitFile, group: FileGroup) => void
  label: string
}

const emptySelection: ReadonlySet<string> = new Set()

const VirtualFileRows = memo(function VirtualFileRows({
  rootId,
  reviewPaths,
  files,
  sourceFiles,
  busy,
  conflictGroup,
  rowActions,
  onClickFile,
  group,
  onFileMenu,
  selectedPaths,
  onSelectFile,
  onToggleStaging,
  label,
}: VirtualFileRowsProps) {
  // Preserve distinguishing suffixes while typing without regrouping the entire list on every key.
  const parents = useMemo(() => distinguishingParents(sourceFiles.map(file => file.path)), [sourceFiles])
  const scroll = useContext(GitScrollContext)
  const activeRel = useTabs((state) => {
    const active = state.tabs.find((tab) => tab.id === state.activeId)
    return active &&
      active.root === rootId &&
      (active.kind === 'file' || (active.kind === 'diff' && group === (active.staged ? 'staged' : 'changes')))
      ? active.rel
      : null
  })
  const bodyRef = useRef<HTMLDivElement>(null)
  const bodyTop = useRef(0)
  const [range, setRange] = useState(() => ({
    start: 0,
    end: Math.min(files.length, FILE_ROW_OVERSCAN * 2),
  }))
  const scrollTop = scroll?.scrollTop ?? 0
  const viewportHeight = scroll?.viewportHeight ?? 0
  const layoutVersion = scroll?.layoutVersion ?? 0

  // Measure bodyTop and compute the visible slice together so layout changes above this group
  // (e.g., commit box, operation card, or staged rows shifting changes) never use a stale offset.
  useLayoutEffect(() => {
    const scroller = scroll?.scrollerRef.current
    const body = bodyRef.current
    if (scroller && body) {
      bodyTop.current =
        body.getBoundingClientRect().top - scroller.getBoundingClientRect().top + scroller.scrollTop
    }
    const viewTop = scrollTop
    const viewBottom = viewTop + viewportHeight
    const start = Math.max(
      0,
      Math.floor((viewTop - bodyTop.current) / FILE_ROW_H) - FILE_ROW_OVERSCAN,
    )
    const end = Math.min(
      files.length,
      Math.max(start, Math.ceil((viewBottom - bodyTop.current) / FILE_ROW_H) + FILE_ROW_OVERSCAN),
    )
    setRange((previous) =>
      previous.start === start && previous.end === end ? previous : { start, end },
    )
  }, [files, layoutVersion, scrollTop, viewportHeight, scroll?.scrollerRef, rootId])

  return (
    <div ref={bodyRef} role="listbox" aria-label={label} aria-multiselectable="true" className="relative" style={{ height: files.length * FILE_ROW_H }}>
      {files.slice(range.start, range.end).map((file, offset) => {
        const index = range.start + offset
        return (
          <GitFileRow
            key={file.path}
            index={index}
            needsReview={reviewPaths.has(file.path)}
            file={file}
            directory={parents.get(file.path) ?? dirname(file.path)}
            active={activeRel === file.path}
            busy={busy}
            conflictGroup={conflictGroup}
            rootId={rootId}
            rowActions={rowActions}
            onClickFile={onClickFile}
            group={group}
            onFileMenu={onFileMenu}
            selected={selectedPaths.has(file.path)}
            onSelectFile={onSelectFile}
            onToggleStaging={onToggleStaging}
          />
        )
      })}
    </div>
  )
})

const RepoSection = memo(function RepoSection({
  root,
  turn,
}: {
  root: { id: string; name: string }
  turn?: PanelTurn
}) {
  const t = useT()
  const status = useGit((s) => s.statuses[root.id])
  const loading = useGit(s => s.loading?.[root.id])
  const busy = useGit((s) => s.busy)
  const refresh = useGit((s) => s.refresh)
  const stage = useGit((s) => s.stage)
  const unstage = useGit((s) => s.unstage)
  const discard = useGit((s) => s.discardFiles)
  const removeFiles = useGit((s) => s.removeFiles)
  const ignoreFiles = useGit((s) => s.ignoreFiles)
  const discardAllChanges = useGit((s) => s.discardAllChanges)
  const commit = useGit((s) => s.commit)
  const continueOperation = useGit((s) => s.continueOperation)
  const abortOperation = useGit((s) => s.abortOperation)
  const skipOperation = useGit((s) => s.skipOperation)
  const resetConflict = useGit((s) => s.resetConflict)
  const pull = useGit((s) => s.pull)
  const push = useGit((s) => s.push)
  const fetch = useGit((s) => s.fetch)
  const undoLastCommit = useGit((s) => s.undoLastCommit)
  const applyPreviousStash = useGit((s) => s.applyPreviousStash)
  const resetAll = useGit((s) => s.resetAll)
  const openDiff = useTabs((s) => s.openDiff)
  const openFile = useTabs((s) => s.openFile)
  const refreshFromDisk = useTabs((s) => s.refreshFromDisk)
  const agentKeys = useShortcut('agent.ask')
  const agentEnabled = useSettings(s => s.agentEnabled)
  const pullSummary = useGit(s => s.pullSummaries[root.id])
  const identityInfo = useGit((s) => s.identities[root.id])
  const temporaryIdentity = useGit((s) => (s.temporaryIdentityRoot === root.id ? s.temporaryIdentity : null))
  const loadIdentity = useGit((s) => s.loadIdentity)

  const operation = status?.operation ?? null
  const draft = useGitCommitDraft(state => state[root.id])
  const [operationMessage, setOperationMessage] = useState<string | null>(null)
  const [amendMessage, setAmendMessage] = useState('')
  const [amend, setAmend] = useState(false)
  const message = operation
    ? operationMessage ?? status?.pendingMessage.trim() ?? ''
    : draft?.message ?? (amend ? amendMessage : '')
  const [skipHooks, setSkipHooks] = useState(false)
  const [commitMenu, setCommitMenu] = useState<{ x: number; y: number; anchor: HTMLButtonElement } | null>(null)
  const [historyMenu, setHistoryMenu] = useState<{ x: number; y: number } | null>(null)
  const [dialog, setDialog] = useState<GitDialog | null>(null)
  useEffect(() => {
    void loadIdentity(root.id)
  }, [loadIdentity, root.id])
  // Automatically supplied operation and amend messages never replace the ordinary draft.
  const amendRead = useRef<symbol | null>(null)
  useLayoutEffect(() => {
    amendRead.current = null
    setOperationMessage(null)
    setAmend(false)
    setSkipHooks(false)
  }, [operation?.kind, status?.pendingMessage, status?.head, status?.branch])
  useEffect(() => {
    setAmendMessage('')
    if (!amend || useGitCommitDraft.getState()[root.id]) return
    const ticket = Symbol()
    amendRead.current = ticket
    void api.gitLastMessage(root.id).then(value => {
      if (amendRead.current === ticket) setAmendMessage(value)
    }).catch(() => {})
    return () => { amendRead.current = null }
  }, [amend, root.id])
  const setMessage = useCallback((value: string) => {
    if (operation) {
      setOperationMessage(value)
      return
    }
    amendRead.current = null
    setAmendMessage('')
    setGitCommitDraft(root.id, value)
  }, [operation, root.id])
  const [collapsed, setCollapsed] = useState<Record<string, boolean>>({})
  const [menu, setMenu] = useState<{ x: number; y: number } | null>(null)
  /** null = not asked yet; only read when the more-actions menu opens */
  const [stashCount, setStashCount] = useState<number | null>(null)
  const [pathFilter, setPathFilter] = useState<string | null>(null)
  const filterInput = useRef<HTMLInputElement>(null)
  const filterButton = useRef<HTMLButtonElement>(null)
  const query = pathFilter?.trim().replaceAll('\\', '/').toLowerCase() ?? ''
  const filtered = !!turn || !!query
  const sourceGroups = useMemo<Record<FileGroup, GitFile[]>>(() => {
    const staged = status?.staged ?? []
    const changes = [...(status?.changes ?? []), ...(status?.untracked ?? [])]
    // Conflicts always remain reachable, including those blocking an operation outside this turn.
    return { conflicts: status?.conflicts ?? [], staged: turn ? staged.filter(turn.includes) : staged,
      changes: turn ? changes.filter(turn.includes) : changes }
  }, [status?.staged, status?.changes, status?.untracked, status?.conflicts, turn])
  // Searching the current list must not restart the Agent's snapshot comparison on each key.
  const review = useTurnReview(turn, sourceGroups, status?.head)
  const groups = useMemo(() => {
    if (!query) return sourceGroups
    const matches = (file: GitFile) =>
      file.path.toLowerCase().includes(query) || file.oldPath?.toLowerCase().includes(query)
    return { conflicts: sourceGroups.conflicts, staged: sourceGroups.staged.filter(matches),
      changes: sourceGroups.changes.filter(matches) }
  }, [query, sourceGroups])
  const hiddenStaged = (status?.staged.length ?? 0) - groups.staged.length
  const outside = hiddenStaged + (status?.stagedOutsideRoot ?? 0)
  const indexPending = useGit(s => !!s.indexPending[root.id])
  const [selection, setSelection] = useState<FileSelection>({ group: null, paths: [], anchor: null })
  const onToggleStaging = useCallback((file: GitFile, group: FileGroup) => { if (group === 'staged') void unstage(root.id, [file.path]); else void stage(root.id, [file.path]) }, [root.id, stage, unstage])
  const selectedPaths = useMemo(() => new Set(selection.paths), [selection.paths])
  const [fileMenu, setFileMenu] = useState<{
    x: number; y: number; file: GitFile; files: GitFile[]; group: FileGroup; request: symbol; entry?: DirEntryInfo; loading: boolean; metadataFailed?: boolean
  } | null>(null)
  const textareaRef = useRef<HTMLTextAreaElement>(null)
  useLayoutEffect(() => {
    setPathFilter(null)
    setFileMenu(null)
    setMenu(null)
    setSelection(previous => previous.group ? { group: null, paths: [], anchor: null } : previous)
    if (turn?.target) setCollapsed(previous => Object.keys(previous).length ? {} : previous)
  }, [turn?.target, operation?.kind])
  const closeHistory = useCallback((restoreFocus = false) => { setHistoryMenu(null); if (restoreFocus) textareaRef.current?.focus() }, [])
  const replaceDraft = useCallback((value: string) => {
    if (!textareaRef.current) return
    setMessage(value)
    setHistoryMenu(null)
    textareaRef.current.focus()
  }, [setMessage])

  const onFileMenu = useCallback<OpenFileMenu>((file, group, x, y) => {
    setMenu(null)
    setCommitMenu(null)
    const paths = selection.group === group && selectedPaths.has(file.path) ? selectedPaths : new Set([file.path])
    if (paths !== selectedPaths) setSelection({ group, paths: [file.path], anchor: file.path })
    setFileMenu({ file, files: groups[group].filter(item => paths.has(item.path)), group, x, y, request: Symbol(), loading: true })
  }, [groups, selectedPaths, selection.group])
  const onSelectFile = useCallback<SelectFile>((file, group, event) => {
    const additive = event.ctrlKey || event.metaKey
    let paths = [file.path]
    let anchor = file.path
    if (event.shiftKey && selection.group === group && selection.anchor) {
      const files = groups[group]
      const from = files.findIndex(item => item.path === selection.anchor)
      const to = files.findIndex(item => item.path === file.path)
      if (from >= 0 && to >= 0) paths = files.slice(Math.min(from, to), Math.max(from, to) + 1).map(item => item.path)
      if (additive) paths = [...new Set([...selection.paths, ...paths])]
      anchor = selection.anchor
    } else if (additive && selection.group === group) {
      paths = selectedPaths.has(file.path) ? selection.paths.filter(path => path !== file.path) : [...selection.paths, file.path]
    }
    setSelection({ group, paths, anchor })
    return !event.shiftKey && !additive
  }, [groups, selection, selectedPaths])
  useEffect(() => {
    setSelection(previous => {
      if (!previous.group) return previous
      const valid = new Set(groups[previous.group].map(file => file.path))
      const paths = previous.paths.filter(path => valid.has(path))
      return paths.length === previous.paths.length ? previous : { ...previous, paths, anchor: previous.anchor && valid.has(previous.anchor) ? previous.anchor : null }
    })
  }, [groups])
  const menuPath = fileMenu?.file.path
  const menuRequest = fileMenu?.request
  useEffect(() => {
    if (!menuPath) return
    let current = true
    void readWorkspaceEntry(root.id, menuPath, () => current).then(entry => {
      if (current) setFileMenu(previous => previous && previous.request === menuRequest ? { ...previous, entry, loading: false } : previous)
    }).catch(() => {
      // Unreadable/missing metadata never enables actions that require a disk entry.
      if (current) setFileMenu(previous => previous && previous.request === menuRequest ? { ...previous, loading: false, metadataFailed: true } : previous)
    })
    return () => { current = false }
  }, [root.id, menuPath, menuRequest])

  useEffect(() => {
    if (!fileMenu) return
    const files = groups[fileMenu.group]
    if (fileMenu.files.some(target => !files.some(file => file.path === target.path && file.status === target.status))) setFileMenu(null)
  }, [groups, fileMenu])

  const stagedAssistEnabled = Boolean(agentEnabled && !outside && !operation && !status?.conflicts.length && status?.staged.length)
  const stagedActions = useGitStagedActions({
    root: root.id,
    message,
    onApply: replaceDraft,
    enabled: stagedAssistEnabled,
  })

  const toggle = (key: string) => setCollapsed((c) => ({ ...c, [key]: !c[key] }))

  /** After commit / undo the commit that inline blame points at is gone: clear the cache and refetch on demand */
  const refreshBlame = () => {
    const blame = useBlame.getState()
    blame.clear()
    for (const tab of useTabs.getState().tabs) {
      if (tab.root === root.id && tab.kind === 'file') blame.scheduleFetch(tab)
    }
  }

  const afterCommit = () => {
    setOperationMessage(null)
    setAmend(false); setSkipHooks(false)
    refreshBlame()
  }

  // Optimistic rows have no confirmed index fingerprint. Never commit only hidden files.
  // Pin ordinary commits too when a confirmed index is available. A quick Stage + Commit still
  // drains the queued write, whose resulting fingerprint does not exist yet.
  const guardIndex = filtered || outside > 0 || Boolean(status?.stagedFingerprint && !indexPending)
  const canCommitIndex = !guardIndex || Boolean(status?.stagedFingerprint && !indexPending && (groups.staged.length || !outside))
  const canSubmit = operation
    ? !turn && status?.conflicts.length === 0 && status.staged.length > 0 && busy === null
    : Boolean(status && !status.conflicts.length && message.trim() && (status.staged.length > 0 || (amend && status.head)) && busy === null && canCommitIndex)

  const submitHint = canSubmit || !status ? undefined
    : busy ? undefined
    : status.conflicts.length ? t('git.needResolve')
    : filtered && (operation || (hiddenStaged && !groups.staged.length)) ? t('git.turn.showAllToContinue')
    : !status.staged.length && !(amend && status.head && !operation) ? t('git.needStage')
    : !operation && !message.trim() ? t('git.needMessage') : undefined
  const remoteAction = busy === 'push' ? t('git.pushing')
    : busy === 'pull' ? t('git.pull') : busy === 'fetch' ? t('git.fetchAllTip') : undefined

  const doCommit = async () => {
    if (!status || !canSubmit) return
    if (operation) {
      if (status.conflicts.length > 0) return
      void continueOperation(root.id, message).then((ok) => {
        if (ok) {
          afterCommit()
          void refreshFromDisk(root.id)
        }
      })
      return
    }
    if (guardIndex) {
      const ui = useUi.getState()
      if (ui.confirmReq) return
      if (outside) {
        const visible = new Set(groups.staged)
        const names = hiddenStaged <= VISIBLE_TURN_FILES ? status.staged.filter(file => !visible.has(file)).map(fileLabel) : []
        const ok = await ui.confirm({
          title: t('git.turn.confirm'),
          message: [hiddenStaged ? t('git.turn.outside', { count: hiddenStaged }) : '', ...names,
            status.stagedOutsideRoot ? t('git.turn.outsideRoot', { count: status.stagedOutsideRoot }) : ''].filter(Boolean).join('\n'),
          confirmText: submitLabel,
          confirmOnEnter: false,
        })
        if (!ok || !textareaRef.current || (query && filterInput.current?.value !== pathFilter)) return
        if (useGitCommitDraft.getState()[root.id] !== draft) return textareaRef.current.focus()
      }
      const git = useGit.getState()
      if ((turn && !isCurrentTurn(turn)) || git.busy || git.indexPending[root.id] ||
          git.statuses[root.id]?.stagedFingerprint !== status.stagedFingerprint) {
        ui.toast(t('error.git.stagedChanged'), 'info')
        return
      }
    }
    const ok = await commit(root.id, message, { amend, skipHooks, ...(guardIndex ? { expectedStaged: status.stagedFingerprint } : {}) })
    if (ok) {
      setPathFilter(current => current === pathFilter ? null : current)
      afterCommit()
      if (turn && useGit.getState().turnFilter === turn.target) useGit.getState().setTurnFilter(null)
    }
  }

  const baseSubmitLabel = operation
    ? t(OP_SUBMIT_LABEL[operation.kind] ?? 'common.continue')
    : t(amend ? 'git.amendCommit' : 'git.commit')
  const submitLabel = skipHooks && !operation
    ? t('git.commitSkipChecks', { action: baseSubmitLabel })
    : baseSubmitLabel

  const onClickConflictFile = useCallback(
    (file: GitFile) => void openFile(root.id, file.path),
    [openFile, root.id],
  )
  const onClickStagedFile = useCallback(
    (file: GitFile) => void openDiff(root.id, file.path, true),
    [openDiff, root.id],
  )
  const onClickChangedFile = useCallback(
    (file: GitFile) => void openDiff(root.id, file.path, false),
    [openDiff, root.id],
  )

  const conflictRowActions = useCallback(
    (file: GitFile): RowAction[] => [{
      title: t('git.markResolved'), icon: 'check', run: () => void stage(root.id, [file.path]),
    }],
    [root.id, stage, t],
  )
  const stagedRowActions = useCallback(
    (file: GitFile): RowAction[] => [{
      title: t('git.unstage'), icon: 'minus', run: () => void unstage(root.id, [file.path]),
    }],
    [root.id, t, unstage],
  )
  const changedRowActions = useCallback(
    (file: GitFile): RowAction[] => [
      // Untracked files have no index entry to restore from, so discarding one would just delete it;
      // that destructive path stays in the file menu (Remove) instead of a hover button.
      ...(file.status === '?'
        ? []
        : [{ title: t('git.discardChanges'), icon: 'undo' as const, danger: true, run: () => void discard(root.id, [file.path]) }]),
      { title: t('git.stage'), icon: 'plus', run: () => void stage(root.id, [file.path]) },
    ],
    [discard, root.id, stage, t],
  )

  const renderGroup = (
    key: FileGroup,
    title: string,
    files: GitFile[],
    actions: { label: string; icon: IconName; run: () => void; disabled?: boolean; danger?: boolean }[],
    onClickFile: ClickFile,
    rowActions: RowActionFactory,
    conflictGroup = false,
    headerAction?: React.ReactNode,
  ) => {
    if (files.length === 0) return null
    const isCollapsed = collapsed[key]
    return (
      <div>
        <div className="group flex items-center gap-1.5 bg-hover pl-3 pr-2 py-[3px]">
          <StagingCheckbox showTip label={t(key === 'conflicts' ? 'git.markResolvedFirst' : key === 'staged'
            ? filtered ? 'git.turn.unstage' : 'git.unstageAll' : filtered ? 'git.turn.stage' : 'git.stageAll')}
            checked={key === 'staged'} disabled={busy !== null || key === 'conflicts' || files.every(file => file.path.endsWith('/'))}
            onChange={() => { const paths = files.filter(file => !file.path.endsWith('/')).map(file => file.path); if (key === 'staged') void unstage(root.id, paths); else void stage(root.id, paths) }} />
          <button aria-expanded={!isCollapsed} onClick={() => toggle(key)} className={`flex min-w-0 flex-1 items-center gap-1 text-left ${conflictGroup ? 'text-danger' : key === 'staged' ? 'text-accent' : 'text-fg/90'}`}>
            <Icon name={isCollapsed ? 'chevron-right' : 'chevron-down'} size={12} className="text-muted" />
            <span className="truncate text-2xs font-semibold">
              {title}
            </span>
            <span className="ui-badge ml-1 min-w-4 shrink-0 bg-hover-strong font-medium">{files.length}</span>
          </button>
          {headerAction && <div className="flex w-7 shrink-0 justify-center">{headerAction}</div>}
          <div className="git-group-actions invisible flex items-center gap-0.5 pr-1 group-hover:visible group-focus-within:visible empty:hidden">
            {actions.map((action) => (
              <IconButton size="xs"
                key={action.label}
                danger={action.danger}
                label={action.label}
                disabled={busy !== null || action.disabled}
                onClick={action.run}
                className={action.danger ? 'text-danger' : undefined}
              >
                <Icon name={action.icon} size={action.danger ? 14 : 12} />
              </IconButton>
            ))}
          </div>
        </div>

        {!isCollapsed ? (
          <VirtualFileRows
            rootId={root.id}
            reviewPaths={review.paths}
            files={files}
            sourceFiles={sourceGroups[key]}
            busy={busy !== null}
            conflictGroup={conflictGroup}
            rowActions={rowActions}
            onClickFile={onClickFile}
            group={key}
            onFileMenu={onFileMenu}
            selectedPaths={selection.group === key ? selectedPaths : emptySelection}
            onSelectFile={onSelectFile}
            onToggleStaging={onToggleStaging}
            label={title}
          />
        ) : null}
      </div>
    )
  }

  if (!status) {
    return (
      <div className="px-3 py-2 text-xs text-muted">
        <div className="mb-1 truncate font-semibold text-fg/80">{root.name}</div>
        {loading === false ? (
          <PanelError message={t('git.error.title')} onRetry={() => void refresh(root.id, true)} />
        ) : (
          <PanelLoading label={t('git.loading')} />
        )}
      </div>
    )
  }

  const changes = groups.changes

  const fileItems: MenuItem[] = []
  if (fileMenu) {
    const { file, files, group, entry, loading } = fileMenu
    const multiple = files.length > 1
    const paths = files.map(item => item.path)
    const removable = files.filter(item => item.status !== 'D' || (!multiple && Boolean(entry && !entry.isDir))).map(item => item.path)
    const ignored = files.filter(item => item.status === '?' && !item.path.endsWith('/')).map(item => item.path)
    const regularFile = entry && !entry.isDir && !entry.isSymlink
    const gitFile = !file.path.endsWith('/') && !entry?.isDir
    const mutationDisabled = busy !== null || loading || fileMenu.metadataFailed || files.some(item => item.path.endsWith('/'))
    if (!multiple && group !== 'conflicts' && gitFile && !entry?.isSymlink) fileItems.push({
      label: t('git.openChanges'), disabled: loading || fileMenu.metadataFailed,
      onClick: () => void openDiff(root.id, file.path, group === 'staged'),
    })
    if (!multiple && regularFile) fileItems.push({ label: t('diff.openFile'), onClick: () => void openFile(root.id, file.path) })
    if (gitFile) {
      if (fileItems.length) fileItems.push({ type: 'separator' })
      if (group === 'conflicts') {
        if (!multiple) fileItems.push({ label: t('git.markResolved'), disabled: mutationDisabled, onClick: () => void stage(root.id, paths) })
        if (!multiple && regularFile) fileItems.push({ label: t('git.regenerateMarkers'), disabled: mutationDisabled, onClick: () => void resetConflict(root.id, file.path) })
      } else if (group === 'staged') {
        fileItems.push({ label: t('git.unstage'), disabled: mutationDisabled, onClick: () => void unstage(root.id, paths) })
      } else {
        fileItems.push({ label: t('git.stage'), disabled: mutationDisabled, onClick: () => void stage(root.id, paths) })
        if (!entry?.isSymlink) fileItems.push({
          label: t('git.discardChanges'), danger: true,
          disabled: mutationDisabled, onClick: () => void discard(root.id, paths),
        })
      }
      fileItems.push({ label: t('git.ignoreFiles'), description: t('git.ignoreFilesHint'),
        disabled: mutationDisabled || !ignored.length, onClick: () => void ignoreFiles(root.id, ignored) })
      if (multiple || entry) fileItems.push({ label: multiple ? t('git.removeFiles') : t('git.deleteFile'), danger: true,
        disabled: mutationDisabled || !removable.length, onClick: () => void removeFiles(root.id, removable) })
    }
    if (!multiple && entry && !entry.isDir) {
      if (fileItems.length) fileItems.push({ type: 'separator' })
      if (agentEnabled && regularFile) fileItems.push({
        label: t('commands.agent.ask'),
        shortcut: agentKeys || undefined,
        onClick: () => { useAgent.getState().newChat(root.id, [{ rel: file.path, isDir: false }]) },
      })
      fileItems.push(
        { label: t('explorer.rename'), disabled: mutationDisabled, onClick: () => void renameEntryFlow(root.id, file.path) },
        { label: t(revealInFileManagerKey()), onClick: () => void revealEntry(root.id, file.path) },
      )
    }
    if (fileItems.length) fileItems.push({ type: 'separator' })
    fileItems.push(
      { label: t('explorer.copyRelativePath'), disabled: multiple, onClick: () => void copyText(paths.join('\n'), t('explorer.copyRelativePath')) },
      { label: t('explorer.copyAbsolutePath'), disabled: multiple, onClick: () => void copyText(paths.map(path => `${root.id}/${path}`).join('\n'), t('explorer.copyAbsolutePath')) },
      { label: t('explorer.copyName'), disabled: multiple, onClick: () => void copyText(paths.map(path => basename(path.replace(/\/+$/, ''))).join('\n'), t('explorer.copyName')) },
    )
  }

  const trackedChanges = status.staged.length + status.changes.length
  const identityName = (temporaryIdentity ?? identityInfo?.effective)?.name ?? t('git.identityUnset')
  const identityDescription = temporaryIdentity ? `${identityName} · ${t('git.temporaryIdentity')}` : identityName
  const moreItems: MenuItem[] = [
    { label: t('git.pull'), disabled: busy !== null, onClick: () => void pull(root.id) },
    { label: t('git.push'), disabled: busy !== null, onClick: () => void push(root.id) },
    { label: t('git.fetchAllTip'), disabled: busy !== null, onClick: () => void fetch(root.id) },
    { type: 'separator' },
    { label: t('git.createBranch'), disabled: busy !== null || Boolean(operation) || !status.head,
      onClick: () => setDialog({ kind: 'create', root: root.id, current: status.branch }) },
    { label: t('git.forcePush'), danger: true, disabled: busy !== null || Boolean(operation) || !status.head,
      onClick: () => setDialog({ kind: 'forcePush', root: root.id, current: status.branch }) },
    { type: 'separator' },
    {
      label: t('git.undoLastCommit'),
      disabled: !status.head || Boolean(operation) || busy !== null,
      onClick: () => {
        void undoLastCommit(root.id).then((message) => {
          if (message === null) return
          setAmend(false)
          setSkipHooks(false)
          refreshBlame()
        })
      },
    },
    { type: 'separator' },
    {
      label: t('git.stash.applyPrevious'),
      disabled: busy !== null || Boolean(operation) || stashCount === null || stashCount === 0,
      onClick: () => void applyPreviousStash(root.id),
    },
    { type: 'separator' },
    {
      label: t('git.resetAll'),
      danger: true,
      disabled: filtered || busy !== null || Boolean(operation) || !status.head || trackedChanges === 0,
      onClick: () => void resetAll(root.id),
    },
    { type: 'separator' },
    {
      label: t('git.commitIdentity'),
      description: identityDescription,
      disabled: busy !== null,
      onClick: () => setDialog({ kind: 'identity', root: root.id }),
    },
    { label: t('git.viewRemote'), onClick: () => void openRemoteRepository(root.id) },
    { label: t('git.settings.title'), onClick: () => useTabs.getState().openGitSettings(root.id) },
  ]
  // Once every conflict is resolved the operation card disappears; keep skip / abort reachable here.
  if (operation && status.conflicts.length === 0) {
    moreItems.push(
      { type: 'separator' },
      {
        label: t('common.skip'),
        disabled: !operation.canSkip || busy !== null,
        onClick: () => {
          void skipOperation(root.id).then((ok) => {
            if (ok) void refreshFromDisk(root.id, { force: true })
          })
        },
      },
      {
        label: t('common.abort'),
        danger: true,
        disabled: busy !== null,
        onClick: () => {
          void abortOperation(root.id).then((ok) => {
            if (ok) {
              afterCommit()
              void refreshFromDisk(root.id, { force: true })
            }
          })
        },
      },
    )
  }

  const empty = status.isRepo && !status.error && !operation && !busy && !indexPending &&
    !status.conflicts.length && !groups.staged.length && !changes.length

  return (
    <div className={empty ? 'flex flex-auto flex-col' : undefined}>
      {historyMenu ? <GitCommitHistory root={root.id} {...historyMenu} onClose={closeHistory} onPick={replaceDraft} /> : null}
      {dialog ? <GitDialogs key={`${dialog.kind}:${dialog.root}`} dialog={dialog} onClose={() => setDialog(null)} /> : null}
      {commitMenu ? <ContextMenu anchor={commitMenu.anchor} x={commitMenu.x - 200} y={commitMenu.y} onClose={() => setCommitMenu(null)} items={[
        ...(stagedAssistEnabled ? [{
          label: t('git.assist.generate'), tip: t('git.assist.generateTip'), icon: 'agent' as const,
          disabled: stagedActions.locked || !!stagedActions.pending || stagedActions.generating,
          onClick: () => void stagedActions.run('commit'),
        }] : []),
        { label: t('git.commitHistory'), icon: 'rotate-ccw', disabled: busy !== null,
          onClick: () => setHistoryMenu({ x: commitMenu.x, y: commitMenu.y }) },
        { label: t('git.clearCommitMessage'), icon: 'close', disabled: !message.length || busy !== null,
          onClick: () => replaceDraft('') },
        { type: 'separator' },
        { label: t('git.amendOption'), checked: amend, keepOpen: true, disabled: busy !== null || Boolean(operation) || !status.head, onClick: () => setAmend(!amend) },
        { label: t('git.skipHooksOption'), danger: true, checked: skipHooks, keepOpen: true, disabled: busy !== null || Boolean(operation), onClick: () => setSkipHooks(!skipHooks) },
      ]} /> : null}
      <div className="git-panel-tools flex flex-wrap items-center gap-1.5 px-2 py-1.5">
        {status.isRepo ? <ActionButton icon="git-graph" tip={t('git.graph.title')} onClick={() => useTabs.getState().openGitGraph(root.id)} /> : null}
        <div className="min-w-0 flex-[1_1_3rem]">
          <button type="button" aria-label={status.branch} data-tip={status.branch}
            aria-haspopup="dialog" disabled={busy !== null || !status.head}
            onClick={() => useUi.getState().openBranchMenu({ root: root.id, localOnly: true })}
            className="block w-fit max-w-full cursor-pointer truncate rounded px-1 text-left text-xs font-semibold text-fg/85 hover:bg-hover hover:text-fg disabled:cursor-not-allowed disabled:opacity-40">
            {status.branch}
          </button>
        </div>
        <div className="ml-auto flex items-center gap-0.5">
          {status.isRepo && <GitSyncButton root={root.id} status={status} busy={busy} />}
          {!operation && (pathFilter !== null || sourceGroups.staged.length + sourceGroups.changes.length > 0) &&
            <IconButton ref={filterButton} size="compact" label={t('git.filterFiles')} aria-pressed={pathFilter !== null}
              onClick={() => setPathFilter(value => value === null ? '' : null)}>
              <Icon name="filter" size={14} />
            </IconButton>}
          <ActionButton icon={loading ? 'spinner' : 'refresh'} tip={t('git.refreshTip')} onClick={() => void refresh(root.id, true)} />
          <ActionButton
            icon="more"
            tip={t('git.moreActions')}
            onClick={(e) => {
              const rect = e.currentTarget.getBoundingClientRect()
              setFileMenu(null)
              setCommitMenu(null)
              setStashCount(null)
              void api.gitStashCount(root.id).then(setStashCount).catch(() => setStashCount(null))
              setMenu({ x: rect.right - 190, y: rect.bottom + 4 })
            }}
          />
        </div>
      </div>

      {pathFilter !== null && (
        <div className="ui-field-group mx-2 mb-1.5 flex h-7 items-center gap-1.5 pl-2 pr-1">
          <Icon name="search" size={13} className="shrink-0 text-muted" />
          <input ref={filterInput} autoFocus aria-label={t('git.filterFiles')} placeholder={t('git.filterFiles')}
            autoComplete="off" autoCorrect="off" autoCapitalize="none" spellCheck={false}
            className="min-w-0 flex-1 bg-transparent text-sm outline-none" value={pathFilter}
            onChange={event => {
              setPathFilter(event.target.value)
              setCollapsed(previous => previous.staged || previous.changes ? { conflicts: !!previous.conflicts } : previous)
            }}
            onKeyDown={event => {
              if (event.nativeEvent.isComposing || event.keyCode === 229) return
              if (event.key === 'Escape') {
                event.preventDefault()
                event.stopPropagation()
                setPathFilter(null)
                filterButton.current?.focus()
              } else if (event.key === 'Enter' && query) {
                event.preventDefault()
                const group = !collapsed.staged && groups.staged.length ? 'staged' : 'changes'
                const file = groups[group][0]
                if (file && !collapsed[group] && !file.path.endsWith('/')) {
                  setSelection({ group, paths: [file.path], anchor: file.path })
                  void openDiff(root.id, file.path, group === 'staged')
                }
              }
            }}
          />
          {query && <span className="shrink-0 text-2xs tabular-nums text-muted" aria-live="polite">
            {groups.staged.length + groups.changes.length}/{sourceGroups.staged.length + sourceGroups.changes.length}
          </span>}
          {pathFilter && <IconButton size="xs" label={t('git.graph.clearSearch')}
            onClick={() => { setPathFilter(''); filterInput.current?.focus() }}>
            <Icon name="close" size={12} />
          </IconButton>}
        </div>
      )}

      {menu ? (
        <ContextMenu
          x={menu.x}
          y={menu.y}
          items={moreItems}
          onClose={() => setMenu(null)}
        />
      ) : null}

      {fileMenu ? (
        <ContextMenu x={fileMenu.x} y={fileMenu.y} items={fileItems}
          maxHeight={Math.max(0, Math.min(420, window.innerHeight - 16))} onClose={() => setFileMenu(null)} />
      ) : null}

      {operation && status.conflicts.length > 0 ? (
        <div className="mx-2 mb-1.5 rounded-control border border-warning/40 bg-warning/10 px-2 py-1.5">
          <div className="flex items-center gap-1.5 text-xs">
            <Icon name="git" size={12} className="shrink-0 text-warning" />
            <span className="truncate text-fg/90">{operation.label}</span>
            <span className="shrink-0 text-danger">
              {t('git.conflictsCount', { count: status.conflicts.length })}
            </span>
          </div>
          <div className="mt-1.5 flex items-center gap-1.5">
            <button
              disabled={status.conflicts.length > 0 || busy !== null}
              title={status.conflicts.length > 0 ? t('git.markResolvedFirst') : undefined}
              onClick={doCommit}
              className="rounded-inline border border-line px-2 py-[2px] text-2xs text-fg/90 hover:bg-hover disabled:cursor-not-allowed disabled:opacity-40"
            >
              {t('common.continue')}
            </button>
            {operation.canSkip ? (
              <button
                disabled={busy !== null}
                onClick={() => {
                  void skipOperation(root.id).then((ok) => {
                    if (ok) void refreshFromDisk(root.id, { force: true })
                  })
                }}
                className="rounded-inline border border-line px-2 py-[2px] text-2xs text-muted hover:bg-hover hover:text-fg disabled:opacity-40"
              >
                {t('common.skip')}
              </button>
            ) : null}
            <button
              disabled={busy !== null}
              onClick={() => {
                void abortOperation(root.id).then((ok) => {
                  if (ok) {
                    afterCommit()
                    void refreshFromDisk(root.id, { force: true })
                  }
                })
              }}
              className="ml-auto rounded-inline px-2 py-[2px] text-2xs text-danger hover:bg-danger/15 disabled:opacity-40"
            >
              {t('common.abort')}
            </button>
          </div>
        </div>
      ) : null}

      {remoteAction && <span role="status" className="sr-only">{remoteAction}</span>}
      {pullSummary && <Suspense fallback={null}>
        <PullSummary key={pullSummary.range.after} root={root.id} summary={pullSummary} agentEnabled={agentEnabled} />
      </Suspense>}
      {turn && <GitPanelTurnFilter turn={turn} outside={hiddenStaged} review={review} operation={!!operation} />}
      {!turn && hiddenStaged > 0 && <div aria-live="polite" className="px-2 pb-1.5 text-2xs text-warning">
        {t('git.turn.outside', { count: hiddenStaged })}
      </div>}
      {!!status.stagedOutsideRoot && <div className="px-2 pb-1.5 text-2xs text-warning">
        {t('git.turn.outsideRoot', { count: status.stagedOutsideRoot })}
      </div>}
      <div className="px-2 pb-1.5">
        {stagedAssistEnabled && <GitCommitProposal controller={stagedActions} />}
        <GitCommitComposer
          textareaRef={textareaRef}
          message={message}
          placeholder={operation ? t('git.commitPlaceholderOp', { label: operation.label }) : t('git.commitPlaceholder')}
          onChange={setMessage}
          canSubmit={canSubmit}
          submitHint={submitHint}
          submitLabel={busy === 'commit' || busy === 'continue' ? t('git.processing') : submitLabel}
          onSubmit={doCommit}
          busy={busy !== null}
          generating={stagedAssistEnabled && (stagedActions.generating || stagedActions.pending === 'commit')}
          optionsOpen={Boolean(commitMenu)}
          onOptions={anchor => {
            const rect = anchor.getBoundingClientRect()
            setMenu(null)
            setFileMenu(null)
            setHistoryMenu(null)
            setCommitMenu(commitMenu ? null : { anchor, x: rect.right, y: rect.bottom + 4 })
          }}
        />
      </div>

      {empty && <TideEmptyState label={t(query ? 'git.noMatchingFiles' : turn ? 'git.turn.empty' : 'git.pullSummary.noFiles')} />}

      {renderGroup(
        'conflicts',
        t('git.section.conflicts'),
        status.conflicts,
        // Deliberately no "mark all resolved": bulk git add before conflicts are handled would
        // mark files still containing <<<<<<< as resolved. Marking one by one matches VSCode.
        [],
        // Conflict files open the worktree file directly: the user's own edits stay visible and the
        // editor's "accept current / accept incoming / accept both" buttons keep working
        onClickConflictFile,
        conflictRowActions,
        true,
      )}

      {renderGroup(
        'staged',
        t('git.section.staged'),
        groups.staged,
        [],
        onClickStagedFile,
        stagedRowActions,
        false,
        stagedAssistEnabled ? <GitReviewStagedAction controller={stagedActions} /> : null,
      )}

      {renderGroup(
        'changes',
        t('git.section.changes'),
        changes,
        filtered ? [] : [
          {
            label: t('git.discardAllChanges'),
            icon: 'trash',
            danger: true,
            disabled: busy !== null,
            run: () => void discardAllChanges(root.id),
          },
        ],
        onClickChangedFile,
        changedRowActions,
      )}
    </div>
  )
})

export function GitPanel() {
  const t = useT()
  const turn = useGitPanelTurn()
  const roots = useWorkspace((s) => s.roots)
  const refresh = useGit((s) => s.refresh)
  const scrollerRef = useRef<HTMLDivElement>(null)
  const contentRef = useRef<HTMLDivElement>(null)
  const [scroll, setScroll] = useState({ scrollTop: 0, viewportHeight: 0 })
  const [layoutVersion, setLayoutVersion] = useState(0)

  const gitRoots = roots.filter((r) => r.isGitRepo)
  // Probe non-repo projects too: after a git init in the terminal this must discover it by itself
  // (the watcher is the main path; the 10s poll below only covers missed events)
  const probeKey = roots.map((r) => `${r.id}:${r.isGitRepo}`).join('|')

  useLayoutEffect(() => {
    if (scrollerRef.current) scrollerRef.current.scrollTop = 0
    setScroll(previous => previous.scrollTop ? { ...previous, scrollTop: 0 } : previous)
  }, [turn?.target])

  useLayoutEffect(() => {
    const scroller = scrollerRef.current
    if (!scroller) {
      setScroll((previous) =>
        previous.scrollTop === 0 && previous.viewportHeight === 0
          ? previous
          : { scrollTop: 0, viewportHeight: 0 },
      )
      return
    }
    let frame = 0
    let contentHeight = contentRef.current?.clientHeight ?? 0
    const update = () => {
      frame = 0
      const next = { scrollTop: scroller.scrollTop, viewportHeight: scroller.clientHeight }
      setScroll((previous) =>
        previous.scrollTop === next.scrollTop && previous.viewportHeight === next.viewportHeight
          ? previous
          : next,
      )
    }
    const measureContent = () => {
      const content = contentRef.current
      if (!content) return
      const height = content.clientHeight
      if (height === contentHeight) return
      contentHeight = height
      setLayoutVersion((version) => version + 1)
    }
    const schedule = () => {
      if (!frame) {
        frame = requestAnimationFrame(() => {
          measureContent()
          update()
        })
      }
    }
    const observer = new ResizeObserver(schedule)
    observer.observe(scroller)
    if (contentRef.current) observer.observe(contentRef.current)
    scroller.addEventListener('scroll', schedule, { passive: true })
    update()
    return () => {
      observer.disconnect()
      scroller.removeEventListener('scroll', schedule)
      if (frame) cancelAnimationFrame(frame)
    }
  }, [gitRoots.length])

  const scrollValue = useMemo<GitScrollState>(
    () => ({ ...scroll, layoutVersion, scrollerRef }),
    [layoutVersion, scroll],
  )

  useEffect(() => {
    if (!probeKey) return
    void refresh(turn?.target.root, true)
  }, [probeKey, turn?.target, refresh])

  if (roots.length === 0) {
    return <TideEmptyState className="h-full" label={t('git.openProjectFirst')} />
  }

  if (gitRoots.length === 0) {
    return <TideEmptyState className="h-full" label={`${t('git.notRepo')} ${t('git.gitInitHint')}`} />
  }

  return (
    <GitScrollContext.Provider value={scrollValue}>
      <div className="relative flex h-full min-h-0 flex-col">
        <div ref={scrollerRef} data-git-scroller className="overlay-scroll-pane min-h-0 flex-1 overflow-y-auto">
          <div ref={contentRef} className="flex min-h-full flex-col">
            {gitRoots.map((root) => (
              <div key={root.id} className={turn && root.id !== turn.target.root ? 'hidden' : 'contents'}>
                <RepoSection root={root} turn={turn?.target.root === root.id ? turn : undefined} />
              </div>
            ))}
          </div>
        </div>
        <OverlayScrollbar scrollerRef={scrollerRef} contentRef={contentRef} />
      </div>
    </GitScrollContext.Provider>
  )
}
