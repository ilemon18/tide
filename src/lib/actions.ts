import { open as openDialog } from '@tauri-apps/plugin-dialog'
import { api, errorText } from './ipc'
import { basename, dirname, humanSize } from './paths'
import { isImagePath } from './media'
import { resolveFileOpenDestination, routeDroppedPaths } from './fileOpen'
import { activeRoot, useWorkspace } from '../store/workspace'
import { fileTabId, useTabs, type TabGroupId } from '../store/tabs'
import { reportGitError } from './gitErrors'
import { useGit, waitForIndexQueue } from '../store/git'
import { useTerminal } from '../store/terminal'
import { useBlame } from '../store/blame'
import { useUi } from '../store/ui'
import { useSettings } from '../store/settings'
import { useAgent } from '../store/agent'
import { useFileIndex } from '../store/fileIndex'
import {
  beginBranchTransition,
  beginGitMetadataTransition,
  endBranchTransition,
  endGitMetadataTransition,
} from '../store/watcher'
import type { SettingsSectionId } from './settingsSections'
import { contextBytes } from './agentContext'
import { captureAgentClose } from './agentSessionClose'
import { agentBridge } from './agentBridge'
import { projectSession } from './editorSessionProject'
import { budget } from './memoryBudget'
import { t } from '../i18n'

/** Confirm both kinds of discard before tearing down any pane or stopping a chat. */
async function closeProjectTabs(copy: { title: string; message: string; confirmText: string }, rootId?: string) {
  // A recovery copy has no write target but still belongs to its original project.
  const targets = () => useTabs.getState().tabs.filter(tab =>
    rootId === undefined || tab.root === rootId || tab.recoveredFrom?.root === rootId)
  const tabs = targets()
  const roots = useWorkspace.getState().roots
  const root = roots.find(node => rootId === undefined || node.id === rootId)
  const dirty = new Set(tabs.filter(tab => tab.dirty))
  const work = captureAgentClose(tabs)
  const ui = useUi.getState()
  if (ui.confirmReq || ui.unsavedReq || ui.diskCompareId) return false
  const exit = root && projectSession.prepare
    ? await projectSession.prepare(root.id, [...dirty], !!work.message, rootId !== undefined)
    : undefined
  if (exit === null) return false
  const message = [dirty.size && !exit?.keepFiles ? copy.message : '', !exit?.keepChats && work.message].filter(Boolean).join('\n\n')
  const ready = useUi.getState()
  if (ready.confirmReq || ready.unsavedReq || ready.diskCompareId) return false
  if (message && !(await ready.confirm({ ...copy, message, danger: true }))) return false
  if (message || exit) {
    const current = targets()
    const latest = useWorkspace.getState().roots
    const changed = latest.length !== roots.length || roots.some((node, index) =>
      node.id !== latest[index].id || node.lifetime !== latest[index].lifetime)
    if (changed || !work.matches(current) || current.some(tab => tab.dirty && !dirty.has(tab)) || (exit && !exit.unchanged())) {
      ui.toast(t('agent.close.changed'), 'warning')
      return false
    }
  }
  exit?.detach()
  if (rootId === undefined) await useTabs.getState().closeEverything({ force: true })
  else await useTabs.getState().closeTabs(tabs.map(tab => tab.id), { force: true })
  return true
}

/**
 * Claim the project before opening: if another window has it, or is opening it, the backend
 * focuses that window and returns true. One project belongs to one window.
 *
 * The check and the claim must happen in one backend call — a frontend "check then open" has
 * several IPC hops in between, and two windows clicking the same project would both see it free
 * and each open a copy.
 */
async function claimProject(path: string): Promise<boolean> {
  try {
    if (!(await api.claimProject(path))) return false
  } catch {
    // A failed lookup is not fatal: open here as usual
    return false
  }
  useUi.getState().toast(t('toast.projectInOtherWindow'), 'info')
  return true
}

/**
 * Open a project. A window holds one project: opening a new directory closes the current one
 * (use "New window" for multiple), and a project already open elsewhere gets focused.
 */
export async function openWorkspace(path: string): Promise<string | null> {
  const workspace = useWorkspace.getState()
  if (workspace.roots.some((r) => r.id === path)) {
    workspace.setActiveRoot(path)
    return path
  }

  // Keep the grant of a running provider intact. The native window manager also handles
  // targets that are already open or were claimed concurrently by another window.
  if (workspace.roots.length && useTabs.getState().tabs.some(tab =>
    tab.kind === 'chat' && agentBridge.isChatRunning(tab.id.slice('chat:'.length)))) {
    try {
      const focused = await api.newWindow(path)
      useUi.getState().toast(t(focused ? 'toast.projectInOtherWindow' : 'editor.session.separateWindow'), 'info')
    } catch (error) {
      useUi.getState().toast(errorText(error), 'error')
    }
    return null
  }
  // Claim before touching the current project: on failure there is nothing to clean up here
  if (await claimProject(path)) return null

  let opened = false
  try {
    if (workspace.roots.length > 0) {
      const closed = await closeProjectTabs({
        title: t('dialog.switchProject.title'),
        message: t('dialog.switchProject.message'),
        confirmText: t('dialog.switchProject.confirm'),
      })
      if (!closed) return null
      useGit.getState().reset()
      useBlame.getState().clear()
      await workspace.closeWorkspace()
    }

    const node = await workspace.openFolder(path)
    if (!node) {
      if (!useWorkspace.getState().roots.length) await projectSession.reopen?.()
      return null
    }
    opened = true
    if (!useWorkspace.getState().roots.some(item => item.id === node.id && item.lifetime === node.lifetime)) return null
    if (workspace.roots.length === 0) useTerminal.getState().retarget(node.id)
    await projectSession.reopen?.()
    if (!useWorkspace.getState().roots.some(item => item.id === node.id && item.lifetime === node.lifetime)) return null
    if (useSettings.getState().gitEnabled !== false) void useGit.getState().refresh(node.id, true)
    return node.id
  } finally {
    // Not opened (cancel / failure / lost the race): hand the claim back
    if (!opened) void api.releaseProjectClaim(path).catch(() => {})
  }
}

/** Legacy call: opens only the first directory */
export async function openWorkspaces(paths: string[]): Promise<void> {
  if (paths.length === 0) return
  await openWorkspace(paths[0])
}

export async function openFolderDialog(): Promise<void> {
  try {
    const picked = await openDialog({
      directory: true,
      multiple: false,
      title: t('dialog.openFolder.title'),
    })
    if (typeof picked === 'string' && picked) {
      await openWorkspace(picked)
    }
  } catch (e) {
    useUi.getState().toast(errorText(e), 'error')
  }
}

/** Open one or more files. Files inside a project root open as normal project tabs; everything else
 * gets an exact single-file grant and stays editable as an external tab in the same window. */
export async function openFileDialog(options?: { groupId?: TabGroupId }): Promise<void> {
  try {
    const picked = await openDialog({
      directory: false,
      multiple: true,
      title: t('dialog.openFile.title'),
    })
    const paths = Array.isArray(picked) ? picked : picked ? [picked] : []
    const seen = new Set<string>()
    for (const path of paths) {
      if (!path || seen.has(path)) continue
      seen.add(path)
      const inside = resolveFileOpenDestination(path, useWorkspace.getState().roots)
      if (inside.kind === 'workspace') {
        await useTabs
          .getState()
          .openFile(inside.root, inside.rel, {
            groupId: options?.groupId,
            temporary: false,
          })
      } else {
        await useTabs.getState().openExternalFile(path, { groupId: options?.groupId })
      }
    }
  } catch (e) {
    useUi.getState().toast(errorText(e), 'error')
  }
}

/** Open one exact path without changing the active workspace. */
export async function openFilePath(
  path: string,
  options?: { groupId?: TabGroupId },
): Promise<void> {
  const [file, line, col] = path.split('\0')
  const destination = resolveFileOpenDestination(file, useWorkspace.getState().roots)
  if (destination.kind === 'workspace') {
    await useTabs.getState().openFile(destination.root, destination.rel, {
      groupId: options?.groupId,
      temporary: false,
    })
  } else {
    await useTabs.getState().openExternalFile(destination.path, { groupId: options?.groupId })
  }
  if (line && col) {
    const id = destination.kind === 'workspace'
      ? fileTabId(destination.root, destination.rel)
      : fileTabId(destination.path, '')
    const state = useTabs.getState()
    if (state.activeId === id) state.jumpToLine(Number(line), Number(col))
  }
}

/** Pick one or more files and add them to the global favorites list without opening them. */
export async function addFavoriteFilesDialog(): Promise<void> {
  try {
    const picked = await openDialog({
      directory: false,
      multiple: true,
      title: t('favorites.addFile'),
    })
    const paths = Array.isArray(picked) ? picked : picked ? [picked] : []
    if (paths.length > 0) await useWorkspace.getState().addFavoriteFiles(paths)
  } catch (e) {
    useUi.getState().toast(errorText(e), 'error')
  }
}

/**
 * Open a new window; with a path the new window opens that project. The backend checks first: if
 * the project is open or a blank window can be reused, it just focuses it (returns true).
 */
export async function newWindow(path?: string): Promise<void> {
  try {
    const focused = await api.newWindow(path ?? null)
    if (focused) {
      useUi
        .getState()
        .toast(
          path ? t('toast.projectInOtherWindow') : t('toast.blankWindowFocused'),
          'info',
        )
    }
  } catch (e) {
    useUi.getState().toast(errorText(e), 'error')
  }
}

/**
 * A successful checkout already switched the worktree. Kick off the expensive explorer / status / open-file
 * refresh in the background so the status bar leaves "Switching…" immediately; the watcher stays suppressed
 * until these explicit reads finish, otherwise the same branch change scans everything twice.
 */
async function refreshAfterBranchChange(root: string, onStatusRefreshed: () => void): Promise<void> {
  let released = false
  const release = () => { if (!released) { released = true; onStatusRefreshed() } }
  try {
    const git = useGit.getState()
    git.invalidateBranches(root)
    useFileIndex.getState().invalidate(root)
    const statusRefresh = git.refresh(root, true)
    const otherRefreshes = Promise.allSettled([
      git.loadBranches(root, true),
      useWorkspace.getState().refreshTree(root, { quiet: true }),
      useTabs.getState().refreshFromDisk(root),
    ])
    await statusRefresh
    release()
    await otherRefreshes
  } finally { release() }
}

/** Checkout a branch: block on unsaved files, then let the worktree refresh run in the background */
export async function checkoutBranch(
  root: string,
  branch: string,
  kind: 'local' | 'remote',
): Promise<void> {
  const dirty = useTabs.getState().tabs.some((t) => t.root === root && t.dirty)
  if (dirty) {
    useUi.getState().toast(t('toast.saveBeforeCheckout'), 'error')
    return
  }
  const git = useGit.getState()
  if (git.busy) return
  git.setBusy('checkout')
  beginBranchTransition(root)
  let refreshStarted = false
  try {
    await waitForIndexQueue(root)
    if (useTabs.getState().tabs.some(tab => tab.root === root && tab.dirty)) { useUi.getState().toast(t('toast.saveBeforeCheckout'), 'error'); return }
    await api.gitCheckout(root, branch, kind)
    useBlame.getState().clear()
    refreshStarted = true
    // Keep the status bar in its switching state until the new branch name is loaded.
    void refreshAfterBranchChange(root, () => git.setBusy(null))
      .catch(() => {})
      .finally(() => endBranchTransition(root))
  } catch (e) {
    reportGitError(e, root)
  } finally {
    if (!refreshStarted) { endBranchTransition(root); git.setBusy(null) }
  }
}

/** Create a branch and switch to it: same checks and background refresh. false keeps the dialog open so the name can be retried. */
export async function createBranch(root: string, name: string, checkout = true): Promise<boolean> {
  const dirty = checkout && useTabs.getState().tabs.some((t) => t.root === root && t.dirty)
  if (dirty) {
    useUi.getState().toast(t('toast.saveBeforeBranch'), 'error')
    return false
  }
  const git = useGit.getState()
  if (git.busy) return false
  git.setBusy('checkout')
  beginBranchTransition(root)
  let refreshStarted = false
  let busyResetInBackground = false
  try {
    await waitForIndexQueue(root)
    if (checkout && useTabs.getState().tabs.some(tab => tab.root === root && tab.dirty)) { useUi.getState().toast(t('toast.saveBeforeBranch'), 'error'); return false }
    await api.gitBranchCreate(root, name, checkout)
    if (checkout) useBlame.getState().clear()
    refreshStarted = true
    if (checkout) {
      busyResetInBackground = true
      void refreshAfterBranchChange(root, () => git.setBusy(null))
        .catch(() => {})
        .finally(() => endBranchTransition(root))
    } else {
      void Promise.all([git.refresh(root, true), git.loadBranches(root, true)])
        .catch(() => {})
        .finally(() => endBranchTransition(root))
    }
    return true
  } catch (e) {
    reportGitError(e, root)
    return false
  } finally {
    if (!refreshStarted) endBranchTransition(root)
    if (!busyResetInBackground) git.setBusy(null)
  }
}

/** Refresh remote-tracking branches without treating the fetch's .git writes as a worktree change. */
export async function fetchRemote(root: string): Promise<void> {
  beginGitMetadataTransition(root)
  try {
    await useGit.getState().fetch(root)
  } finally {
    endGitMetadataTransition(root)
  }
}

export async function closeWorkspaceDialog(): Promise<void> {
  const closed = await closeProjectTabs({
    title: t('dialog.closeProject.title'),
    message: t('dialog.closeProject.message'),
    confirmText: t('dialog.closeProject.confirm'),
  })
  if (!closed) return
  await useWorkspace.getState().closeWorkspace()
  useGit.getState().reset()
  await projectSession.reopen?.()
}

export async function removeRoot(rootId: string): Promise<void> {
  const closed = await closeProjectTabs({
    title: t('dialog.removeProject.title'),
    message: t('dialog.removeProject.message'),
    confirmText: t('dialog.removeProject.confirm'),
  }, rootId)
  if (!closed) return
  useTabs.getState().forgetNavigation(rootId)
  await useWorkspace.getState().removeRoot(rootId)
  if (useWorkspace.getState().roots.length === 0) await projectSession.reopen?.()
}

export async function newEntry(rootId: string | null, dir: string, kind: 'file' | 'dir'): Promise<void> {
  const root = rootId ?? activeRoot()?.id
  if (!root) {
    useUi.getState().toast(t('toast.openFolderFirst'), 'info')
    return
  }
  const name = await useUi.getState().askText({
    title: kind === 'file' ? t('dialog.newFile.title') : t('dialog.newFolder.title'),
    message: t('common.location', { path: dir || t('common.projectRoot') }),
    placeholder: kind === 'file' ? 'example.ts' : 'new-folder',
    confirmText: t('common.create'),
  })
  const trimmed = name?.trim()
  if (!trimmed) return
  const rel = await useWorkspace.getState().createEntry(root, dir, trimmed, kind)
  if (rel && kind === 'file') await useTabs.getState().openFile(root, rel)
}

export async function renameEntryFlow(root: string, rel: string): Promise<void> {
  const current = basename(rel)
  const next = await useUi.getState().askText({
    title: t('dialog.rename.title'),
    message: dirname(rel) || t('common.projectRoot'),
    value: current,
    confirmText: t('common.rename'),
  })
  const trimmed = next?.trim()
  if (!trimmed || trimmed === current) return
  const to = await useWorkspace.getState().renameEntry(root, rel, trimmed)
  if (to) {
    useTabs.getState().onRenamed(root, rel, to)
    useGit.getState().scheduleRefresh(root)
  }
}

export async function deleteEntryFlow(
  root: string,
  rel: string,
  options?: { permanent?: boolean },
): Promise<void> {
  const permanent = options?.permanent === true
  if (permanent) {
    const ok = await useUi.getState().confirm({
      title: t('dialog.delete.title'),
      message: t('dialog.delete.message', { name: basename(rel) }),
      confirmText: t('common.delete'),
      danger: true,
    })
    if (!ok) return
  }
  const deleted = await useWorkspace.getState().deleteEntry(
    root,
    rel,
    permanent ? 'permanent' : 'trash',
  )
  if (!deleted) return
  useTabs.getState().onDeleted(root, rel)
  useGit.getState().scheduleRefresh(root)
}

export async function revealEntry(root: string, rel: string): Promise<void> {
  try {
    await api.revealInFinder(root, rel)
  } catch (e) {
    useUi.getState().toast(errorText(e), 'error')
  }
}

/** Open a contained reply-path directory in the OS file manager; return 'file' for editor handling. */
export async function openAgentPath(root: string, rel: string) {
  try {
    return await api.openAgentPath(root, rel)
  } catch (e) {
    useUi.getState().toast(errorText(e), 'error')
    return null
  }
}

/** Reveal a globally favorited file without requiring its project to be the active workspace. */
export async function revealFavoriteFile(path: string): Promise<void> {
  try {
    await api.revealFavoriteFile(path)
  } catch (e) {
    useUi.getState().toast(errorText(e), 'error')
  }
}

/** Switch back to the explorer and reveal/select the target in the file tree */
export function revealInExplorer(
  root: string,
  rel: string,
  isDir: boolean,
  options?: { center?: boolean; upper?: boolean },
): void {
  useUi.getState().setActivityView('explorer')
  if (!useSettings.getState().sidebarVisible) useSettings.getState().patch({ sidebarVisible: true })
  useWorkspace.getState().setActiveRoot(root)
  useWorkspace.getState().requestTreeReveal({ root, rel, isDir, center: options?.center, upper: options?.upper })
}

/**
 * Drop files/folders into the window.
 *
 * With `chatId` the drop landed on that chat's composer, so its files attach to the draft (see
 * [`routeDroppedPaths`]) instead of opening as tabs; a folder there is refused rather than replacing
 * the workspace from a gesture that meant "attach".
 */
export async function openDroppedPaths(paths: string[], chatId?: string | null): Promise<void> {
  if (paths.length === 0) return

  const entries: Array<{ path: string; isDir: boolean }> = []

  for (const path of paths) {
    try {
      const info = await api.pathInfo(path)
      entries.push({ path, isDir: info.isDir })
    } catch (e) {
      useUi.getState().toast(errorText(e), 'error')
    }
  }

  const route = routeDroppedPaths(entries, chatId)
  if (route.attach.length > 0) {
    const attached = await attachDroppedPaths(chatId!, route.attach)
    // The files were aimed at a chat, so opening them as tabs would contradict the gesture — but
    // attaching nothing at all must not end in silence either. A failure that got as far as the
    // draft limit already reported itself; anything else needs to say the drop did not land.
    if (!attached && route.attach.length > 0) useUi.getState().toast(t('agent.context.dropFailed'), 'error')
  }
  // A folder dropped on a chat would replace the workspace, which is not what that gesture means
  if (route.refused.length > 0) useUi.getState().toast(t('agent.context.folderDropped'), 'info')
  // One project at a time: the first dropped directory wins
  if (route.workspace) {
    await openWorkspace(route.workspace)
    return
  }
  if (route.open) await openFilePath(route.open)
}

/** Open (or focus) the settings tab. Settings is a normal editor tab, no dialog; pass section to land on a pane. */
export function openSettings(section?: SettingsSectionId): void {
  if (section) useUi.getState().setSettingsSection(section)
  useTabs.getState().openSettings()
}

/** Route clicked web links according to the current agent browser preference. */
export async function openLinkInBrowser(url: string): Promise<void> {
  try {
    if (useSettings.getState().browserEnabled) await api.browserOpen(url)
    else await api.browserOpenExternal(url)
  } catch (error) {
    useUi.getState().toast(errorText(error), 'error')
  }
}

/**
 * Ask for a URL, then show it in the agent's browser window. The window keeps the user's own
 * login session; reading it back is a separate, explicit step (`readBrowserPage`).
 */
export async function openBrowserFlow(): Promise<void> {
  if (!useSettings.getState().browserEnabled) {
    openSettings('agent')
    return
  }
  const state = await api.browserState().catch(() => ({ open: false, url: '' }))
  const input = await useUi.getState().askText({
    title: t('browser.open.title'),
    message: t('browser.open.message'),
    value: state.url,
    placeholder: 'https://',
    confirmText: t('browser.open.confirm'),
  })
  const url = input?.trim()
  if (!url) return
  try {
    await api.browserOpen(url)
  } catch (error) {
    useUi.getState().toast(errorText(error), 'error')
  }
}

/**
 * `.tide/attachments` is gone: the file lives in Tide's cache, so only its name matters.
 *
 * The suffix is padded to exactly six characters because the Rust pruner identifies its own files
 * by this shape before deleting anything; a short random would make the name unrecognisable and the
 * file immortal.
 */
function attachmentName(name: string, type: string): string {
  const ext = /^image\/(\w+)$/.exec(type)?.[1] ?? (/\.(\w+)$/.exec(name)?.[1] ?? 'png')
  const stamp = Date.now().toString(36)
  const random = Math.random().toString(36).slice(2, 8).padEnd(6, '0')
  return `${stamp}-${random}.${ext.toLowerCase()}`
}

/**
 * Store a clipboard image under Tide's cache and attach its path to the draft. The model opens the
 * path with its own tools, so this works for both CLIs without a protocol change.
 */
export async function attachDroppedFile(chatId: string, root: string, file: File): Promise<boolean> {
  try {
    const limit = budget.agentImageBytes()
    if (file.size > limit) {
      useUi.getState().toast(t('error.fs.imageTooLarge', { size: humanSize(file.size), limit: humanSize(limit) }), 'error')
      return false
    }
    const draft = useAgent.getState().chatDrafts[chatId]
    if ((draft?.attachments?.length ?? 0) >= budget.agentAttachments()) {
      useUi.getState().toast(t('agent.context.limit'), 'error')
      return false
    }
    const name = attachmentName(file.name, file.type)
    const bytes = new Uint8Array(await file.arrayBuffer())
    const stored = await api.writeBinaryFile(root, name, bytes)
    return useAgent.getState().attachFile(chatId, stored.path, file.name || name)
  } catch (error) {
    useUi.getState().toast(errorText(error), 'error')
    return false
  }
}

/**
 * Attach files dragged from the OS.
 *
 * A dropped file usually sits outside the workspace (`~/Downloads`), and the agent CLIs run with the
 * workspace as their only writable root, so handing over just the path leaves the model unable to
 * read it. Text that fits the attachment budget therefore travels inline; images, binaries and files
 * past the per-attachment limit keep the path form, which the model can still open when it may.
 *
 * A drop can carry many paths, so it stops at the first rejection: `attachFile` already reports the
 * limit, and carrying on would repeat that toast once per remaining file.
 */
export async function attachDroppedPaths(chatId: string, paths: readonly string[]): Promise<boolean> {
  const agent = useAgent.getState()
  if (paths.length === 0) return false
  let attached = false
  for (const path of paths) {
    const file = await readDroppedFile(path)
    if (!agent.attachFile(chatId, file.path, file.label, file.text)) return attached
    attached = true
  }
  return attached
}

/**
 * Read a dropped file so its text can ride along in the prompt.
 *
 * `grantFile` is what authorizes the read: every path outside an open project needs an explicit
 * per-window grant first. A failure here is not fatal — the path form is still worth attaching.
 */
async function readDroppedFile(path: string): Promise<{ path: string; label: string; text: string }> {
  const label = basename(path) || path
  try {
    const grant = await api.grantFile(path)
    if (isImagePath(grant.path)) return { path: grant.path, label, text: '' }
    const payload = await api.readFile(grant.path, '')
    const text = payload.binary || !payload.content ? '' : payload.content
    return {
      path: grant.path,
      label,
      // Over the per-attachment limit the content would be rejected outright, so fall back to the
      // path instead of truncating: a partial file reads as the whole thing to the model.
      text: contextBytes(text) > budget.agentAttachmentBytes() ? '' : text,
    }
  } catch {
    return { path, label, text: '' }
  }
}
/**
 * Read the current page into `chatId`'s draft as a context attachment.
 *
 * A page snapshot has no caret position in the composer, so it stays a plain attachment rather than
 * an inline paste token: it belongs to the draft, not to a spot in the text.
 */
export async function attachBrowserPage(chatId: string): Promise<boolean> {
  try {
    const text = await api.browserRead()
    if (!useAgent.getState().attachContextText(chatId, text)) {
      useUi.getState().toast(t('agent.context.limit'), 'error')
      return false
    }
    return true
  } catch (error) {
    useUi.getState().toast(errorText(error), 'error')
    return false
  }
}

/** Open the appearance menu anchored to the window's bottom-right corner (command palette / shortcut) */
export function openAppearanceMenu(): void {
  const width = 188
  const margin = 8
  useUi.getState().openThemeMenu({
    left: Math.max(margin, window.innerWidth - width - margin),
    bottom: 40,
    maxHeight: Math.max(200, window.innerHeight - 60),
  })
}

export function toggleTerminal(): void {
  useTerminal.getState().toggle()
}

export function openTerminalTab(): void {
  useTerminal.getState().open()
}

/** Open a terminal in the current context directory: prefer the active file's directory */
export function openTerminalHere(): void {
  const activeId = useTabs.getState().activeId
  const tab = useTabs.getState().tabs.find((t) => t.id === activeId)
  const rootId = tab?.root ?? activeRoot()?.id ?? null
  const rel = tab ? dirname(tab.rel) : ''
  useTerminal.getState().open(rootId, rel)
}

export async function openProjectDirectory(root: string): Promise<void> {
  try { await api.projectOpenDirectory(root) } catch (error) { useUi.getState().toast(errorText(error), 'error') }
}
export async function openProjectTerminal(root: string): Promise<void> {
  try { await api.projectOpenTerminal(root) } catch (error) { useUi.getState().toast(errorText(error), 'error') }
}
export async function openRemoteRepository(root: string): Promise<void> {
  try { await api.gitOpenRemote(root) } catch (error) { reportGitError(error, root) }
}
