import { Compartment, EditorState, StateEffect, type Text } from '@codemirror/state'
import { Decoration, EditorView, hoverTooltip, keymap } from '@codemirror/view'
import { errorText } from '../lib/ipc'
import { getEditorView } from '../editor/viewRef'
import { cacheEditorState, getEditorState } from '../editor/stateCache'
import { useTabs, editorStateKey } from '../store/tabs'
import { launch } from './process'
import { language, offset, position, relative, uri, type Problem, type Diagnostic } from './protocol'
import { completions, languageCompletion } from './completion'

const slot = new Compartment()
type Reply = (result: any) => void
export type Session = ReturnType<typeof connect>
export function connect(
  root: string,
  server: string,
  diagnostics: (rows: Problem[]) => void,
  status: (message: string) => void,
  rename: () => void,
  wake: () => void,
) {
  let seq = 0,
    version = 0,
    ready = false,
    disposed = false,
    incremental = false
  let current: { doc: Text; rel: string; view: EditorView; key: string; url: string } | undefined
  const pending = new Map<number, Reply>()
  const issues = new Map<string, Problem[]>()
  const baseline = new Map<string, Set<string>>()
  function request(method: string, params: unknown): Promise<any> {
    if (disposed || pending.size >= 32) return Promise.resolve(null)
    const id = ++seq
    return new Promise((resolve) => {
      const timeout = setTimeout(() => {
        pending.delete(id)
        resolve(null)
      }, 12000)
      pending.set(id, (result) => {
        clearTimeout(timeout)
        pending.delete(id)
        resolve(result)
      })
      job.send({ jsonrpc: '2.0', id, method, params })
    })
  }
  function notify(method: string, params: unknown) {
    job.send({ jsonrpc: '2.0', method, params })
  }
  function message(chunk: string) {
    const { id, method, params, result, error } = JSON.parse(chunk)
    if (disposed) return
    if (!method) {
      if (error && pending.has(id)) status(String(error.message))
      pending.get(id)?.(result)
      return
    }
    if (id !== undefined) {
      const result =
        method === 'workspace/configuration'
          ? params.items.map(() => ({}))
          : method === 'workspace/workspaceFolders'
            ? [{ name: root, uri: uri(root) }]
            : null
      job.send({ jsonrpc: '2.0', id, result })
    }
    if (method !== 'textDocument/publishDiagnostics') return
    const rel = relative(root, params.uri)
    if (!rel || (rel === current?.rel && params.version != null && params.version !== version)) return
    const rows: Diagnostic[] = params.diagnostics.slice(0, 300).map((d: Diagnostic) => ({
      range: d.range,
      message: d.message.slice(0, 2000),
      source: d.source,
      severity: d.severity,
      code: d.code,
    }))
    const signature = (d: Diagnostic) => JSON.stringify([d.source, d.code, d.message, d.range.start.line])
    if (!baseline.has(rel)) baseline.set(rel, new Set(rows.map(signature)))
    if (baseline.size > 24) {
      const first = baseline.keys().next().value
      if (first) baseline.delete(first)
    }
    issues.set(
      rel,
      rows.map((d) => ({ ...d, rel, fresh: !baseline.get(rel)?.has(signature(d)) })),
    )
    if (issues.size > 24) {
      const oldest = issues.keys().next().value
      if (oldest) {
        issues.delete(oldest)
        baseline.delete(oldest)
      }
    }
    diagnostics([...issues.values()].flat().slice(0, 1500))
    if (current?.rel === rel) decorate()
  }
  const job = launch(root, { server }, message, (code, error) => {
    status(server + ' · ' + (error ? errorText(error) : String(code ?? '×')))
    stop()
  })
  void request('initialize', {
    processId: null,
    rootUri: uri(root),
    workspaceFolders: [{ uri: uri(root), name: root }],
    capabilities: {
      workspace: { configuration: true, symbol: {} },
      textDocument: {
        implementation: { linkSupport: true },
        callHierarchy: {},
        codeAction: {
          dataSupport: true,
          resolveSupport: { properties: ['edit'] },
          codeActionLiteralSupport: {
            codeActionKind: { valueSet: ['quickfix', 'refactor', 'refactor.extract', 'refactor.inline', 'refactor.rewrite'] },
          },
        },
        publishDiagnostics: { versionSupport: true },
        hover: { contentFormat: ['plaintext'] },
        completion: { completionItem: { snippetSupport: false } },
      },
    },
  }).then((result) => {
    if (disposed) return
    if (!result) {
      status(server + ' · ×')
      stop()
      return
    }
    const syncKind = result.capabilities?.textDocumentSync
    incremental = (syncKind?.change ?? syncKind) === 2
    notify('initialized', {})
    ready = true
    status(server)
    sync()
  })
  function active() {
    const state = useTabs.getState()
    const tab = state.tabs.find((t) => t.id === state.activeId)
    const view = getEditorView(state.activeGroupId)
    if (
      !tab ||
      tab.kind !== 'file' ||
      tab.external ||
      tab.preview ||
      tab.root !== root ||
      tab.tier !== 'full' ||
      language(tab.rel)?.server !== server ||
      !view ||
      view.state.doc.length > 500000
    )
      return
    const key = editorStateKey(tab.id, state.activeGroupId, state.groups)
    if (getEditorState(key)?.doc !== view.state.doc) return
    return { key, view, rel: tab.rel, url: uri(root, tab.rel), doc: view.state.doc }
  }
  async function query(method: string, extra: object = {}, at?: number) {
    sync()
    const snapshot = current
    if (!snapshot || !ready) return null
    const pos = at ?? snapshot.view.state.selection.main.head
    const selection = snapshot.view.state.selection.main
    const result = method.includes('/')
      ? await request(method, extra)
      : await request('textDocument/' + method, {
          textDocument: { uri: snapshot.url },
          position: position(snapshot.doc, pos),
          ...extra,
        })
    return snapshot === current &&
      snapshot.doc === active()?.doc &&
      (at !== undefined || (pos === snapshot.view.state.selection.main.head && selection.anchor === snapshot.view.state.selection.main.anchor))
      ? result
      : null
  }
  function decorate() {
    if (!current || current.doc !== active()?.doc) return
    const { view, doc, rel } = current
    const rows = issues.get(rel) ?? []
    const marks = rows.flatMap((d) => {
      const from = offset(doc, d.range.start),
        to = offset(doc, d.range.end)
      return from < 0 || to <= from
        ? []
        : [
            Decoration.mark({
              attributes: {
                title: d.message,
                style:
                  'text-decoration: underline wavy ' + (d.severity === 1 ? 'var(--c-danger)' : 'var(--c-warning)'),
              },
            }).range(from, to),
          ]
    })
    const ranges = Decoration.set(marks, true)
    const extension = [
      EditorView.decorations.of((v) => (v.state.doc === doc ? ranges : Decoration.none)),
      EditorState.languageData.of(() => [{ autocomplete: languageCompletion }]),
      keymap.of([
        {
          key: 'F2',
          run: () => {
            rename()
            return true
          },
        },
      ]),
      hoverTooltip(async (v, pos) => {
        if (v.state.doc !== doc) return null
        const contents = (await query('hover', {}, pos))?.contents
        const text = [contents]
          .flat()
          .map((c) => (typeof c === 'string' ? c : c?.value))
          .filter(Boolean)
          .join('\n')
        if (!text) return null
        return {
          pos,
          create: () => {
            const dom = document.createElement('pre')
            dom.className = 'max-w-md max-h-60 overflow-auto whitespace-pre-wrap p-2 text-xs'
            dom.textContent = text.slice(0, 5000)
            return { dom }
          },
        }
      }),
    ]
    view.dispatch({
      effects: slot.get(view.state)
        ? slot.reconfigure(extension)
        : StateEffect.appendConfig.of(slot.of(extension)),
    })
  }
  function detach() {
    if (!current) return
    const { view, key, url } = current
    current = undefined
    completions.delete(view)
    notify('textDocument/didClose', { textDocument: { uri: url } })
    const state = getEditorState(key)
    if (!state || !slot.get(state)) return
    const effects = slot.reconfigure([])
    if (view.state === state && (getEditorView('primary') === view || getEditorView('secondary') === view))
      view.dispatch({ effects })
    else cacheEditorState(key, state.update({ effects }).state)
  }
  function sync() {
    if (!ready || disposed) return
    const next = active()
    if (current && (!next || next.key !== current.key || next.rel !== current.rel || next.view !== current.view))
      detach()
    if (!next || next.doc === current?.doc) return
    const { doc, url, rel } = next
    const text = doc.toString()
    ++version
    if (current) {
      completions.delete(current.view)
      const range = incremental
        ? { start: { line: 0, character: 0 }, end: position(current.doc, current.doc.length) }
        : undefined
      notify('textDocument/didChange', { textDocument: { uri: url, version }, contentChanges: [{ text, range }] })
      issues.delete(rel)
      diagnostics([...issues.values()].flat().slice(0, 1500))
    } else
      notify('textDocument/didOpen', {
        textDocument: { uri: url, version, languageId: language(rel)?.languageId, text },
      })
    current = next
    completions.set(next.view, async (context) => {
      if (context.state.doc !== active()?.doc || context.aborted) return null
      const word = context.matchBefore(/[\w$]+/)
      if (!context.explicit && !word && context.state.sliceDoc(Math.max(0, context.pos - 1), context.pos) !== '.')
        return null
      const result = await query('completion', {}, context.pos)
      const items = result?.items ?? result
      if (context.aborted || !Array.isArray(items)) return null
      return {
        from: word?.from ?? context.pos,
        options: items.slice(0, 200).map((item) => ({
          label: item.label,
          detail: item.detail,
          apply: item.insertTextFormat === 2 ? item.label : (item.insertText ?? item.label),
        })),
      }
    })
    decorate()
  }
  let lastVisible = Date.now()
  const interval = setInterval(() => {
    if (document.hidden) {
      if (Date.now() - lastVisible > 120000) {
        stop()
        status(server + ' · ⏸')
        document.addEventListener('visibilitychange', wake, { once: true })
      }
      return
    }
    lastVisible = Date.now()
    sync()
  }, 300)
  function stop() {
    document.removeEventListener('visibilitychange', wake)
    if (disposed) return
    disposed = true
    clearInterval(interval)
    detach()
    job.stop()
    for (const done of pending.values()) done(null)
  }
  return {
    stop,
    query,
    snapshot: () => {
      sync()
      return current
    },
    diagnostics: () => issues.get(current?.rel ?? '') ?? [],
  }
}
