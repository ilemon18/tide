import { useSettings } from './settings'
import { create } from 'zustand'
import {
  api,
  errorText,
  type AgentTurnChanges, type AgentTurnChangeFile, type GitTaskRange, type GitTurnRevertResult,
  type GitBranches,
  type GitPullOutcome, type GitPullSummary,
  type GitFile,
  type GitStatus,
  type GitIdentity, type GitIdentityInfo, type GitCommitOptions, type GitBranchTarget, type GitPreferences,
} from '../lib/ipc'
import { useUi } from './ui'
import { useWorkspace } from './workspace'
import { setGitCommitDraft, useGitCommitDraft } from './gitCommitDraft'
import { t } from '../i18n'
import gitPreferenceDefaults from '../lib/gitPreferenceDefaults.json'
import { forgetGitGraph } from '../lib/gitGraphState'
import { reportGitError } from '../lib/gitErrors'
import type { GitLineSelection } from '../lib/gitLineSelection'
import type { TurnFilter } from '../lib/agentTurnChanges'
import { dispatchGitActionOperation, type GitActionOperation } from '../lib/gitActionTriggers'

export const DEFAULT_GIT_PREFERENCES: GitPreferences = gitPreferenceDefaults
let preferencesLoaded = false
let preferencesPromise: Promise<void> | null = null

// Ordinary consumers share a read. Forced reloads after config changes supersede older replies.
function projectReader<T>(read: (root: string) => Promise<T>) {
  const pending = new Map<string, Promise<void>>()
  return {
    pending,
    load(root: string, force: boolean, publish: (value: T) => void, report: boolean) {
      const current = pending.get(root)
      if (!force && current) return current
      const active = () => pending.get(root) === job &&
        useWorkspace.getState().roots.some(node => node.id === root)
      const job: Promise<void> = read(root).then(value => {
        if (active()) publish(value)
      }).catch(error => {
        if (report && active()) reportGitError(error, root)
      }).finally(() => {
        if (pending.get(root) === job) pending.delete(root)
      })
      pending.set(root, job)
      return job
    },
  }
}

const identityReads = projectReader(root => api.gitIdentity(root))
const preferenceReads = projectReader(root => api.gitProjectPreferences(root))

type CommitSuggestion = { chatId: string; messageId: string; fingerprint: string }

type GitStore = {
  turnFilter: TurnFilter | null
  setTurnFilter: (filter: TurnFilter | null) => void
  showAllRevision: number
  showAllChanges: () => void
  pullSummaries: Record<string, GitPullSummary>
  dismissPullSummary: (root: string) => void
  commitSuggestions: Record<string, CommitSuggestion>
  setCommitSuggestion: (root: string, suggestion: CommitSuggestion | null) => void
  statuses: Record<string, GitStatus>
  loading: Record<string, boolean>
  busy: string | null
  /** Window-wide Actions execution lock shared by manual and trigger runs. */
  gitActionRunning: boolean
  /** Number of queued Git index mutations per root. Index work is optimistic and coalesces its status refresh. */
  indexPending: Record<string, number>
  /** Bumped when repository-visible state changes; views that do not own diff tabs follow this. */
  revisions: Record<string, number>
  /** Bumped only when commit history or refs may have changed; worktree edits must not reload the graph. */
  historyRevisions: Record<string, number>
  /** Branch list (status bar dropdown), cached per workspace root */
  branches: Record<string, GitBranches>
  branchesLoading: Record<string, boolean>
  /** Branch list cache time, for TTL and invalidation after external changes */
  branchesAt: Record<string, number>
  /** Window-only identity override: never persisted or broadcast to other windows. */
  temporaryIdentity: GitIdentity | null
  temporaryIdentityRoot: string | null
  identities: Record<string, GitIdentityInfo>
  loadIdentity: (root: string, force?: boolean) => Promise<void>
  setTemporaryIdentity: (root: string | null, identity: GitIdentity | null) => void
  preferences: GitPreferences
  projectPreferences: Record<string, GitPreferences>
  loadProjectPreferences: (root: string, force?: boolean) => Promise<void>
  setProjectPreferences: (root: string, patch: Partial<GitPreferences>) => Promise<void>
  loadPreferences: (force?: boolean) => Promise<void>
  setPreferences: (patch: Partial<GitPreferences>) => Promise<void>
  clearStash: (root: string) => Promise<boolean>
  forcePush: (root: string) => Promise<boolean>
  fetchBranch: (root: string, target: GitBranchTarget) => Promise<boolean>
  pullBranch: (root: string, target: GitBranchTarget) => Promise<boolean>
  renameBranch: (root: string, target: GitBranchTarget, name: string) => Promise<boolean>
  deleteBranch: (root: string, target: GitBranchTarget, deleteRemote: boolean, force: boolean) => Promise<boolean>
  integrateBranch: (root: string, target: GitBranchTarget, rebase: boolean) => Promise<boolean>

  refresh: (root?: string, force?: boolean, local?: boolean) => Promise<void>
  loadBranches: (root: string, force?: boolean) => Promise<void>
  invalidateBranches: (root: string) => void
  /** Signal a worktree/git change whose status signature may not change (for example, editing an already-dirty file). */
  touchRepo: (root: string, history?: boolean) => void
  setBusy: (busy: string | null) => void
  setGitActionRunning: (running: boolean) => void
  scheduleRefresh: (root?: string) => void
  /** Whether a stage / unstage / discard is queued for this root (watchers skip their duplicate status run). */
  isIndexPending: (root: string) => boolean
  /**
   * Drop a project's state and caches after it is switched away / closed. Otherwise the changed-file count
   * in Source Control includes the previous project's numbers and looks unrefreshed on switch.
   */
  forget: (root: string) => void
  stage: (root: string, paths: string[]) => Promise<void>
  applyLines: (root: string, rel: string, staged: boolean, action: 'stage' | 'unstage' | 'discard', patch: string, selected: GitLineSelection[]) => Promise<boolean>
  unstage: (root: string, paths: string[]) => Promise<void>
  discard: (root: string, paths: string[]) => Promise<void>
  discardAllChanges: (root: string, selectedPaths?: string[]) => Promise<void>
  discardFiles: (root: string, paths: string[]) => Promise<void>
  removeFiles: (root: string, paths: string[]) => Promise<void>
  ignoreFiles: (root: string, paths: string[]) => Promise<void>
  /**
   * Restore the files an agent turn changed to their content before that turn. `stale` means the
   * baseline snapshot is gone (pruned by `git gc`); `error` already toasted.
   */
  revertTurnChanges: (root: string, changes: AgentTurnChanges, stillCurrent?: () => boolean) => Promise<'ok' | 'stale' | 'error'>
  revertTaskChanges: (root: string, range: GitTaskRange, file: AgentTurnChangeFile, stillCurrent: () => boolean,
    hunks: number | number[] | undefined, patch: string) => Promise<'ok' | 'stale' | 'error'>
  commit: (root: string, message: string, options?: GitCommitOptions) => Promise<boolean>
  /** Undo the last commit (soft reset): changes stay staged, returns the previous commit message */
  undoLastCommit: (root: string) => Promise<string | null>
  /** Stash tracked index + worktree changes; untracked files stay in place */
  stashChanges: (root: string, message?: string, keepIndex?: boolean) => Promise<boolean>
  /** Pop the latest stash; a conflicted partial apply still refreshes the worktree */
  popStash: (root: string, sha?: string) => Promise<boolean>
  /** Apply the newest stash without dropping it. */
  applyPreviousStash: (root: string) => Promise<boolean>
  /** `git reset --hard HEAD`: staged + unstaged tracked changes, untracked files kept */
  resetAll: (root: string) => Promise<void>
  /** Continue an in-progress merge / cherry-pick / revert / rebase */
  continueOperation: (root: string, message: string) => Promise<boolean>
  abortOperation: (root: string) => Promise<boolean>
  skipOperation: (root: string) => Promise<boolean>
  /** Regenerate conflict markers from the index */
  resetConflict: (root: string, rel: string) => Promise<void>
  pull: (root: string) => Promise<void>
  push: (root: string) => Promise<void>
  /** Sync remote branches only (git fetch), no push */
  fetch: (root: string, quiet?: boolean) => Promise<void>
  /** Status-bar sync (VS Code/Cursor style): pull when behind, then push what stays ahead; a plain fetch when level */
  sync: (root: string) => Promise<void>
  reset: () => void
}

/** Branch list cache TTL: avoids a for-each-ref run on every menu open */
const BRANCH_TTL = 30_000
/** Delay before retrying once after a transient git status error (e.g. index.lock contention). */
const ERROR_RETRY_MS = 1500

const timers = new Map<string, ReturnType<typeof setTimeout>>()
const retryTimers = new Map<string, ReturnType<typeof setTimeout>>()
const retriedErrors = new Set<string>()
const signatures = new Map<string, string>()
const statusRefreshes = new Map<string, Promise<void>>()
/**
 * A non-forced request arrived while this root was already reading status: rerun once after it settles.
 * The value marks a local event, which ignores the background polling preference.
 */
const pendingStatusRefreshes = new Map<string, boolean>()
/** Roots whose index queue drained while an exclusive busy operation was active; reconcile once busy clears. */
const pendingBusyRefreshes = new Set<string>()
let discardAllConfirmPending = false
/** Roots whose changes are hidden optimistically while one bulk discard is in flight. */
const optimisticDiscards = new Set<string>()
/** Roots asked to force-refresh while a request is in flight; rerun once it finishes */
const pendingForceBranches = new Set<string>()
/** Per-root serial queue for index mutations: concurrent git add/restore calls would fight over index.lock. */
const indexQueues = new Map<string, Promise<void>>()

function clearRetryTimer(root: string): void {
  const timer = retryTimers.get(root)
  if (timer) {
    clearTimeout(timer)
    retryTimers.delete(root)
  }
}

export function commitIdentity(root: string): GitIdentity | null {
  const state = useGit.getState()
  if (state.temporaryIdentity && state.temporaryIdentityRoot === root) return state.temporaryIdentity
  const info = state.identities[root]
  const identity = info?.effective
  return identity?.name && identity.email ? identity : null
}

async function suspendRootEdits(root: string): Promise<() => void> {
  const { setGitEditLocked, gitEditCompartment, gitEditLock } = await import('../editor/stateCache')
  const { getEditorView } = await import('../editor/viewRef')
  const { useTabs } = await import('./tabs')
  const apply = (locked: boolean) => {
    setGitEditLocked(root, locked)
    const state = useTabs.getState()
    for (const group of state.groups) {
      if (!state.tabs.some(tab => tab.id === group.activeId && tab.root === root)) continue
      const view = getEditorView(group.id)
      if (view) view.dispatch({ effects: gitEditCompartment.reconfigure(gitEditLock(locked)) })
    }
  }
  apply(true)
  return () => apply(false)
}

export async function branchMutation(
  root: string,
  action: string,
  run: () => Promise<unknown>,
  worktree = false,
  trigger?: Pick<GitActionOperation, 'condition'> &
    Partial<Pick<GitActionOperation, 'branches'>>,
): Promise<boolean> {
  const git = useGit.getState()
  if (git.busy) return false
  const triggerBranches = [
    ...new Set(
      (trigger?.branches ?? (git.statuses[root]?.branch ? [git.statuses[root].branch] : [])).filter(
        (branch) => branch.trim(),
      ),
    ),
  ]
  git.setBusy(action)
  let resume: ((reschedule?: boolean | readonly string[]) => void) | undefined
  let finishTransition: (() => void) | undefined
  let resumeEdits: (() => void) | undefined
  let changed = false
  let completed = false
  try {
    await waitForIndexQueue(root)
    if (!useWorkspace.getState().roots.some(node => node.id === root)) return false
    if (worktree) {
      resumeEdits = await suspendRootEdits(root)
      const { useTabs, suspendFileSaves } = await import('./tabs')
      if (useTabs.getState().tabs.some(tab => tab.root === root && tab.dirty)) {
        useUi.getState().toast(t('toast.saveBeforeCheckout'), 'error'); return false
      }
      const { beginBranchTransition, endBranchTransition } = await import('./watcher')
      beginBranchTransition(root); finishTransition = () => endBranchTransition(root)
      const paths = useTabs.getState().tabs.filter(tab => tab.root === root && tab.kind === 'file' && !tab.external).map(tab => tab.rel)
      resume = await suspendFileSaves(root, paths)
    }
    // A conflict may change the worktree even when Git exits with an error.
    changed = worktree
    await run()
    completed = true
    return true
  } catch (error) { reportGitError(error, root, action); return false }
  finally {
    try {
      if (useWorkspace.getState().roots.some(node => node.id === root)) {
      signatures.delete(root)
      git.invalidateBranches(root)
      if (changed) {
        const { useTabs } = await import('./tabs')
        const { useBlame } = await import('./blame')
        const { useFileIndex } = await import('./fileIndex')
        useBlame.getState().clear(); useFileIndex.getState().invalidate(root)
        await Promise.allSettled([useWorkspace.getState().refreshTree(root, { quiet: true }), useTabs.getState().refreshFromDisk(root, { force: true })])
      }
      await Promise.allSettled([git.refresh(root, true), git.loadBranches(root, true)])
      }
    } finally {
      resume?.(!changed)
      resumeEdits?.()
      finishTransition?.()
      git.setBusy(null)
      if (completed && trigger && triggerBranches.length) {
        dispatchGitActionOperation({
          id: crypto.randomUUID(),
          root,
          condition: trigger.condition,
          branches: triggerBranches,
        })
      }
    }
  }
}

function signatureOf(s: GitStatus): string {
  const part = (files: { path: string; status: string }[]) =>
    files.map((f) => f.path + f.status).join(',')
  // Operation state and the pending message must be compared too, else conflict resolution / cherry-pick
  // progress is swallowed by the "no change" short circuit
  const op = s.operation ? `${s.operation.kind}:${s.pendingMessage}` : ''
  return `${s.head}|${s.branch}|${s.ahead}|${s.behind}|${s.stagedFingerprint ?? ''}|${part(s.staged)}|${part(s.changes)}|${part(s.untracked)}|${part(s.conflicts)}|${op}|${s.error ?? ''}`
}

function sortFiles(files: GitFile[]): GitFile[] {
  return files.sort((a, b) => a.path < b.path ? -1 : a.path > b.path ? 1 : 0)
}

function mergeFiles(files: GitFile[]): GitFile[] {
  return sortFiles([...new Map(files.map((file) => [file.path, file])).values()])
}

/** Predicted status after `git add`: changed/untracked rows move to staged. Conflicts need git's XY decision. */
function stageStatus(status: GitStatus, paths: readonly string[]): GitStatus {
  const selected = new Set(paths)
  const existingStaged = new Map(status.staged.map((file) => [file.path, file]))
  const staged = [...status.staged]
  for (const file of [...status.changes, ...status.untracked]) {
    if (!selected.has(file.path)) continue
    const current = existingStaged.get(file.path)
    // Re-staging edits to a rename must keep its original path for an immediately queued Unstage.
    if (current?.status === 'R' && file.status !== 'D') continue
    // Staging worktree edits on an already-added (`AM`) file keeps it as `A` in the index.
    const nextStatus = current?.status === 'A' ? 'A' : file.status === '?' ? 'A' : file.status
    staged.push({ path: file.path, status: nextStatus })
  }
  return {
    ...status,
    stagedFingerprint: undefined,
    staged: mergeFiles(staged),
    changes: status.changes.filter((file) => !selected.has(file.path)),
    untracked: status.untracked.filter((file) => !selected.has(file.path)),
    conflicts: status.conflicts.filter((file) => !selected.has(file.path)),
  }
}

/** Predicted status after `git restore --staged`: staged rows move back to worktree changes. */
function unstageStatus(status: GitStatus, selected: ReadonlySet<string>): GitStatus {
  const unstagedAdded = new Set<string>()
  const restoredSources = new Set<string>()
  const changes: GitFile[] = []
  const untracked: GitFile[] = []
  for (const file of status.staged) {
    if (!selected.has(file.path)) continue
    if (file.status === 'A' || file.status === 'R' || file.status === 'C') {
      unstagedAdded.add(file.path)
      if (file.status === 'R' && file.oldPath) {
        restoredSources.add(file.oldPath)
        changes.push({ path: file.oldPath, status: 'D' })
      }
    } else {
      changes.push({ path: file.path, status: file.status })
    }
  }
  for (const file of status.changes) {
    // An `AM` file removed from the index becomes untracked (`?`); drop its tracked-change copy so it
    // never appears in both `changes` and `untracked`.
    if (!unstagedAdded.has(file.path)) changes.push(file)
    else if (file.status === 'D') unstagedAdded.delete(file.path)
  }
  for (const file of status.untracked) {
    if (restoredSources.has(file.path)) changes.push({ path: file.path, status: 'M' })
    else untracked.push(file)
  }
  for (const path of unstagedAdded) untracked.push({ path, status: '?' })
  return {
    ...status,
    stagedFingerprint: undefined,
    staged: status.staged.filter((file) => !selected.has(file.path)),
    changes: mergeFiles(changes),
    untracked: mergeFiles(untracked),
  }
}

/** Predicted status after discarding worktree changes / deleting an untracked file. */
function discardStatus(status: GitStatus, paths: readonly string[]): GitStatus {
  const selected = new Set(paths)
  return {
    ...status,
    changes: status.changes.filter((file) => !selected.has(file.path)),
    untracked: status.untracked.filter((file) => !selected.has(file.path)),
  }
}

function enqueueIndex(root: string, task: () => Promise<void>): Promise<void> {
  const previous = indexQueues.get(root) ?? Promise.resolve()
  const next = previous.catch(() => {}).then(task)
  const tracked = next.catch(() => {})
  indexQueues.set(root, tracked)
  void tracked.finally(() => {
    if (indexQueues.get(root) === tracked) indexQueues.delete(root)
  })
  return next
}

export async function waitForIndexQueue(root: string): Promise<void> {
  await (indexQueues.get(root) ?? Promise.resolve())
}

function beginIndex(root: string): void {
  const pending = useGit.getState().indexPending
  useGit.setState({ indexPending: { ...pending, [root]: (pending[root] ?? 0) + 1 } })
}

function finishIndex(root: string): void {
  const state = useGit.getState()
  const pending = state.indexPending
  const count = Math.max(0, (pending[root] ?? 1) - 1)
  const next = { ...pending }
  if (count > 0) next[root] = count
  else delete next[root]
  useGit.setState({ indexPending: next })
  // An exclusive operation owns the next authoritative refresh; record the root so it still
  // reconciles once busy clears if that operation targets another root or fails before refreshing.
  if (count === 0) {
    if (state.busy === null) {
      signatures.delete(root)
      void useGit.getState().refresh(root, true)
    } else {
      pendingBusyRefreshes.add(root)
    }
  }
}

function applyOptimistic(root: string, transform: (status: GitStatus) => GitStatus): void {
  if (!useWorkspace.getState().roots.some((node) => node.id === root)) return
  const state = useGit.getState()
  const status = state.statuses[root]
  if (!status || status.error) return
  signatures.delete(root)
  useGit.setState({ statuses: { ...state.statuses, [root]: transform(status) } })
}

const pullTickets = new Map<string, symbol>()

/** Release the worktree lock before doing history reads. A failed summary never changes a pull result. */
async function integratePull(root: string, run: () => Promise<GitPullOutcome>, branch?: string): Promise<boolean> {
  if (useGit.getState().busy) return false
  const ticket = Symbol()
  pullTickets.set(root, ticket)
  const result: { outcome?: GitPullOutcome } = {}
  const ok = await branchMutation(root, 'pull', async () => { result.outcome = await run() }, true, {
    condition: 'PULL', branches: branch ? [branch] : undefined,
  })
  const current = () => pullTickets.get(root) === ticket && useWorkspace.getState().roots.some(item => item.id === root)
  if (!ok || !current() || !result.outcome) return ok
  useGit.getState().dismissPullSummary(root)
  const { range, output } = result.outcome
  if (!range) {
    if (output.trim()) useUi.getState().toast(output.trim(), 'success')
    return true
  }
  try {
    const summary = await api.gitPullSummary(root, range)
    if (current()) {
      useGit.setState(state => ({ pullSummaries: { ...state.pullSummaries, [root]: summary } }))
      useUi.getState().toast(t('git.pullSummary.counts', {
        branch: range.branch, commits: summary.commitCount, files: summary.fileCount,
      }), 'success')
    }
  } catch {
    if (current()) useUi.getState().toast(t('git.pullSummary.unavailable'), 'info')
  }
  return true
}

async function restoreAgentFiles(
  root: string, files: AgentTurnChangeFile[], stillCurrent: (() => boolean) | undefined,
  apply: () => Promise<GitTurnRevertResult>,
): Promise<'ok' | 'error' | 'stale'> {
  if (useGit.getState().busy || useUi.getState().confirmReq) return 'error'
  useGit.setState({ busy: 'turn-revert' })
  const targets = [...new Set(files.flatMap((file) =>
    file.oldPath ? [file.path, file.oldPath] : [file.path]))]
  let resumeSaves: ((reschedule?: boolean | readonly string[]) => void) | undefined
  let restored: string[] = []
  let deleted: string[] = []
  let resumeEdits: (() => void) | undefined
  try {
    await waitForIndexQueue(root)
    const { useTabs, suspendFileSaves } = await import('./tabs')
    resumeEdits = await suspendRootEdits(root)
    resumeSaves = await suspendFileSaves(root, targets)
    if (stillCurrent && !stillCurrent()) return 'error'
    const unsaved = useTabs.getState().tabs.find(tab => tab.root === root && tab.dirty && targets.includes(tab.rel))
    if (unsaved) {
      useUi.getState().toast(t('agent.changes.unsaved', { path: unsaved.rel }), 'error')
      return 'error'
    }
    const result = await apply()
    restored = result.restored
    deleted = result.deleted
    // Remove buffers for files the turn created before refreshing diffs
    for (const path of deleted) useTabs.getState().onDeleted(root, path)
    if (restored.length > 0) {
      await useTabs.getState().refreshFromDisk(root, { force: true, paths: restored })
    }
    if (result.error) {
      reportGitError(result.error, root)
    } else if (result.skipped.length > 0) {
      useUi.getState().toast(t('toast.agentChangesSkipped', { count: result.skipped.length }), 'error')
    }
    return result.error || result.skipped.length ? 'error' : 'ok'
  } catch (error) {
    // The baseline tree is gone: the card hides the action instead of offering a dead one
    if ((error as { code?: unknown } | null)?.code === 'git.turnSnapshotMissing') return 'stale'
    reportGitError(error, root)
    return 'error'
  } finally {
    // Never reschedule a successfully reverted buffer, even if the disk reload failed
    const keep = new Set([...restored, ...deleted])
    resumeSaves?.(targets.filter((path) => !keep.has(path)))
    resumeEdits?.()
    signatures.delete(root)
    try {
      await useGit.getState().refresh(root, true)
    } finally {
      useGit.getState().setBusy(null)
    }
  }
}

export const useGit = create<GitStore>((set, get) => ({
  turnFilter: null,
  setTurnFilter: turnFilter => set({ turnFilter }),
  showAllRevision: 0,
  showAllChanges: () => set(state => ({ turnFilter: null, showAllRevision: state.showAllRevision + 1 })),
  pullSummaries: {},
  dismissPullSummary: root => {
    const pullSummaries = { ...get().pullSummaries }
    delete pullSummaries[root]
    set({ pullSummaries })
  },
  commitSuggestions: {},
  setCommitSuggestion: (root, suggestion) => {
    const commitSuggestions = { ...get().commitSuggestions }
    if (suggestion) commitSuggestions[root] = suggestion
    else delete commitSuggestions[root]
    set({ commitSuggestions })
  },
  statuses: {},
  loading: {},
  busy: null,
  gitActionRunning: false,
  indexPending: {},
  revisions: {},
  historyRevisions: {},
  branches: {},
  branchesLoading: {},
  branchesAt: {},
  temporaryIdentity: null,
  temporaryIdentityRoot: null,
  identities: {},
  preferences: DEFAULT_GIT_PREFERENCES,
  projectPreferences: {},
  loadProjectPreferences: async (root, force = false) => {
    if (!force && get().projectPreferences[root]) return
    return preferenceReads.load(root, force, preferences => {
      set({ projectPreferences: { ...get().projectPreferences, [root]: preferences } })
    }, force)
  },
  setProjectPreferences: async (root, patch) => {
    try {
      const preferences = await api.gitSetProjectPreferences(root, patch)
      preferenceReads.pending.delete(root)
      if (useWorkspace.getState().roots.some(node => node.id === root)) {
        set({ projectPreferences: { ...get().projectPreferences, [root]: preferences } })
      }
    } catch (error) { reportGitError(error, root); await get().loadProjectPreferences(root, true) }
  },
  loadPreferences: async (force = false) => {
    if (preferencesPromise) { await preferencesPromise; if (!force) return }
    if (preferencesLoaded && !force) return
    preferencesPromise = (async () => {
      try { const preferences = await api.gitPreferences(); set({ preferences }); preferencesLoaded = true }
      catch (error) { if (force) reportGitError(error) }
      finally { preferencesPromise = null }
    })()
    await preferencesPromise
  },
  setPreferences: async patch => {
    try { set({ preferences: await api.gitSetPreferences(patch) }) }
    catch (error) { reportGitError(error); await get().loadPreferences(true) }
  },
  setTemporaryIdentity: (root, temporaryIdentity) => set({ temporaryIdentity, temporaryIdentityRoot: temporaryIdentity ? root : null }),
  loadIdentity: async (root, force = false) => {
    if (!force && get().identities[root]) return
    return identityReads.load(root, force, info => {
      set({ identities: { ...get().identities, [root]: info } })
    }, true)
  },
  forcePush: root => branchMutation(root, 'force-push', () => api.gitForcePush(root), false, { condition: 'PUSH' }),
  clearStash: async root => {
    const cleared = await branchMutation(root, 'clear-stash', () => api.gitClearStash(root))
    if (cleared) get().touchRepo(root)
    return cleared
  },
  fetchBranch: (root, target) => branchMutation(
    root,
    'fetch',
    () => api.gitFetchBranch(root, target),
    false,
    {
      condition: 'FETCH',
      branches: [target.kind === 'local' ? target.name : target.name.split('/').slice(1).join('/') || target.name],
    },
  ),
  pullBranch: (root, target) => integratePull(root, () => api.gitPullBranch(root, target), target.name),
  renameBranch: (root, target, name) => branchMutation(root, 'rename-branch', () => api.gitRenameBranch(root, target, name)),
  deleteBranch: (root, target, deleteRemote, force) => branchMutation(root, 'delete-branch', async () => {
    const result = await api.gitDeleteBranch(root, target, deleteRemote, force)
    if (result.error) throw new Error((result.localDeleted ? t('git.branchDeletePartial') + ' ' : '') + errorText(result.error))
  }),
  integrateBranch: (root, target, rebase) => branchMutation(root, rebase ? 'rebase' : 'merge', () => api.gitIntegrateBranch(root, target, rebase, commitIdentity(root)), true),

  loadBranches: async (root, force = false) => {
    if (get().branchesLoading[root]) {
      // A request is in flight: force (fetch / checkout) must not be dropped silently
      if (force) pendingForceBranches.add(root)
      return
    }
    // Cached and not expired: use it, opening the menu does not run git every time
    if (!force && get().branches[root] && Date.now() - (get().branchesAt[root] ?? 0) < BRANCH_TTL) {
      return
    }
    set({ branchesLoading: { ...get().branchesLoading, [root]: true } })
    try {
      const list = await api.gitBranches(root)
      if (!useWorkspace.getState().roots.some(node => node.id === root)) { get().forget(root); return }
      set({
        branches: { ...get().branches, [root]: list },
        branchesAt: { ...get().branchesAt, [root]: Date.now() },
        branchesLoading: { ...get().branchesLoading, [root]: false },
      })
    } catch (e) {
      set({ branchesLoading: { ...get().branchesLoading, [root]: false } })
      reportGitError(e, root)
    } finally {
      if (pendingForceBranches.delete(root) && useWorkspace.getState().roots.some(node => node.id === root)) void get().loadBranches(root, true)
    }
  },

  invalidateBranches: (root) => {
    if (!get().branchesAt[root]) return
    set({ branchesAt: { ...get().branchesAt, [root]: 0 } })
  },

  touchRepo: (root, history = false) => {
    if (!useWorkspace.getState().roots.some((node) => node.id === root)) return
    const revisions = { ...get().revisions, [root]: (get().revisions[root] ?? 0) + 1 }
    if (!history) { set({ revisions }); return }
    set({
      revisions,
      historyRevisions: { ...get().historyRevisions, [root]: (get().historyRevisions[root] ?? 0) + 1 },
    })
  },

  setBusy: (busy) => {
    set({ busy })
    if (busy === null && pendingBusyRefreshes.size > 0) {
      const roots = [...pendingBusyRefreshes]
      pendingBusyRefreshes.clear()
      const open = new Set(useWorkspace.getState().roots.map((node) => node.id))
      for (const root of roots) {
        if (!open.has(root)) continue
        signatures.delete(root)
        void get().refresh(root, true)
      }
    }
  },

  setGitActionRunning: (gitActionRunning) => set({ gitActionRunning }),

  /** `local` events (watcher / save / terminal / agent / focus) bypass the background poll preference. */
  refresh: async (root, force = false, local = false) => {
    if (!force && useSettings.getState().gitEnabled === false) return
    if (!force && !local && root && !(get().projectPreferences[root] ?? get().preferences).autoRefresh) return
    // With a root (watcher callback / single project) refresh just that one; without, probe every root so a
    // git init / rm -rf .git in a terminal is corrected on focus or fallback polling even if the watcher
    // missed the event.
    const targets = root
      ? [root]
      : useWorkspace.getState().roots.map((r) => r.id)
    /** Is the project still open: drop stale results from a switch / close in progress */
    const isOpen = (id: string) => useWorkspace.getState().roots.some((r) => r.id === id)
    if (targets.length === 0) {
      signatures.clear()
      set({ statuses: {}, revisions: {}, turnFilter: null })
      return
    }

    for (const target of targets) {
      if (!force && !local && !(get().projectPreferences[target] ?? get().preferences).autoRefresh) continue
      if (!isOpen(target)) {
        get().forget(target)
        continue
      }
      // Watcher/focus refreshes must not put the rows back while discard-all is still running. The
      // operation finishes with one forced refresh, which becomes the authoritative state.
      if (optimisticDiscards.has(target)) {
        if (get().loading[target]) {
          set({ loading: { ...get().loading, [target]: false } })
        }
        continue
      }
      // The queue's final refresh is authoritative. Running status mid-burst would only race optimistic rows.
      if ((get().indexPending[target] ?? 0) > 0) continue
      const pending = statusRefreshes.get(target)
      if (pending) {
        if (force) {
          pendingStatusRefreshes.delete(target)
          await pending
          await get().refresh(target, true, local)
        } else {
          pendingStatusRefreshes.set(
            target,
            (pendingStatusRefreshes.get(target) ?? false) || local,
          )
        }
        continue
      }
      let finishRefresh = () => {}
      const completed = new Promise<void>((resolve) => {
        finishRefresh = resolve
      })
      statusRefreshes.set(target, completed)
      if (force) pendingBusyRefreshes.delete(target)
      // Keep cached rows and the clean-worktree mark stable during focus, watcher and poll reads.
      const showLoading = force || !get().statuses[target]
      if (showLoading) set({ loading: { ...get().loading, [target]: true } })
      // Only consume the debounce timer that predates this read. Later edits arm their own.
      const scheduled = timers.get(target)
      if (scheduled !== undefined) {
        clearTimeout(scheduled)
        timers.delete(target)
      }
      try {
        const status = await api.gitStatus(target)
        // The project was switched away / closed before git status finished: the result belongs to the previous
        // project and would pin the changed-file count to it
        if (!isOpen(target)) {
          get().forget(target)
          continue
        }
        if (showLoading) set({ loading: { ...get().loading, [target]: false } })
        // A status request that started before the optimistic mutation must not overwrite it.
        if (optimisticDiscards.has(target) || (get().indexPending[target] ?? 0) > 0) continue

        // git reported an error itself (concurrent index write, lock conflict): keep the last good state.
        // Must not flip the repo flag with isRepo=false, nor treat an empty list as a stale diff tab.
        // Schedule one bounded retry so transient lock contention never leaves SCM permanently stale.
        if (status.error) {
          if (force) reportGitError(status.error, root)
          if (!retriedErrors.has(target) && !retryTimers.has(target)) {
            retriedErrors.add(target)
            retryTimers.set(
              target,
              setTimeout(() => {
                retryTimers.delete(target)
                if (useWorkspace.getState().roots.some((node) => node.id === target)) {
                  void useGit.getState().refresh(target, false, true)
                }
              }, ERROR_RETRY_MS),
            )
          }
          continue
        }
        clearRetryTimer(target)
        retriedErrors.delete(target)

        // Repo state may have just changed (git init / rm -rf .git in a terminal): sync back to the workspace
        // root, which the Git panel, status bar and .gitignore handling in the file tree all follow
        if (useWorkspace.getState().setGitRepo(target, status.isRepo)) {
          signatures.delete(target)
          if (status.isRepo) {
            get().invalidateBranches(target)
            void get().loadBranches(target, true)
          }
        }

        // Not a repo: nothing to show, don't cache an empty state
        if (!status.isRepo) {
          setGitCommitDraft(target, '')
          if (get().turnFilter?.root === target) set({ turnFilter: null })
          signatures.delete(target)
          if (get().statuses[target]) {
            const statuses = { ...get().statuses }
            delete statuses[target]
            set({ statuses })
          }
          continue
        }

        const previousStatus = get().statuses[target]
        const signature = signatureOf(status)
        if (!force && signatures.get(target) === signature) continue
        signatures.set(target, signature)
        const revisions = { ...get().revisions }
        revisions[target] = (revisions[target] ?? 0) + 1
        const graphChanged = previousStatus !== undefined && (
          previousStatus.head !== status.head ||
          previousStatus.branch !== status.branch ||
          previousStatus.ahead !== status.ahead ||
          previousStatus.behind !== status.behind
        )
        set({
          statuses: { ...get().statuses, [target]: status },
          revisions,
          ...(graphChanged
            ? { historyRevisions: { ...get().historyRevisions, [target]: (get().historyRevisions[target] ?? 0) + 1 } }
            : {}),
        })
        if (previousStatus?.branch !== status.branch) get().invalidateBranches(target)
      } catch (e) {
        if (!isOpen(target)) {
          get().forget(target)
          continue
        }
        if (showLoading) set({ loading: { ...get().loading, [target]: false } })
        if (optimisticDiscards.has(target)) continue
        if (scheduled !== undefined && !timers.has(target)) {
          if (pendingStatusRefreshes.has(target)) pendingStatusRefreshes.set(target, true)
          else get().scheduleRefresh(target)
        }
        if (force) reportGitError(e, root)
      } finally {
        statusRefreshes.delete(target)
        finishRefresh()
        const queuedLocal = pendingStatusRefreshes.get(target)
        pendingStatusRefreshes.delete(target)
        if (queuedLocal !== undefined && isOpen(target)) {
          void get().refresh(target, false, queuedLocal)
        }
      }
    }
  },

  isIndexPending: (root) => (get().indexPending[root] ?? 0) > 0,

  forget: (root) => {
    identityReads.pending.delete(root)
    preferenceReads.pending.delete(root)
    if (get().turnFilter?.root === root) set({ turnFilter: null })
    forgetGitGraph(root)
    pullTickets.delete(root)
    get().dismissPullSummary(root)
    get().setCommitSuggestion(root, null)
    setGitCommitDraft(root, '')
    const timer = timers.get(root)
    if (timer) {
      clearTimeout(timer)
      timers.delete(root)
    }
    clearRetryTimer(root)
    retriedErrors.delete(root)
    signatures.delete(root)
    pendingBusyRefreshes.delete(root)
    pendingForceBranches.delete(root)
    optimisticDiscards.delete(root)
    const indexPending = { ...get().indexPending }
    delete indexPending[root]
    const revisions = { ...get().revisions }
    delete revisions[root]
    const historyRevisions = { ...get().historyRevisions }
    delete historyRevisions[root]

    const statuses = { ...get().statuses }
    const loading = { ...get().loading }
    const branches = { ...get().branches }
    const branchesLoading = { ...get().branchesLoading }
    const branchesAt = { ...get().branchesAt }
    const identities = { ...get().identities }
    const projectPreferences = { ...get().projectPreferences }
    if (
      !(root in statuses) &&
      !(root in loading) &&
      !(root in branches) &&
      !(root in branchesLoading) &&
      !(root in branchesAt) &&
      !(root in revisions) &&
      !(root in historyRevisions) &&
      !(root in identities) &&
      !(root in projectPreferences) &&
      !(root in indexPending) && get().temporaryIdentityRoot !== root
    ) {
      return
    }
    delete statuses[root]
    delete loading[root]
    delete branches[root]
    delete branchesLoading[root]
    delete branchesAt[root]
    delete identities[root]
    delete projectPreferences[root]
    const clearTemporaryIdentity = get().temporaryIdentityRoot === root
    set({ statuses, loading, branches, branchesLoading, branchesAt, indexPending, revisions, historyRevisions, identities, projectPreferences,
      ...(clearTemporaryIdentity ? { temporaryIdentity: null, temporaryIdentityRoot: null } : {}) })
  },

  scheduleRefresh: (root) => {
    // Local filesystem/editor events reconcile status even when idle polling is disabled.
    const key = root ?? '__all__'
    const existing = timers.get(key)
    if (existing) clearTimeout(existing)
    timers.set(
      key,
      setTimeout(() => {
        timers.delete(key)
        void useGit.getState().refresh(root, false, true)
      }, 350),
    )
  },

  applyLines: async (root, rel, staged, action, patch, selected) => {
    if (get().busy || !selected.length) return false
    beginIndex(root)
    let resume: ((reschedule?: boolean | readonly string[]) => void) | undefined
    let resumeEdits: (() => void) | undefined
    try {
      const { useTabs, suspendFileSaves } = await import('./tabs')
      if (useTabs.getState().tabs.some(tab => tab.root === root && tab.rel === rel && tab.dirty)) {
        reportGitError({ code: 'git.linesChanged' }, root, action); return false
      }
      if (action === 'discard') { resumeEdits = await suspendRootEdits(root); resume = await suspendFileSaves(root, [rel]) }
      await enqueueIndex(root, () => {
        if (action === 'discard' && useTabs.getState().tabs.some(tab => tab.root === root && tab.rel === rel && tab.dirty)) throw { code: 'git.linesChanged' };
        return api.gitApplyLines(root, rel, staged, action, patch, selected)
      })
      if (action === 'discard') await useTabs.getState().refreshFromDisk(root, { force: true, paths: [rel] })
      useTabs.setState(state => ({ diffEpoch: { ...state.diffEpoch, [root]: (state.diffEpoch[root] ?? 0) + 1 } }))
      return true
    } catch (error) { reportGitError(error, root, action); return false }
    finally { resume?.(false); resumeEdits?.(); finishIndex(root) }
  },

  stage: async (root, paths) => {
    if (get().busy || paths.length === 0) return
    const targets = [...new Set(paths)]
    applyOptimistic(root, (status) => stageStatus(status, targets))
    beginIndex(root)
    try {
      await enqueueIndex(root, async () => {
        await api.gitStage(root, targets)
      })
    } catch (e) {
      reportGitError(e, root)
    } finally {
      finishIndex(root)
    }
  },

  unstage: async (root, paths) => {
    if (get().busy || paths.length === 0) return
    const targets = new Set(paths)
    // Git stores a rename as deletion + addition. Only Git-provided, in-workspace R pairs own both paths.
    for (const file of get().statuses[root]?.staged ?? []) {
      if (file.status === 'R' && file.oldPath && targets.has(file.path)) targets.add(file.oldPath)
    }
    applyOptimistic(root, (status) => unstageStatus(status, targets))
    beginIndex(root)
    try {
      await enqueueIndex(root, async () => {
        await api.gitUnstage(root, [...targets])
      })
    } catch (e) {
      reportGitError(e, root)
    } finally {
      finishIndex(root)
    }
  },

  discard: async (root, paths) => {
    if (get().busy || paths.length === 0) return
    const ok = await useUi.getState().confirm({
      title: t('dialog.gitDiscard.title'),
      message: t('dialog.gitDiscard.message', { count: paths.length }),
      confirmText: t('dialog.gitDiscard.confirm'),
      danger: true,
    })
    if (!ok || get().busy) return
    const targets = [...new Set(paths)]
    applyOptimistic(root, (status) => discardStatus(status, targets))
    beginIndex(root)
    try {
      await enqueueIndex(root, async () => {
        await api.gitDiscard(root, targets)
      })
    } catch (e) {
      reportGitError(e, root)
    } finally {
      finishIndex(root)
    }
  },

  discardFiles: async (root, paths) => { if (paths.length) await get().discardAllChanges(root, paths) },

  discardAllChanges: async (root, selectedPaths) => {
    if (get().busy || discardAllConfirmPending || useUi.getState().confirmReq) return
    const confirmSnapshot = get().statuses[root]
    if (!confirmSnapshot || confirmSnapshot.error) return
    const selection = selectedPaths ? new Set(selectedPaths) : null
    const selected = (file: GitFile) => !selection || selection.has(file.path)
    const confirmTracked = confirmSnapshot.changes.filter(selected).map((file) => file.path)
    const confirmUntracked = confirmSnapshot.untracked.filter(selected).map((file) => file.path)
    if (confirmTracked.length + confirmUntracked.length === 0) return
    discardAllConfirmPending = true
    let ok: boolean
    try {
      ok = await useUi.getState().confirm({
        title: t('dialog.gitDiscard.title'),
        message: t('dialog.gitDiscardAll.message', {
          restoreCount: confirmTracked.length,
          deleteCount: confirmUntracked.length,
        }),
        confirmText: t('dialog.gitDiscard.confirm'),
        danger: true,
      })
    } finally {
      discardAllConfirmPending = false
    }
    if (!ok || get().busy || !useWorkspace.getState().roots.some((node) => node.id === root)) return

    // Block new index actions immediately, then let queued stage/unstage work settle before taking the
    // authoritative snapshot for the bulk transaction.
    set({ busy: 'discard' })
    await waitForIndexQueue(root)
    if (!useWorkspace.getState().roots.some((node) => node.id === root)) {
      get().setBusy(null)
      return
    }

    // Use the newest snapshot after the confirmation dialog. Keep it so an IPC-level failure can put
    // every row back immediately, before the forced refresh reports the real disk state.
    const snapshot = get().statuses[root]
    if (!snapshot || snapshot.error) {
      get().setBusy(null)
      return
    }
    const trackedPaths = snapshot.changes.filter(selected).map((file) => file.path)
    const untrackedPaths = snapshot.untracked.filter(selected).map((file) => file.path)
    const targets = [...trackedPaths, ...untrackedPaths]
    const targetSet = new Set(targets)
    if (targets.length === 0) {
      get().setBusy(null)
      return
    }

    optimisticDiscards.add(root)
    signatures.delete(root)
    set({
      statuses: {
        ...get().statuses,
        [root]: { ...snapshot, changes: snapshot.changes.filter(file => !targetSet.has(file.path)), untracked: snapshot.untracked.filter(file => !targetSet.has(file.path)) },
      },
    })

    let resumeSaves: ((reschedule?: boolean | readonly string[]) => void) | undefined
    const completed = new Set<string>()
    let receivedResult = false
    try {
      const { useTabs, suspendFileSaves } = await import('./tabs')
      resumeSaves = await suspendFileSaves(root, targets)
      const result = await api.gitDiscardChanges(root, trackedPaths, untrackedPaths)
      receivedResult = true
      for (const path of [...result.restored, ...result.deleted]) completed.add(path)
      // Remove deleted buffers before refreshing diffs, including dirty editors in both panes.
      for (const path of result.deleted) useTabs.getState().onDeleted(root, path)
      if (result.restored.length > 0) {
        await useTabs.getState().refreshFromDisk(root, { force: true, paths: result.restored })
      }
      if (result.error) {
        // A partial failure restores only the unprocessed rows right away; completed paths stay hidden.
        const remaining = new Set(targets.filter((path) => !completed.has(path)))
        if (useWorkspace.getState().roots.some((node) => node.id === root)) {
          set({
            statuses: {
              ...get().statuses,
              [root]: {
                ...snapshot,
                changes: snapshot.changes.filter((file) => !targetSet.has(file.path) || remaining.has(file.path)),
                untracked: snapshot.untracked.filter((file) => !targetSet.has(file.path) || remaining.has(file.path)),
              },
            },
          })
        }
        reportGitError(result.error, root)
      }
    } catch (error) {
      if (!receivedResult && useWorkspace.getState().roots.some((node) => node.id === root)) {
        set({ statuses: { ...get().statuses, [root]: snapshot } })
      }
      reportGitError(error, root)
    } finally {
      // Never reschedule a successful discard's old buffer, even if disk reload failed.
      resumeSaves?.(targets.filter((path) => !completed.has(path)))
      optimisticDiscards.delete(root)
      signatures.delete(root)
      try {
        await get().refresh(root, true)
      } finally {
        get().setBusy(null)
      }
    }
  },

  removeFiles: async (root, paths) => {
    if (get().busy || useUi.getState().confirmReq || !paths.length) return
    const targets = [...new Set(paths)]
    const ok = await useUi.getState().confirm({ title: t('git.removeFiles'),
      message: t('git.removeFilesConfirm', { count: targets.length }), confirmText: t('common.delete'), danger: true })
    if (!ok || get().busy || !useWorkspace.getState().roots.some(node => node.id === root)) return
    set({ busy: 'remove' })
    await waitForIndexQueue(root)
    let resume: ((reschedule?: boolean | readonly string[]) => void) | undefined
    const deleted = new Set<string>()
    try {
      if (!useWorkspace.getState().roots.some(node => node.id === root)) return
      const { useTabs, suspendFileSaves } = await import('./tabs')
      resume = await suspendFileSaves(root, targets)
      const result = await api.gitRemoveFiles(root, targets)
      for (const path of result.deleted) { deleted.add(path); useTabs.getState().onDeleted(root, path) }
      if (result.deleted.length) {
        const { useFileIndex } = await import('./fileIndex')
        useFileIndex.getState().invalidate(root)
        const { dirname } = await import('../lib/paths')
        for (const dir of new Set(result.deleted.map(dirname))) await useWorkspace.getState().refreshDir(root, dir)
      }
      if (result.error) reportGitError(result.error, root)
    } catch (error) { reportGitError(error, root) }
    finally {
      resume?.(targets.filter(path => !deleted.has(path)))
      signatures.delete(root)
      try { await get().refresh(root, true) } finally { get().setBusy(null) }
    }
  },

  ignoreFiles: async (root, paths) => {
    if (get().busy || !paths.length) return
    const targets = [...new Set(paths)]
    set({ busy: 'ignore' })
    await waitForIndexQueue(root)
    let resume: ((reschedule?: boolean | readonly string[]) => void) | undefined
    try {
      if (!useWorkspace.getState().roots.some(node => node.id === root)) return
      const { useTabs, suspendFileSaves } = await import('./tabs')
      resume = await suspendFileSaves(root, ['.gitignore'])
      if (useTabs.getState().tabs.some(tab => tab.root === root && tab.rel === '.gitignore' && tab.dirty)) {
        useUi.getState().toast(t('git.ignoreDirty'), 'info')
        return
      }
      await api.gitIgnoreFiles(root, targets)
      resume(false)
      resume = undefined
      await useTabs.getState().refreshFromDisk(root, { paths: ['.gitignore'] })
      const { useFileIndex } = await import('./fileIndex')
      useFileIndex.getState().invalidate(root)
      await useWorkspace.getState().refreshDir(root, '')
    } catch (error) { reportGitError(error, root) }
    finally {
      resume?.()
      signatures.delete(root)
      try { await get().refresh(root, true) } finally { get().setBusy(null) }
    }
  },

  revertTurnChanges: async (root, changes, stillCurrent) => {
    if (changes.truncated || changes.revertedAt ||
      !changes.files.length || changes.files.some(file => changes.revertedPaths?.includes(file.path))) return 'error'
    if (changes.stale || !changes.snapshot.afterWorktree || !changes.snapshot.index || !changes.snapshot.afterIndex) return 'stale'
    return restoreAgentFiles(root, changes.files, stillCurrent, () => api.gitTurnRevert(root, changes.snapshot, changes.files))
  },

  revertTaskChanges: async (root, range, file, stillCurrent, hunks, patch) => {
    if (range.incomplete || !range.turns.length || range.turns.some(turn => turn.truncated || turn.stale) ||
        !stillCurrent() || get().gitActionRunning) return 'error'
    const selection = typeof hunks === 'number' ? [hunks] : hunks
    if (!patch || (selection && (!selection.length || file.status !== 'M'))) return 'error'
    return restoreAgentFiles(root, [file], () => !get().gitActionRunning && stillCurrent(),
      () => api.gitTaskRevert(root, range, file, selection, patch))
  },

  commit: async (root, message, options) => {
    if (get().busy) return false
    const draft = useGitCommitDraft.getState()[root]
    set({ busy: 'commit' })
    try {
      await waitForIndexQueue(root)
      const identity = options?.identity ?? commitIdentity(root)
      if (options || identity) {
        await api.gitCommit(root, message, {
          ...options,
          identity,
          resetAuthor: options?.resetAuthor ?? Boolean(get().temporaryIdentity && get().temporaryIdentityRoot === root),
        })
      } else {
        await api.gitCommit(root, message)
      }
      if (draft?.message === message && useGitCommitDraft.getState()[root] === draft) {
        setGitCommitDraft(root, '')
      }
      get().setCommitSuggestion(root, null)
      signatures.delete(root)
      await get().refresh(root, true)
      return true
    } catch (e) {
      reportGitError(e, root)
      if (options?.expectedStaged) await get().refresh(root, true)
      return false
    } finally {
      get().setBusy(null)
    }
  },

  undoLastCommit: async (root) => {
    const ok = await useUi.getState().confirm({
      title: t('dialog.gitUndoCommit.title'),
      message: t('dialog.gitUndoCommit.message'),
      confirmText: t('dialog.gitUndoCommit.confirm'),
      danger: true,
    })
    if (!ok) return null

    set({ busy: 'undo' })
    try {
      await waitForIndexQueue(root)
      const result = await api.gitUndoCommit(root)
      signatures.delete(root)
      if (useWorkspace.getState().roots.some((node) => node.id === root)) {
        if (!useGitCommitDraft.getState()[root]) setGitCommitDraft(root, result.message)
        if (result.status) {
          signatures.set(root, signatureOf(result.status))
          set({ statuses: { ...get().statuses, [root]: result.status } })
        } else {
          await get().refresh(root, true)
        }
      }
      return result.message
    } catch (e) {
      reportGitError(e, root)
      return null
    } finally {
      get().setBusy(null)
    }
  },

  stashChanges: async (root, message, keepIndex = false) => {
    if (get().busy || useUi.getState().confirmReq) return false
    set({ busy: 'stash' })
    let resume: ((reschedule?: boolean | readonly string[]) => void) | undefined
    try {
      await waitForIndexQueue(root)
      const { useTabs, suspendFileSaves } = await import('./tabs')

      // Save dirty project files first so the stash contains the user's latest edits. Untitled
      // buffers are deliberately skipped: saving one would open a Save As dialog.
      for (const tab of useTabs.getState().tabs) {
        if (tab.root !== root || tab.kind !== 'file' || tab.external || !tab.dirty) continue
        if (!(await useTabs.getState().save(tab.id))) return false
      }

      const snapshot = get().statuses[root]
      // A staged added/copied/renamed destination is removed from the worktree by `git stash push`;
      // its tab must close instead of being force-reloaded as a missing file.
      const removed = new Set(
        (keepIndex ? [] : snapshot?.staged ?? [])
          .filter((file) => /^[ARC]/.test(file.status.trim()))
          .map((file) => file.path),
      )
      const live = useTabs.getState()
      const paths = [...new Set(
        live.tabs
          .filter((tab) => tab.root === root && tab.kind === 'file' && !tab.external && tab.rel)
          .map((tab) => tab.rel),
      )]
      if (paths.length) resume = await suspendFileSaves(root, paths)

      const identity = commitIdentity(root)
      if (keepIndex) await api.gitStash(root, message, identity, true)
      else if (message !== undefined || identity) await api.gitStash(root, message, identity)
      else await api.gitStash(root)
      signatures.delete(root)
      await get().refresh(root, true)
      for (const rel of removed) useTabs.getState().onDeleted(root, rel)
      const reload = paths.filter((rel) => !removed.has(rel))
      if (reload.length) {
        await useTabs.getState().refreshFromDisk(root, { force: true, paths: reload })
      }
      resume?.(false)
      resume = undefined
      useUi.getState().toast(t('toast.gitStashed'), 'success')
      return true
    } catch (e) {
      reportGitError(e, root)
      return false
    } finally {
      resume?.()
      get().setBusy(null)
    }
  },

  popStash: async (root, sha) => {
    if (get().busy || useUi.getState().confirmReq) return false
    set({ busy: 'stash-pop' })
    let resume: ((reschedule?: boolean | readonly string[]) => void) | undefined
    try {
      await waitForIndexQueue(root)
      const { useTabs, suspendFileSaves } = await import('./tabs')

      for (const tab of useTabs.getState().tabs) {
        if (tab.root !== root || tab.kind !== 'file' || tab.external || !tab.dirty) continue
        if (!(await useTabs.getState().save(tab.id))) return false
      }

      const live = useTabs.getState()
      const paths = [...new Set(
        live.tabs
          .filter((tab) => tab.root === root && tab.kind === 'file' && !tab.external && tab.rel)
          .map((tab) => tab.rel),
      )]
      if (paths.length) resume = await suspendFileSaves(root, paths)

      let succeeded = false
      let applied = false
      try {
      if (sha) await api.gitStashPop(root, sha)
      else await api.gitStashPop(root)
        applied = true; succeeded = true
        useUi.getState().toast(t('toast.gitStashPopped'), 'success')
      } catch (e) {
        // A conflict exits non-zero after partially writing conflict markers. Refresh regardless,
        // then surface git's own message; the stash entry is kept by git.
        applied = true
        reportGitError(e, root)
      }

      signatures.delete(root)
      await get().refresh(root, true)
      if (applied && paths.length) {
        await useTabs.getState().refreshFromDisk(root, { force: true, paths })
      }
      resume?.(false)
      resume = undefined
      return succeeded
    } catch (e) {
      reportGitError(e, root)
      return false
    } finally {
      resume?.()
      get().setBusy(null)
    }
  },

  applyPreviousStash: async (root) => {
    if (get().busy) return false
    try {
      const page = await api.gitStashList(root)
      const entry = page.entries[0]
      if (!entry) return false
      return await branchMutation(root, t('git.stash.apply'), () => api.gitStashAction(root, entry.sha, 'apply'), true)
    } catch (error) {
      reportGitError(error, root)
      return false
    }
  },

  resetAll: async (root) => {
    if (get().busy || useUi.getState().confirmReq) return
    const ok = await useUi.getState().confirm({
      title: t('dialog.gitResetAll.title'),
      message: t('dialog.gitResetAll.message'),
      confirmText: t('dialog.gitResetAll.confirm'),
      danger: true,
      confirmOnEnter: false,
    })
    if (!ok) return

    set({ busy: 'reset-all' })
    let resume: ((reschedule?: boolean | readonly string[]) => void) | undefined
    try {
      await waitForIndexQueue(root)
      const { useTabs, suspendFileSaves } = await import('./tabs')
      const snapshot = get().statuses[root]
      // Staged added/copied/renamed destinations are deleted from the worktree by reset --hard;
      // close their tabs instead of trying to reload a path that no longer exists.
      const removed = new Set(
        (snapshot?.staged ?? [])
          .filter((file) => /^[ARC]/.test(file.status.trim()))
          .map((file) => file.path),
      )
      const live = useTabs.getState()
      const paths = [...new Set(
        live.tabs
          .filter((tab) => tab.root === root && tab.kind === 'file' && !tab.external && tab.rel)
          .map((tab) => tab.rel),
      )]
      if (paths.length) resume = await suspendFileSaves(root, paths)

      await api.gitResetAll(root)
      signatures.delete(root)
      await get().refresh(root, true)
      for (const rel of removed) useTabs.getState().onDeleted(root, rel)
      const reload = paths.filter((rel) => !removed.has(rel))
      if (reload.length) {
        await useTabs.getState().refreshFromDisk(root, { force: true, paths: reload })
      }
      resume?.(false)
      resume = undefined
      useUi.getState().toast(t('toast.gitResetAll'), 'success')
    } catch (e) {
      reportGitError(e, root)
    } finally {
      resume?.()
      get().setBusy(null)
    }
  },

  continueOperation: async (root, message) => {
    const reviewed = get().statuses[root]
    const ui = useUi.getState()
    if (get().busy || ui.confirmReq || !reviewed?.operation) return false
    set({ busy: 'continue' })
    try {
      await waitForIndexQueue(root)
      // Optimistic rows have no fingerprint until the queued index write finishes.
      const snapshot = reviewed.stagedFingerprint ? reviewed : await api.gitStatus(root)
      if (!snapshot.stagedFingerprint || snapshot.conflicts.length || snapshot.head !== reviewed.head ||
          snapshot.branch !== reviewed.branch || snapshot.operation?.kind !== reviewed.operation.kind ||
          snapshot.pendingMessage !== reviewed.pendingMessage) {
        ui.toast(t(snapshot.conflicts.length ? 'git.needResolve' : 'error.git.stagedChanged'), 'info')
        await get().refresh(root, true)
        return false
      }
      if (snapshot.stagedOutsideRoot) {
        if (useUi.getState().confirmReq) return false
        const confirmed = await ui.confirm({
          title: t('git.turn.confirm'),
          message: t('git.turn.outsideRoot', { count: snapshot.stagedOutsideRoot }),
          confirmText: t('git.menu.continue'),
          confirmOnEnter: false,
        })
        if (!confirmed) return false
      }
      if (!useWorkspace.getState().roots.some(item => item.id === root)) return false
      await api.gitContinue(root, message.trim() ? message : null, snapshot.stagedFingerprint, commitIdentity(root))
      signatures.delete(root)
      await get().refresh(root, true)
      return true
    } catch (e) {
      reportGitError(e, root)
      await get().refresh(root, true)
      return false
    } finally {
      get().setBusy(null)
    }
  },

  abortOperation: async (root) => {
    const ok = await useUi.getState().confirm({
      title: t('dialog.gitAbort.title'),
      message: t('dialog.gitAbort.message'),
      confirmText: t('dialog.gitAbort.confirm'),
      danger: true,
    })
    if (!ok) return false
    set({ busy: 'abort' })
    try {
      await waitForIndexQueue(root)
      await api.gitAbort(root)
      signatures.delete(root)
      await get().refresh(root, true)
      return true
    } catch (e) {
      reportGitError(e, root)
      return false
    } finally {
      get().setBusy(null)
    }
  },

  skipOperation: async (root) => {
    const ok = await useUi.getState().confirm({
      title: t('dialog.gitSkip.title'),
      message: t('dialog.gitSkip.message'),
      confirmText: t('dialog.gitSkip.confirm'),
      danger: true,
    })
    if (!ok) return false
    set({ busy: 'skip' })
    try {
      await waitForIndexQueue(root)
      await api.gitSkip(root)
      signatures.delete(root)
      await get().refresh(root, true)
      useUi.getState().toast(t('toast.gitSkipped'), 'success')
      return true
    } catch (e) {
      reportGitError(e, root)
      return false
    } finally {
      get().setBusy(null)
    }
  },

  resetConflict: async (root, rel) => {
    set({ busy: 'conflict-reset' })
    try {
      await waitForIndexQueue(root)
      await api.gitConflictReset(root, rel)
      signatures.delete(root)
      await get().refresh(root, true)
    } catch (e) {
      reportGitError(e, root)
    } finally {
      get().setBusy(null)
    }
  },

  pull: async (root) => {
    if (get().busy) return
    // Keep the editor available during network I/O, then guard only the worktree phase.
    let upToDateBranch = ''
    pullTickets.delete(root)
    set({ busy: 'pull' })
    try {
      await waitForIndexQueue(root)
      await api.gitFetch(root)
      signatures.delete(root)
      // Update ahead/behind first: a pull that is already up to date must not lock or dirty-check the worktree.
      // A new status object proves the read succeeded; a failed read must fall through to the normal pull error path.
      const previousStatus = get().statuses[root]
      await Promise.allSettled([
        get().loadBranches(root, true),
        get().refresh(root, true),
      ])
      const status = get().statuses[root]
      if (status !== previousStatus && status && !status.error && status.behind === 0) {
        get().dismissPullSummary(root)
        const branch = get().branches[root]?.branches.find(item =>
          item.current && item.kind === 'local' && item.name === status.branch)
        if (branch?.upstream) {
          upToDateBranch = branch.name
          useUi.getState().toast(t('git.pullSummary.current'), 'success')
        } else if (branch) useUi.getState().toast(t('error.git.noUpstream'), 'info')
        return
      }
    } catch (error) { reportGitError(error, root); return }
    finally {
      get().setBusy(null)
      if (upToDateBranch) {
        dispatchGitActionOperation({
          id: crypto.randomUUID(),
          root,
          condition: 'PULL',
          branches: [upToDateBranch],
        })
      }
    }
    await integratePull(root, () => api.gitPull(root, commitIdentity(root)))
  },

  push: async (root) => {
    if (get().busy) return
    const branch = get().statuses[root]?.branch ?? ''
    let completed = false
    set({ busy: 'push' })
    try {
      await waitForIndexQueue(root)
      const out = await api.gitPush(root)
      completed = true
      if (out.trim()) useUi.getState().toast(out, 'success')
      await get().refresh(root, true)
    } catch (e) {
      reportGitError(e, root)
    } finally {
      get().setBusy(null)
      if (completed && branch) {
        dispatchGitActionOperation({
          id: crypto.randomUUID(),
          root,
          condition: 'PUSH',
          branches: [branch],
        })
      }
    }
  },

  fetch: async (root, quiet = false) => {
    if (get().busy) return
    const branch = get().statuses[root]?.branch ?? ''
    let completed = false
    set({ busy: 'fetch' })
    try {
      await waitForIndexQueue(root)
      // Sync remote branches only, no push and no worktree merge
      await api.gitFetch(root)
      completed = true
      signatures.delete(root)
      await get().loadBranches(root, true)
      await get().refresh(root, true)
    } catch (e) {
      if (!quiet) reportGitError(e, root)
    } finally {
      get().setBusy(null)
      if (completed && !quiet && branch) {
        dispatchGitActionOperation({
          id: crypto.randomUUID(),
          root,
          condition: 'FETCH',
          branches: [branch],
        })
      }
    }
  },

  sync: async (root) => {
    if (get().busy) return
    const before = get().statuses[root]
    if (!before?.isRepo || before.operation) return
    if (before.behind > 0) await get().pull(root)
    // A conflicted pull leaves an in-progress operation behind: pushing on top would only fail again
    const after = get().statuses[root]
    if (!after || after.error || after.operation) return
    if ((after.ahead ?? 0) > 0) await get().push(root)
    else if (before.behind === 0 && (before.ahead ?? 0) === 0) await get().fetch(root, true)
  },

  reset: () => {
    identityReads.pending.clear()
    preferenceReads.pending.clear()
    for (const timer of timers.values()) clearTimeout(timer)
    timers.clear()
    for (const timer of retryTimers.values()) clearTimeout(timer)
    retryTimers.clear()
    retriedErrors.clear()
    signatures.clear()
    pendingStatusRefreshes.clear()
    pendingBusyRefreshes.clear()
    optimisticDiscards.clear()
    pendingForceBranches.clear()
    pullTickets.clear()
    useGitCommitDraft.setState({}, true)
    set({
      pullSummaries: {},
      turnFilter: null,
      commitSuggestions: {},
      statuses: {},
      loading: {},
      busy: null,
      gitActionRunning: false,
      indexPending: {},
      revisions: {},
      historyRevisions: {},
      branches: {},
      branchesLoading: {},
      branchesAt: {},
      temporaryIdentity: null,
      temporaryIdentityRoot: null,
      identities: {},
      projectPreferences: {},
    })
  },
}))

// A temporary identity is scoped to the active project in this window and expires on a project switch.
useWorkspace.subscribe((state, previous) => {
  if (state.activeRootId !== previous.activeRootId) {
    const git = useGit.getState()
    if (git.turnFilter) git.setTurnFilter(null)
    if (git.temporaryIdentity) git.setTemporaryIdentity(null, null)
  }
})
