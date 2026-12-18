import { useEffect, useMemo, useRef, useState } from 'react'
import { useT } from '../i18n'
import { commitProposal } from '../lib/gitAssist'
import { api, errorText } from '../lib/ipc'
import { useAgent } from '../store/agent'
import { useGit, waitForIndexQueue } from '../store/git'
import { useUi } from '../store/ui'
import { Icon } from './Icon'

const action = 'flex min-w-0 cursor-pointer items-center gap-1 rounded-[4px] px-1.5 py-1 hover:bg-hover hover:text-fg disabled:cursor-not-allowed disabled:opacity-50'

/** Staged text is read only on request and again before adoption. Never submit a commit here. */
export function GitStagedActions({ root, message, onApply }: {
  root: string
  message: string
  onApply: (value: string) => void
}) {
  const t = useT()
  const [pending, setPending] = useState<'commit' | 'review' | 'apply' | null>(null)
  const ticket = useRef<symbol | null>(null)
  const draft = useRef(message)
  draft.current = message
  useEffect(() => () => { ticket.current = null }, [root])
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
    if (locked || ticket.current || (kind === 'apply' && !proposal)) return
    const id = Symbol()
    ticket.current = id
    setPending(kind)
    const current = () => {
      const state = useGit.getState()
      const status = state.statuses[root]
      return ticket.current === id && !state.busy && !state.indexPending[root] &&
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

  return (
    <div className="mb-1 text-2xs text-fg/80">
      <div className="flex flex-wrap items-center gap-x-1">
        <button type="button" className={action} disabled={locked || !!pending || generating}
          data-tip={t('git.assist.generateTip')} onClick={() => void run('commit')}>
          {generating || pending === 'commit' ? <Icon name="refresh" size={12} className="animate-spin" /> : <Icon name="agent" size={12} />}
          <span className="truncate">{t('git.assist.generate')}</span>
        </button>
        <button type="button" className={action} disabled={locked || !!pending}
          data-tip={t('git.assist.reviewTip')} onClick={() => void run('review')}>
          <Icon name={pending === 'review' ? 'refresh' : 'eye'} size={12} />
          <span className="truncate">{t('git.assist.review')}</span>
        </button>
      </div>
      {proposal && (
        <div className="mb-1 rounded-[4px] border border-line-soft bg-panel p-1.5">
          <pre className="max-h-28 overflow-auto whitespace-pre-wrap break-words font-mono text-xs text-fg">{proposal}</pre>
          <div className="mt-1 flex justify-end gap-1">
            <button type="button" className={action} disabled={!!pending} onClick={dismiss}>{t('git.assist.dismiss')}</button>
            <button type="button" className={action + ' text-accent'} disabled={locked || !!pending} onClick={() => void run('apply')}>
              {t('git.assist.apply')}
            </button>
          </div>
        </div>
      )}
    </div>
  )
}
