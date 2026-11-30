import { lazy, Suspense, useEffect, useState } from 'react'
import { listen } from '@tauri-apps/api/event'
import { api } from '../lib/ipc'
import { useT } from '../i18n'
import { useGit, branchMutation } from '../store/git'
import { useTabs } from '../store/tabs'
import { useWorkspace } from '../store/workspace'
import { useUi } from '../store/ui'
import type { GitDialog } from './GitDialogs'

const GitSettings = lazy(() => import('./GitSettings').then(({ GitSettings }) => ({ default: GitSettings })))
const GitDialogs = lazy(() => import('./GitDialogs').then(({ GitDialogs }) => ({ default: GitDialogs })))
const GitRepairDialog = lazy(() => import('./GitRepairDialog').then(({ GitRepairDialog }) => ({ default: GitRepairDialog })))

export function GitMenuController() {
  const t = useT(), roots = useWorkspace(s => s.roots), active = useWorkspace(s => s.activeRootId)
  const root = roots.find(root => root.id === active && root.isGitRepo)
  const status = useGit(s => root ? s.statuses[root.id] : undefined), busy = useGit(s => s.busy)
  const [settings, setSettings] = useState<string | null | undefined>(), [repair, setRepair] = useState<string | null>(null), [dialog, setDialog] = useState<GitDialog | null>(null)
  useEffect(() => {
    const update = () => void api.gitMenuUpdate({ hasRoot: Boolean(root && status?.isRepo), busy: Boolean(busy), operation: Boolean(status?.operation), canSkip: status?.operation?.canSkip ?? false, conflicts: status?.conflicts.length ?? 0,
      labels: { graph: t('git.graph.title'), pull: t('git.pull'), push: t('git.push'), fetch: t('git.fetchAllTip'), stash: t('git.stashChanges'), pop: t('git.popStash'),
        continue: t('git.menu.continue'), skip: t('git.menu.skip'), abort: t('git.menu.abort'), conflicts: t('git.menu.conflicts'), repair: t('git.repair.title'), recover: t('git.rebase.recover'), settings: t('git.settings.title') } }).catch(() => {})
    update(); window.addEventListener('focus', update); return () => window.removeEventListener('focus', update)
  }, [root?.id, status?.isRepo, busy, status?.operation?.kind, status?.operation?.canSkip, status?.conflicts.length, t])
  useEffect(() => {
    let disposed = false; let stop: (() => void) | undefined
    void listen<string>('git:menu', event => {
      const ui = useUi.getState(); if (ui.confirmReq || ui.promptReq || ui.gitFailure || document.querySelector('[data-shortcut-dialog]')) return
      const workspace = useWorkspace.getState(), git = useGit.getState()
      const root = workspace.roots.find(root => root.id === workspace.activeRootId && root.isGitRepo)
      if (!root || !git.statuses[root.id]?.isRepo) return
      if (event.payload === 'settings') { setSettings(root.id); return }
      const status = git.statuses[root.id]
      if (event.payload === 'graph') { useTabs.getState().openGitGraph(root.id); return }
      if (git.busy) return
      switch (event.payload) {
        case 'pull': void git.pull(root.id); break
        case 'push': void git.push(root.id); break
        case 'fetch': void git.fetch(root.id); break
        case 'stash': setDialog({ kind: 'stash', root: root.id, current: status?.branch ?? '' }); break
        case 'pop': setDialog({ kind: 'popStash', root: root.id, current: status?.branch ?? '' }); break
        case 'continue': void git.continueOperation(root.id, status?.pendingMessage ?? ''); break
        case 'skip': void git.skipOperation(root.id); break
        case 'abort': void git.abortOperation(root.id); break
        case 'repair': setRepair(root.id); break
        case 'conflicts': ui.setActivityView('git'); if (status?.conflicts[0]) void useTabs.getState().openFile(root.id, status.conflicts[0].path); break
        case 'recover': if (status?.head) void ui.confirm({ title: t('git.rebase.recover'), message: t('git.rebase.warning'), danger: true }).then(ok => {
          if (ok) void branchMutation(root.id, 'recover', () => api.gitHistoryAction(root.id, { action: 'recover', sha: status.head!, expectedHead: status.head! }), true)
        }); break
      }
    }).then(unlisten => { if (disposed) unlisten(); else stop = unlisten }).catch(() => {})
    return () => { disposed = true; stop?.() }
  }, [t])
  return <Suspense fallback={null}>{settings !== undefined ? <GitSettings root={settings} onClose={() => setSettings(undefined)} /> : null}{repair ? <GitRepairDialog root={repair} onClose={() => setRepair(null)} /> : null}{dialog ? <GitDialogs dialog={dialog} onClose={() => setDialog(null)} /> : null}</Suspense>
}
