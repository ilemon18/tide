import { memo, lazy, Suspense, useEffect, useMemo, useRef, useState } from 'react'
import type { Text } from '@codemirror/state'
import { api } from '../lib/ipc'
import { imageMime, isImagePath } from '../lib/media'
import { hasPathOrAncestor } from '../lib/paths'
import { resolveMarkdownImage } from '../lib/markdown'
import { getEditorState } from '../editor/stateCache'
import { budget } from '../lib/memoryBudget'
import { subscribeMarkdownDocs, subscribeMarkdownImages } from '../editor/markdownDocs'
import type { MarkdownImageLoader } from './MarkdownRenderer'

const LazyMarkdownRenderer = lazy(() =>
  import('./MarkdownRenderer').then((module) => ({ default: module.MarkdownRenderer })),
)

export function previewDelay(chars: number) {
  return chars <= 50 * 1024 ? 80 : chars <= 300 * 1024 ? 150 : chars <= 1024 * 1024 ? 300 : 500
}

type ImageEntry = {
  result: Promise<string | null>
  users: Set<() => void>
  url?: string
  bytes: number
}

export function createImageCache(root: string, docRel: string) {
  const entries = new Map<string, ImageEntry>()
  const queue: (() => void)[] = []
  let active = 0
  let bytes = 0

  function remove(rel: string, entry: ImageEntry) {
    if (entries.get(rel) !== entry) return
    entries.delete(rel)
    if (entry.url) URL.revokeObjectURL(entry.url)
    bytes -= entry.bytes
  }

  function trim() {
    for (const [rel, entry] of entries) {
      if (bytes <= budget.markdownImageBytes() && entries.size <= budget.markdownImageEntries()) break
      if (!entry.users.size) remove(rel, entry)
    }
  }

  function drain() {
    while (active < budget.markdownImageReads() && queue.length) queue.shift()!()
  }

  const load: MarkdownImageLoader = (src, signal, refresh) => {
    const rel = resolveMarkdownImage(docRel, src)
    if (!rel || !isImagePath(rel) || signal.aborted) return Promise.resolve(null)
    let entry = entries.get(rel)
    if (!entry) {
      let finish!: (url: string | null) => void
      const result = new Promise<string | null>(resolve => { finish = resolve })
      const created: ImageEntry = { result, users: new Set(), bytes: 0 }
      entry = created
      queue.push(() => {
        if (entries.get(rel) !== created) return finish(null)
        active++
        void api.readImage(root, rel).then(data => {
          if (entries.get(rel) !== created) return null
          const buffer = data instanceof ArrayBuffer ? data : new Uint8Array(data as unknown as number[])
          const blob = new Blob([buffer], { type: imageMime(rel) })
          created.url = URL.createObjectURL(blob)
          created.bytes = blob.size
          bytes += blob.size
          trim()
          return created.url
        }).catch(() => null).then(finish).finally(() => {
          active--
          drain()
        })
      })
    }
    const current = entry
    entries.delete(rel)
    entries.set(rel, current)
    const notify = () => refresh()
    current.users.add(notify)
    signal.addEventListener('abort', () => {
      current.users.delete(notify)
      if (!current.users.size && !current.url) remove(rel, current)
      trim()
    }, { once: true })
    drain()
    return current.result
  }

  function invalidate(changedRoot: string, paths?: readonly string[]) {
    if (root !== changedRoot || !entries.size) return
    const changed = paths && new Set(paths)
    for (const [rel, entry] of entries) {
      if (changed && !hasPathOrAncestor(rel, changed)) continue
      remove(rel, entry)
      for (const refresh of entry.users) refresh()
    }
  }

  function dispose() {
    for (const [rel, entry] of entries) remove(rel, entry)
    for (const cancel of queue.splice(0)) cancel()
  }
  return { load, invalidate, dispose }
}

type Props = {
  root: string
  rel: string
  tabId: string
  stateKey: string | null
  stateEpoch: number
}

export const MarkdownPreview = memo(function MarkdownPreview({ root, rel, tabId, stateKey, stateEpoch }: Props) {
  const cache = useMemo(() => createImageCache(root, rel), [root, rel])
  const pane = useRef<HTMLDivElement>(null)
  const [source, setSource] = useState('')
  const lastDoc = useRef<Text | null>(null)

  useEffect(() => {
    const unsubscribe = subscribeMarkdownImages(cache.invalidate)
    return () => {
      unsubscribe()
      cache.dispose()
    }
  }, [cache])

  useEffect(() => {
    let timer: number | undefined
    let pending = stateKey ? getEditorState(stateKey)?.doc ?? null : null
    let visible = typeof IntersectionObserver === 'undefined'
    const flush = () => {
      timer = undefined
      if (!visible || document.hidden || pending === lastDoc.current) return
      lastDoc.current = pending
      setSource(pending?.toString() ?? '')
    }
    const sync = () => {
      window.clearTimeout(timer)
      flush()
    }
    const observer = visible ? null : new IntersectionObserver(([entry]) => {
      visible = entry.isIntersecting
      sync()
    })
    if (pane.current) observer?.observe(pane.current)
    document.addEventListener('visibilitychange', sync)
    flush()
    const unsubscribe = subscribeMarkdownDocs((id, doc) => {
      if (id !== tabId) return
      pending = doc
      if (visible && !document.hidden && timer === undefined) timer = window.setTimeout(flush, previewDelay(doc.length))
    })
    return () => {
      unsubscribe()
      observer?.disconnect()
      document.removeEventListener('visibilitychange', sync)
      window.clearTimeout(timer)
    }
  }, [tabId, stateKey, stateEpoch])

  return (
    <div ref={pane} className="markdown-preview" onPointerDownCapture={() => undefined}>
      <div className="markdown-preview-inner">
        <Suspense fallback={<div className="markdown-preview-loading" aria-busy="true" />}>
          <LazyMarkdownRenderer source={source} loadImage={cache.load} />
        </Suspense>
      </div>
    </div>
  )
})
