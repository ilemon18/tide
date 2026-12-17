import { useState, type MouseEvent } from 'react'
import { api, errorText, type GitAction, type GitActions } from '../lib/ipc'
import { useT } from '../i18n'
import { branchMutation, useGit } from '../store/git'
import { useUi } from '../store/ui'
import { runGitAction } from '../lib/gitActions'
import { reportGitError } from '../lib/gitErrors'
import { Icon } from './Icon'
import { ContextMenu, type MenuItem } from './ContextMenu'
import { GitActionsDialog } from './GitActionsDialog'
import { GitActionResultDialog, type GitActionExecution } from './GitActionResultDialog'

type MenuPosition = { x: number; y: number; anchor: HTMLElement }

export function GitActionsMenuButton({ root }: { root: string }) {
  const t = useT()
  const busy = useGit((state) => Boolean(state.busy))
  const [config, setConfig] = useState<GitActions | null>(null)
  const [menu, setMenu] = useState<MenuPosition | null>(null)
  const [loading, setLoading] = useState(false)
  const [running, setRunning] = useState(false)
  const [editorOpen, setEditorOpen] = useState(false)
  const [execution, setExecution] = useState<GitActionExecution | null>(null)
  const [resultOpen, setResultOpen] = useState(false)

  const openMenu = async (event: MouseEvent<HTMLButtonElement>) => {
    if (loading || running || busy) return
    const anchor = event.currentTarget
    const rect = anchor.getBoundingClientRect()
    setLoading(true)
    try {
      const loaded = await api.gitActions()
      setConfig(loaded)
      setMenu({ x: rect.left, y: rect.bottom + 4, anchor })
    } catch (error) {
      reportGitError(error, root, t('git.actions.title'))
    } finally {
      setLoading(false)
    }
  }

  const run = async (action: GitAction) => {
    const current = config
    if (!current || running || busy) return
    const confirmed = await useUi.getState().confirm({
      title: action.name,
      message: t('git.actions.runConfirm', { command: action.command }),
      danger: true,
    })
    if (!confirmed) return

    const executionId = `git-action-${crypto.randomUUID()}`
    setExecution({ id: executionId, name: action.name, status: 'running', output: '' })
    setResultOpen(true)
    setRunning(true)
    let started = false
    try {
      await branchMutation(root, action.name, async () => {
        started = true
        try {
          const result = await runGitAction(root, executionId, action.id, (data) => {
            setExecution((previous) => previous?.id === executionId
              ? { ...previous, output: previous.output + data }
              : previous)
          })
          const next: Pick<GitActionExecution, 'status' | 'code'> = {
            status: result.stopped ? 'stopped' : result.success ? 'success' : 'failed',
            code: result.exitCode,
          }
          setExecution((previous) => previous?.id === executionId ? { ...previous, ...next } : previous)
          if (result.success) useUi.getState().toast(t('git.actions.resultSuccess'), 'success')
          else if (result.stopped) useUi.getState().toast(t('git.actions.resultStopped'), 'info')
          else useUi.getState().toast(t('git.actions.resultFailed'), 'error')
        } catch (error) {
          setExecution((previous) => previous?.id === executionId
            ? { ...previous, status: 'failed', output: previous.output || errorText(error) }
            : previous)
          throw error
        }
      }, true)
    } finally {
      if (!started) {
        setExecution(null)
        setResultOpen(false)
      } else if (!current.showOutput) {
        setResultOpen(false)
      }
      setRunning(false)
    }
  }

  const items: MenuItem[] = config?.actions.length
    ? [
        ...config.actions.map((action): MenuItem => ({
          label: action.name,
          ...(action.titleColor === 'danger' ? { danger: true } : {}),
          ...(action.titleColor === 'success' || action.titleColor === 'warning'
            ? { tone: action.titleColor }
            : {}),
          disabled: busy || running,
          onClick: () => void run(action),
        })),
        { type: 'separator' },
        { label: t('git.actions.edit'), icon: 'edit', onClick: () => setEditorOpen(true) },
      ]
    : [
        { label: t('git.actions.empty'), disabled: true },
        { type: 'separator' },
        { label: t('git.actions.edit'), icon: 'edit', onClick: () => setEditorOpen(true) },
      ]

  return (
    <>
      <button
        type="button"
        className="flex h-7 w-7 shrink-0 items-center justify-center rounded text-muted hover:bg-hover hover:text-fg disabled:cursor-not-allowed disabled:opacity-40"
        aria-label={t('git.actions.title')}
        aria-busy={loading || running}
        data-tip={t('git.actions.title')}
        title={t('git.actions.title')}
        disabled={busy || loading || running}
        onClick={(event) => void openMenu(event)}
      >
        <Icon name={loading || running ? 'spinner' : 'git-actions'} size={15} className={loading || running ? 'animate-spin' : ''} />
      </button>
      {menu ? <ContextMenu {...menu} items={items} onClose={() => setMenu(null)} /> : null}
      {editorOpen ? (
        <GitActionsDialog
          root={root}
          onClose={() => setEditorOpen(false)}
          onSaved={setConfig}
        />
      ) : null}
      {resultOpen && execution ? (
        <GitActionResultDialog
          execution={execution}
          onClose={() => { if (execution.status !== 'running') setResultOpen(false) }}
        />
      ) : null}
    </>
  )
}
