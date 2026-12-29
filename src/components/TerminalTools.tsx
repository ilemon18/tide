import { lazy, Suspense, useEffect, useRef, useId, useMemo, useState } from 'react'
import { useT } from '../i18n'
import { api, errorText } from '../lib/ipc'
import { budget } from '../lib/memoryBudget'
import { nameCommand, commandAliases, readBookmarks, shortcutChars, toggleBookmark, validCommand } from '../lib/projectShortcuts'
import { projectScripts, sourceLocations, type TerminalExcerpt } from '../lib/terminalTools'
import { useAgent } from '../store/agent'
import { useTabs } from '../store/tabs'
import { useTerminal } from '../store/terminal'
import { useUi } from '../store/ui'
import { useWorkspace } from '../store/workspace'
import { Button } from './Button'
import { DialogBody, DialogFooter, DialogHeader } from './DialogParts'
import { ModalOverlay } from './overlay/Overlay'
import { Icon } from './Icon'

export type Tool = { kind: 'commands'; services?:boolean } | { kind: 'output'; snapshot: TerminalExcerpt }
type Props = {
  root: string
  startup: string
  command?: string
  tool: Tool
  agentEnabled: boolean
  close: () => void
}

const row = 'flex min-w-0 w-full cursor-pointer flex-col gap-0.5 rounded px-2 py-1.5 text-left hover:bg-hover aria-pressed:bg-row-selected'
const input = 'ui-field p-2 font-mono text-xs'

export default function TerminalTools(props: Props) {
  const { root, tool, close } = props
  const t = useT()
  const title = t(tool.kind === 'commands' ? 'terminal.commands' : 'terminal.output')
  const titleId = useId()
  return (
    <ModalOverlay
      size="standard"
      height={tool.kind === 'commands' ? 'tall' : 'auto'}
      labelledBy={titleId}
      dismissOnBackdrop
      onClose={close}
    >
      <DialogHeader title={title} titleId={titleId} onClose={close} closeLabel={t('common.close')} />
      <div className="shrink-0 truncate px-5 pb-1 font-mono text-xs text-muted" title={root}>{root}</div>
      {tool.kind === 'commands' ? <Commands {...props} /> : <Output {...props} snapshot={tool.snapshot} />}
    </ModalOverlay>
  )
}

function Commands({ root, command, close, tool }: Props) {
  const t = useT()
  const [draft, setDraft] = useState(command ?? '')
  const liveDialog = useRef(true)
  useEffect(() => { liveDialog.current = true; return () => { liveDialog.current = false } }, [])
  const [starting,setStarting] = useState(false)
  const latestDraft = useRef(draft)
  latestDraft.current = draft
  const [services,setServices] = useState(tool.kind === 'commands' && !!tool.services)
  const [aliases,setAliases] = useState(() => commandAliases(root))
  const [alias,setAlias] = useState('')
  useEffect(() => setAlias(aliases.get(draft) ?? ''),[draft,aliases])
  const [favorites, setFavorites] = useState(() => readBookmarks(root, 'commands'))
  const [data, setData] = useState<Awaited<ReturnType<typeof projectScripts>>>()
  const [error, setError] = useState(false)
  const [readError, setReadError] = useState<string | null>(null)
  const [attempt, setAttempt] = useState(0)
  const saved = favorites.includes(draft)
  const valid = validCommand(draft)
  useEffect(() => {
    let active = true
    setData(undefined)
    setReadError(null)
    void projectScripts(root, api).then(result => { if (active) setData(result) })
      .catch(reason => { if (active) setReadError(errorText(reason)) })
    return () => { active = false }
  }, [root, attempt])
  const choose = (value: string, body?: string) => <button key={value}
    className={row} aria-pressed={draft === value} onClick={() => setDraft(value)} title={body ?? value}>
    <code className="w-full truncate text-xs">{value}</code>
    {body && <code className="w-full truncate text-2xs text-muted">{body}</code>}
  </button>
  const toggle = () => {
    const next = toggleBookmark(root, 'commands', draft)
    if (next) { setFavorites(next); setAliases(commandAliases(root)) }
    setError(!next)
  }
  const run = () => {
    if (!valid || !useWorkspace.getState().roots.some(item => item.id === root)) return
    close()
    useTerminal.getState().open(root, '', draft)
  }
  const script = data?.scripts.find(item => item.command === draft)
  return (
    <>
      <DialogBody padded={false} className="flex min-h-0 flex-col">
        <div className="min-h-0 flex-1 overflow-y-auto p-2 text-xs">
          <Button size="sm" onClick={() => setServices(!services)} aria-expanded={services}>{t('flow.services')}</Button>
          {services && <Suspense fallback={null}><ServiceList root={root} close={close} /></Suspense>}
          {!!favorites.length && <>
            <h3 className="px-2 py-1 text-muted">{t('terminal.favorites')}</h3>
            {favorites.map(value => choose(value, aliases.get(value)))}
          </>}
          <h3 className="px-2 py-1 text-muted">{t('terminal.scripts')}</h3>
          {data?.scripts.map(item => choose(item.command, item.body))}
          {readError !== null ? (
            <div role="alert" className="px-2 py-1">
              <p className="select-text break-words text-danger">{readError || t('common.unknownError')}</p>
              <button type="button" className="mt-1 text-accent hover:underline"
                onClick={() => setAttempt(value => value + 1)}>{t('common.retry')}</button>
            </div>
          ) : !data?.scripts.length && (
            <p role="status" className="px-2 py-1 text-muted">{t(data === undefined ? 'terminal.readingScripts' : 'terminal.noScripts')}</p>
          )}
          {data?.partial && <p className="px-2 py-1 text-muted">{t('terminal.partialScripts')}</p>}
        </div>
        <div className="shrink-0 px-5 py-3">
          {saved && <div className="mb-2 flex gap-2">
            <input className="ui-field flex-1" aria-label={t('flow.alias')} placeholder={t('flow.alias')} maxLength={64}
              value={alias} onChange={e => setAlias(e.target.value)} />
            <Button size="sm" disabled={alias === (aliases.get(draft) ?? '')} onClick={() => {
              if (!nameCommand(root,draft,alias)) setError(true)
              else setAliases(commandAliases(root))
            }}>{t('common.save')}</Button>
          </div>}
          {script && <pre className="mb-2 max-h-20 overflow-auto whitespace-pre-wrap break-all text-xs text-muted">{script.body}</pre>}
          <div className="flex items-center gap-1.5">
            <textarea rows={2} className={input + ' flex-1 resize-none'} placeholder={t('terminal.command')} aria-label={t('terminal.command')}
              spellCheck={false} value={draft} onChange={e => { setDraft(e.target.value); setError(false) }} />
            <Button variant="secondary" onClick={toggle} disabled={!valid} aria-pressed={saved} title={t(saved ? 'terminal.unsave' : 'terminal.save')}>
              <Icon name="bookmark" size={14} className={saved ? 'text-accent' : ''} />
              {t(saved ? 'terminal.unsave' : 'terminal.save')}
            </Button>
          </div>
          <div className="mt-1.5 text-xs text-muted">{t('terminal.saveHint')}</div>
          {draft && !valid && <p role="alert" className="text-xs text-danger">{t('terminal.invalidCommand', { count: shortcutChars })}</p>}
          {error && <p role="alert" className="text-xs text-danger">{t('project.bookmarkError')}</p>}
        </div>
      </DialogBody>
      <DialogFooter>
        <Button variant="secondary" onClick={close}>{t('common.cancel')}</Button>
        <Button variant="secondary" disabled={!valid || starting} onClick={async () => {
          if (script) {
            setStarting(true)
            try {
              const fresh = await projectScripts(root,api)
              if (fresh?.scripts.find(v => v.command === draft)?.body !== script.body) {
                setData(fresh)
                setReadError(t('flow.stale'))
                return
              }
            } catch (e) { setReadError(errorText(e)); return }
            finally { setStarting(false) }
          }
          if (latestDraft.current !== draft || !liveDialog.current || !useWorkspace.getState().roots.some(item => item.id === root)) return
          const terminal = useTerminal.getState()
          const live = terminal.tabs.find(v => v.root === root && v.service && v.command === draft && !v.exited)
          close()
          if (live) { terminal.activate(live.id); terminal.setVisible(true) }
          else terminal.open(root, '', draft, true)
        }}>{t('flow.launch')}</Button>
        <Button variant="primary" disabled={!valid} onClick={run}>
          <Icon name="play" size={14} />{t(command && command === draft ? 'terminal.rerun' : 'terminal.run')}
        </Button>
      </DialogFooter>
    </>
  )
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
  return (
    <>
      <DialogBody className="text-xs">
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
      </DialogBody>
      <DialogFooter>
        <Button variant="secondary" onClick={close}>{t('common.cancel')}</Button>
        {agentEnabled && <Button variant="primary" disabled={!text.trim()} onClick={analyze}>
          <Icon name="agent" size={14} />{t('terminal.analyze')}
        </Button>}
      </DialogFooter>
    </>
  )
}

const ServiceList = lazy(() => import('./ServiceList'))
