import { useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { useT } from '../i18n'
import { api, errorText, type GitPullSummary } from '../lib/ipc'
import { jumpToGitCommit } from '../lib/gitGraphState'
import { needsAttention } from '../lib/gitAssist'
import { useAgent } from '../store/agent'
import { useGit } from '../store/git'
import { useTabs } from '../store/tabs'
import { useUi } from '../store/ui'
import { dialogHeader, dialogIconButton, dialogSurface, dialogTitle, dialogSecondaryButton } from './DialogControls'
import { GitPatchPreview } from './GitPatchPreview'
import { Icon } from './Icon'

type Props = { root: string; summary: GitPullSummary; agentEnabled: boolean }

export default function PullSummary({ root, summary, agentEnabled }: Props) {
  const t = useT()
  const [open, setOpen] = useState(false)
  const counts = t('git.pullSummary.counts', {
    branch: summary.range.branch, commits: summary.commitCount, files: summary.fileCount,
  })
  return (
    <div className="mx-2 mb-1 flex items-center gap-1 rounded-[4px] bg-hover px-1.5 text-2xs">
      <button type="button" className="flex min-w-0 flex-1 cursor-pointer items-center gap-1.5 py-1.5 text-left hover:text-accent"
        aria-haspopup="dialog" data-tip={t('git.pullSummary.title')} onClick={() => setOpen(true)}>
        <Icon name="arrow-down" size={12} className="shrink-0 text-success" />
        <span className="truncate">{counts}</span>
        <Icon name="chevron-right" size={12} className="ml-auto shrink-0" />
      </button>
      <button type="button" aria-label={t('common.close')} className="cursor-pointer rounded p-1 text-muted hover:bg-hover-strong"
        onClick={() => useGit.getState().dismissPullSummary(root)}><Icon name="close" size={11} /></button>
      {open && <PullDetails root={root} summary={summary} agentEnabled={agentEnabled}
        counts={counts} onClose={() => setOpen(false)} />}
    </div>
  )
}

function PullDetails({ root, summary, counts, agentEnabled, onClose }: Props & { counts: string; onClose: () => void }) {
  const t = useT()
  const dialog = useRef<HTMLDialogElement>(null)
  const { range, commits, files, fileCount, commitCount } = summary
  const [selected, setSelected] = useState(files[0] ?? '')
  const [result, setResult] = useState<{ path: string; patch?: string; info?: string }>()
  useEffect(() => {
    const node = dialog.current!
    node.showModal()
    return () => node.close()
  }, [])
  useEffect(() => {
    if (!selected) return
    let active = true
    void api.gitPullPatch(root, range, selected).then(diff => {
      if (active) setResult({ path: selected, patch: diff.patch,
        info: diff.truncated ? t('agent.changes.tooLarge') : diff.binary ? t('diff.binary') : undefined })
    }).catch(error => { if (active) setResult({ path: selected, info: errorText(error) }) })
    return () => { active = false }
  }, [selected, root, range, t])
  const current = result?.path === selected ? result : undefined
  const openCommit = (sha: string) => {
    onClose()
    jumpToGitCommit(root, sha)
    useTabs.getState().openGitGraph(root)
  }
  const summarize = async () => {
    // Let the new chat or a provider setup notice take focus outside the modal.
    onClose()
    try {
      await useAgent.getState().startGitTask(root, { kind: 'pull', summary })
    } catch (error) {
      useUi.getState().toast(errorText(error), 'error')
    }
  }
  const fileButton = (path: string) => {
    const flag = needsAttention(path)
    return (
      <button type="button" key={path} aria-pressed={selected === path} onClick={() => setSelected(path)}
        className="flex w-full cursor-pointer items-center gap-1.5 rounded px-2 py-1 text-left hover:bg-hover aria-pressed:bg-row-selected"
        title={path}>
        {flag && <span className="shrink-0 text-warning" aria-label={t('git.pullSummary.attention')}
          data-tip={t('git.pullSummary.attention')}><Icon name="warning" size={12} /></span>}
        <span className="truncate font-mono">{path}</span>
      </button>
    )
  }
  return createPortal(
    <dialog ref={dialog} data-shortcut-dialog aria-label={t('git.pullSummary.title')}
      onCancel={event => { event.preventDefault(); onClose() }} onKeyDown={event => event.stopPropagation()}
      className={dialogSurface + ' m-auto h-[76vh] w-[min(1080px,94vw)] flex-col p-0 text-fg open:flex backdrop:bg-black/35'}>
      <div className={dialogHeader}>
        <span className={dialogTitle}>{t('git.pullSummary.title')}</span>
        {agentEnabled && <button type="button" className={dialogSecondaryButton}
          data-tip={t('git.assist.summarizeTip')} onClick={() => void summarize()}>
          <Icon name="agent" size={14} />{t('git.assist.summarize')}
        </button>}
        <button type="button" className={dialogIconButton} aria-label={t('common.close')} onClick={onClose}>
          <Icon name="close" size={15} />
        </button>
      </div>
      <div className="flex flex-wrap items-center gap-2 border-b border-line-soft px-4 py-2 text-xs">
        <span className="min-w-0 truncate">{counts}</span>
        <code className="ml-auto text-muted">{range.before.slice(0, 8)} → {range.after.slice(0, 8)}</code>
      </div>
      <div className="flex min-h-0 flex-1 text-xs">
        <div className="w-[35%] min-w-0 overflow-auto border-r border-line-soft p-2">
          <h3 className="px-2 py-1 font-semibold text-muted">{t('git.pullSummary.commits')}</h3>
          {commits.map(commit => (
            <button type="button" key={commit.sha} onClick={() => openCommit(commit.sha)} title={commit.subject}
              className="flex w-full cursor-pointer items-start gap-2 rounded px-2 py-1 text-left hover:bg-hover">
              <code className="text-accent">{commit.sha.slice(0, 7)}</code>
              <span className="line-clamp-2 break-words">{commit.subject}</span>
            </button>
          ))}
          {commitCount > commits.length && <button type="button" className="cursor-pointer px-2 py-1 text-accent hover:underline"
            onClick={() => openCommit(range.upstream)}>{t('git.pullSummary.graph')}</button>}
          <h3 className="mt-3 px-2 py-1 font-semibold text-muted">{t('git.pullSummary.files')}</h3>
          {fileCount > files.length && <p className="px-2 py-1 text-muted">{t('git.pullSummary.partial', { shown: files.length, total: fileCount })}</p>}
          {files.filter(needsAttention).map(fileButton)}
          {files.filter(path => !needsAttention(path)).map(fileButton)}
        </div>
        <div className="flex min-h-0 min-w-0 flex-1 flex-col">
          {selected && <div className="truncate border-b border-line-soft px-3 py-2 font-mono" title={selected}>{selected}</div>}
          {!selected || !current || current.info
            ? <div role="status" className="break-words p-4 text-muted">
                {!selected ? t('git.pullSummary.noFiles') : current?.info || t('diff.loading')}
              </div>
            : current.patch && /^@@ /m.test(current.patch)
              ? <GitPatchPreview key={selected} patch={current.patch} />
              : <pre className="overflow-auto p-3">{current.patch}</pre>}
        </div>
      </div>
    </dialog>,
    document.body,
  )
}
