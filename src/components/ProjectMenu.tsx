import { emitTo } from '@tauri-apps/api/event'
import { getCurrentWindow } from '@tauri-apps/api/window'
import { useEffect, useState } from 'react'
import { useT } from '../i18n'
import { api, errorText } from '../lib/ipc'
import { openProjectDirectory, openProjectTerminal, newEntry, newWindow, openSettings } from '../lib/actions'
import { copyText } from '../lib/clipboard'
import { basename } from '../lib/paths'
import { useGit } from '../store/git'
import { useUi } from '../store/ui'
import { useWorkspace } from '../store/workspace'
import { ContextMenu, type MenuItem } from './ContextMenu'

export function ProjectMenu({
  root,
  x,
  y,
  onClose,
}: {
  root: string
  x: number
  y: number
  onClose: () => void
}) {
  const t = useT()
  const project = useWorkspace(state => state.roots.find(item => item.id === root))
  const status = useGit(state => state.statuses[root])
  const busy = useGit(state => Boolean(state.busy))
  const [fullscreen, setFullscreen] = useState(false)
  const [stashCount, setStashCount] = useState<number | null>(null)
  const repoRevision = useGit(state => state.revisions[root] ?? 0)

  useEffect(() => {
    if (!('__TAURI_INTERNALS__' in window)) return
    void getCurrentWindow().isFullscreen().then(setFullscreen).catch(() => {})
  }, [])

  useEffect(() => {
    let alive = true
    setStashCount(null)
    if (!project?.isGitRepo) return () => { alive = false }
    void api.gitStashCount(root).then(count => { if (alive) setStashCount(count) }).catch(() => { if (alive) setStashCount(null) })
    return () => { alive = false }
  }, [root, project?.isGitRepo, repoRevision])

  const toggleFullscreen = () => {
    try {
      const win = getCurrentWindow()
      const next = !fullscreen
      void win.setFullscreen(next).then(() => setFullscreen(next)).catch(() => {})
    } catch {
      /* Browser preview has no native window */
    }
  }

  const hideApp = () => {
    void api.hideApplication().catch(error => useUi.getState().toast(errorText(error), 'error'))
  }

  const runGitAction = (action: string) => {
    onClose()
    try {
      void emitTo(getCurrentWindow().label, 'git:menu', action).catch(() => {})
    } catch {
      /* Git menu actions are available only in the desktop app */
    }
  }

  const confirmQuit = async () => {
    const confirmed = await useUi.getState().confirm({
      title: t('projectMenu.quitTitle'),
      message: t('projectMenu.quitMessage'),
      confirmText: t('projectMenu.quitConfirm'),
      danger: true,
    })
    if (!confirmed) return
    try {
      await api.quitApp()
    } catch (error) {
      useUi.getState().toast(errorText(error), 'error')
    }
  }

  const gitReady = Boolean(project?.isGitRepo && status?.isRepo)
  const operation = Boolean(status?.operation)
  const conflicts = status?.conflicts.length ?? 0
  const gitItems: MenuItem[] = [
    { label: t('git.graph.title'), disabled: !gitReady, onClick: () => runGitAction('graph') },
    { type: 'separator' },
    { label: t('git.pull'), disabled: !gitReady || busy || operation, onClick: () => runGitAction('pull') },
    { label: t('git.push'), disabled: !gitReady || busy || operation, onClick: () => runGitAction('push') },
    { label: t('git.fetchAllTip'), disabled: !gitReady || busy || operation, onClick: () => runGitAction('fetch') },
    { type: 'separator' },
    { label: t('git.tags.sync'), disabled: !gitReady || busy || operation, onClick: () => runGitAction('sync-tags') },
    { label: t('git.stash.applyPrevious'), disabled: !gitReady || busy || operation || !stashCount, onClick: () => runGitAction('apply-previous-stash') },
    { label: t('git.undoLastCommit'), disabled: !gitReady || busy || operation || !status?.head, onClick: () => runGitAction('undo-last-commit') },
    { label: t('git.resetAll'), disabled: !gitReady || busy || operation || !status?.head, onClick: () => runGitAction('reset-all') },
    { type: 'separator' },
    { label: t('git.graph.stashLabel'), disabled: !gitReady || busy || operation, onClick: () => runGitAction('stash') },
    { type: 'separator' },
    { label: t('git.menu.continue'), disabled: !gitReady || !operation || busy || conflicts > 0, onClick: () => runGitAction('continue') },
    { label: t('git.menu.skip'), disabled: !gitReady || !status?.operation?.canSkip || busy, onClick: () => runGitAction('skip') },
    { label: t('git.menu.abort'), disabled: !gitReady || !operation || busy, onClick: () => runGitAction('abort') },
    { label: t('git.menu.conflicts'), disabled: !gitReady || conflicts === 0 || busy, onClick: () => runGitAction('conflicts') },
    { type: 'separator' },
    { label: t('git.settings.title'), disabled: !gitReady, onClick: () => runGitAction('settings') },
    { type: 'separator' },
    { label: t('settings.section.about.label'), disabled: !gitReady, onClick: () => runGitAction('about') },
  ]

  const items: MenuItem[] = [
    { label: t('titlebar.newWindowTip'), onClick: () => void newWindow() },
    { label: t(fullscreen ? 'projectMenu.exitFullscreen' : 'projectMenu.fullscreen'), onClick: toggleFullscreen },
    { label: t('projectMenu.hideApp'), onClick: hideApp },
    { type: 'separator' },
    ...(project?.isGitRepo ? [{ label: t('projectMenu.git'), disabled: !gitReady, submenu: gitItems }] : []),
    ...(project?.isGitRepo ? [{ type: 'separator' as const }] : []),
    { label: t('project.openDirectory'), onClick: () => void openProjectDirectory(root) },
    { label: t('project.openNativeTerminal'), onClick: () => void openProjectTerminal(root) },
    { type: 'separator' },
    { label: t('explorer.newFile'), onClick: () => void newEntry(root, '', 'file') },
    { label: t('explorer.newFolder'), onClick: () => void newEntry(root, '', 'dir') },
    { type: 'separator' },
    {
      label: t('explorer.copyRelativePath'),
      onClick: () => void copyText('.', t('explorer.copyRelativePath')),
    },
    {
      label: t('explorer.copyAbsolutePath'),
      onClick: () => void copyText(root, t('explorer.copyAbsolutePath')),
    },
    {
      label: t('explorer.copyName'),
      onClick: () => void copyText(basename(root), t('explorer.copyName')),
    },
    { type: 'separator' },
    { label: t('app.settings'), onClick: () => openSettings() },
    { type: 'separator' },
    { label: t('settings.section.about.label'), onClick: () => openSettings('about') },
    { type: 'separator' },
    { label: t('projectMenu.quitApp'), danger: true, onClick: () => void confirmQuit() },
  ]

  return <ContextMenu x={x} y={y} onClose={onClose} items={items} />
}
