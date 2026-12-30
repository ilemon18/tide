import { tabTitle } from '../lib/tabTitle'
import { useEffect, useId, useMemo, useRef, useState } from 'react'
import { Button } from '../components/Button'
import { Input } from '../components/Fields'
import { DialogBody, DialogHeader } from '../components/DialogParts'
import { ModalOverlay } from '../components/overlay/Overlay'
import { useT } from '../i18n'
import { api, errorText } from '../lib/ipc'
import { recoveryDocument, useTabs } from '../store/tabs'
import { showViewer, type Viewer } from './viewerState'
import { pretty, table } from './table'

function close() { showViewer(null) }

function Scratch() {
  const t = useT()
  const tabs = useTabs(s => s.tabs)
  return <>
    <Button variant="primary" onClick={() => { close(); useTabs.getState().openUntitled() }}>{t('commands.file.new')}</Button>
    {tabs.filter(tab => tab.kind === 'untitled' && !tab.recoveredFrom).map(tab => {
      const doc = recoveryDocument(tab.id)
      return <button key={tab.id} className="block w-full truncate rounded p-2 text-left hover:bg-hover"
        onClick={() => { close(); useTabs.getState().activate(tab.id) }}>
        {tabTitle(tab)} <span className="font-mono text-muted">{typeof doc === 'string' ? doc.slice(0, 100) : doc?.sliceString(0, Math.min(100, doc.length))}</span>
      </button>
    })}
  </>
}

function Data() {
  const t = useT()
  const [source] = useState(() => {
    const state = useTabs.getState()
    const tab = state.tabs.find(x => x.id === state.activeId)
    const doc = tab && recoveryDocument(tab.id)
    return { name: tab?.name ?? '', text: doc && doc.length <= 500000 ? doc.toString() : '' }
  })
  const [mode, setMode] = useState(() => {
    if (/\.tsv$/i.test(source.name)) return 'TSV'
    if (/\.csv$/i.test(source.name)) return 'CSV'
    return /\.json$/i.test(source.name) || /^\s*[\[{]/.test(source.text) ? 'JSON' : 'CSV'
  })
  const [query, setQuery] = useState('')
  const [page, setPage] = useState(0)
  const data = useMemo(() => {
    if (!source.text) return null
    try { return mode === 'JSON' ? pretty(source.text) : table(source.text, mode === 'CSV' ? ',' : '\t') }
    catch { return null }
  }, [source, mode])
  const rows = useMemo(() => {
    const items = typeof data === 'string' ? data.split('\n').map(line => [line]) : data ?? []
    const term = query.toLowerCase()
    return term ? items.filter(row => row.some(cell => cell.toLowerCase().includes(term))) : items
  }, [data, query])
  const count = typeof data === 'string' ? 500 : 50
  const visible = rows.slice(page * count, (page + 1) * count)
  return <>
    <div className="flex flex-wrap items-center gap-2">
      {['JSON','CSV','TSV'].map(m => <Button key={m} variant={mode === m ? 'primary' : 'quiet'}
        onClick={() => { setMode(m); setPage(0) }}>{m}</Button>)}
      <Input aria-label={t('dev.filter')} placeholder={t('dev.filter')} value={query}
        onChange={e => { setQuery(e.target.value); setPage(0) }} />
      <Button disabled={!page} onClick={() => setPage(page - 1)}>{t('agent.summary.previous')}</Button>
      {page + 1} / {Math.max(1, Math.ceil(rows.length / count))}
      <Button disabled={(page + 1) * count >= rows.length} onClick={() => setPage(page + 1)}>{t('agent.summary.next')}</Button>
    </div>
    <div key={page} className="max-h-[55vh] overflow-auto font-mono">
      {data === null ? t('view.invalid') : !rows.length ? t('search.noResults') : mode === 'JSON'
        ? <pre>{visible.flat().join('\n')}</pre>
        : <table><tbody>{visible.map((row, i) => <tr className="hover:bg-hover" key={i}>
            {row.map((cell,j) => <td className="border border-line px-2 py-1 whitespace-pre" key={j}>{cell}</td>)}
          </tr>)}</tbody></table>}
    </div>
  </>
}

function Log({root, rel}: {root: string; rel: string}) {
  const t = useT()
  const [offset, setOffset] = useState<number | null>(0)
  const [page, setPage] = useState<[number, number, string]>([0,0,''])
  const [error, setError] = useState('')
  const [query, setQuery] = useState('')
  const box = useRef<HTMLPreElement>(null)
  const [start, size, text] = page
  useEffect(() => {
    let dead = false, timer: ReturnType<typeof setTimeout> | undefined
    async function read() {
      try {
        if (!document.hidden) {
          const result = await api.readTextPage(root, rel, offset)
          if (dead) return
          setPage(old => old[0] === result[0] && old[1] === result[1] && old[2] === result[2] ? old : result)
          setError('')
        }
        if (!dead && (offset === null || document.hidden)) timer = setTimeout(read, 1000)
      } catch (e) { if (!dead) setError(errorText(e)) }
    }
    void read()
    return () => { dead = true; clearTimeout(timer) }
  }, [root, rel, offset])
  useEffect(() => {
    if (box.current) box.current.scrollTop = offset === null ? box.current.scrollHeight : 0
  }, [page, offset, query])
  const term = query.toLowerCase()
  const match = term ? text.split('\n').filter(line => line.toLowerCase().includes(term)).join('\n') : text
  return <>
    <p className="truncate font-mono">{rel || root}</p>
    <div className="flex flex-wrap items-center gap-2">
      <Button disabled={!start} onClick={() => setOffset(Math.max(0,start - 65536))}>{t('agent.summary.previous')}</Button>
      {start} – {Math.min(start + 65536,size)} / {size} B
      <Button disabled={start + 65536 >= size} onClick={() => setOffset(start + 65536)}>{t('agent.summary.next')}</Button>
      <Button variant={offset === null ? 'primary' : 'secondary'} aria-pressed={offset === null}
        onClick={() => setOffset(offset === null ? start : null)}>{t('view.follow')}</Button>
      <Input aria-label={t('view.filter')} placeholder={t('view.filter')} value={query} onChange={e => setQuery(e.target.value)} />
    </div>
    <pre ref={box} className="h-[55vh] overflow-auto select-text">{error || match || t('search.noResults')}</pre>
  </>
}

export default function ViewerDialog({viewer}: {viewer: Viewer}) {
  const title = useId()
  const t = useT()
  return <ModalOverlay size="wide" labelledBy={title} onClose={close}>
    <DialogHeader titleId={title} title={t(`view.${viewer.kind}`)} onClose={close} closeLabel={t('common.close')} />
    <DialogBody className="space-y-3 text-xs">
      {viewer.kind === 'log' ? <Log key={JSON.stringify(viewer)} {...viewer} /> : viewer.kind === 'scratch' ? <Scratch /> : <Data />}
    </DialogBody>
  </ModalOverlay>
}
