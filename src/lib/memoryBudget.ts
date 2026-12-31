import previewLimits from './gitPreviewLimits.json'
import { normalizeGitPreview } from './gitPreview'
import gitLimits from './gitUiLimits.json'
/**
 * Memory budgets in one place.
 *
 * Lightweight mode (settings.lightweightMode) trades some conveniences for a smaller footprint. Every
 * limit that costs memory reads through here instead of hard-coding its own constant, so the switch has
 * one owner and a single place to see what it actually changes.
 *
 * This module imports only static limits: the editor state cache, the stores and the settings store all depend on
 * it, and pulling the settings store in would create a cycle (settings → stateCache → settings).
 */

export type MemoryProfile = 'normal' | 'light'

let profile: MemoryProfile = 'normal'
const profileListeners = new Set<() => void>()

/** Subscribe to profile changes without coupling this low-level module to the settings store. */
export function subscribeMemoryProfile(listener: () => void) {
  profileListeners.add(listener)
  return () => { profileListeners.delete(listener) }
}

export function setMemoryProfile(next: MemoryProfile) {
  if (profile === next) return
  profile = next
  for (const listener of profileListeners) listener()
}

export function currentMemoryProfile(): MemoryProfile {
  return profile
}

/** Lightweight mode on / off */
export function lightMemory(): boolean {
  return profile === 'light'
}

/**
 * Limits, read at use time (never captured at module load, so toggling the setting takes effect without
 * a restart). Byte / char limits describe resident documents; count limits describe cached entries.
 */
let preview = previewLimits.defaults
export function setGitPreviewLimits(bytes: number, lines: number) { preview = normalizeGitPreview(bytes, lines) }

export const budget = {
  mcpReviewFiles: () => lightMemory() ? 4 : 10,
  mcpReviewChars: () => lightMemory() ? 128 * 1024 : 256 * 1024,
  mcpTerminalChars: () => lightMemory() ? 8192 : 16384,
  mcpSelectionChars: () => lightMemory() ? 16384 : 32768,
  markdownImageEntries: () => lightMemory() ? 16 : 64,
  markdownImageBytes: () => (lightMemory() ? 4 : 16) * 1024 * 1024,
  markdownImageReads: () => lightMemory() ? 1 : 3,
  voiceSeconds: () => 300,
  voiceLevels: () => 28,
  gitPreviewBytes: (expanded = false) => Math.floor((expanded ? previewLimits.expanded : preview).bytes / (lightMemory() ? previewLimits.lightDivisor : 1)),
  gitPreviewLines: (expanded = false) => Math.floor((expanded ? previewLimits.expanded : preview).lines / (lightMemory() ? previewLimits.lightDivisor : 1)),
  /** Context snapshot limits; request hard limits mirror agent/mod.rs. */
  agentAttachments: () => 8,
  /** Mirror MAX_IMAGE_BYTES in commands/fs.rs before copying clipboard data into IPC. */
  agentImageBytes: () => 32 * 1024 * 1024,
  agentThumbnailPixels: () => lightMemory() ? 120 : 240,
  /** Per-project Agent session, matching the tab cap in agent/store.rs. */
  agentSessionTabs: () => 8,
  agentRecoveryChars: (existing = false) => !existing && lightMemory() ? 256_000 : 512_000,
  agentRecoveryQueue: () => 64,
  /** Session-only verification batches. Native log tails are capped by gitActionLimits.json. */
  verificationCommands: () => 4,
  verificationBatches: () => lightMemory() ? 4 : 12,
  verificationHistory: () => lightMemory() ? 12 : 32,
  agentAttachmentBytes: () => 32 * 1024,
  agentMessageAttachmentBytes: () => 128 * 1024,
  agentUnsentAttachmentBytes: () => (lightMemory() ? 512 * 1024 : 1024 * 1024),
  /** Newest transcript window retained in memory; earlier records stay persisted and page on demand. */
  agentWorkingMessages: () => (lightMemory() ? 80 : 160),
  agentWorkingBytes: () => (lightMemory() ? 512 * 1024 : 1024 * 1024),
  /** On-demand task overview. Keep excerpts and change references, never whole historical replies. */
  agentSummaryPages: () => lightMemory() ? 20 : 40,
  agentSummaryChanges: () => lightMemory() ? 1000 : 3000,
  agentSummaryChars: () => lightMemory() ? 8_000 : 16_000,
  /** Persisted header limits never shrink when switching memory profiles. */
  agentTaskCheckpoints: () => 12,
  agentCheckpointName: () => 64,
  /** Project history list caches retained across drawer closes. */
  agentHistoryRoots: () => (lightMemory() ? 1 : 2),
  /** Hovered history transcripts prefetched before a click; lightweight mode reads only when opened. */
  agentTranscriptPrefetch: () => (lightMemory() ? 0 : 2),
  /**
   * Transcript characters folded into a compact request. That request is sent as a *new* session, so
   * this is what keeps it small enough to succeed when the old session no longer fits — the whole
   * point of compacting. ~120k characters is roughly 30k tokens: enough for a long task's state and
   * far below any current window.
   */
  agentCompactChars: () => (lightMemory() ? 60_000 : 120_000),
  /** EditorStates kept resident (doc + syntax tree + undo history per tab) */
  editorStates: () => (lightMemory() ? 3 : 8),
  /** Large / preview documents kept resident at once */
  heavyEditorStates: () => (lightMemory() ? 1 : 2),
  /** Total character budget for evictable documents (~2 bytes/char, and the syntax tree multiplies it) */
  editorChars: () => (lightMemory() ? 600_000 : 2_000_000),
  /** Blame results (each can hold thousands of line ranges) */
  blameEntries: () => (lightMemory() ? 4 : 24),
  /** Commit hover details (each carries diff hunks) */
  commitDetails: () => (lightMemory() ? 4 : 24),
  /** Quick-open file index cap */
  quickOpenFiles: () => (lightMemory() ? 10_000 : 50_000),
  terminalFrameChars: (windows: boolean) => (windows ? 64 : 128) * 1024,
  /** Terminal scrollback lines actually allocated */
  terminalScrollback: (setting: number) => (lightMemory() ? Math.min(setting, 1000) : setting),
  /** UTF-16 units retained for hidden terminals and PTYs waiting for a view. */
  terminalBacklogChars: () => (lightMemory() ? 32 * 1024 : 128 * 1024),
  /** Folder expansion retained per project/session; expanded dir entries are the expensive part. */
  treeSavedExpanded: () => (lightMemory() ? 16 : 40),
  treeCachedDirs: () => (lightMemory() ? 16 : 30),
  treeExpandAllDirs: () => (lightMemory() ? 24 : 80),
  treeChainPrime: () => (lightMemory() ? 24 : 64),
  treeExpandedCached: () => (lightMemory() ? 24 : 80),
  /** Compacted folder chains cached per window. */
  folderChains: () => (lightMemory() ? 256 : 1024),
  /** Concurrent startup reads of external documents or chat transcripts. */
  restoreConcurrency: () => (lightMemory() ? 1 : 2),
  /** Files restored into tabs at startup */
  restoredTerminals: () => lightMemory() ? 4 : 8,
  restoredTabs: () => (lightMemory() ? 4 : 12),
  /** Bounded project recovery snapshots in the primary webview's local storage. */
  // Previously recovered copies remain readable even after switching to the smaller profile.
  recoveryFiles: (existing = false) => !existing && lightMemory() ? 4 : 8,
  recoveryChars: (existing = false) => !existing && lightMemory() ? 160_000 : 480_000,
  recoveryFileChars: (existing = false) => !existing && lightMemory() ? 80_000 : 160_000,
  /** Project paths and caret positions only, never documents or editor states. */
  navigationEntries: () => (lightMemory() ? 32 : 100),
  terminalSnapshotChars: () => lightMemory() ? 8_192 : 24_576,
  terminalSnapshotRows: () => lightMemory() ? 80 : 240,
  packageManifestBytes: () => lightMemory() ? 128 * 1024 : 512 * 1024,
  projectScripts: () => lightMemory() ? 50 : 150,
  searchHistory: () => lightMemory() ? 12 : 30,
  /** Matches returned per file-search run */
  searchResults: () => (lightMemory() ? 200 : 500),
  /** Delay before caches are dropped after the window loses focus */
  idleReclaimDelay: () => (lightMemory() ? 5_000 : 30_000),
  /** Fallback git status poll (the file watcher is the main path) */
  gitFetchInterval: () => (lightMemory() ? 900_000 : 300_000),
  gitPollInterval: () => (lightMemory() ? 60_000 : 10_000),
  /** Commit graph: bounded pages, visible rows and one selected file diff. Native request caps mirror these. */
  gitGraphPage: () => (lightMemory() ? gitLimits.light.page : gitLimits.normal.page),
  gitGraphPages: () => gitLimits.pages,
  gitBlameMetaWidth: () => gitLimits.blameMetaWidth,
  gitGraphRefBadges: () => gitLimits.refBadges,
  gitGraphRefs: () => (lightMemory() ? gitLimits.light.refs : gitLimits.normal.refs),
  gitGraphOutputBytes: () => (lightMemory() ? gitLimits.light.outputBytes : gitLimits.normal.outputBytes),
  gitRebaseMessageBytes: () => gitLimits.rebaseMessageBytes,
  gitRebasePlanBytes: () => gitLimits.rebasePlanBytes,
  gitRebaseCommits: () => (lightMemory() ? gitLimits.light.rebaseCommits : gitLimits.normal.rebaseCommits),
  gitErrorChars: () => (lightMemory() ? 32 * 1024 : 64 * 1024),
  /** Above this size the editor drops syntax highlighting extras (see editor/largeFile.ts) */
  largeFileBytes: () => (lightMemory() ? 512 * 1024 : 1024 * 1024),
  /** Above this size a file opens read-only in the plain preview */
  previewFileBytes: () => (lightMemory() ? 2 * 1024 * 1024 : 5 * 1024 * 1024),
  /** Rows rendered by the side-by-side diff / full-file diff view; parsing stops at this cap too */
  diffRows: () => (lightMemory() ? 1500 : 3000),
  /** Rainbow brackets reuse the syntax tree and bound viewport work/decorations. */
  rainbowNodes: (): number => (lightMemory() ? 5000 : 20000),
  rainbowMarks: (): number => (lightMemory() ? 1000 : 4000),
  rainbowDepth: () => 128,
  /** Imported files parsed for member completion */
  completionFiles: () => (lightMemory() ? 8 : 24),
  /** Per-query snapshot limits for code navigation */
  navigationFiles: () => lightMemory() ? 12 : 48,
  navigationChars: () => (lightMemory() ? 512 : 2048) * 1024,
  /** Per-file source cap for completion and navigation */
  completionFileBytes: () => (lightMemory() ? 128 * 1024 : 256 * 1024),
}

/** Feature switches: what lightweight mode turns off outright (surfaced in the settings hint) */
export const feature = {
  /** Inline git blame: a `git blame` run per file switch, plus the range data */
  inlineBlame: () => !lightMemory(),
  /** Import-path links: a viewport scan on every update */
  importLinks: () => !lightMemory(),
  /** Smart symbol/import completion: document outlines plus bounded cross-file reads */
  smartCompletion: () => !lightMemory(),
  /** Background quick-open index build on project open (still built on first ⌘P) */
  eagerFileIndex: () => !lightMemory(),
}

/**
 * Set by lib/memory at startup. Turning lightweight mode on has to free what the smaller budget excludes
 * right away, but the settings store cannot import lib/memory (lib/memory reaches into the stores, which
 * import the settings store). A callback keeps the direction one-way.
 */
let profileHook: (() => void) | null = null

export function onMemoryProfileChange(hook: () => void) {
  profileHook = hook
}

/** Call after setMemoryProfile when switching to lightweight mode */
export function applyMemoryProfileChange() {
  profileHook?.()
}
