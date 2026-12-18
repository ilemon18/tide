import { useCallback, useEffect, useRef, useState } from 'react'
import limits from '../lib/gitActionLimits.json'
import {
  api,
  errorText,
  type GitActionRunResult,
} from '../lib/ipc'
import {
  gitActionOperationEvent,
  matchingGitActionBranches,
  type GitActionOperation,
  type GitActionTriggerPrompt,
} from '../lib/gitActionTriggers'
import { useT } from '../i18n'
import { runGitAction } from '../lib/gitActions'
import { reportGitError } from '../lib/gitErrors'
import { branchMutation, useGit } from '../store/git'
import { useUi } from '../store/ui'
import { useWorkspace } from '../store/workspace'
import { GitActionResultDialog, type GitActionExecution } from './GitActionResultDialog'
import { GitActionTriggerPopover } from './GitActionTriggerPopover'

function withPromptDeadline(prompt: GitActionTriggerPrompt): GitActionTriggerPrompt {
  return {
    ...prompt,
    deadline: Date.now() + (prompt.action.trigger?.promptTimeoutSeconds ?? 10) * 1000,
  }
}

function activateFirstPrompt(prompts: GitActionTriggerPrompt[]): GitActionTriggerPrompt[] {
  if (!prompts.length || prompts[0].deadline > 0) return prompts
  return [withPromptDeadline(prompts[0]), ...prompts.slice(1)]
}

function runResultStatus(result: GitActionRunResult): GitActionExecution['status'] {
  return result.timedOut
    ? 'timed-out'
    : result.stopped
      ? 'stopped'
      : result.success
        ? 'success'
        : 'failed'
}

function findGitActionAnchor(root: string): HTMLElement | null {
  if (typeof document === 'undefined') return null
  return [...document.querySelectorAll<HTMLElement>('[data-git-action-root]')].find(
    (element) => element.dataset.gitActionRoot === root && element.getClientRects().length > 0,
  ) ?? null
}

export function GitActionTriggerHost() {
  const t = useT()
  const alive = useRef(false)
  const seenOperations = useRef(new Set<string>())
  const automaticIds = useRef(new Set<string>())
  const automaticQueue = useRef(Promise.resolve())
  const idleWaiters = useRef(new Set<() => void>())
  const promptsRef = useRef<GitActionTriggerPrompt[]>([])
  const outputsRef = useRef<GitActionExecution[]>([])
  const outputOverflowWarned = useRef(false)
  const [prompts, setPrompts] = useState<GitActionTriggerPrompt[]>([])
  const [outputs, setOutputs] = useState<GitActionExecution[]>([])

  const enqueueOutput = useCallback((execution: GitActionExecution): boolean => {
    const current = outputsRef.current
    if (current.some((item) => item.id === execution.id)) return true
    if (current.length >= limits.limits.triggerQueue) {
      if (!outputOverflowWarned.current) {
        outputOverflowWarned.current = true
        useUi.getState().toast(t('git.actions.trigger.resultQueueFull'), 'warning')
      }
      return false
    }
    const next = [...current, execution]
    outputsRef.current = next
    setOutputs(next)
    return true
  }, [t])

  const updateOutput = useCallback(
    (id: string, patch: Partial<GitActionExecution>) => {
      const next = outputsRef.current.map((item) =>
        item.id === id ? { ...item, ...patch } : item,
      )
      outputsRef.current = next
      setOutputs(next)
    },
    [],
  )

  const removeOutput = useCallback((id: string) => {
    const next = outputsRef.current.filter((item) => item.id !== id)
    outputsRef.current = next
    if (next.length < limits.limits.triggerQueue) outputOverflowWarned.current = false
    setOutputs(next)
  }, [])

  const closeOutput = useCallback(() => {
    const current = outputsRef.current[0]
    if (!current || current.status === 'running') return
    removeOutput(current.id)
  }, [removeOutput])

  const waitForGitIdle = useCallback((root: string) => {
    const idle = () => {
      const git = useGit.getState()
      return !git.busy && !git.isIndexPending(root)
    }
    if (idle() || !alive.current) return Promise.resolve()
    return new Promise<void>((resolve) => {
      let done = false
      let unsubscribe = () => {}
      const finish = () => {
        if (done) return
        done = true
        unsubscribe()
        idleWaiters.current.delete(finish)
        resolve()
      }
      idleWaiters.current.add(finish)
      unsubscribe = useGit.subscribe(() => {
        if (idle() || !alive.current) finish()
      })
      if (idle() || !alive.current) finish()
    })
  }, [])

  const executeTriggeredAction = useCallback(
    async (prompt: GitActionTriggerPrompt) => {
      if (
        !useWorkspace
          .getState()
          .roots.some((root) => root.id === prompt.root && root.isGitRepo)
      )
        return

      const executionId = 'git-action-' + crypto.randomUUID()
      const execution: GitActionExecution = {
        id: executionId,
        name: prompt.action.name,
        status: 'running',
        output: '',
      }
      const outputVisible = prompt.showOutput && enqueueOutput(execution)
      let started = false
      let ownsRunningState = false
      try {
        const succeeded = await branchMutation(
          prompt.root,
          prompt.action.name,
          async () => {
            started = true
            ownsRunningState = true
            useGit.getState().setGitActionRunning(true)
            try {
              const result = await runGitAction(
                prompt.root,
                executionId,
                prompt.action.id,
                (data) => {
                  if (outputVisible)
                    updateOutput(executionId, {
                      output: (outputsRef.current.find((item) => item.id === executionId)?.output ?? '') + data,
                    })
                },
              )
              if (outputVisible)
                updateOutput(executionId, {
                  status: runResultStatus(result),
                  code: result.exitCode,
                })
              if (result.timedOut)
                useUi.getState().toast(
                  t('git.actions.resultTimedOut', { seconds: limits.limits.runTimeoutSeconds }),
                  'error',
                )
              else if (result.success) useUi.getState().toast(t('git.actions.resultSuccess'), 'success')
              else if (result.stopped)
                useUi.getState().toast(t('git.actions.resultStopped'), 'info')
              else useUi.getState().toast(t('git.actions.resultFailed'), 'error')
            } catch (error) {
              if (outputVisible)
                updateOutput(executionId, {
                  status: 'failed',
                  output: outputsRef.current.find((item) => item.id === executionId)?.output ||
                    errorText(error),
                })
              throw error
            }
          },
          true,
        )
        if (!started && outputVisible) removeOutput(executionId)
        if (!succeeded && !started && alive.current)
          useUi.getState().toast(t('git.actions.trigger.runSkipped'), 'warning')
      } finally {
        if (ownsRunningState) useGit.getState().setGitActionRunning(false)
      }
    },
    [enqueueOutput, removeOutput, t, updateOutput],
  )

  const queueTriggeredAction = useCallback(
    (prompt: GitActionTriggerPrompt) => {
      if (automaticIds.current.has(prompt.id)) return
      if (automaticIds.current.size >= limits.limits.triggerQueue) {
        useUi.getState().toast(t('git.actions.trigger.queueFull'), 'warning')
        return
      }
      automaticIds.current.add(prompt.id)
      automaticQueue.current = automaticQueue.current
        .catch(() => {})
        .then(async () => {
          await waitForGitIdle(prompt.root)
          if (!alive.current) return
          await executeTriggeredAction(prompt)
        })
        .catch((error) => reportGitError(error, prompt.root, prompt.action.name))
        .finally(() => automaticIds.current.delete(prompt.id))
    },
    [executeTriggeredAction, t, waitForGitIdle],
  )

  const enqueuePrompt = useCallback((prompt: GitActionTriggerPrompt) => {
    const now = Date.now()
    let current = promptsRef.current.filter((item) => item.deadline === 0 || item.deadline > now)
    while (current[0]?.deadline && current[0].deadline <= now) current = current.slice(1)
    current = activateFirstPrompt(current)
    if (current.some((item) => item.id === prompt.id)) {
      promptsRef.current = current
      setPrompts(current)
      return
    }
    if (current.length >= limits.limits.triggerQueue) {
      promptsRef.current = current
      setPrompts(current)
      useUi.getState().toast(t('git.actions.trigger.queueFull'), 'warning')
      return
    }
    const next = activateFirstPrompt([
      ...current,
      current.length ? { ...prompt, deadline: 0 } : withPromptDeadline(prompt),
    ])
    promptsRef.current = next
    setPrompts(next)
  }, [t])

  const removePrompt = useCallback((id: string) => {
    const now = Date.now()
    let next = promptsRef.current.filter(
      (prompt) => prompt.id !== id && (prompt.deadline === 0 || prompt.deadline > now),
    )
    while (next[0]?.deadline && next[0].deadline <= now) next = next.slice(1)
    next = activateFirstPrompt(next)
    promptsRef.current = next
    setPrompts(next)
  }, [])

  useEffect(() => {
    alive.current = true
    const handleOperation = (event: Event) => {
      const operation = (event as CustomEvent<GitActionOperation>).detail
      if (
        !operation ||
        !operation.id ||
        !operation.root ||
        !Array.isArray(operation.branches) ||
        !['PUSH', 'PULL', 'FETCH'].includes(operation.condition)
      )
        return
      if (seenOperations.current.has(operation.id)) return
      if (seenOperations.current.size >= 128) {
        const oldest = seenOperations.current.values().next().value
        if (oldest) seenOperations.current.delete(oldest)
      }
      seenOperations.current.add(operation.id)
      void (async () => {
        const projectKey = await api.gitActionProjectKey(operation.root)
        const config = await api.gitActions()
        if (!alive.current) return
        for (const action of config.actions) {
          const branches = matchingGitActionBranches(action, projectKey, operation)
          if (!branches.length || !action.trigger?.enabled) continue
          const prompt: GitActionTriggerPrompt = {
            id: operation.id + ':' + action.id,
            root: operation.root,
            action,
            condition: operation.condition,
            branches,
            showOutput: action.showOutput ?? config.showOutput,
            deadline: 0,
          }
          if (action.trigger.autoRun) queueTriggeredAction(prompt)
          else enqueuePrompt(prompt)
        }
      })().catch((error) =>
        reportGitError(error, operation.root, t('git.actions.title')),
      )
    }
    window.addEventListener(gitActionOperationEvent, handleOperation)
    return () => {
      alive.current = false
      window.removeEventListener(gitActionOperationEvent, handleOperation)
      for (const finish of [...idleWaiters.current]) finish()
    }
  }, [enqueuePrompt, queueTriggeredAction, t])

  const activePrompt = prompts[0]
  useEffect(() => {
    if (!activePrompt?.deadline) return
    let timeout: number
    const expire = () => {
      const current = promptsRef.current[0]
      if (current?.id !== activePrompt.id) return
      const remaining = current.deadline - Date.now()
      if (remaining > 0) {
        timeout = window.setTimeout(expire, remaining)
        return
      }
      removePrompt(activePrompt.id)
    }
    timeout = window.setTimeout(expire, Math.max(0, activePrompt.deadline - Date.now()))
    return () => window.clearTimeout(timeout)
  }, [activePrompt, removePrompt])

  return (
    <>
      {activePrompt ? (
        <GitActionTriggerPopover
          prompt={activePrompt}
          anchor={findGitActionAnchor(activePrompt.root)}
          onCancel={() => removePrompt(activePrompt.id)}
          onRun={() => {
            const prompt = promptsRef.current[0]
            if (!prompt) return
            removePrompt(prompt.id)
            if (Date.now() < prompt.deadline) queueTriggeredAction(prompt)
          }}
        />
      ) : null}
      {outputs[0] ? (
        <GitActionResultDialog execution={outputs[0]} onClose={closeOutput} />
      ) : null}
    </>
  )
}
