import { useUi } from '../store/ui'
import { verificationLabels } from '../lib/agentVerification'
import { useEffect, useId, useRef, useState } from 'react'
import { useT } from '../i18n'
import { api, errorText, type Variant } from '../lib/ipc'
import { copyText } from '../lib/clipboard'
import { useAgent } from '../store/agent'
import { branchMutation } from '../store/git'
import { Button } from './Button'
import { DialogBody, DialogHeader } from './DialogParts'
import { ModalOverlay } from './overlay/Overlay'

type Props = { root: string; chatId: string; close: () => void; mode: 'inspect' | 'variants'; prompt?: string }

export default function AgentWorkspaceDialog(props: Props) {
  const t = useT()
  const title = useId()
  return <ModalOverlay size="wide" height="tall" labelledBy={title} onClose={props.close}>
    <DialogHeader titleId={title} title={t(props.mode === 'inspect' ? 'flow.inspect' : 'flow.variants')}
      onClose={props.close} closeLabel={t('common.close')} />
    <DialogBody className="space-y-3 overflow-auto text-xs">
      <div className="truncate text-muted">{props.root}</div>
      {props.mode === 'inspect' ? <Inspect {...props} /> : <Variants {...props} />}
    </DialogBody>
  </ModalOverlay>
}

function Inspect({chatId, root, close}: Props) {
  const t = useT()
  const [session] = useState(() => crypto.randomUUID())
  const [active,setActive] = useState(false)
  const [text,setText] = useState('')
  const [raw,setRaw] = useState('')
  const [error,setError] = useState('')
  const [busy,setBusy] = useState(false)
  const [query,setQuery] = useState('')
  const [paths,setPaths] = useState<string[]>([])
  const alive = useRef(true)
  useEffect(() => {
    alive.current = true
    return () => {
      alive.current = false
      void api.browserInspect('stop',session).catch(() => {})
    }
  },[session])
  async function act(action: string) {
    setBusy(true)
    setError('')
    try {
      if (action === 'search') {
        const result = await api.searchFiles(root, query, {caseSensitive:true, regex:false, wholeWord:false, maxResults:12})
        setPaths(result.files.map(file => file.file + ':' + file.matches[0].line))
        return
      }
      const result = await api.browserInspect(action === 'attach' ? 'read' : action, session)
      if (!alive.current) return
      if (action === 'attach') {
        const state = useAgent.getState()
        if (raw !== result) { setError(t('flow.stale')); return }
        if (state.chats[chatId]?.root === root && state.chats[chatId]?.status !== 'running' && state.attachContextText(chatId,text,t('flow.inspect'))) close()
        return
      }
      setActive(action !== 'stop')
      setPaths([])
      setRaw(action === 'read' ? result : '')
      setText(action === 'read' ? JSON.stringify(JSON.parse(result),null,2) : '')
      const cls = action === 'read' ? JSON.parse(result)?.element?.classes?.[0] : ''
      setQuery(typeof cls === 'string' ? cls.slice(0,100) : '')
    } catch (e) { setError(errorText(e)) }
    finally { setBusy(false) }
  }
  return <>
    <p>{t('flow.privacy')}</p>
    <div className="flex flex-wrap gap-2">
      <Button disabled={busy} onClick={() => void act('pick')}>{t('flow.pick')}</Button>
      <Button disabled={busy} onClick={() => void act('errors')}>{t('flow.errors')}</Button>
      <Button disabled={busy} onClick={() => void act('both')}>{t('flow.pick')} + Console</Button>
      {active && <>
        <Button disabled={busy} onClick={() => void act('read')}>{t('flow.preview')}</Button>
        <Button disabled={busy} onClick={() => void act('stop')}>{t('flow.stop')}</Button>
      </>}
    </div>
    {error && <p role="alert">{error}</p>}
    {raw && <>
      <textarea className="ui-field h-52 w-full font-mono" aria-label={t('flow.preview')} value={text} onChange={e => setText(e.target.value)} />
      <div className="flex gap-2">
        <input className="ui-field" value={query} disabled={busy} aria-label={t('flow.source')} onChange={e => { setQuery(e.target.value); setPaths([]) }} />
        <Button disabled={busy || !query.trim()} onClick={() => void act('search')}>{t('flow.source')}</Button>
      </div>
      {paths.map(path => <button key={path} className="block text-accent" onClick={() => setText(v => v + '\n' + path)}>+ {path}</button>)}
      <Button variant="primary" disabled={busy || !text.trim()} onClick={() => void act('attach')}>{t('agent.context.add')}</Button>
    </>}
  </>
}

type Saved = Pick<Variant,'id'|'base'> & { target: string }
function Variants({root, chatId, prompt: initialPrompt}: Props) {
  const t = useT()
  const [base,setBase] = useState<Variant>()
  const [limit,setLimit] = useState(6)
  const [total,setTotal] = useState(0)
  const [items,setItems] = useState<(Saved & {data?: Variant; error?: string})[]>([])
  const [busy,setBusy] = useState(false)
  const [patches,setPatches] = useState<Record<string,string>>({})
  const [error,setError] = useState('')
  const [prompt,setPrompt] = useState(() => initialPrompt ?? useAgent.getState().chatDrafts[chatId]?.text ?? '')
  const mounted = useRef(true)
  async function refresh() {
    setPatches({})
    setBase(await api.variant(root,'base'))
    const rows = []
    const registered = await api.variantList(root)
    setTotal(registered.length)
    for (const saved of registered.slice(-limit).reverse()) {
      if (!mounted.current) return
      try { rows.push({...saved,data:await api.variant(root,'read',saved.id,saved.base)}) }
      catch (e) { rows.push({...saved,error:errorText(e)}) }
    }
    setItems(rows)
  }
  async function run(work: () => Promise<unknown>) {
    setBusy(true)
    setError('')
    try { await work() } catch (e) { setError(errorText(e)) }
    try { if (mounted.current) await refresh() } catch (e) { setError(errorText(e)) }
    finally { setBusy(false) }
  }
  useEffect(() => { mounted.current = true; void run(async () => {})
    return () => { mounted.current = false }
  }, [root,limit])
  async function create(count: number) {
    if (!base) return
    for (let i=0; i<count && mounted.current; i++) {
      await api.variant(root,'create','',base.head)
    }
  }
  return <>
    <div className="flex flex-wrap items-center gap-2">
      <strong>{base?.branch} · {base?.head.slice(0,10)}</strong>
      <Button disabled={busy} onClick={() => void run(async () => {})}>{t('git.refreshTip')}</Button>
      {[1,2].map(count => <Button key={count} disabled={busy || !base} onClick={() => void run(() => create(count))}>
        {t('flow.create')} × {count}</Button>)}
    </div>
    <p>{t('flow.shared')}</p>
    {base?.status && <pre className="max-h-20 overflow-auto text-warning">{base.status}</pre>}
    <textarea className="ui-field w-full" aria-label={t('flow.task')} placeholder={t('flow.task')} value={prompt} onChange={e => setPrompt(e.target.value)} />
    <Button disabled={!prompt} onClick={() => void copyText(prompt,t('flow.task'))}>{t('flow.copy')}</Button>
    {error && <p role="alert" className="select-text break-all">{error}</p>}
    <div className="grid gap-3 md:grid-cols-2">
      {items.map(({data:v, id, target, error:problem}) => {
        if (!v) return <div key={id} className="break-all">{id} · {problem}</div>
        return <section key={id} className="min-w-0 space-y-2 rounded border border-line-soft p-3">
          <strong className="select-text break-all">{v.branch}</strong>
          <p className="select-text break-all">{v.path}</p>
          <p>{target} · {v.base.slice(0,10)} → {v.head.slice(0,10)}</p>
          {v.report && <div>
            <p>{v.report.provider} · {v.report.model} · {t('flow.note')} {v.report.pending}</p>
            {v.report.running && <p>{t('agent.tasks.running')}</p>}
            {v.report.dirty && <p>{t('toast.saveBeforeCheckout')}</p>}
            {v.report.checks.map(([cmd,result]) => <p key={cmd}>{cmd} · {t(verificationLabels[
              Object.hasOwn(verificationLabels,result) ? result as keyof typeof verificationLabels : 'unknown'])}</p>)}
          </div>}
          <pre className="max-h-44 select-text overflow-auto">{v.changes}{'\n'}{v.status}</pre>
          {patches[id] != null && <>
            <pre className="max-h-64 select-text overflow-auto">{patches[id]}</pre>
            {new TextEncoder().encode(patches[id]).length >= 131072 && <p>{t('flow.full')}</p>}
          </>}
          <div className="flex flex-wrap gap-1">
            <Button size="sm" disabled={busy} onClick={async () => {
              setBusy(true)
              try {
                const data = await api.variant(root,'patch',id,v.base)
                if (data.head !== v.head) throw new Error(t('flow.stale'))
                setPatches(prev => ({...prev,[id]:data.changes}))
              } catch (e) { setError(errorText(e)) }
              finally { setBusy(false) }
            }}>{t('git.openChanges')}</Button>
            <Button size="sm" disabled={busy} onClick={() => void run(async () => {
              const opened = await api.variant(root,'open',id,v.base,prompt)
              await api.newWindow(opened.path)
            })}>{t('flow.open')}</Button>
            <Button size="sm" disabled={busy || v.report?.dirty || v.report?.running || !!v.status || !!base?.status || base?.branch !== target || v.head === base?.head || v.base === v.head}
              onClick={async () => {
                if (!await useUi.getState().confirm({ title:t('git.mergeBranch'), danger:true,
                  message:t('git.mergeConfirm',{branch:v.branch,current:target}) + '\n' + v.head + ' → ' + base?.head,
                  confirmText:t('git.mergeBranch') }) || !mounted.current) return
                void run(() => branchMutation(root,'merge',async () => {
                  const current = await api.variant(root,'base')
                  const source = await api.variant(root,'read',id,v.base)
                  if (current.branch !== target || current.head !== base?.head || source.head !== v.head || source.status)
                    throw new Error(t('flow.stale'))
                  await api.variant(root,'merge',id,v.base,undefined,[current.head,v.head])
                },true))
              }}>{t('git.mergeBranch')}</Button>
            <Button size="sm" variant="dangerQuiet" disabled={busy || !!v.status} onClick={async () => {
              if (!await useUi.getState().confirm({title:t('flow.remove'),danger:true,
                message:v.path + '\n' + t('flow.retain'),confirmText:t('flow.remove')}) || !mounted.current) return
              void run(async () => {
                await api.variant(root,'remove',id,v.base,undefined,[base?.head ?? '',v.head])
              })
            }}>{t('flow.remove')}</Button>
          </div>
        </section>
      })}
    </div>
    {total > limit && <Button disabled={busy} onClick={() => setLimit(n => n+6)}>
      {t('settings.agent.moreCount',{count:total-limit})}
    </Button>}
  </>
}
