import { useUi } from '../store/ui'
import { useEffect, useId, useMemo, useState } from 'react'
import { useT } from '../i18n'
import { api, errorText, type Timeline } from '../lib/ipc'
import { compareDiskText, editorText, mergeDiskBlocks } from '../lib/diskComparison'
import { getEditorState } from '../editor/stateCache'
import { useTabs } from '../store/tabs'
import { Button } from './Button'
import { DialogBody, DialogHeader } from './DialogParts'
import { ModalOverlay } from './overlay/Overlay'

export default function TimelineDialog({root, rel, close}: {root: string; rel: string; close: () => void}) {
  const t = useT()
  const titleId = useId()
  const [data,setData] = useState<Timeline>()
  const [excluded,setExcluded] = useState('')
  const [compare,setCompare] = useState<{path:string; text:string}>()
  const [commits,setCommits] = useState<string[]>([])
  const [query,setQuery] = useState(rel)
  const [limit,setLimit] = useState(80)
  const rows = useMemo(() => data?.items.filter(i => i.rel.includes(query)) ?? [], [data,query])
  const [preview,setPreview] = useState<{path: string; text: string; local?: string}>()
  const [selected,setSelected] = useState<number[]>([])
  const [error,setError] = useState('')
  const [busy,setBusy] = useState(false)
  async function git(sha?: string) {
    setBusy(true)
    setError('')
    try {
      const output = await api.timelineCommits(root,rel,sha)
      if (sha) {
        const tab = useTabs.getState().tabs.find(v => v.root === root && v.rel === rel && v.kind === 'file')
        setSelected([])
        setPreview({path:rel,text:editorText(output),local:compare?.path === rel ? compare.text : tab && getEditorState(tab.id)?.doc.toString()})
      } else setCommits(output.trim().split('\n').filter(Boolean))
    } catch (e) { setError(errorText(e)) }
    finally { setBusy(false) }
  }
  async function load(action = 'list', item?: Timeline['items'][number]) {
    setBusy(true)
    setError('')
    setPreview(undefined)
    setSelected([])
    try {
      const next = await api.timeline(root, action, action === 'exclude' ? excluded : item?.hash)
      setData(next)
      setExcluded(next.excluded.join('\n'))
      if (action === 'clear') setCompare(undefined)
      if (item && next.text !== null) {
        const tab = useTabs.getState().tabs.find(v => v.root === root && v.rel === item.rel && v.kind === 'file')
        const local = compare?.path === item.rel ? compare.text : tab && getEditorState(tab.id)?.doc.toString()
        setPreview({path:item.rel, text:editorText(next.text), local})
      }
    } catch (e) { setError(errorText(e)) }
    finally { setBusy(false) }
  }
  useEffect(() => { void load() }, [root])
  const diff = useMemo(() => {
    if (preview?.local == null || preview.local.length + preview.text.length > 160000 ||
      preview.local.split('\n').length * preview.text.split('\n').length > 3000000) return null
    return compareDiskText(preview.local, preview.text)
  }, [preview])
  function restore(text: string) {
    close()
    useTabs.getState().openUntitled({text})
  }
  return <ModalOverlay size="wide" height="tall" labelledBy={titleId} onClose={close}>
    <DialogHeader title={t('flow.history')} titleId={titleId} onClose={close} closeLabel={t('common.close')} />
    <DialogBody className="flex min-h-0 flex-col gap-2 text-xs">
      <div className="truncate text-muted">{root}</div>
      {error && <p role="alert">{error}</p>}
      {data && <>
        <div className="flex flex-wrap items-center gap-3">
          <label><input type="checkbox" disabled={busy} checked={data.enabled}
            onChange={() => void load(data.enabled ? 'disable' : 'enable')} /> {t('flow.keep')}</label>
          <span>{(data.items.reduce((sum,item) => sum + item.size,0)/1048576).toFixed(1)} MiB</span>
          {rel && <Button size="sm" disabled={busy} onClick={() => void git()}>Git · {rel}</Button>}
          {!!data.items.length && <Button size="sm" disabled={busy} variant="dangerQuiet"
            onClick={async () => {
              if (await useUi.getState().confirm({title:t('flow.erase'),message:root,danger:true,confirmText:t('common.delete')}))
                await load('clear')
            }}>{t('flow.erase')}</Button>}
        </div>
        {data.enabled && <details>
          <summary className="cursor-pointer">{t('flow.exclude')}</summary>
          <textarea className="ui-field w-full" aria-label={t('flow.exclude')} maxLength={1024}
            value={excluded} onChange={e => setExcluded(e.target.value)} />
          <Button disabled={busy} size="sm" onClick={() => void load('exclude')}>{t('common.save')}</Button>
        </details>}
        {compare && <button className="truncate text-left text-accent" onClick={() => {setCompare(undefined);setPreview(undefined)}}>
          {t('flow.compare')} · {compare.path} ×</button>}
        <input className="ui-field" aria-label={t('flow.path')} placeholder={t('flow.path')} value={query} onChange={e => {setQuery(e.target.value);setLimit(80)}} />
        <div className="flex min-h-0 flex-1 flex-col gap-3 md:flex-row">
          <div className="min-h-20 flex-1 overflow-auto">
            {commits.map(line => <button key={line} className="block w-full truncate p-2 text-left text-accent"
              disabled={busy} onClick={() => void git(line.split(' ')[0])}>{line.slice(0,8)} {line.slice(line.indexOf(' '))}</button>)}
            {rows.slice(0,limit).map((item,i) =>
              <button key={i} className="block w-full break-all rounded p-2 text-left hover:bg-hover" disabled={busy}
                onClick={() => void load('read',item)}>{item.agent ? 'Agent · ' : item.auto ? t('flow.auto') + ' · ' : ''}{item.rel}<br/><span className="text-muted">{new Date(item.time).toLocaleString()}</span></button>)}
            {rows.length > limit && <Button size="sm" onClick={() => setLimit(v => v+80)}>
              {t('settings.agent.moreCount',{count:rows.length-limit})}
            </Button>}
          </div>
          {preview && <div className="flex min-h-0 min-w-0 flex-[2] flex-col gap-2">
            <strong className="break-all">{preview.path}</strong>
            <Button size="sm" onClick={() => { setCompare(preview); setPreview(undefined) }}>{t('flow.compare')}</Button>
            <div className="min-h-0 flex-1 select-text overflow-auto">
              {diff?.blocks.length ? diff.blocks.map((b,i) => <label key={i} className="block border-b border-line-soft p-1">
                <input type="checkbox" checked={selected.includes(i)} aria-label={String(i+1)} onChange={e =>
                  setSelected(e.target.checked ? [...selected,i] : selected.filter(v => v !== i))} />
                <pre className="text-danger">− {diff.local.slice(b.localFrom,b.localTo).join('')}</pre>
                <pre className="text-accent">+ {diff.disk.slice(b.diskFrom,b.diskTo).join('')}</pre>
              </label>) : <pre>{preview.text}</pre>}
            </div>
            <Button onClick={() => restore(diff && selected.length ? mergeDiskBlocks(diff,
              diff.blocks.map((_,i) => selected.includes(i) ? 'disk' : 'local')) ?? preview.text : preview.text)}>
              {t(selected.length ? 'flow.partial' : 'flow.restore')}
            </Button>
          </div>}
        </div>
      </>}
    </DialogBody>
  </ModalOverlay>
}
