import { useEffect, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { useT } from '../i18n'
import { api, errorText } from '../lib/ipc'
import { budget } from '../lib/memoryBudget'
import { readBookmarks, shortcutChars, toggleBookmark, validCommand } from '../lib/projectShortcuts'
import { projectScripts, sourceLocations, type TerminalExcerpt } from '../lib/terminalTools'
import { useAgent } from '../store/agent'
import { useTabs } from '../store/tabs'
import { useTerminal } from '../store/terminal'
import { useUi } from '../store/ui'
import { useWorkspace } from '../store/workspace'
import { dialogFooter, dialogHeader, dialogIconButton, dialogPrimaryButton, dialogSecondaryButton,
  dialogSurface, dialogTitle } from './DialogControls'
import { Icon } from './Icon'

export type Tool = { kind: 'commands' } | { kind: 'output'; snapshot: TerminalExcerpt }
type Props = {
  root: string
  startup: string
  command?: string
  tool: Tool
  agentEnabled: boolean
  close: () => void
}

const row = 'flex min-w-0 w-full cursor-pointer flex-col gap-0.5 rounded px-2 py-1.5 text-left hover:bg-hover aria-pressed:bg-row-selected'
const input = 'min-w-0 rounded border border-line bg-bg p-2 font-mono text-xs outline-none focus:border-accent'

export default function TerminalTools(props: Props) {
  const { root, tool, close } = props
  const t = useT()
  const ref = useRef<HTMLDialogElement>(null)
  const title = t(tool.kind === 'commands' ? 'terminal.commands' : 'terminal.output')
  useEffect(() => {
    const dialog = ref.current!
    dialog.showModal()
    return () => dialog.close()
  }, [])
  return createPortal(
    <dialog ref={ref} data-shortcut-dialog aria-label={title}
      className={dialogSurface + ' m-auto max-h-[84vh] w-[min(640px,94vw)] flex-col p-0 text-fg open:flex backdrop:bg-black/35'}
      onCancel={e => { e.preventDefault(); close() }} onKeyDown={e => e.stopPropagation()}>
      <header className={dialogHeader}>
        <h2 className={dialogTitle}>{title}</h2>
        <button className={dialogIconButton} aria-label={t('common.close')} onClick={close}><Icon name="close" size={15} /></button>
      </header>
      <div className="shrink-0 truncate border-b border-line-soft px-4 py-2 font-mono text-xs text-muted" title={root}>{root}</div>
      {tool.kind === 'commands' ? <Commands {...props} /> : <Output {...props} snapshot={tool.snapshot} />}
    </dialog>, document.body,
  )
}

function Commands({ root, command, close }: Props) {
  const t = useT()
  const [draft, setDraft] = useState(command ?? '')
  const [favorites, setFavorites] = useState(() => readBookmarks(root, 'commands'))
  const [data, setData] = useState<Awaited<ReturnType<typeof projectScripts>>>()
  const [error, setError] = useState(false)
  const saved = favorites.includes(draft)
  const valid = validCommand(draft)
  useEffect(() => {
    let active = true
    void projectScripts(root, api).then(result => { if (active) setData(result) })
      .catch(() => { if (active) setData(null) })
    return () => { active = false }
  }, [root])
  const choose = (value: string, body?: string) => <button key={value}
    className={row} aria-pressed={draft === value} onClick={() => setDraft(value)} title={body ?? value}>
    <code className="w-full truncate text-xs">{value}</code>
    {body && <code className="w-full truncate text-2xs text-muted">{body}</code>}
  </button>
  const toggle = () => {
    const next = toggleBookmark(root, 'commands', draft)
    if (next) setFavorites(next)
    setError(!next)
  }
  const run = () => {
    if (!valid || !useWorkspace.getState().roots.some(item => item.id === root)) return
    close()
    useTerminal.getState().open(root, '', draft)
  }
  const script = data?.scripts.find(item => item.command === draft)
  return <>
    <div className="min-h-0 overflow-y-auto p-2 text-xs">
      {!!favorites.length && <>
        <h3 className="px-2 py-1 text-muted">{t('terminal.favorites')}</h3>
        {favorites.map(value => choose(value))}
      </>}
      <h3 className="px-2 py-1 text-muted">{t('terminal.scripts')}</h3>
      {data?.scripts.map(item => choose(item.command, item.body))}
      {!data?.scripts.length && <p className="px-2 py-1 text-muted">{t(data === undefined ? 'terminal.readingScripts' : 'terminal.noScripts')}</p>}
      {data?.partial && <p className="px-2 py-1 text-muted">{t('terminal.partialScripts')}</p>}
    </div>
    <div className="shrink-0 border-t border-line-soft px-4 py-3">
      {script && <pre className="mb-2 max-h-20 overflow-auto whitespace-pre-wrap break-all text-xs text-muted">{script.body}</pre>}
      <div className="flex items-center gap-1.5">
        <textarea rows={2} className={input + ' flex-1 resize-none'} placeholder={t('terminal.command')} aria-label={t('terminal.command')}
          spellCheck={false} value={draft} onChange={e => { setDraft(e.target.value); setError(false) }} />
        <button type="button" className={dialogSecondaryButton} onClick={toggle} disabled={!valid}
          aria-pressed={saved} title={t(saved ? 'terminal.unsave' : 'terminal.save')}>
          <Icon name="bookmark" size={14} className={saved ? 'text-accent' : ''} />
          {t(saved ? 'terminal.unsave' : 'terminal.save')}
        </button>
      </div>
      <div className="mt-1.5 text-xs text-muted">{t('terminal.saveHint')}</div>
      {draft && !valid && <p role="alert" className="text-xs text-danger">{t('terminal.invalidCommand', { count: shortcutChars })}</p>}
      {error && <p role="alert" className="text-xs text-danger">{t('project.bookmarkError')}</p>}
    </div>
    <footer className={dialogFooter}>
      <button className={dialogSecondaryButton} onClick={close}>{t('common.cancel')}</button>
      <button className={dialogPrimaryButton} disabled={!valid} onClick={run}>
        <Icon name="play" size={14} />{t(command && command === draft ? 'terminal.rerun' : 'terminal.run')}
      </button>
    </footer>
  </>
}

function Output({ root, startup, snapshot, agentEnabled, close }: Props & { snapshot: TerminalExcerpt }) {
  const t = useT()
  const [text, setText] = useState(snapshot.text)
  const locations = useMemo(() => sourceLocations(text, root, startup), [text, root, startup])
  const analyze = () => {
    if (!agentEnabled || !text.trim()) return
    close()
    useTerminal.getState().setMaximized(false)
    void useAgent.getState().analyzeTerminal(root, text).catch(error => useUi.getState().toast(errorText(error), 'error'))
  }
  return <>
    <div className="min-h-0 overflow-y-auto p-4 text-xs">
      {snapshot.clipped && <p className="mb-2 text-warning">{t('terminal.clipped')}</p>}
      <textarea value={text} spellCheck={false} aria-label={t('terminal.output')}
        maxLength={budget.terminalSnapshotChars()} onChange={e => setText(e.target.value)}
        className={input + ' h-[34vh] min-h-24 w-full resize-none whitespace-pre leading-relaxed'} />
      {locations.map(({ rel, line, column }) => {
        const label = `${rel}:${line}:${column}`
        return <button key={label} title={label} className="flex w-full cursor-pointer items-center gap-1 rounded px-1 py-1 text-accent hover:bg-hover"
          onClick={() => {
            close()
            useTerminal.getState().setMaximized(false)
            void useTabs.getState().openAt(root, rel, line, column)
          }}>
          <Icon name="locate" size={13} /><code className="truncate">{label}</code>
        </button>
      })}
      {agentEnabled && <p className="mt-2 text-muted">{t('terminal.reviewHint')}</p>}
    </div>
    <footer className={dialogFooter}>
      <button className={dialogSecondaryButton} onClick={close}>{t('common.cancel')}</button>
      {agentEnabled && <button className={dialogPrimaryButton} disabled={!text.trim()} onClick={analyze}>
        <Icon name="agent" size={14} />{t('terminal.analyze')}
      </button>}
    </footer>
  </>
}
