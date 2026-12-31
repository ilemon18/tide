import type { VoiceSettings } from './agentVoice'
import type { ShortcutPreset } from './commandRegistry'
import type { ShortcutOverrides } from './shortcuts'
import { invoke } from '@tauri-apps/api/core'
import type { GitLocale, Locale } from '../i18n/types'
import type { CustomProvider } from './customProviders'
import { hasMessage, t } from '../i18n'
import { normalizeGitActions } from './gitActionTriggers'

export type WorkspaceInfo = { root: string; name: string; isGitRepo: boolean }

/** Backend fs:changed event. A rescan means paths alone are not a complete change set. */
export type FsChanged = {
  root: string
  git: boolean
  worktree: boolean
  contentOnly?: boolean
  paths: string[]
  rescan: boolean
  ignoreChanged: boolean
}

export type DirEntryInfo = {
  name: string
  path: string
  isDir: boolean
  isSymlink: boolean
  size: number
  mtime: number
  ignored: boolean
}

export type DirPage = {
  entries: DirEntryInfo[]
  total: number
  hasMore: boolean
  truncated: boolean
}

export type FilePayload = {
  content: string
  size: number
  mtime: number
  binary: boolean
}

export type SavedFile = { size: number; mtime: number }
/** A stored attachment: Tide's own cache path, which the model opens through its file tools. */
export type StoredAttachment = { size: number; mtime: number; path: string }
export type FileStat = { size: number; mtime: number }
export type DeleteMode = 'trash' | 'permanent'
/** One external file selected by the native dialog and granted to this window. */
export type ExternalFileInfo = {
  path: string
  size: number
  mtime: number
  exists: boolean
}

/** UTF-16 sorted paths, ready for binary search in the webview. */
export type FileIndexPage = { files: string[]; truncated: boolean }

export type PathInfo = { isDir: boolean; isFile: boolean; name: string }
/** A contained agent path either opens in the editor or has already opened as a directory. */
export type AgentPathAction = 'file' | 'openedDirectory'
/** Process launch target: explicit directories and at most one exact absolute file path. */
export type StartTarget = { roots: string[]; file: string | null }

export type GitFile = { path: string; status: string; oldPath?: string }

export type GitBranch = {
  /** Local branches use short names (main), remote ones carry the remote (origin/main) */
  name: string
  kind: 'local' | 'remote'
  current: boolean
  upstream: string
  ahead?: number
  behind?: number
  /** Full object id; render with shortSha instead of storing an abbreviation. */
  sha: string
  /** Last commit time (unix seconds) */
  time: number
  /** Last commit subject */
  subject: string
}

export type GitBranches = {
  current: string
  detached: boolean
  branches: GitBranch[]
}

/** merge | cherry-pick | revert | rebase */
export type GitOperationKind = 'merge' | 'cherry-pick' | 'revert' | 'rebase' | 'am'

export type GitOperation = {
  kind: GitOperationKind
  label: string
  canSkip: boolean
}

export type GitDiscardResult = {
  restored: string[]
  deleted: string[]
  error: CodedError | null
}

export type GitRemoveResult = { deleted: string[]; error: CodedError | null }
export type GitIdentity = { name: string; email: string }
export type GitIdentityInfo = { global: GitIdentity; effective: GitIdentity; useGlobal: boolean }
export type GitRefVisibility = 'none' | 'local' | 'all'
export type GitPreferences = { mergeAutoCommit: boolean; mergeLog: boolean; mergeNoFf: boolean; pullRebase: boolean;
  autoRefresh: boolean; backgroundFetch: boolean; disableSubmoduleRecursion: boolean }
export type GitRemote = { name: string; url: string }
export type GitStashEntry = { selector: string; sha: string; time: number; message: string }
export type GitStashPage = { entries: GitStashEntry[]; hasMore: boolean }
export type GitActionTitleColor = 'default' | 'accent' | 'success' | 'warning' | 'danger'
export type GitActionTriggerCondition = 'PUSH' | 'PULL' | 'FETCH'
export type GitActionTriggerConfig = {
  enabled: boolean
  conditions: GitActionTriggerCondition[]
  projects: string[]
  branches: string[]
  promptTimeoutSeconds: number
  autoRun: boolean
}
export type GitAction = {
  id: string
  name: string
  command: string
  titleColor?: GitActionTitleColor
  /** An unset value inherits the global Actions output preference. */
  showOutput?: boolean
  trigger?: GitActionTriggerConfig
}
export type GitActions = { revision: string; actions: GitAction[]; showOutput: boolean }
export type GitActionEnvironmentScopeName = 'project' | 'global'
export type GitActionEnvironmentVariable = { name: string; value: string }
export type GitActionEnvironmentScope = { revision: string; variables: GitActionEnvironmentVariable[] }
export type GitActionEnvironments = { project: GitActionEnvironmentScope; global: GitActionEnvironmentScope }
export type GitActionEnvironmentProject = { projectKey: string; variables: GitActionEnvironmentVariable[] }
export type GitActionEnvironmentTransfer = { global: GitActionEnvironmentVariable[]; projects: GitActionEnvironmentProject[] }
export type GitActionEnvironmentProjectRevision = { projectKey: string; revision: string }
export type GitActionEnvironmentRevisions = { globalRevision: string; projects: GitActionEnvironmentProjectRevision[] }
export type GitActionRunResult = {
  success: boolean
  exitCode: number | null
  stopped: boolean
  timedOut: boolean
}
export type AgentVerificationResult = GitActionRunResult & { output: string; clipped: boolean }
export type GitCommitOptions = { amend?: boolean; skipHooks?: boolean; identity?: GitIdentity | null; resetAuthor?: boolean; expectedStaged?: string }
export type GitBranchTarget = { name: string; kind: 'local' | 'remote' }
export type GitGraphRef = {
  name: string
  kind: 'local' | 'remote' | 'tag' | 'remote-tag'
  sha: string
  head?: boolean
  remoteHead?: boolean
  ahead?: number
  behind?: number
}
export type GitGraphCommit = { sha: string; parents: string[]; subject: string; author: string; email: string; time: number }
export type GitGraphQuery = { scope: 'all' | 'local' | 'current' | 'branch'; branch?: string | null; total?: number | null; remote: boolean; relatedRemotes?: boolean; tags?: boolean; remoteTags?: boolean; ascending: boolean; search: string;
  offset: number; limit: number; snapshot: string | null; light: boolean; locate?: string | null; includeLocateTarget?: boolean; includeLayoutSeed?: boolean; toEnd?: boolean }
export type GitGraphPage = { commits: GitGraphCommit[]; layoutSeed?: Pick<GitGraphCommit, 'sha' | 'parents'>[]; layoutLanes?: { sha: string; colorLane: number }[]; refs: GitGraphRef[]; head: string; branch: string; baseline?: string | null;
  snapshot: string; offset: number; hasMore: boolean; branches: string[]; total: number | null }
export type GitGraphDetail = GitGraphCommit & { body: string; authorTime: number }
export type GitStagedContext = { patch: string; fingerprint: string; subjects: string[]; truncated: boolean }
export type GitPullRange = { branch: string; before: string; after: string; upstream: string }
export type GitPullOutcome = { output: string; range: GitPullRange | null }
export type GitPullSummary = {
  range: GitPullRange
  commitCount: number
  commits: { sha: string; subject: string }[]
  fileCount: number
  files: string[]
}
export type GitGraphFiles = { files: GitFile[]; hasMore: boolean }
export type GitFileBlame = { lines: string[]; ranges: BlameRange[]; truncated: boolean }
export type GitHistoryAction = { action: 'checkout' | 'checkout-as' | 'return' | 'tag' | 'reset' | 'recover' | 'rebase' | 'revert' | 'cherry-pick' | 'merge' | 'branch';
  sha: string; expectedHead: string; name?: string; checkout?: boolean; source?: { name: string; kind: 'local' | 'remote' }; noCommit?: boolean; includeSource?: boolean; mode?: 'soft' | 'mixed' | 'hard'; mainline?: number; identity?: GitIdentity | null }
export type GitResetReturnPreview = { branch: string; head: string; target: string; fingerprint: string }
export type GitRepositoryRef = { name: string; kind: 'local' | 'remote'; sha: string; upstream: string; ahead?: number; behind?: number }
export type GitTag = { name: string; sha: string; commit: string }
export type GitTagSyncChange = { name: string; action: 'added' | 'updated' | 'removed' }
export type GitTagSyncPreview = {
  remote: string; fingerprint: string; localCount: number; remoteCount: number
  added: number; updated: number; removed: number; cacheChanged: boolean; changes: GitTagSyncChange[]; omitted: GitTagSyncChange[]
  omittedCount: number
}
export type GitRepositoryRefs = { head: string; current: string; refs: GitRepositoryRef[]; remotes: GitRemote[]; tagSnapshot: string }
export type GitPushSelection = { remote: string; expectedUrl: string; branches: { local: string; remote: string; sha: string; remoteSha: string | null; track: boolean }[]; tags: boolean; tagSnapshot: string; force: boolean }
export type GitRebaseEntry = { sha: string; subject: string; parents: string[]; time: number;
  action: 'pick' | 'edit' | 'reword' | 'squash' | 'drop'; message: string | null; segment: number }
export type GitRebasePlan = { root: string; gitdir: string; head: string; branch: string; base: string; entries: GitRebaseEntry[]; order: string[] }
export type GitLock = { path: string; fingerprint: string; ageSeconds: number; eligible: boolean }
export type GitConfigEntry = { key: string; value: string }
export type GitGlobalConfiguration = { options: Record<string, string>; aliases: GitConfigEntry[]; rewrites: GitConfigEntry[];
  helpers: string[]; systemLongpaths: string }
export type GitAuthentication = { discoveryLimited?: boolean; helpers: string[]; globalHelpers: string[]; accounts: { url: string; host: string; username: string; stored: boolean; status: 'saved' | 'missing' | 'unavailable' }[] }
export type GitSshPaths = { keyPath: string; configPath: string }
export type GitSshCommand = { command: string; paths: GitSshPaths | null }
export type GitSshInfo = { global: GitSshCommand; effectiveCommand: string; environmentOverride: boolean; configPath: string; keys: string[]; hosts: Record<string, string>[] }
export type GitBranchDeleteResult = { localDeleted: boolean; remoteDeleted: boolean; error: CodedError | null }

export type GitUndoResult = {
  message: string
  /** Post-reset status when it could be read; null tells the UI to run its normal refresh. */
  status: GitStatus | null
}

export type GitStatus = {
  isRepo: boolean
  branch: string
  head: string
  ahead: number
  behind: number
  staged: GitFile[]
  stagedOutsideRoot?: number
  stagedFingerprint?: string
  changes: GitFile[]
  untracked: GitFile[]
  /** Conflicted files; status is the two-letter XY: UU / AA / DU / UD / AU / UA / DD */
  conflicts: GitFile[]
  operation: GitOperation | null
  pendingMessage: string
  error: string | null
}

/** Code font choice: bundled families, locally installed Consolas, or the system stack. */
export type MonoFont = 'jetbrains' | 'fira' | 'consolas' | 'smiley-sans' | 'ibm-plex' | 'source-code' | 'system'

export type Settings = {
  shortcutPreset: ShortcutPreset
  shortcutOverrides: ShortcutOverrides
  schemaVersion: number
  /** UI language: en (default) | zh-CN | ja | es */
  locale: Locale
  /** Appearance mode: system (follow the OS) | light | dark */
  appearance: string
  /** Day palette id, painted in light mode */
  themeLight: string
  /** Night palette id, painted in dark mode */
  themeDark: string
  /** Git interface language; independent of the rest of the app and English by default. */
  gitLocale: GitLocale
  /** File icon set: material | minimal | vscode | catppuccin | devicon | fluent | none */
  iconTheme: string
  /** Code/terminal font */
  fontFamily: MonoFont
  /** Editor text styling; terminal output retains its ANSI styles. */
  fontWeight: number
  fontItalic: boolean
  uiFontWeight: number
  uiFontItalic: boolean
  /** UI font size; sidebar, panels and status bar scale with it */
  uiFontSize: number
  fontSize: number
  gitDiffPreviewBytes: number
  gitDiffPreviewLines: number
  /** Commit graph filters shared across projects; branch-specific choices stay project-local. */
  gitGraphScope: 'all' | 'current'
  gitGraphAscending: boolean
  /** Legacy switches remain readable for settings imported from older versions. */
  gitGraphRemote: boolean
  gitGraphTags: boolean
  gitGraphRemoteMode?: GitRefVisibility
  gitGraphTagMode?: GitRefVisibility
  terminalFontSize: number
  terminalFontWeight: number
  terminalFontItalic: boolean
  /** Terminal scrollback lines */
  terminalScrollback: number
  terminalShell: string
  tabSize: number
  autoSave: boolean
  editorRecovery: boolean
  wordWrap: boolean
  /** Strip trailing whitespace on save */
  trimTrailingWhitespace: boolean
  /** Ensure files end with a newline on save */
  insertFinalNewline: boolean
  /** Draw indent guides in the editor */
  indentGuides: boolean
  /** Draw symbol and find ticks on the editor's right edge; on by default */
  symbolRuler: boolean
  rainbowBrackets: boolean
  /** Dim imported names that are never used (JS/TS, Python, Rust, Java) */
  dimUnusedImports: boolean
  /** Draw ligatures such as == and => as one glyph (off by default) */
  ligatures: boolean
  /** When to format: off | manual | onSave */
  formatMode: 'off' | 'manual' | 'onSave'
  /** Formatter: auto (pick by extension) | prettier | rustfmt | gofmt | black */
  formatTool: 'auto' | 'prettier' | 'rustfmt' | 'gofmt' | 'black'
  showHidden: boolean
  /** Folders holding no files (just one subfolder each) draw as a single row; on by default */
  compactFolders: boolean
  /** GitLens-style current-line blame; on by default (saved configs keep their choice) */
  inlineBlame: boolean
  terminalWebgl: boolean
  /** Lightweight mode: smaller caches, fewer background jobs, off by default */
  lightweightMode: boolean
  /** Download application updates in the background, but always ask before installing */
  autoUpdate: boolean
  configBackupEnabled: boolean
  configBackupFolder: string
  configBackupInterval: 'daily' | 'threeDays' | 'weekly' | 'monthly'
  configBackupMode: 'overwrite' | 'dated'
  configBackupLastAt: number
  gitEnabled: boolean
  terminalEnabled: boolean
  /** Built-in agent service: title-bar entry, explorer context menu, chat tabs */
  agentEnabled: boolean
  /** Show Go Live in the status bar and allow local HTML previews */
  goLiveEnabled: boolean
  /** Show the lazily loaded history list for this project */
  agentHistoryEnabled: boolean
  /** Background task alerts in the owning window */
  notificationCenterEnabled: boolean
  agentTaskAlerts: boolean
  agentVoice: VoiceSettings
  agentTaskSounds: boolean
  agentCompletedSound: boolean
  agentWaitingSound: boolean
  agentPlanSound: boolean
  agentFailedSound: boolean
  /** Opt-in unsent work in the primary webview, separate from transcripts. */
  agentRecovery: boolean
  /** Show agent progress in the macOS menu bar */
  agentMenuBarProgress: boolean
  /** Show open project windows in the macOS menu bar popup */
  agentMenuBarWindows: boolean
  /** Show recently opened files in the macOS menu bar popup */
  agentMenuBarRecentFiles: boolean
  /** Extra user-authored instructions/context appended to every agent turn; empty = none */
  agentCustomPrompt: string
  /** Activity bar icons that can be hidden; Explorer and Search always stay visible */
  activityBarWelcomeVisible: boolean
  activityBarGitVisible: boolean
  activityBarStructureVisible: boolean
  /** Show the favorite-files entry in the status bar; default on */
  favoriteFilesVisible: boolean
  /** Provider / model / effort new chats start with; empty = auto or the CLI default */
  agentDefaultProvider: string
  agentDefaultModel: string
  agentDefaultEffort: string
  /** Explicit permission choice new chats start with */
  agentDefaultPermissionMode: AgentPermissionMode
  /**
   * Saved endpoints and their model ids. Keys live in the OS keychain, so this list only carries
   * `hasApiKey`; see lib/customProviders.ts.
   */
  customProviders: CustomProvider[]
  /** Manual minimum height of the agent composer textarea; long drafts may grow taller */
  agentComposerHeight: number
  /** Agent browser window: opens remote pages so a signed-in page can be read into a chat */
  browserEnabled: boolean
  sidebarWidth: number
  panelHeight: number
  sidebarVisible: boolean
  panelVisible: boolean
}

/** How the selected tool handles the current file (shown in the status bar) */
export type FormatToolStatus = {
  /** Matched rule, e.g. `*.tsx`; null = this tool does not handle the file */
  rule: string | null
  label: string
  available: boolean
  /** project | bundled | system */
  source: string
  /** Installed tool version; bundled Prettier fills this from the frontend constant */
  version: string | null
}

/** Settings-page formatter detection and install/update state */
export type FormatToolInfo = {
  id: string
  label: string
  installed: boolean
  /** project | bundled | system */
  source: 'project' | 'bundled' | 'system'
  version: string | null
  language: 'node' | 'rust' | 'go' | 'python' | null
  languageInstalled: boolean
  languageVersion: string | null
  canInstall: boolean
  canUpdate: boolean
  installKind: 'rustup' | 'pip' | 'pipx' | 'manual' | 'bundled'
}

export type FormatResult = {
  /** Formatted text; null if not run or failed */
  text: string | null
  changed: boolean
  /** project | bundled | system */
  source: string
  error: string | null
  /** true = no prettier in the project, the frontend should use the bundled one */
  fallback: boolean
}

export type RecentWorkspace = { path: string; name: string; openedAt: number }
export type FavoriteFile = { path: string; name: string; addedAt: number }
/** Last opened files; restores the editing session after a restart */
export type SavedTab = { rel: string; line: number; col: number; pinned?: boolean; wordWrap?: boolean | null }
export type ProjectLayout = {
  panes: {
    order: string[]
    active: string | null
    scroll?: { ref: string; top: number; left: number; line?: number; offset?: number }[]
  }[]
  focus: 'primary' | 'secondary'
  orientation: 'row' | 'column' | null
  ratio: number
  expanded: string[]
  terminalVisible?: boolean
  terminals?: { rel: string; pinned?: 'left' | 'right' | null; selected: boolean }[]
}
export type Session = {
  projectLayout?: ProjectLayout
  recent: RecentWorkspace[]
  favoriteFiles?: FavoriteFile[]
  lastWorkspace: string | null
  roots: string[]
  activeRoot: string | null
  /**
   * Folders that were expanded, per root id. Restored in one go so the explorer paints in its old shape
   * instead of expanding level by level after the window is already visible. The backend carries this in its
   * flattened `extra` map, so no Rust change is needed.
   */
  expanded?: Record<string, string[]>
  /** The next three are maintained by saveOpenTabs alone; saveSession ignores them */
  tabs?: SavedTab[]
  openRoot?: string | null
  activeTab?: string | null
}

export type SearchOptions = {
  scan?: [string, number]
  caseSensitive: boolean
  regex: boolean
  wholeWord: boolean
  /** Files to include: `;`-separated globs and folder paths, like VS Code's files-to-include box */
  include?: string | null
  /** Skip files matching these `;`-separated globs / folder paths */
  exclude?: string | null
  maxResults: number
}

export type SearchMatch = {
  line: number
  /** Match offset within the line (1-based) */
  column: number
  length: number
  preview: string
  /** Match start / visible length inside preview */
  previewStart: number
  previewLength: number
}
export type SearchFile = { file: string; matches: SearchMatch[] }
export type SearchResponse = {
  files: SearchFile[]
  total: number
  scanned: number
  truncated: boolean
}
export type ReplaceResponse = { replacedFiles: number; replacedMatches: number }

export type BlameRange = {
  startLine: number
  lineCount: number
  /** Line number of the range's first line in the commit that introduced it */
  origLine: number
  /** Path the line had inside the introducing commit; rename-aware diff target */
  origPath: string
  sha: string
  author: string
  authorEmail: string
  authorTime: number
  summary: string
  uncommitted: boolean
  previousSha: string | null
  previousPath: string | null
}

export type BlameResult = {
  disabled: boolean
  reason: string | null
  lineCount: number
  ranges: BlameRange[]
  root: string
  rel: string
  /** Git identity of the current user, used to render `You` */
  currentUserName: string
  currentUserEmail: string
  /** Editor buffer version this result belongs to (0 for disk reads) */
  version: number
}

export type CommitFile = {
  path: string
  additions: number
  deletions: number
  binary: boolean
}

export type CommitDetail = {
  sha: string
  shortSha: string
  author: string
  email: string
  authorTime: number
  commitTime: number
  subject: string
  body: string
  files: CommitFile[]
  additions: number
  deletions: number
  merge: boolean
}

export type DiffLine = {
  /** context | add | del */
  kind: 'context' | 'add' | 'del'
  oldLine: number | null
  newLine: number | null
  /** Line content without the leading +/-/space marker */
  text: string
}

export type DiffHunk = {
  oldStart: number
  oldCount: number
  newStart: number
  newCount: number
  header: string
  lines: DiffLine[]
}

export type CommitFileDiff = {
  /** Path inside the introducing commit (blame origPath) */
  path: string
  renamedFrom: string | null
  additions: number
  deletions: number
  hunks: DiffHunk[]
  truncated: boolean
}

/**
 * Structured backend errors: Rust always serializes `{ code, params }`, where `code` is a stable
 * error code (with a message in the catalog) and `params` are interpolation values.
 * `code === 'message'` means raw text (git / formatter output) and is not translated.
 */
export type CodedError = { code: string; params: Record<string, string> }

function codedError(e: unknown): CodedError | null {
  if (!e || typeof e !== 'object') return null
  const code = (e as { code?: unknown }).code
  if (typeof code !== 'string' || !code) return null
  const raw = (e as { params?: unknown }).params
  const params: Record<string, string> = {}
  if (raw && typeof raw === 'object') {
    for (const [key, value] of Object.entries(raw as Record<string, unknown>)) {
      params[key] = value === null || value === undefined ? '' : String(value)
    }
  }
  return { code, params }
}

/** Error code; use it to branch on kind, e.g. drop the cache when the dir is gone */
export function errorCode(e: unknown): string | null {
  return codedError(e)?.code ?? null
}

/** Single place to extract an error message */
export function errorText(e: unknown): string {
  const coded = codedError(e)
  if (coded) {
    // Output from external tools: show as-is
    if (coded.code === 'message') return coded.params.message ?? ''
    const key = `error.${coded.code}`
    if (hasMessage(key)) return t(key, coded.params)
    // Code missing from the catalog (old backend / not translated yet): prefer the backend text
    return coded.params.message || t('common.unknownError')
  }
  if (typeof e === 'string') return e
  if (e instanceof Error) return e.message
  if (e && typeof e === 'object' && 'message' in e) return String((e as { message: unknown }).message)
  return t('common.unknownError')
}


/** A local agent CLI found on this machine */
export type AgentProviderInfo = {
  id: string
  name: string
  /** Absolute binary path; null when not installed */
  command: string | null
  version: string | null
  installed: boolean
  /** False = detected, but this version of Tide cannot drive it yet */
  supported: boolean
  supportsFork?: boolean
}

export type AgentModelInfo = {
  id: string
  label: string
  /** Reasoning levels confirmed for this model; empty = keep the CLI default only */
  efforts: string[]
  defaultEffort: string
  /** Raw context window reported by the CLI catalog, when available */
  contextWindow?: number
}

export type AgentProbeResult = {
  ok: boolean
  /** HTTP status; null when the request never reached the provider */
  status: number | null
  detail: string
}

/** A model's context window resolved from the CLI catalog or the provider's metadata endpoint */
export type AgentModelWindowResult = {
  contextWindow: number | null
  /** Reported reasoning levels. Empty means the endpoint does not accept explicit levels. */
  efforts?: string[]
  source: 'catalog' | 'endpoint' | null
  /** Empty on success or when a successful response lacked the field; error detail otherwise */
  detail: string
}

export type AgentCatalog = {
  provider: string
  models: AgentModelInfo[]
  /** Reported default-model levels, or provider fallback when the default is unknown. */
  efforts: string[]
  defaultModel: string
}

/** A file or folder mentioned in a prompt (workspace-relative) */
export type AgentMention = { rel: string; isDir: boolean }

/** Immutable text captured by the user, independent from subsequent file/terminal changes. */
export type AgentContextAttachment = {
  id: string
  sourceRoot: string
  capturedAt: number
  text: string
  label: string
} & (
  | { kind: 'editor-selection'; rel: string | null; unsaved: boolean;
      startLine: number; startColumn: number; endLine: number; endColumn: number }
  | { kind: 'terminal-selection'; startupRel: string | null }
  | { kind: 'pasted-text' }
  /** A stored attachment in Tide's cache. `text` stays empty: the absolute path is the payload. */
  | { kind: 'file'; path: string }
)

export type AgentQuestionOption = { label: string; description: string }

/** Where a skill was found: the open project, or the user's own CLI config */
export type AgentSkillSource = 'project' | 'user'

export type AgentSkillInfo = {
  name: string
  description: string
  /** Workspace-relative for project skills, absolute for user-level skills */
  path: string
  source: AgentSkillSource
}

export type AgentSessionAction = 'new' | 'resume' | 'fork'
export type AgentPermissionMode = 'read-only' | 'workspace-write' | 'full-access'
export type AgentPlanAction =
  | 'implement-current'
  | 'implement-fresh'
  | 'continue-planning'

export type AgentTurnRequest = {
  chatId: string
  runId: string
  root: string
  provider: string
  /**
   * Saved endpoint to spawn under. Rust re-resolves it from settings (never trusting this request
   * for the URL or key) and only uses the id to look up the stored secret.
   */
  customProviderId?: string | null
  /** Which native provider session operation this turn uses. */
  sessionAction: AgentSessionAction
  /** CLI session to resume or fork; null for a new session */
  sessionId: string | null
  /** Short display title for Codex, separate from the model input. */
  threadName?: string
  model: string | null
  effort: string | null
  prompt: string
  /** One-shot conversation carried into the first turn of a fork or hand-off. */
  context?: string | null
  /** Quoted message this turn replies to. Rust renders the provider-facing blockquote. */
  quote?: AgentReplyQuote | null
  mentions: AgentMention[]
  attachments?: AgentContextAttachment[]
  /** Planning turns and their question-answer follow-ups cannot modify the workspace. */
  readOnly: boolean
  permissionMode: AgentPermissionMode
  /** Bounded, local-only metadata for the macOS menu bar; never persisted or sent to the CLI. */
  menuBarTask?: AgentMenuBarTaskDisplay | null
}

export type AgentMenuBarTaskDisplay = {
  id: string
  summary: string
  projectName: string
  title: string
  /** Monotonic window-local revision; a later tab close rejects older queued/started IPC. */
  revision: number
}

export type AgentMenuBarQueuedTaskRequest = {
  chatId: string
  root: string
  provider: string
  menuBarTask: AgentMenuBarTaskDisplay
}

/** A delivered message quoted by the next user turn. Text is a bounded excerpt, not a reference. */
export type AgentReplyQuote = {
  messageId: string
  author: 'user' | 'assistant'
  text: string
}

/** Provider-reported usage for one assistant turn. `null` cost means the provider omitted it. */
export type AgentUsage = {
  inputTokens: number
  cachedInputTokens: number
  cacheWriteInputTokens: number
  outputTokens: number
  reasoningOutputTokens: number
  totalTokens: number
  costUsd: number | null
  /** Tokens currently occupying the provider context window. */
  contextTokens?: number
  /** Provider-reported context window for the current model, when available. */
  contextWindow?: number
}

/** One provider-neutral stream event; text and tool items are keyed by id */
export type AgentEvent =
  | { kind: 'session'; sessionId: string }
  | { kind: 'textDelta'; itemId: string; text: string }
  | { kind: 'thinking'; itemId: string; text: string }
  | { kind: 'toolStart'; itemId: string; title: string }
  | { kind: 'toolDetail'; itemId: string; detail: string }
  | { kind: 'toolOutputDelta'; itemId: string; text: string }
  | { kind: 'itemComplete'; itemId: string; text?: string }
  | { kind: 'permissionRequest'; itemId: string; requestId: string; operation: string; detail: string; reason: string }
  | { kind: 'permissionResolved'; requestId: string; allowed: boolean }
  | { kind: 'toolEnd'; itemId: string; ok: boolean; output: string | null }
  | {
      kind: 'question'
      itemId: string
      header: string
      question: string
      multiSelect: boolean
      options: AgentQuestionOption[]
    }
  | { kind: 'questionInvalid'; text: string }
  | { kind: 'failure'; error: CodedError }
  | { kind: 'notice'; text: string }
  | { kind: 'stderr'; text: string }
  | { kind: 'usage'; usage: AgentUsage; sessionUsage?: AgentUsage }
  | { kind: 'turnChanges'; changes: AgentTurnChanges }
  | { kind: 'changeWarning'; reason: 'overlap' | 'unavailable' }
  | { kind: 'done'; ok: boolean; cancelled: boolean; code: number | null; durationMs?: number; completedAt?: number }

/** One file changed by an agent turn; `path` is workspace-relative. */
export type AgentTurnChangeFile = {
  path: string
  /** Rename source; absent for adds, edits, deletes and copies */
  oldPath?: string
  status: 'A' | 'M' | 'D' | 'R' | 'T'
  additions: number
  deletions: number
  binary: boolean
}

/** Net file changes of one finished turn plus the baseline an undo restores. */
export type AgentTurnChanges = {
  notes?: import('./reviewNotes').ReviewNote[]
  /** Unreferenced Git trees: undo works until `git gc` prunes them */
  snapshot: { worktree: string; index?: string; afterWorktree?: string; afterIndex?: string }
  head?: string
  /** The turn produced a commit; undo restores files but leaves the commit */
  headChanged?: boolean
  files: AgentTurnChangeFile[]
  additions: number
  deletions: number
  /** More files changed than `files` lists */
  truncated: boolean
  /** New-side paths already undone, including both sides of each rename as one row. */
  revertedPaths?: string[]
  /** Explicit user acknowledgements for this reply only, independent of undo. */
  reviewedPaths?: string[]
  /** All files undone. */
  revertedAt?: number
  /** The baseline snapshot is gone (e.g. pruned by `git gc`); undo is unavailable */
  stale?: boolean
}

export type GitTaskPoint = Pick<AgentTurnChanges, 'snapshot' | 'head'>
export type GitTaskRange = { checkpoint?: GitTaskPoint; turns: AgentTurnChanges[]; incomplete?: boolean }
export type GitTaskReview = {
  changes: AgentTurnChanges
  /** Baseline or between-turn edits, and changes after the last turn, keyed by new path. */
  mixed: string[]
  drifted: string[]
  blocked: string[]
  incomplete: boolean
}

// Never copy review notes or conversation data into a repository request.
function taskRangeInput(range: GitTaskRange) {
  return {
    checkpoint: range.checkpoint && { snapshot: range.checkpoint.snapshot, head: range.checkpoint.head },
    incomplete: range.incomplete,
    turns: range.turns.map(({ snapshot, head, headChanged, files, truncated, stale }) => ({
      snapshot, head, headChanged, truncated, stale,
      files: files.map(({ path, oldPath, status }) => ({ path, oldPath, status })),
    })),
  }
}

export type AgentEventPayload = { chatId: string; runId: string; sequence: number; event: AgentEvent }

export type GitTurnRevertResult = {
  restored: string[]
  deleted: string[]
  /** Baseline symlinks / submodules that were left alone */
  skipped: string[]
  error: CodedError | null
}

/** A chat tab restored through agent/tabs.json */
export type AgentTabRef = { id: string; root: string }
export type AgentTabs = { tabs: AgentTabRef[]; active: string | null }

/** Forward-compatible transcript records; the frontend owns their shape. */
export type AgentChatRecord = Record<string, unknown>
export type AgentChatPage = {
  header: AgentChatRecord
  messages: AgentChatRecord[]
  hasPendingQuestion: boolean
  hasUnhandledPlanAction: boolean
  pendingMessageId: string | null
  hasEarlier: boolean
  hasLater: boolean
  total: number
}
export type AgentChatApply = {
  header: AgentChatRecord
  upserts: AgentChatRecord[]
  removeMessageIds: string[]
  requiredMessageIds?: string[]
}
export type AgentTaskStage = 'running' | 'waiting' | 'review' | 'completed' | 'failed' | 'stopped' | 'idle'
export type AgentHistoryFilter = { body?: boolean; task?: 'all' | AgentTaskStage }
export type AgentHistoryGroup = 'pending' | 'archived'
export type AgentChatSummary = {
  task?: {
    stage: AgentTaskStage
    /** Outstanding files after undo and manual review. */
    files: number
    totalFiles?: number
    truncated?: boolean
    durationMs?: number
    messageId?: string
  }
  hit?: { messageId: string; excerpt: string }
  id: string
  root: string
  title: string
  provider: string
  model: string
  updatedAt: number
  messageCount: number
  pinned?: boolean
  archived?: boolean
}
export type AgentChatMetaPatch = {
  title?: string
  pinned?: boolean
  archived?: boolean
}
export type AgentChatListPage = {
  chats: AgentChatSummary[]
  nextOffset: number | null
  total: number
}
export type AgentHistoryWindow = { offset: number; limit: number }
export type AgentChatListRequest = {
  query?: string
  filter?: AgentHistoryFilter & { live?: Record<string, boolean> }
  pending?: AgentHistoryWindow
  archived?: AgentHistoryWindow
}
export type AgentChatListResult = {
  pending?: AgentChatListPage
  archived?: AgentChatListPage
  pendingTotal: number
}

export type LiveInfo = { id: string; root: string; rel: string; port: number; url: string }

export type Timeline = { enabled: boolean; excluded: string[]; items: { auto: boolean; agent: boolean; rel: string; hash: string; time: number; size: number }[]; text: string | null }
export type VariantReport = { provider:string; model:string; running:boolean; dirty:boolean; pending:number; checks:string[][] }
export type Variant = { report?: VariantReport | null; id: string; path: string; branch: string; base: string; head: string; changes: string; status: string }
export const api = {
  devTool: (root: string, id: string, action: 'start' | 'send' | 'read' | 'stop', data?: unknown) =>
    invoke<{ chunks: string[]; done: boolean; code: number | null } | null>('dev_tool', { root, id, action, data: data ?? null }),
  mcpControl: <T>(action:string,data:unknown=null)=>invoke<T>('mcp_control',{action,data}),
  mcpReply: (id:string,value:unknown)=>invoke<void>('mcp_reply',{id,value}),
  timelineCommits: (root: string, rel: string, sha?: string) => invoke<string>('timeline_commits',{root,rel,sha}),
  timeline: (root: string, action = 'list', hash?: string) => invoke<Timeline>('timeline', { root, action, hash }),
  variantReport: (root: string, report: VariantReport) => invoke<void>('variant_report',{root,report}),
  variantList: (root: string) => invoke<{id:string; base:string; target:string}[]>('variant_list',{root}),
  variantDraft: (root: string) => invoke<string | null>('variant_draft',{root}),
  variant: (root: string, action: 'base' | 'create' | 'read' | 'remove' | 'open' | 'merge' | 'patch', id = '', base = '', prompt?: string, expected?: string[]) =>
    invoke<Variant>('variant', { root, action, id, base, prompt, expected }),
  localPort: (port: number) => invoke<{open:boolean; owner:string|null}>('local_port', { port }),
  browserInspect: (action: string, session: string) => invoke<string>('browser_inspect', { action, session }),
  voiceStart: (id: string, expected: VoiceSettings, base: string, retry = false, preview = false) =>
    invoke<string>('voice_start', { id, expected, base, retry, preview }),
  voicePrivacy: () => invoke<void>('voice_privacy'),
  voiceFinish: (id: string) => invoke<void>('voice_finish', { id }),
  voiceCancel: (id: string) => invoke<void>('voice_cancel', { id }),
  voiceKey: (expected: VoiceSettings, base: string, key: string) =>
    invoke<void>('voice_key', { expected, base, key }),
  requestTaskAttention: async () => {
    const { getCurrentWindow, UserAttentionType } = await import('@tauri-apps/api/window')
    if (!document.hasFocus()) await getCurrentWindow().requestUserAttention(UserAttentionType.Informational)
  },
  appMemoryBytes: () => invoke<number | null>('app_memory_bytes'),
  fileAssociations: (enabled: boolean | null = null) => invoke<boolean>('file_associations', { enabled }),
  openDefaultApps: () => invoke<void>('open_default_apps'),
  gitGlobalConfiguration: (requestId: string) => invoke<GitGlobalConfiguration>('git_global_configuration', { requestId }),
  gitEditGlobalEntry: (key: string, value: string, remove = false) => invoke<void>('git_edit_global_entry', { key, value, remove }),
  gitGlobalOptions: () => invoke<Record<string, string>>('git_global_options'),
  gitGlobalIdentity: () => invoke<GitIdentity>('git_global_identity'),
  gitSetGlobalOption: (key: string, value: string, scope: 'global' | 'system' = 'global') => invoke<void>('git_set_global_option', { key, value, scope }),
  gitAuthentication: (root: string | null, requestId: string) => invoke<GitAuthentication>('git_authentication', { root, requestId }),
  gitSaveCredential: (root: string | null, change: { url: string; username: string; password: string | null; remove: boolean }) => invoke<void>('git_save_credential', { root, change }),
  gitTestCredential: (root: string | null, requestId: string, change: { url: string; username: string; password: string | null; remove: boolean }) => invoke<void>('git_test_credential', { root, requestId, change }),
  gitSshInfo: (root: string | null, requestId: string) => invoke<GitSshInfo>('git_ssh_info', { root, requestId }),
  gitSetSshPaths: (paths: GitSshPaths, expectedCommand: string) => invoke<void>('git_set_ssh_paths', { paths, expectedCommand }),
  gitDiagnose: (root: string) => invoke<GitLock[]>('git_diagnose', { root }),
  gitRemoveStaleLocks: (root: string, selected: GitLock[], confirmed: boolean) => invoke<string[]>('git_remove_stale_locks', { root, selected, confirmed }),
  gitMenuUpdate: (state: { hasRoot: boolean; busy: boolean; operation: boolean; canSkip: boolean; conflicts: number; hasHead?: boolean; hasStash?: boolean; labels: Record<string, string> }) => invoke<void>('git_menu_update', { state }),
  gitApplyLines: (root: string, rel: string, staged: boolean, action: 'stage' | 'unstage' | 'discard', expectedPatch: string, selected: { oldLine: number | null; newLine: number | null }[]) => invoke<void>('git_apply_lines', { root, rel, staged, action, expectedPatch, selected }),
  gitGraphPage: (root: string, requestId: string, query: GitGraphQuery) => invoke<GitGraphPage>('git_graph_page', { root, requestId, query }),
  gitGraphDetail: (root: string, requestId: string, sha: string) => invoke<GitGraphDetail>('git_graph_detail', { root, requestId, sha }),
  gitGraphFiles: (root: string, requestId: string, sha: string, parent: string | null, offset: number, limit: number) => invoke<GitGraphFiles>('git_graph_files', { root, requestId, sha, parent, offset, limit }),
  gitGraphDiff: (root: string, requestId: string, sha: string, parent: string | null, rel: string, expanded = false) => invoke<{ patch: string; binary: boolean; truncated: boolean }>('git_graph_diff', { root, requestId, sha, parent, rel, expanded }),
  gitGraphBlame: (root: string, requestId: string, sha: string | null, rel: string, light: boolean, staged = false) => invoke<GitFileBlame>('git_graph_blame', { root, requestId, sha, rel, light, staged }),
  gitCancelRead: (requestId: string) => invoke<void>('git_cancel_read', { requestId }),
  gitHistoryAction: (root: string, request: GitHistoryAction) => invoke<string>('git_history_action', { root, request }),
  gitCheckoutBranches: (root: string, sha: string) => invoke<string[]>('git_checkout_branches', { root, sha }),
  gitReturnPreview: (root: string, returnBranch: string | null) => invoke<GitResetReturnPreview>('git_return_preview', { root, returnBranch }),
  gitResetReturn: (root: string, preview: GitResetReturnPreview) => invoke<string>('git_reset_return', { root, preview }),
  gitRepositoryRefs: (root: string, requestId: string) => invoke<GitRepositoryRefs>('git_repository_refs', { root, requestId }),
  gitTagPage: (root: string, requestId: string, offset: number, limit: number, search: string, light: boolean) => invoke<{ tags: GitTag[]; hasMore: boolean }>('git_tag_page', { root, requestId, offset, limit, search, light }),
  gitTagSyncPreview: (root: string, remote: string, expectedUrl: string, requestId: string) => invoke<GitTagSyncPreview>('git_tag_sync_preview', { root, remote, expectedUrl, requestId }),
  gitTagSyncExecute: (root: string, remote: string, expectedUrl: string, expectedFingerprint: string) => invoke<string>('git_tag_sync_execute', { root, remote, expectedUrl, expectedFingerprint }),
  gitCreateTag: (root: string, name: string, target: string, remote: string | null, expectedHead: string) => invoke<{ tag: GitTag; pushError: CodedError | null }>('git_create_tag', { root, name, target, remote, expectedHead }),
  gitDeleteTags: (root: string, tags: GitTag[]) => invoke<void>('git_delete_tags', { root, tags }),
  gitTagAction: (root: string, tag: GitTag, action: 'checkout' | 'push', remote: string | null, expectedHead: string) => invoke<string>('git_tag_action', { root, tag, action, remote, expectedHead }),
  gitStashAction: (root: string, sha: string, action: 'apply' | 'delete') => invoke<string>('git_stash_action', { root, sha, action }),
  gitPushSelection: (root: string, request: GitPushSelection) => invoke<{ output: string; trackingError: CodedError | null }>('git_push_selection', { root, request }),
  gitDeleteSelection: (root: string, targets: GitRepositoryRef[], force: boolean) => invoke<{ completed: string[]; error: CodedError | null }>('git_delete_selection', { root, targets, force }),
  gitOpenDirectory: (root: string) => invoke<void>('git_open_directory', { root }),
  gitOpenTerminal: (root: string) => invoke<void>('git_open_terminal', { root }),
  gitRebaseMessage: (root: string, requestId: string, sha: string) => invoke<string>('git_rebase_message', { root, requestId, sha }),
  gitRebasePlan: (root: string, sha: string, limit: number) => invoke<GitRebasePlan>('git_rebase_plan', { root, sha, limit }),
  gitExecuteRebase: (root: string, plan: GitRebasePlan) => invoke<string>('git_execute_rebase', { root, plan }),
  liveStart: (root: string, rel: string) => invoke<LiveInfo>('live_start', { root, rel }),
  liveList: () => invoke<LiveInfo[]>('live_list'),
  liveStop: (id: string) => invoke<void>('live_stop', { id }),
  liveStopAll: () => invoke<void>('live_stop_all'),
  liveOpen: (id: string) => invoke<void>('live_open', { id }),
  agentPermissionRespond: (chatId: string, runId: string, requestId: string, allow: boolean) =>
    invoke<void>('agent_permission_respond', { chatId, runId, requestId, allow }),
  // ---- File system ----
  openFolder: (path: string) => invoke<WorkspaceInfo>('open_folder', { path }),
  closeFolder: (root: string) => invoke<void>('close_folder', { root }),
  /** Authorize one file outside every workspace; later commands use it as `root` with `rel: ''`. */
  grantFile: (path: string) => invoke<ExternalFileInfo>('grant_file', { path }),
  readDir: (root: string, rel: string, offset: number, limit: number) =>
    invoke<DirPage>('read_dir', { root, rel, offset, limit }),
  /** Deepest folder of a single-child chain starting at `rel` (folder compaction in the tree) */
  resolveDirChain: (root: string, rel: string, showHidden: boolean, maxDepth: number) =>
    invoke<string>('resolve_dir_chain', { root, rel, showHidden, maxDepth }),
  readTextPage: (root: string, rel: string, offset: number | null) =>
    invoke<[number, number, string]>('read_text_page', { root, rel, offset }),
  readFile: (root: string, rel: string) => invoke<FilePayload>('read_text_file', { root, rel }),
  /** Raw image bytes; the backend returns them over binary IPC straight into a Blob */
  readImage: (root: string, rel: string) =>
    invoke<ArrayBuffer>('read_image_file', { root, rel }),
  readAudio: (root: string, rel: string) =>
    invoke<ArrayBuffer>('read_audio_file', { root, rel }),
  statFile: (root: string, rel: string) => invoke<FileStat>('stat_file', { root, rel }),
  writeFile: (root: string, rel: string, content: string, auto?: boolean) =>
    invoke<SavedFile>('write_text_file', { root, rel, content, auto }),
  /** Raw bytes of a pasted or dropped image; Tide stores it under its cache and returns the path */
  writeBinaryFile: (root: string, name: string, bytes: Uint8Array) =>
    invoke<StoredAttachment>('write_binary_file', { root, name, bytes: Array.from(bytes) }),
  createEntry: (root: string, rel: string, kind: 'file' | 'dir') =>
    invoke<void>('create_entry', { root, rel, kind }),
  renameEntry: (root: string, from: string, to: string) =>
    invoke<void>('rename_entry', { root, from, to }),
  deleteEntry: (root: string, rel: string, mode: DeleteMode) =>
    invoke<void>('delete_entry', { root, rel, mode }),
  listFiles: (root: string, limit: number) => invoke<FileIndexPage>('list_files', { root, limit }),
  pathInfo: (path: string) => invoke<PathInfo>('path_info', { path }),
  openAgentPath: (root: string, rel: string) => invoke<AgentPathAction>('open_agent_path', { root, rel }),
  startTarget: () => invoke<StartTarget>('start_target'),
  takePendingOpenFiles: () => invoke<string[]>('take_pending_file_opens'),
  takeUpdateWindows: () => invoke<(string | null)[]>('take_update_windows'),
  takePendingOpenWorkspaces: () => invoke<string[]>('take_pending_workspace_opens'),
  revealInFinder: (root: string, rel: string) => invoke<void>('reveal_in_finder', { root, rel }),
  revealFavoriteFile: (path: string) => invoke<void>('reveal_favorite_file', { path }),

  // ---- Git ----
  gitStatus: (root: string) => invoke<GitStatus>('git_status', { root }),
  gitDiff: (root: string, rel: string, staged: boolean) =>
    invoke<string>('git_diff', { root, rel, staged }),
  /** For side-by-side diff: patch with the whole file as context */
  gitDiffFull: (root: string, rel: string, staged: boolean, againstHead = false, preview = false, expanded = false) =>
    invoke<{ patch: string; binary: boolean; truncated: boolean }>('git_diff_full', {
      root,
      rel,
      staged,
      againstHead,
      preview,
      expanded,
    }),
  gitStage: (root: string, paths: string[]) => invoke<void>('git_stage', { root, paths }),
  gitUnstage: (root: string, paths: string[]) => invoke<void>('git_unstage', { root, paths }),
  gitDiscardChanges: (root: string, trackedPaths: string[], untrackedPaths: string[]) =>
    invoke<GitDiscardResult>('git_discard_changes', { root, trackedPaths, untrackedPaths }),
  gitDiscard: (root: string, paths: string[], fromIndex = false) =>
    invoke<void>('git_discard', { root, paths, fromIndex }),
  gitRemoveFiles: (root: string, paths: string[]) => invoke<GitRemoveResult>('git_remove_files', { root, paths }),
  gitIgnoreFiles: (root: string, paths: string[]) => invoke<void>('git_ignore_files', { root, paths }),
  gitCommit: (root: string, message: string, options?: GitCommitOptions) => invoke<string>('git_commit', { root, message, options }),
  gitIdentity: (root: string) => invoke<GitIdentityInfo>('git_identity', { root }),
  gitLastMessage: (root: string) => invoke<string>('git_last_message', { root }),
  gitProjectPreferences: (root: string) => invoke<GitPreferences>('git_project_preferences', { root }),
  gitSetProjectPreferences: (root: string, changes: Partial<GitPreferences>) => invoke<GitPreferences>('git_set_project_preferences', { root, changes }),
  gitPreferences: () => invoke<GitPreferences>('git_preferences'),
  gitSetPreferences: (changes: Partial<GitPreferences>) => invoke<GitPreferences>('git_set_preferences', { changes }),
  gitRemotes: (root: string) => invoke<GitRemote[]>('git_remotes', { root }),
  gitSetRemote: (root: string, oldName: string | null, name: string, url: string) => invoke<void>('git_set_remote', { root, oldName, name, url }),
  gitRemoveRemote: (root: string, name: string) => invoke<void>('git_remove_remote', { root, name }),
  gitSetIdentity: (root: string | null, useGlobal: boolean, identity: GitIdentity | null) => invoke<void>('git_set_identity', { root, useGlobal, identity }),
  gitOpenRemote: (root: string, name?: string) => invoke<void>('git_open_remote', { root, name }),
  gitPrepareConfig: (root: string | null, scope: 'global' | 'local' | 'ignore') => invoke<string>('git_prepare_config', { root, scope }),
  projectOpenDirectory: (root: string) => invoke<void>('project_open_directory', { root }),
  projectOpenTerminal: (root: string) => invoke<void>('project_open_terminal', { root }),
  gitStashList: (root: string, offset = 0) => invoke<GitStashPage>('git_stash_list', { root, offset }),
  gitClearStash: (root: string) => invoke<void>('git_stash_clear', { root }),
  gitForcePush: (root: string) => invoke<string>('git_force_push', { root }),
  gitFetchBranch: (root: string, target: GitBranchTarget) => invoke<string>('git_fetch_branch', { root, target }),
  gitPullBranch: (root: string, target: GitBranchTarget) => invoke<GitPullOutcome>('git_pull_branch', { root, target }),
  gitRenameBranch: (root: string, target: GitBranchTarget, name: string) => invoke<string>('git_rename_branch', { root, target, name }),
  gitDeleteBranch: (root: string, target: GitBranchTarget, deleteRemote: boolean, force: boolean) => invoke<GitBranchDeleteResult>('git_delete_branch', { root, target, deleteRemote, force }),
  gitIntegrateBranch: (root: string, target: GitBranchTarget, rebase: boolean, identity?: GitIdentity | null) => invoke<string>('git_integrate_branch', { root, target, rebase, identity }),
  /** Undo the last commit (soft reset); returns that commit's message and, when available, fresh status */
  gitUndoCommit: (root: string) => invoke<GitUndoResult>('git_undo_commit', { root }),
  /** Stash tracked index + worktree changes; untracked files stay in place */
  gitStash: (root: string, message?: string, identity?: GitIdentity | null, keepIndex = false) => invoke<string>('git_stash', { root, message, identity, keepIndex }),
  /** Pop the latest stash; a conflict returns raw git output after partially applying it */
  gitStashPop: (root: string, sha?: string) => invoke<string>('git_stash_pop', { root, sha }),
  /** Number of stash entries, asked only when the more-actions menu opens */
  gitStashCount: (root: string) => invoke<number>('git_stash_count', { root }),
  gitActions: async () => normalizeGitActions(await invoke<GitActions>('git_actions')),
  gitActionsExport: async () => normalizeGitActions(await invoke<GitActions>('git_actions_export')),
  gitSaveActions: async (actions: GitAction[], showOutput: boolean, revision: string) =>
    normalizeGitActions(
      await invoke<GitActions>('git_save_actions', { actions, showOutput, revision }),
    ),
  gitActionProjectKey: (root: string) =>
    invoke<string>('git_action_project_key', { root }),
  gitActionEnvironments: (root: string) =>
    invoke<GitActionEnvironments>('git_action_environments', { root }),
  gitSaveActionEnvironmentVariables: (
    root: string,
    scope: GitActionEnvironmentScopeName,
    variables: GitActionEnvironmentVariable[],
    expectedRevision: string,
  ) => invoke<GitActionEnvironments>('git_save_action_environment_variables', {
    root, scope, variables, expectedRevision,
  }),
  gitActionEnvironmentsExport: () =>
    invoke<GitActionEnvironmentTransfer>('git_action_environments_export'),
  gitActionEnvironmentRevisions: (projectKeys: string[]) =>
    invoke<GitActionEnvironmentRevisions>('git_action_environment_revisions', { projectKeys }),
  gitImportActionEnvironments: (
    transfer: GitActionEnvironmentTransfer,
    revisions: GitActionEnvironmentRevisions,
  ) => invoke<GitActionEnvironmentRevisions>('git_import_action_environments', { transfer, revisions }),
  gitActionRun: (root: string, executionId: string, actionId: string) =>
    invoke<GitActionRunResult>('git_action_run', { root, executionId, actionId }),
  agentVerifyRun: (root: string, executionId: string, command: string) =>
    invoke<AgentVerificationResult>('agent_verify_run', { root, executionId, command }),
  agentVerifyStop: (executionId: string) => invoke<boolean>('agent_verify_stop', { executionId }),
  /** `git reset --hard HEAD`: staged + unstaged tracked changes, untracked files kept */
  gitResetAll: (root: string) => invoke<void>('git_reset_all', { root }),
  gitStagedContext: (root: string, withExamples: boolean) =>
    invoke<GitStagedContext>('git_staged_context', { root, withExamples }),
  gitPull: (root: string, identity?: GitIdentity | null) => invoke<GitPullOutcome>('git_pull', { root, identity }),
  gitPullSummary: (root: string, range: GitPullRange) => invoke<GitPullSummary>('git_pull_summary', { root, range }),
  gitPullPatch: (root: string, range: GitPullRange, rel: string, expanded = false) =>
    invoke<{ patch: string; binary: boolean; truncated: boolean }>('git_pull_patch', { root, range, rel, expanded }),
  gitPush: (root: string) => invoke<string>('git_push', { root }),
  gitFetch: (root: string) => invoke<string>('git_fetch', { root }),
  gitBlame: (root: string, rel: string, contents: string | null = null, version = 0) =>
    invoke<BlameResult>('git_blame', { root, rel, contents, version }),
  gitCommitDetail: (root: string, sha: string) =>
    invoke<CommitDetail>('git_commit_detail', { root, sha }),
  /** Exact hunk of a file inside a commit; pass the blame origPath, not the current path */
  gitCommitFileDiff: (root: string, sha: string, path: string, line: number | null = null) =>
    invoke<CommitFileDiff>('git_commit_file_diff', { root, sha, path, targetLine: line }),
  /** Working-tree diff for uncommitted rows; null when the repository has no HEAD yet */
  gitWorkingTreeDiff: (root: string, rel: string, targetLine: number | null = null) =>
    invoke<CommitFileDiff | null>('git_working_tree_diff', { root, rel, targetLine }),
  gitBranches: (root: string) => invoke<GitBranches>('git_branches', { root }),
  gitCheckout: (root: string, branch: string, kind: string) =>
    invoke<string>('git_checkout', { root, branch, kind }),
  /** Create a branch from the current HEAD and switch to it */
  gitBranchCreate: (root: string, branch: string, checkout = true) =>
    invoke<string>('git_branch_create', { root, branch, checkout }),
  gitUnmerged: (root: string, rel: string) => invoke<boolean>('git_unmerged', { root, rel }),
  gitContinue: (root: string, message: string | null, expectedStaged: string, identity?: GitIdentity | null) =>
    invoke<string>('git_continue', { root, message, expectedStaged, identity }),
  gitAbort: (root: string) => invoke<string>('git_abort', { root }),
  gitSkip: (root: string) => invoke<string>('git_skip', { root }),
  gitConflictReset: (root: string, rel: string) =>
    invoke<void>('git_conflict_reset', { root, rel }),
  gitTurnDiff: (root: string, snapshot: AgentTurnChanges['snapshot'], files: AgentTurnChangeFile[], expanded = false) =>
    invoke<{ patch: string; binary: boolean; truncated: boolean }>('git_turn_diff', { root, snapshot, files, expanded }),
  gitTurnReviewPaths: (root: string, snapshot: AgentTurnChanges['snapshot'], files: AgentTurnChangeFile[], hasHead: boolean) =>
    invoke<string[]>('git_turn_review_paths', { root, snapshot, files, hasHead }),
  /** Restore one agent turn's files (and their index entries) to the recorded baseline */
  gitTurnRevert: (root: string, snapshot: AgentTurnChanges['snapshot'], files: AgentTurnChangeFile[]) =>
    invoke<GitTurnRevertResult>('git_turn_revert', { root, snapshot, files }),
  gitTaskCheckpoint: (root: string) => invoke<GitTaskPoint>('git_task_checkpoint', { root }),
  gitTaskReview: (root: string, range: GitTaskRange) =>
    invoke<GitTaskReview>('git_task_review', { root, range: taskRangeInput(range) }),
  gitTaskRevert: (root: string, range: GitTaskRange, file: AgentTurnChangeFile, hunks: number[] | undefined, patch: string) =>
    invoke<GitTurnRevertResult>('git_task_revert', { root, range: taskRangeInput(range), file, hunks, patch }),

  // ---- Window ----
  /** Focus the next Tide window in label order, wrapping at the end */
  cycleWindow: () => invoke<void>('cycle_window'),
  setCaptionNavigation: (visible: boolean) => invoke<void>('set_caption_navigation', { visible }),
  /** true = no new window was opened, an existing one was focused instead */
  newWindow: (path?: string | null, freshBlank = false, updateIndex?: number) =>
    invoke<boolean>('new_window', { path: path ?? null, freshBlank, updateIndex }),
  hideApplication: () => invoke<void>('hide_application'),
  quitApp: () => invoke<void>('quit_app'),
  /**
   * Atomically claim the project before opening it. true = the project lives in (or is being
   * opened by) another window, which the backend already focused; false = open it here.
   */
  claimProject: (path: string) => invoke<boolean>('claim_project', { path }),
  /** Release the claim: give the project back on cancel or failed open */
  releaseProjectClaim: (path: string) => invoke<void>('release_project_claim', { path }),

  // ---- Search ----
  cancelSearch: (scan: [string, number]) => invoke<void>('cancel_search', { scan }),
  searchFiles: (root: string, query: string, options: SearchOptions) =>
    invoke<SearchResponse>('search_files', { root, query, options }),
  replaceInFiles: (
    root: string,
    query: string,
    options: SearchOptions,
    replacement: string,
    files: string[],
  ) =>
    invoke<ReplaceResponse>('replace_in_files', { root, query, options, replacement, files }),
  /** Replace one match: line / column use the 1-based character convention search_files reports */
  replaceMatch: (
    root: string,
    rel: string,
    query: string,
    options: SearchOptions,
    replacement: string,
    line: number,
    column: number,
  ) =>
    invoke<ReplaceResponse>('replace_match', {
      root,
      rel,
      query,
      options,
      replacement,
      line,
      column,
    }),

  // ---- Terminal ----
  ptyOpen: (root: string | null, rel: string | null, cols: number, rows: number, dark: boolean, service?: string) =>
    invoke<string>('pty_open', { root, rel, cols, rows, dark, service }),
  ptyAck: (id: string, checkpoint: number) => invoke<void>('pty_ack', { id, checkpoint }),
  ptyWrite: (id: string, data: string) => invoke<void>('pty_write', { id, data }),
  ptyResize: (id: string, cols: number, rows: number) => invoke<void>('pty_resize', { id, cols, rows }),
  ptyClose: (id: string) => invoke<void>('pty_close', { id }),

  // ---- Settings ----
  configImportFile: () => invoke<unknown | null>('config_import_file'),
  configImportUrl: (url: string) => invoke<unknown>('config_import_url', { url }),
  configChooseFolder: () => invoke<string | null>('config_choose_folder'),
  configExport: (document: unknown, automatic = false, fileName = 'tide-config.json') =>
    invoke<string | null>('config_export', { document, automatic, fileName }),
  configRecovery: (settings: Settings) => invoke<void>('config_recovery', { settings }),
  loadSettings: () => invoke<Settings>('load_settings'),
  saveSettings: (settings: Settings) => invoke<void>('save_settings', { settings }),
  loadSession: (root?: string) => invoke<Session>('load_session', { root }),
  saveSession: (session: Session) => invoke<void>('save_session', { session }),
  /** Whether the selected tool handles the current file and which copy it uses (status bar) */
  formatToolStatus: (root: string, rel: string, tool: string) =>
    invoke<FormatToolStatus>('format_tool_status', { root, rel, tool }),
  /** Settings-page tool checks; root is optional when no workspace is open */
  formatToolInfo: (tool: string, root: string | null = null, rel: string | null = null) =>
    invoke<FormatToolInfo>('format_tool_info', { tool, root, rel }),
  formatToolInstall: (tool: string) =>
    invoke<FormatToolInfo>('format_tool_install', { tool }),
  formatToolUpdate: (tool: string) =>
    invoke<FormatToolInfo>('format_tool_update', { tool }),
  /** Format: text in, formatted text out (no disk writes); fallback = use bundled Prettier */
  formatText: (root: string, rel: string, tool: string, text: string) =>
    invoke<FormatResult>('format_text', { root, rel, tool, text }),
  /** The project's Prettier config (JSON form, null if absent) */
  prettierConfig: (root: string, rel: string) =>
    invoke<unknown | null>('prettier_config', { root, rel }),
  /** Update only the last opened files, not layout fields (avoids clobbering saveSession) */
  saveOpenTabs: (root: string, tabs: SavedTab[], active: string | null, layout: ProjectLayout) =>
    invoke<void>('save_open_tabs', { root, tabs, active, layout }),
  rememberRecent: (path: string, name: string) =>
    invoke<RecentWorkspace[]>('remember_recent', { path, name }),
  removeRecent: (path: string) => invoke<RecentWorkspace[]>('remove_recent', { path }),
  addFavoriteFiles: (paths: string[]) => invoke<FavoriteFile[]>('add_favorite_files', { paths }),
  removeFavoriteFile: (path: string) => invoke<FavoriteFile[]>('remove_favorite_file', { path }),
  deleteFavoriteFile: (path: string) => invoke<FavoriteFile[]>('delete_favorite_file', { path }),

  // ---- Agent ----
  agentProviders: (force = false) => invoke<AgentProviderInfo[]>('agent_providers', { force }),
  agentModels: (provider: string, force = false) =>
    invoke<AgentCatalog>('agent_models', { provider, force }),
  agentSkills: (root: string) => invoke<AgentSkillInfo[]>('agent_skills', { root }),
  /** Store a provider key in the OS keychain; it never enters settings.json */
  agentSecretSet: (providerId: string, key: string) =>
    invoke<void>('agent_secret_set', { providerId, key }),
  agentSecretDelete: (providerId: string) =>
    invoke<void>('agent_secret_delete', { providerId }),
  agentSecretHas: (providerId: string) =>
    invoke<boolean>('agent_secret_has', { providerId }),
  /** Send one minimal request to tell a bad URL from a bad key or model */
  agentProviderTest: (providerId: string, model?: string) =>
    invoke<AgentProbeResult>('agent_provider_test', { providerId, model: model ?? null }),
  /** Query the CLI catalog or provider metadata for one model's context window */
  agentModelWindow: (providerId: string, model: string) =>
    invoke<AgentModelWindowResult>('agent_model_window', { providerId, model }),
  agentSend: (request: AgentTurnRequest, confirmedWriters?: string) =>
    invoke<{ token: string | null } | null | void>('agent_send', { request, confirmedWriters: confirmedWriters ?? null }),
  agentWriteBlocked: (root: string) => invoke<boolean>('agent_write_blocked', { root }),
  agentMenuBarQueue: (request: AgentMenuBarQueuedTaskRequest) =>
    invoke<void>('agent_menu_bar_queue', { request }),
  agentMenuBarUnqueue: (chatId: string, taskId: string) =>
    invoke<void>('agent_menu_bar_unqueue', { chatId, taskId }),
  agentMenuBarRemove: (chatId: string, revision: number) =>
    invoke<void>('agent_menu_bar_remove', { chatId, revision }),
  agentCancel: (chatId: string) => invoke<void>('agent_cancel', { chatId }),
  /** Open (or navigate) the agent's browser window so the user can sign in */
  browserOpen: (url: string) => invoke<void>('browser_open', { url }),
  browserOpenExternal: (url: string) => invoke<void>('browser_open_external', { url }),
  /** Read the current page as Markdown: every frame's text plus its tables */
  browserRead: () => invoke<string>('browser_read'),
  browserClose: () => invoke<void>('browser_close'),
  browserState: () => invoke<{ open: boolean; url: string }>('browser_state'),
  agentChatOpen: (id: string, recentLimit: number, root?: string) =>
    invoke<AgentChatPage | null>('agent_chat_open', { id, recentLimit, root }),
  agentChatPage: (
    id: string,
    page: { beforeId?: string | null; afterId?: string | null; limit: number },
  ) => invoke<AgentChatPage | null>('agent_chat_page', { id, ...page }),
  agentChatApply: (id: string, patch: AgentChatApply) =>
    invoke<AgentChatPage | null>('agent_chat_apply', { id, patch }),
  agentChatReset: (id: string, header: AgentChatRecord) =>
    invoke<AgentChatPage>('agent_chat_reset', { id, header }),
  agentChatList: (root: string, request: AgentChatListRequest) =>
    invoke<AgentChatListResult>('agent_chat_list', { root, request }),
  agentChatClone: (fromId: string, header: AgentChatRecord) =>
    invoke<AgentChatPage>('agent_chat_clone', { fromId, header }),
  agentChatDelete: (id: string, root: string) => invoke<void>('agent_chat_delete', { id, root }),
  agentChatDeleteAll: (root: string, protectedIds: string[]) =>
    invoke<string[]>('agent_chat_delete_all', { root, protectedIds }),
  agentChatUpdateMeta: (id: string, root: string, patch: AgentChatMetaPatch) =>
    invoke<void>('agent_chat_update_meta', { id, root, patch }),
  agentTabsSave: (root: string, tabs: AgentTabRef[], active: string | null) =>
    invoke<void>('agent_tabs_save', { root, tabs, active }),
  agentTabsLoad: (root: string) => invoke<AgentTabs>('agent_tabs_load', { root }),
}
