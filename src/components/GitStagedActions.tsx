import { useEffect, useMemo, useRef, useState } from 'react'
import { useT } from '../i18n'
import { commitProposal } from '../lib/gitAssist'
import { api, errorText } from '../lib/ipc'
import { useAgent } from '../store/agent'
import { useGit, waitForIndexQueue } from '../store/git'
import { useUi } from '../store/ui'
import { Icon } from './Icon'

const textAction = 'flex min-w-0 cursor-pointer items-center gap-1 rounded-[4px] px-1.5 py-1 hover:bg-hover hover:text-fg disabled:cursor-not-allowed disabled:opacity-50'
const iconAction = 'flex h-6 w-6 shrink-0 cursor-pointer items-center justify-center rounded disabled:cursor-not-allowed disabled:opacity-40'
const groupIconAction = 'flex h-[18px] w-[18px] shrink-0 cursor-pointer items-center justify-center rounded-[4px] disabled:cursor-not-allowed disabled:opacity-40'

/** Staged text is read only on request and again before adoption. Never submit a commit here. */
export function useGitStagedActions({ root, message, onApply, enabled }: {
  root: string
  message: string
  onApply: (value: string) => void
  enabled: boolean
}) {
  const t = useT()
  const [pending, setPending] = useState<'commit' | 'review' | 'apply' | null>(null)
  const ticket = useRef<symbol | null>(null)
  const draft = useRef(message)
  const active = useRef(enabled)
  draft.current = message
  active.current = enabled
  useEffect(() => {
    ticket.current = null
    setPending(null)
  }, [root, enabled])
  const locked = useGit(s => Boolean(s.busy || s.indexPending[root]))
  const suggestion = useGit(s => s.commitSuggestions[root])
  const response = useAgent(s => {
    if (!suggestion) return
    const chat = s.chats[suggestion.chatId]
    if (chat?.root !== root) return
    const item = chat.messages.find(message => message.id === suggestion.messageId)
    return item?.completion ? item : undefined
  })
  const generating = useAgent(s => Boolean(suggestion && !response && s.chats[suggestion.chatId]?.status === 'running'))
  const proposal = useMemo(() => commitProposal(response), [response])
  const dismiss = () => useGit.getState().setCommitSuggestion(root, null)

  const run = async (kind: 'commit' | 'review' | 'apply') => {
    if (!active.current || locked || ticket.current || (kind === 'apply' && !proposal)) return
    const id = Symbol()
    ticket.current = id
    setPending(kind)
    const current = () => {
      const state = useGit.getState()
      const status = state.statuses[root]
      return active.current && ticket.current === id && !state.busy && !state.indexPending[root] &&
        status?.staged.length && !status.operation && !status.conflicts.length
    }
    try {
      if (kind === 'apply' && message.trim() && message !== proposal) {
        const ok = await useUi.getState().confirm({
          title: t('git.assist.replace'), message: t('git.assist.replaceHint'),
          confirmText: t('git.assist.apply'), confirmOnEnter: false,
        })
        if (!ok) return
      }
      await waitForIndexQueue(root)
      if (!current()) return
      const staged = await api.gitStagedContext(root, kind === 'commit')
      if (!current()) return
      if (kind === 'apply') {
        if (useGit.getState().commitSuggestions[root] !== suggestion) return
        if (staged.truncated || suggestion?.fingerprint !== staged.fingerprint) {
          dismiss()
          useUi.getState().toast(t('error.git.stagedChanged'), 'error')
          return
        }
        if (draft.current !== message) {
          useUi.getState().toast(t('git.assist.draftChanged'), 'info')
          return
        }
        onApply(proposal)
        dismiss()
        return
      }
      const chatId = await useAgent.getState().startGitTask(root, { kind, staged })
      if (kind === 'commit' && chatId) {
        const chat = useAgent.getState().chats[chatId]
        const reply = chat?.messages.find(item => item.role === 'assistant')
        if (reply && chat.root === root && current()) {
          useGit.getState().setCommitSuggestion(root, { chatId, messageId: reply.id, fingerprint: staged.fingerprint })
        }
      }
    } catch (error) {
      if (ticket.current === id) useUi.getState().toast(errorText(error), 'error')
    } finally {
      if (ticket.current === id) { ticket.current = null; setPending(null) }
    }
  }

  return { pending, generating, proposal, locked, run, dismiss }
}

export type GitStagedActionsController = ReturnType<typeof useGitStagedActions>

export function GitGenerateCommitAction({ controller }: { controller: GitStagedActionsController }) {
  const t = useT()
  const busy = controller.generating || controller.pending === 'commit'
  return (
    <button type="button" aria-label={t('git.assist.generate')} data-tip={t('git.assist.generateTip')}
      disabled={controller.locked || !!controller.pending || controller.generating}
      onClick={() => void controller.run('commit')}
      className={`${iconAction} text-accent hover:bg-accent/15`}>
      <Icon name={busy ? 'refresh' : 'agent'} size={13} className={busy ? 'animate-spin' : undefined} />
    </button>
  )
}

export function GitReviewStagedAction({ controller }: { controller: GitStagedActionsController }) {
  const t = useT()
  return (
    <button type="button" aria-label={t('git.assist.review')} data-tip={t('git.assist.reviewTip')}
      disabled={controller.locked || !!controller.pending}
      onClick={() => void controller.run('review')}
      className={`${groupIconAction} tide-review-staged text-success hover:bg-success/15`}>
      <Icon name={controller.pending === 'review' ? 'refresh' : 'eye'} size={12}
        className={controller.pending === 'review' ? 'animate-spin' : undefined} />
    </button>
  )
}

export function GitCommitProposal({ controller }: { controller: GitStagedActionsController }) {
  const t = useT()
  if (!controller.proposal) return null
  return (
    <div className="mb-1 text-2xs text-fg/80">
      <div className="mb-1 rounded-[4px] border border-line-soft bg-panel p-1.5">
        <pre className="max-h-28 overflow-auto whitespace-pre-wrap break-words font-mono text-xs text-fg">{controller.proposal}</pre>
        <div className="mt-1 flex justify-end gap-1">
          <button type="button" className={textAction} disabled={!!controller.pending} onClick={controller.dismiss}>{t('git.assist.dismiss')}</button>
          <button type="button" className={textAction + ' text-accent'} disabled={controller.locked || !!controller.pending} onClick={() => void controller.run('apply')}>
            {t('git.assist.apply')}
          </button>
        </div>
      </div>
    </div>
  )
}
