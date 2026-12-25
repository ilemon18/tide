import { lazy, Suspense, useEffect, useState } from 'react'
import { listen } from '@tauri-apps/api/event'
import { api } from '../lib/ipc'
import { useT } from '../i18n'
import { useGit } from '../store/git'
import { useTabs } from '../store/tabs'
import { useWorkspace } from '../store/workspace'
import { useUi } from '../store/ui'
import { useSettings } from '../store/settings'
import type { TFunction } from '../i18n'
import type { GitDialog } from './GitDialogs'
import { openGitGT } from '../lib/gitgt'

const GitSettings = lazy(() => import('./GitSettings').then(({ GitSettings }) => ({ default: GitSettings })))
const GitDialogs = lazy(() => import('./GitDialogs').then(({ GitDialogs }) => ({ default: GitDialogs })))
const GitTagSyncDialog = lazy(() => import('./GitTagSyncDialog').then(({ GitTagSyncDialog }) => ({ default: GitTagSyncDialog })))

export function buildGitMenuLabels(t: TFunction) {
  return {
    graph: t('git.graph.title'),
    pull: t('git.pull'),
    push: t('git.push'),
    fetch: t('git.fetchAllTip'),
    'sync-tags': t('git.tags.sync'),
    'apply-previous-stash': t('git.stash.applyPrevious'),
    'undo-last-commit': t('git.undoLastCommit'),
    'reset-all': t('git.resetAll'),
    stash: t('git.graph.stashLabel'),
    about: t('git.settings.about'),
    continue: t('git.menu.continue'),
    skip: t('git.menu.skip'),
    abort: t('git.menu.abort'),
    conflicts: t('git.menu.conflicts'),
    settings: t('git.settings.title'),
  }
}

export function GitMenuController() {
  const t = useT(), roots = useWorkspace(s => s.roots), active = useWorkspace(s => s.activeRootId)
  const gitLocale = useSettings(s => s.gitLocale)
  const root = roots.find(root => root.id === active && root.isGitRepo)
  const status = useGit(s => root ? s.statuses[root.id] : undefined), busy = useGit(s => s.busy)
  const revision = useGit(s => root ? s.revisions[root.id] ?? 0 : 0)
  const [settings, setSettings] = useState<string | null | undefined>(), [dialog, setDialog] = useState<GitDialog | null>(null), [tagSyncRoot, setTagSyncRoot] = useState<string | null>(null), [stashRoot, setStashRoot] = useState<string | null>(null)
  const hasStash = Boolean(status?.isRepo && stashRoot === root?.id)
  useEffect(() => {
    let alive = true
    if (!root || !status?.isRepo) {
      setStashRoot(null)
      return
    }
    void api.gitStashCount(root.id).then(count => { if (alive) setStashRoot(count > 0 ? root.id : null) }).catch(() => { if (alive) setStashRoot(null) })
    return () => { alive = false }
  }, [root?.id, status?.isRepo, revision])
  useEffect(() => {
    const update = () => void api.gitMenuUpdate({ hasRoot: Boolean(root && status?.isRepo), busy: Boolean(busy), operation: Boolean(status?.operation), canSkip: status?.operation?.canSkip ?? false, conflicts: status?.conflicts.length ?? 0, hasHead: Boolean(status?.head), hasStash,
      labels: buildGitMenuLabels(t) }).catch(() => {})
    update(); window.addEventListener('focus', update); return () => window.removeEventListener('focus', update)
  }, [root?.id, status?.isRepo, status?.head, busy, hasStash, status?.operation?.kind, status?.operation?.canSkip, status?.conflicts.length, t, gitLocale])
  useEffect(() => {
    let disposed = false; let stop: (() => void) | undefined
    void listen<string>('git:menu', event => {
      const ui = useUi.getState(); if (ui.confirmReq || ui.promptReq || ui.gitFailure || document.querySelector('[data-shortcut-dialog]')) return
      const workspace = useWorkspace.getState(), git = useGit.getState()
      const root = workspace.roots.find(root => root.id === workspace.activeRootId && root.isGitRepo)
      if (!root || !git.statuses[root.id]?.isRepo) return
      if (event.payload === 'settings') { setSettings(root.id); return }
      if (event.payload === 'about') { void openGitGT(); return }
      const status = git.statuses[root.id]
      if (event.payload === 'graph') { useTabs.getState().openGitGraph(root.id); return }
      if (git.busy) return
      switch (event.payload) {
        case 'pull': void git.pull(root.id); break
        case 'push': void git.push(root.id); break
        case 'fetch': void git.fetch(root.id); break
        case 'stash': setDialog({ kind: 'popStash', root: root.id, current: status?.branch ?? '' }); break
        case 'sync-tags': setTagSyncRoot(root.id); break
        case 'apply-previous-stash': void git.applyPreviousStash(root.id); break
        case 'undo-last-commit': void git.undoLastCommit(root.id).then(message => {
          if (message !== null) window.dispatchEvent(new CustomEvent('git:restore-undone-commit', { detail: { root: root.id, message } }))
        }); break
        case 'reset-all': void git.resetAll(root.id); break
        case 'continue': void git.continueOperation(root.id, status?.pendingMessage ?? ''); break
        case 'skip': void git.skipOperation(root.id); break
        case 'abort': void git.abortOperation(root.id); break
        case 'conflicts': ui.setActivityView('git'); if (status?.conflicts[0]) void useTabs.getState().openFile(root.id, status.conflicts[0].path); break
      }
    }).then(unlisten => { if (disposed) unlisten(); else stop = unlisten }).catch(() => {})
    return () => { disposed = true; stop?.() }
  }, [t])
  return <Suspense fallback={null}>{settings !== undefined ? <GitSettings root={settings} onClose={() => setSettings(undefined)} /> : null}{dialog ? <GitDialogs dialog={dialog} onClose={() => setDialog(null)} /> : null}{tagSyncRoot ? <GitTagSyncDialog root={tagSyncRoot} onChanged={() => useGit.getState().touchRepo(tagSyncRoot, true)} onClose={() => setTagSyncRoot(null)} /> : null}</Suspense>
}
