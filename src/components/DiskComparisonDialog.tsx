import { useEffect, useId, useMemo, useState } from 'react'
import { useT } from '../i18n'
import { mergeDiskBlocks, type DiskChoice } from '../lib/diskComparison'
import { errorText } from '../lib/ipc'
import { loadDiskComparison, useTabs, type DiskSnapshot } from '../store/tabs'
import { useSettings } from '../store/settings'
import { Button } from './Button'
import { DialogBody, DialogFooter, DialogHeader } from './DialogParts'
import { ModalOverlay } from './overlay/Overlay'

function Side({ lines, from, to, local }: { lines: string[]; from: number; to: number; local: boolean }) {
  const t = useT()
  const content = lines.slice(from, to).join('')
  const after = lines.slice(to, to + 2).join('')
  const before = lines.slice(Math.max(0, from - 2), from).join('')
  const range = from === to ? '' : from + 1 === to ? String(to) : (from + 1) + '–' + to
  return (
    <section className="min-w-0 flex-1">
      <h3 className="flex items-center justify-between gap-2 px-3 py-2 font-medium">
        {t(local ? 'diskCompare.local' : 'diskCompare.disk')}
        <span className="tabular-nums text-muted">{range}</span>
      </h3>
      <pre className="whitespace-pre-wrap font-mono leading-relaxed [overflow-wrap:anywhere]">
        {before && <span className="block px-3 text-muted">{before}</span>}
        <span className={'block px-3 py-1 ' + (local ? 'bg-accent/10' : 'bg-success/10')}>
          {content || <span className="font-sans text-muted">{t('diskCompare.absent')}</span>}
          {content && !content.endsWith('\n') && <span className="block font-sans text-warning">{t('diskCompare.noNewline')}</span>}
        </span>
        {after && <span className="block px-3 text-muted">{after}</span>}
      </pre>
    </section>
  )
}

function Resolution({ snapshot, busy, onApply, onClose }: {
  snapshot: DiskSnapshot; busy: boolean; onApply: (text: string) => void; onClose: () => void
}) {
  const t = useT()
  const autoSave = useSettings(state => state.autoSave)
  const { comparison } = snapshot
  const { blocks, local, disk } = comparison
  const [index, setIndex] = useState(0)
  const [choices, setChoices] = useState<(DiskChoice | undefined)[]>(() => blocks.map(() => undefined))
  const [preview, setPreview] = useState(false)
  const selected = choices.filter(Boolean).length
  const result = useMemo(() => mergeDiskBlocks(comparison, choices), [comparison, choices])
  const block = blocks[index]
  const select = (choice: DiskChoice) => {
    setChoices(previous => previous.map((value, i) => i === index ? choice : value))
  }
  const same = result !== null && result === disk.join('')
  return <>
    <DialogBody className="flex min-h-0 flex-col gap-3 text-xs">
      <div className="shrink-0 truncate font-mono text-muted" title={snapshot.name}>{snapshot.name}</div>
      {!block ? <p role="status" className="m-auto">{t('diskCompare.equal')}</p> : <>
        <div className="flex shrink-0 flex-wrap items-center gap-1.5">
          <Button size="sm" disabled={busy || preview || !index} onClick={() => setIndex(index - 1)}>{t('diskCompare.previous')}</Button>
          <span className="px-1 tabular-nums" aria-live="polite">{index + 1} / {blocks.length}</span>
          <Button size="sm" disabled={busy || preview || index === blocks.length - 1}
            onClick={() => setIndex(index + 1)}>{t('diskCompare.next')}</Button>
          <div className="ml-auto flex flex-wrap gap-1">
            {blocks.length > 1 && <>
              <Button size="sm" variant="quiet" disabled={busy || preview} onClick={() => setChoices(blocks.map(() => 'local'))}>
                {t('diskCompare.allLocal')}
              </Button>
              <Button size="sm" variant="quiet" disabled={busy || preview} onClick={() => setChoices(blocks.map(() => 'disk'))}>
                {t('diskCompare.allDisk')}
              </Button>
            </>}
            <Button size="sm" disabled={busy || result === null} aria-pressed={preview}
              onClick={() => setPreview(!preview)}>{t(preview ? 'diskCompare.back' : 'diskCompare.preview')}</Button>
          </div>
        </div>
        {preview ? (
          <textarea readOnly aria-label={t('diskCompare.preview')} value={result ?? ''}
            className="min-h-24 flex-1 resize-none rounded-[var(--r-control)] bg-panel-alt p-3 font-mono leading-relaxed" />
        ) : (
          <div key={index} className="flex min-h-24 flex-1 divide-x divide-line-soft overflow-auto rounded-[var(--r-row)] bg-panel-alt">
            <Side local lines={local} from={block.localFrom} to={block.localTo} />
            <Side local={false} lines={disk} from={block.diskFrom} to={block.diskTo} />
          </div>
        )}
        {!preview && <div className="flex shrink-0 flex-wrap items-center justify-center gap-2">
          {(['local', 'disk', 'both'] as const).map(choice =>
            choice === 'both' && (block.localFrom === block.localTo || block.diskFrom === block.diskTo) ? null : (
            <Button key={choice} size="sm" aria-pressed={choices[index] === choice} disabled={busy}
              className={choices[index] === choice ? 'bg-accent/15 text-accent ring-1 ring-accent' : ''}
              onClick={() => select(choice)}>
              {t(choice === 'local' ? 'diskCompare.keep' : choice === 'disk' ? 'diskCompare.take' : 'diskCompare.both')}
            </Button>
          ))}
        </div>}
      </>}
      <p className="shrink-0 text-muted" role="status">
        {result === null ? t('diskCompare.progress', { selected, total: blocks.length })
          : same ? (block ? t('diskCompare.discard') : null)
          : t(snapshot.file && autoSave ? 'diskCompare.auto' : 'diskCompare.manual')}
      </p>
    </DialogBody>
    <DialogFooter>
      <Button variant="quiet" disabled={busy} onClick={onClose}>{t('common.cancel')}</Button>
      <Button variant={same && block ? 'danger' : 'primary'} loading={busy} disabled={result === null}
        onClick={() => { if (result !== null) onApply(result) }}>{t('diskCompare.apply')}</Button>
    </DialogFooter>
  </>
}

export default function DiskComparisonDialog({ id, onClose }: { id: string; onClose: () => void }) {
  const t = useT()
  const titleId = useId()
  const [attempt, setAttempt] = useState(0)
  const [snapshot, setSnapshot] = useState<DiskSnapshot>()
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const open = useTabs(state => state.tabs.some(tab => tab.id === id && tab.diskChanged))
  useEffect(() => {
    if (!open && !busy) onClose()
  }, [open, busy, onClose])
  useEffect(() => {
    if (!open) return
    let disposed = false
    setError('')
    setSnapshot(undefined)
    void loadDiskComparison(id).then(value => {
      if (disposed) return
      if ('error' in value) setError(t(value.error))
      else setSnapshot(value)
    }, reason => { if (!disposed) setError(errorText(reason)) })
    return () => { disposed = true }
  }, [id, open, attempt, t])
  const apply = async (text: string) => {
    if (busy || !snapshot) return
    setBusy(true)
    try {
      if (await snapshot.apply(text)) onClose()
      else setError(t('diskCompare.stale'))
    } catch (reason) {
      setError(errorText(reason))
    } finally {
      setBusy(false)
    }
  }
  return (
    <ModalOverlay size="workspace" height="workspace"
      labelledBy={titleId} canDismiss={!busy} onClose={onClose}>
      <DialogHeader titleId={titleId} title={t('diskCompare.title')} onClose={onClose}
        closeLabel={t('common.close')} closeDisabled={busy} />
      {error ? <>
        <DialogBody className="grid place-items-center"><p role="alert" className="break-words text-sm text-warning">{error}</p></DialogBody>
        <DialogFooter>
          <Button variant="quiet" onClick={onClose}>{t('common.close')}</Button>
          <Button onClick={() => setAttempt(attempt + 1)}>{t('common.retry')}</Button>
        </DialogFooter>
      </> : snapshot
        ? <Resolution snapshot={snapshot} busy={busy} onApply={apply} onClose={onClose} />
        : <DialogBody className="grid place-items-center"><p role="status" className="text-xs text-muted">{t('diff.loading')}</p></DialogBody>}
    </ModalOverlay>
  )
}
