import { mountGutter } from './testGutter'
import type { Runner } from './runners'
import { latestChangeMessage } from '../lib/agentTurnChanges'
import { useEffect, useId, useRef, useState } from 'react'
import { Button } from '../components/Button'
import { Checkbox } from '../components/Checkbox'
import { DialogBody, DialogHeader } from '../components/DialogParts'
import { Input, Textarea } from '../components/Fields'
import { ModalOverlay } from '../components/overlay/Overlay'
import { useT } from '../i18n'
import { errorText } from '../lib/ipc'
import { useAgent } from '../store/agent'
import { useGit } from '../store/git'
import { useSettings } from '../store/settings'
import { fileTabId, useTabs } from '../store/tabs'
import { useUi } from '../store/ui'
import { apply, preview, type Preview } from './edits'
import { connect, type Session } from './language'
import type { Module } from './modules'
import { language, locations, position, type Problem } from './protocol'
import { RunPanel, useRuns } from './RunPanel'

type Target = { rel: string; line: number; col: number; label: string; call?: object }
type Action = { title: string; data?: unknown; disabled?: unknown; edit?: Parameters<typeof preview>[1] }
export default function DevTools({ root, tools }: { root: string; tools: Module[] }) {
  const t = useT()
  const title = useId()
  const active = useTabs((s) => s.tabs.find((tab) => tab.id === s.activeId))
  const group = useTabs((s) => s.activeGroupId)
  const stateEpoch = useTabs((s) => s.stateEpoch)
  const [selection, setSelection] = useState<{ runner: Runner; command: string }>()
  const testing = tools.includes('tests')
  const label = t('dev.tests')
  useEffect(() => {
    if (!testing) return
    return mountGutter(root, label, (runner, command) => {
      setSelection({ runner, command })
      setPanel('tests')
    })
  }, [root, testing, label, group, active?.id, active?.rel, active?.preview, stateEpoch])
  const git = useGit((s) => s.statuses[root])
  const agent = useSettings((s) => s.agentEnabled)
  const [panel, setPanel] = useState<Module | null>(null)
  const [issues, setIssues] = useState<Problem[]>([])
  const [selected, setSelected] = useState<Set<Problem>>(new Set())
  const [filter, setFilter] = useState('')
  const [scope, setScope] = useState<'all' | 'current' | 'git' | 'fresh' | 'ai'>('all')
  const [draft, setDraft] = useState('')
  const [status, setStatus] = useState('')
  const [note, setNote] = useState('')
  const [name, setName] = useState('')
  const [chain, setChain] = useState<{ method: string; items: object[] }>()
  const [symbol, setSymbol] = useState('')
  const [targets, setTargets] = useState<Target[]>([])
  const [actions, setActions] = useState<Action[]>([])
  const [edits, setEdits] = useState<Preview[]>([])
  const [epoch, restart] = useState(0)
  const [busy, setBusy] = useState(false)
  const client = useRef<Session | null>(null)
  const generation = useRef(0)
  const alive = useRef(true)
  useEffect(() => {
    alive.current = true
    return () => {
      alive.current = false
      generation.current++
    }
  }, [])
  const tests = useRuns(root, tools.includes('tests'))
  const runs = useRuns(root, tools.includes('run'))
  const server =
    tools.includes('lsp') &&
    active?.root === root &&
    active.kind === 'file' &&
    !active.external &&
    !active.preview &&
    active.tier === 'full'
      ? language(active.rel)?.server
      : undefined
  function clear() {
    generation.current++
    setNote('')
    setActions([])
    setTargets([])
    setChain(undefined)
    setEdits([])
    setDraft('')
  }
  function close() {
    clear()
    setPanel(null)
    setSelection(undefined)
  }
  useEffect(() => {
    setIssues([])
    setStatus('')
    if (!server) return
    setStatus(server + ' …')
    const session = connect(
      root,
      server,
      setIssues,
      setStatus,
      () => {
        clear()
        setPanel('lsp')
      },
      () => restart((e) => e + 1),
    )
    client.current = session
    return () => {
      session.stop()
      client.current = null
    }
  }, [root, server, epoch])
  useEffect(() => {
    setSelected(new Set())
  }, [issues])
  useEffect(() => {
    if (!busy) {
      clear()
      setName('')
    }
  }, [active?.id])
  const changed = new Set(
    panel === 'problems' && scope === 'git' && git
      ? [...git.staged, ...git.changes, ...git.untracked].map((f) => f.path)
      : [],
  )
  const latest = useAgent((s) => {
    if (panel !== 'problems' || scope !== 'ai') return undefined
    return Object.values(s.chats)
      .filter((c) => c.root === root)
      .map((c) => latestChangeMessage(c.messages))
      .filter((m) => m?.changes && !m.changes.revertedAt)
      .sort((a, b) => (b?.at ?? 0) - (a?.at ?? 0))[0]?.changes
  })
  const visible =
    panel !== 'problems'
      ? []
      : issues.filter(
          (d) =>
            (scope === 'all' ||
              (scope === 'current'
                ? d.rel === active?.rel
                : scope === 'fresh'
                  ? d.fresh
                  : scope === 'ai'
                    ? latest?.files.some((f) => f.path === d.rel && !latest.revertedPaths?.includes(f.path))
                    : changed.has(d.rel))) &&
            (d.rel + ' ' + d.message).toLowerCase().includes(filter.toLowerCase()),
        )
  async function jump(rel: string, line: number, col: number) {
    if (!rel || rel.startsWith('/') || /[\\:\0]/.test(rel) || rel.split('/').includes('..')) return
    close()
    await useTabs.getState().openFile(root, rel)
    const state = useTabs.getState()
    if (state.activeId === fileTabId(root, rel)) state.jumpToLine(line, col)
  }
  async function show(edit: Action['edit']) {
    setEdits([])
    const request = ++generation.current
    try {
      const files = edit && (await preview(root, edit))
      if (request !== generation.current) return
      if (!files) setNote(t('dev.unsupported'))
      else setEdits(files)
    } catch (e) {
      if (request === generation.current) setNote(errorText(e))
    }
  }
  async function resolveAction(action: Action) {
    if (action.edit) return show(action.edit)
    const request = ++generation.current
    setEdits([])
    const session = client.current
    const result = await session?.query('codeAction/resolve', action)
    if (request === generation.current && session === client.current) await show(result?.edit)
  }
  async function query(method: string, path: object[] = []) {
    clear()
    const request = generation.current
    const session = client.current
    const snap = session?.snapshot()
    if (!session || !snap) {
      setNote(t('dev.open'))
      return
    }
    const cursor = position(snap.doc, snap.view.state.selection.main.head)
    const selection = snap.view.state.selection.main
    const calls = method.startsWith('callHierarchy/')
    const params =
      method === 'workspace/symbol' ? { query: symbol.trim() } :
      method === 'rename'
        ? { newName: name }
        : method === 'references'
          ? { context: { includeDeclaration: true } }
          : (method === 'codeAction' || method === 'refactor')
            ? {
                range: { start: position(snap.doc, selection.from), end: position(snap.doc, selection.to) },
                context: {
                  diagnostics: session
                    .diagnostics()
                    .filter((d) => d.range.start.line <= cursor.line && d.range.end.line >= cursor.line),
                  only: [method === 'refactor' ? 'refactor' : 'quickfix'],
                },
              }
            : {}
    const operation = calls ? 'prepareCallHierarchy' : method === 'refactor' ? 'codeAction' : method
    let result = path.length ? [path[path.length - 1]] : await session.query(operation, params)
    if (generation.current !== request || session !== client.current) return
    if (calls) {
      const item = result?.[0]
      if (item && locations(root, item).length) {
        setChain({ method, items: path.length ? path : [item] })
        result = await session.query(method, { item })
      } else result = null
    }
    if (generation.current !== request || session !== client.current) return
    if (!result) {
      setNote(t('search.noResults'))
      return
    }
    if (method === 'signatureHelp') {
      const signature = result.signatures?.[result.activeSignature ?? 0]
      setNote(signature?.label ?? t('search.noResults'))
      return
    }
    if (method === 'rename') return show(result)
    if (method === 'codeAction' || method === 'refactor') {
      const fixes = Array.isArray(result)
        ? result.filter((a: Action) => a && !a.disabled && (a.edit || a.data != null)).slice(0, 100)
        : []
      setActions(fixes)
      if (!fixes.length) setNote(t('search.noResults'))
      return
    }
    const rows = locations(root, result)
    setTargets(rows)
    if (!rows.length) setNote(t('search.noResults'))
  }
  const running = [...Object.values(tests.runs), ...Object.values(runs.runs)].filter(
    (r) => r.status === 'running',
  ).length
  return (
    <>
      <button
        className="shrink-0 rounded px-1 hover:bg-hover"
        onClick={() => setPanel(tools.includes('problems') ? 'problems' : tools[0])}
      >
        {t('dev.title')}
        {tools.includes('problems') ? ' · ' + issues.length : ''}
        {running ? ' ▶ ' + running : ''}
      </button>
      {panel && tools.includes(panel) && (
        <ModalOverlay size="wide" labelledBy={title} onClose={close}>
          <DialogHeader titleId={title} title={t('dev.title')} onClose={close} closeLabel={t('common.close')} />
          <DialogBody className="space-y-3 text-xs">
            <p className="break-all font-mono text-muted">{root}</p>
            <div className="flex flex-wrap gap-1">
              {tools.map((m) => (
                <Button
                  key={m}
                  size="sm"
                  variant={panel === m ? 'primary' : 'quiet'}
                  onClick={() => {
                    clear()
                    setPanel(m)
                  }}
                >
                  {t(`dev.${m}`)}
                </Button>
              ))}
            </div>
            {note && <p role="status">{note}</p>}
            {draft ? (
              <>
                <p>{t('dev.privacy')}</p>
                <Textarea
                  className="h-52 w-full font-mono"
                  value={draft}
                  onChange={(e) => setDraft(e.target.value)}
                />
                <Button
                  disabled={!agent || !draft.trim()}
                  onClick={() => {
                    const id = useAgent.getState().newChat(root)
                    if (
                      id &&
                      useAgent.getState().attachContextText(id, draft, t(`dev.${panel}`), 'fixVerification')
                    )
                      close()
                    else useUi.getState().toast(t('agent.context.changed'), 'error')
                  }}
                >
                  {t('agent.verify.fix')}
                </Button>
                <Button onClick={() => setDraft('')}>{t('common.cancel')}</Button>
              </>
            ) : (
              <>
                {(panel === 'lsp' || panel === 'problems') && (
                  <div className="flex items-center justify-between gap-2">
                    <span>{status || t('dev.open')}</span>
                    {server && (
                      <Button
                        size="sm"
                        onClick={() => {
                          clear()
                          restart((e) => e + 1)
                        }}
                      >
                        {t('terminal.restart')}
                      </Button>
                    )}
                  </div>
                )}
                {panel === 'lsp' && server && (
                  <>
                    <div className="flex flex-wrap gap-2">
                      <Button onClick={() => query('definition')}>{t('commands.editor.definition')}</Button>
                      <Button onClick={() => query('references')}>{t('commands.editor.findReferences')}</Button>
                      <Button onClick={() => query('implementation')}>{t('dev.impl')}</Button>
                      <Button onClick={() => query('callHierarchy/incomingCalls')}>{t('dev.incoming')}</Button>
                      <Button onClick={() => query('callHierarchy/outgoingCalls')}>{t('dev.outgoing')}</Button>
                      <Button onClick={() => query('refactor')}>{t('dev.refactor')}</Button>
                      <Button onClick={() => query('signatureHelp')}>{t('dev.parameters')}</Button>
                      <Button onClick={() => query('codeAction')}>{t('dev.quick')}</Button>
                    </div>
                    <form className="flex gap-2" onSubmit={(e) => { e.preventDefault(); void query('workspace/symbol') }}>
                      <Input aria-label={t('dev.symbol')} placeholder={t('dev.symbol')} value={symbol}
                        onChange={(e) => { clear(); setSymbol(e.target.value) }} />
                      <Button type="submit">{t('dev.symbol')}</Button>
                    </form>
                    <div className="flex gap-2">
                      <Input
                        aria-label={t('common.rename')}
                        value={name}
                        onChange={(e) => {
                          setName(e.target.value)
                          clear()
                        }}
                      />
                      <Button disabled={!name.trim()} onClick={() => query('rename')}>
                        {t('common.rename')}…
                      </Button>
                    </div>
                    {chain && (
                      <div className="flex items-center gap-2">
                        {chain.items.length > 1 && <Button size="sm"
                          onClick={() => query(chain.method, chain.items.slice(0, -1))}>{t('commands.view.back')}</Button>}
                        <span className="break-all">{chain.items.map(item => locations(root, item)[0]?.label).join(' / ')}</span>
                      </div>
                    )}
                    {targets.map(({ rel, line, col, label, call }, i) => (
                      <div key={i} className="flex items-center justify-between gap-2">
                        <button className="break-all text-left hover:text-accent" onClick={() => jump(rel, line, col)}>
                          {label} {rel}:{line}:{col}
                        </button>
                        {chain && call && chain.items.length < 20 &&
                          <Button variant="quiet" size="sm" onClick={() => query(chain.method, [...chain.items, call])}>
                            {chain.method.endsWith('incomingCalls') ? t('dev.incoming') : t('dev.outgoing')}
                          </Button>}
                      </div>
                    ))}
                    {actions.map((a, i) => (
                      <Button key={i} onClick={() => resolveAction(a)}>
                        {a.title}
                      </Button>
                    ))}
                    {edits.length > 0 && (
                      <>
                        {edits.map((f) => (
                          <div key={f.rel}>
                            <strong>{f.rel}</strong>
                            {f.edits.map((edit, i) => (
                              <pre className="whitespace-pre-wrap" key={i}>
                                {edit.range.start.line + 1}:{edit.range.start.character + 1} <del className="text-danger">{f.originals[i]}</del> → {edit.newText}
                              </pre>
                            ))}
                          </div>
                        ))}
                        <Button
                          disabled={busy}
                          onClick={async () => {
                            const token = generation.current
                            setBusy(true)
                            try {
                              if (await apply(root, edits, () => alive.current && token === generation.current && client.current !== null)) close()
                              else setNote(t('dev.unsupported'))
                            } catch (e) {
                              setNote(errorText(e))
                            } finally {
                              setBusy(false)
                            }
                          }}
                        >
                          {t('dev.apply')}
                        </Button>
                      </>
                    )}
                  </>
                )}
                {panel === 'problems' && (
                  <>
                    <Input
                      value={filter}
                      placeholder={t('dev.filter')}
                      onChange={(e) => setFilter(e.target.value)}
                    />
                    <div className="flex flex-wrap gap-1">
                      {(['all', 'current', 'git', 'fresh', 'ai'] as const).map((s) => (
                        <Button
                          size="sm"
                          key={s}
                          variant={s === scope ? 'secondary' : 'quiet'}
                          onClick={() => setScope(s)}
                        >
                          {t(`dev.${s}`)}
                        </Button>
                      ))}
                    </div>
                    {!visible.length && <p>{t('search.noResults')}</p>}
                    {visible.map((d, i) => {
                      const line = d.range.start.line + 1,
                        col = d.range.start.character + 1
                      return (
                        <div className="flex items-center gap-2" key={i}>
                          <Checkbox
                            label={d.message}
                            checked={selected.has(d)}
                            onChange={(on) => {
                              const next = new Set(selected)
                              if (on) next.add(d)
                              else next.delete(d)
                              setSelected(next)
                            }}
                          />
                          <button
                            className="min-w-0 flex-1 break-words text-left hover:text-accent"
                            onClick={() => jump(d.rel, line, col)}
                          >
                            <span className={d.severity === 1 ? 'text-danger' : 'text-warning'}>
                              {d.severity === 1 ? '×' : '△'}
                            </span>{' '}
                            {d.message}
                            <span className="block text-muted">
                              {d.rel}:{line}:{col} · {d.source} {d.code}
                            </span>
                          </button>
                        </div>
                      )
                    })}
                    {agent && (
                      <Button
                        disabled={!visible.some((d) => selected.has(d))}
                        onClick={() =>
                          setDraft(
                            visible
                              .filter((d) => selected.has(d))
                              .map(
                                (d) =>
                                  d.rel +
                                  ':' +
                                  (d.range.start.line + 1) +
                                  ':' +
                                  (d.range.start.character + 1) +
                                  ' ' +
                                  d.message,
                              )
                              .join('\n')
                              .slice(0, 12000),
                          )
                        }
                      >
                        {t('agent.verify.fix')}
                      </Button>
                    )}
                  </>
                )}
                {(panel === 'tests' || panel === 'run') && (
                  <RunPanel
                    key={panel}
                    root={root}
                    testing={panel === 'tests'}
                    selection={panel === 'tests' ? selection : undefined}
                    model={panel === 'tests' ? tests : runs}
                    draft={setDraft}
                    jump={jump}
                  />
                )}
              </>
            )}
          </DialogBody>
        </ModalOverlay>
      )}
    </>
  )
}
