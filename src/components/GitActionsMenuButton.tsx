import { useState, type MouseEvent } from 'react'
import { api, errorText, type GitAction, type GitActions } from '../lib/ipc'
import { useT } from '../i18n'
import { branchMutation, useGit } from '../store/git'
import { useUi } from '../store/ui'
import { runGitAction } from '../lib/gitActions'
import { reportGitError } from '../lib/gitErrors'
import limits from '../lib/gitActionLimits.json'
import { Icon } from './Icon'
import { ContextMenu, type MenuItem } from './ContextMenu'
import { GitActionsDialog } from './GitActionsDialog'
import { GitActionResultDialog, type GitActionExecution } from './GitActionResultDialog'

type MenuPosition = { x: number; y: number; anchor: HTMLElement }

export function GitActionsMenuButton({ root }: { root: string }) {
  const t = useT()
  const busy = useGit((state) => Boolean(state.busy))
  const actionRunning = useGit((state) => state.gitActionRunning)
  const [config, setConfig] = useState<GitActions | null>(null)
  const [menu, setMenu] = useState<MenuPosition | null>(null)
  const [loading, setLoading] = useState(false)
  const [running, setRunning] = useState(false)
  const [editorOpen, setEditorOpen] = useState(false)
  const [execution, setExecution] = useState<GitActionExecution | null>(null)
  const [resultOpen, setResultOpen] = useState(false)

  const openMenu = async (event: MouseEvent<HTMLButtonElement>) => {
    if (loading || running || actionRunning || busy) return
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

  const run = async (
    action: GitAction,
    sourceConfig: GitActions | null = config,
    saveChanges?: () => Promise<GitActions | null>,
  ) => {
    if (!sourceConfig || running || actionRunning || busy) return
    const confirmed = await useUi.getState().confirm({
      title: `${saveChanges ? t('common.save') + ' → ' : ''}${action.name}`,
      message: t('git.actions.runConfirm', { command: action.command }),
      danger: true,
    })
    if (!confirmed) return

    const git = useGit.getState()
    if (git.busy || git.gitActionRunning) return
    setRunning(true)
    git.setGitActionRunning(true)
    try {
      const current = saveChanges ? await saveChanges() : sourceConfig
      const currentAction = current?.actions.find((item) => item.id === action.id)
      if (!current || !currentAction) return
      const showOutput = currentAction.showOutput ?? current.showOutput
      const executionId = `git-action-${crypto.randomUUID()}`
      setExecution({ id: executionId, name: currentAction.name, status: 'running', output: '' })
      setResultOpen(showOutput)
      let started = false
      await branchMutation(root, action.name, async () => {
        started = true
        try {
          const result = await runGitAction(
            root,
            executionId,
            currentAction.id,
            (data) => {
              if (showOutput)
                setExecution((previous) => previous?.id === executionId
                  ? { ...previous, output: previous.output + data }
                  : previous)
            },
          )
          const next: Pick<GitActionExecution, 'status' | 'code'> = {
            status: result.timedOut
              ? 'timed-out'
              : result.stopped
                ? 'stopped'
                : result.success
                  ? 'success'
                  : 'failed',
            code: result.exitCode,
          }
          if (showOutput)
            setExecution((previous) => previous?.id === executionId ? { ...previous, ...next } : previous)
          if (result.timedOut)
            useUi.getState().toast(
              t('git.actions.resultTimedOut', { seconds: limits.limits.runTimeoutSeconds }),
              'error',
            )
          else if (result.success) useUi.getState().toast(t('git.actions.resultSuccess'), 'success')
          else if (result.stopped) useUi.getState().toast(t('git.actions.resultStopped'), 'info')
          else useUi.getState().toast(t('git.actions.resultFailed'), 'error')
        } catch (error) {
          if (showOutput)
            setExecution((previous) => previous?.id === executionId
              ? { ...previous, status: 'failed', output: previous.output || errorText(error) }
              : previous)
          throw error
        }
      }, true)
      if (!started) {
        setExecution(null)
        setResultOpen(false)
      } else if (!showOutput) {
        setExecution(null)
        setResultOpen(false)
      }
    } finally {
      useGit.getState().setGitActionRunning(false)
      setRunning(false)
    }
  }

  const items: MenuItem[] = config?.actions.length
    ? [
        ...config.actions.map((action): MenuItem => ({
          label: action.name,
          ...(action.titleColor === 'danger' ? { danger: true } : {}),
          ...(action.titleColor && action.titleColor !== 'default' && action.titleColor !== 'danger'
            ? { tone: action.titleColor }
            : {}),
          disabled: busy || running || actionRunning,
          onClick: () => void run(action),
        })),
        { type: 'separator' },
        { label: t('git.actions.edit'), icon: 'edit', tone: 'accent', onClick: () => setEditorOpen(true) },
      ]
    : [
        { label: t('git.actions.empty'), disabled: true },
        { type: 'separator' },
        { label: t('git.actions.edit'), icon: 'edit', tone: 'accent', onClick: () => setEditorOpen(true) },
      ]

  return (
    <>
      <button
        type="button"
        className="flex h-7 w-7 shrink-0 items-center justify-center rounded text-muted hover:bg-hover hover:text-fg disabled:cursor-not-allowed disabled:opacity-40"
        aria-label={t('git.actions.title')}
        aria-busy={loading || running || actionRunning}
        data-git-action-root={root}
        data-tip={t('git.actions.title')}
        title={t('git.actions.title')}
        disabled={busy || loading || running || actionRunning}
        onClick={(event) => void openMenu(event)}
      >
        <Icon
          name={loading || running || actionRunning ? 'spinner' : 'git-actions'}
          size={15}
          className={`${loading || running || actionRunning ? 'animate-spin ' : ''}text-accent`}
        />
      </button>
      {menu ? <ContextMenu {...menu} items={items} onClose={() => setMenu(null)} /> : null}
      {editorOpen ? (
        <GitActionsDialog
          root={root}
          onClose={() => setEditorOpen(false)}
          onSaved={setConfig}
          onRun={run}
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
