import { budget } from './memoryBudget'
import { api } from './ipc'
import { getEditorView } from '../editor/viewRef'
import { getEditorState, isGitEditLocked } from '../editor/stateCache'
import { useTabs } from '../store/tabs'
import { useAgent } from '../store/agent'
import { useWorkspace } from '../store/workspace'
import { useMcp, type Review, type Edit } from '../store/mcp'
import { useUi } from '../store/ui'
import { useSettings } from '../store/settings'
import { useTerminal, observeMcpOutput } from '../store/terminal'
import { editorText, compareDiskText } from './diskComparison'
import { projectScripts } from './terminalTools'
import { t } from '../i18n'

export type Request = {
  id: string
  session: string
  root: string
  client: string
  permissions: string[]
  name: string
  args: {
    path: string
    query: string
    line: number
    column: number
    length: number
    offset: number
    limit: number
    regex: boolean
    include: string
    exclude: string
    staged: boolean
    sha: string
    version: string
    edits: Edit[]
    content: string
    command: string
    id: string
    text: string
  }
}
function safe(path: string) {
  return path
    .split('/')
    .every(
      (s) => s && !/^[.]|^id_|secret|password|credential|[\\:]|[ .]$|\.(pem|key|p12|pfx|env|jks)$/i.test(s),
    )
}
function check(ok: unknown): asserts ok {
  if (!ok) throw Error('Unavailable or stale')
}
const tabs = () => useTabs.getState()
const file = (root: string, path: string) =>
  tabs().tabs.find((v) => v.kind === 'file' && !v.external && v.root === root && v.rel === path)
const owned = (root: string) => useWorkspace.getState().roots.some((r) => r.id === root)
async function live(req: Request) {
  check((await api.mcpControl<boolean>('valid', req.id)) && owned(req.root))
}
async function version(text: string) {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text))
  return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, '0')).join('')
}
async function disk(root: string, path: string) {
  const f = await api.readFile(root, path)
  check(!f.binary)
  return editorText(f.content)
}
async function apply(root: string, edit: Edit, valid: () => Promise<void>) {
  const { path, content } = edit
  await valid()
  await tabs().openFile(root, path, { temporary: false, keepDiffs: true })
  // React may still be mounting the editor after a cross-tab navigation.
  for (let i = 0; i < 30; i++) {
    const current = file(root, path)
    check(current && current.id === tabs().activeId)
    const view = getEditorView(tabs().activeGroupId)
    if (view && view.state.doc === getEditorState(current.id)?.doc) break
    await new Promise((resolve) => setTimeout(resolve, 16))
  }
  const tab = file(root, path)
  check(tab && !tab.readOnly && !tab.diskChanged)
  const view = getEditorView(tabs().activeGroupId)
  const doc = getEditorState(tab.id)?.doc
  check(view && doc && view.state.doc === doc)
  const text = doc.toString()
  check((await version(text)) === edit.version)
  if (!tab.dirty) check((await disk(root, path)) === text)
  else check((await api.statFile(root, path)).mtime === tab.mtime)
  await valid()
  check(
    file(root, path) === tab &&
      tabs().activeId === tab.id &&
      !isGitEditLocked(root) &&
      !view.state.readOnly &&
      view.state.doc === doc &&
      view === getEditorView(tabs().activeGroupId),
  )
  view.dispatch({ changes: { from: 0, to: doc.length, insert: editorText(content) }, userEvent: 'input' })
}
export async function decide(review: Review, accept: boolean) {
  const valid = async () => {
    check(await api.mcpControl<boolean>('approved', { root: review.root, session: review.session }))
    const s = useMcp.getState()
    check(
      owned(review.root) &&
        s.reviews.includes(review) &&
        review.state === 'pending' &&
        s.status?.clients?.[review.session] &&
        s.status.allowed.includes(review.root),
    )
  }
  let state: Review['state'] = accept ? 'accepted' : 'rejected'
  try {
    if (accept) await apply(review.root, review, valid)
  } catch {
    state = 'stale'
  }
  useMcp.setState((s) => ({
    reviews: s.reviews.map((v) => (v === review ? { ...v, state, before: '', content: '' } : v)),
  }))
}
const jobs = new Map<string, { root: string; session: string; output: string; generation: number }>()
function track(id: string, req: Request) {
  if (!jobs.size) {
    observeMcpOutput((tab, data) => {
      const j = jobs.get(tab.id)
      if (j && j.generation === tab.generation && j.root === tab.root)
        j.output = (j.output + data).slice(-budget.mcpTerminalChars())
    })
    const off = useMcp.subscribe(({ status }) => {
      for (const [key, j] of jobs)
        if (
          !status?.clients?.[j.session] ||
          !status.allowed.includes(j.root) ||
          !status.config.permissions.includes('terminal')
        )
          jobs.delete(key)
      if (!jobs.size) {
        off()
        observeMcpOutput(undefined)
      }
    })
  }
  jobs.set(id, {
    root: req.root,
    session: req.session,
    output: '',
    generation: useTerminal.getState().tabs.find((v) => v.id === id)?.generation ?? 0,
  })
}
async function execute(req: Request): Promise<unknown> {
  await live(req)
  const { name, root, args: a, session, permissions } = req
  const { gitEnabled, terminalEnabled } = useSettings.getState()
  if (name.startsWith('git_') || name === 'show_diff') check(gitEnabled !== false)
  if (name === 'run_command') check(terminalEnabled !== false)
  const { path, line = 1, column = 1, offset = 0, staged = false } = a
  const limit = Math.min(a.limit ?? 100, 300)
  const active = tabs().tabs.find(
    (v) => v.id === tabs().activeId && v.kind === 'file' && !v.external && v.root === root && safe(v.rel),
  )
  const listed = () =>
    tabs()
      .tabs.filter((v) => v.root === root && v.kind === 'file' && !v.external && safe(v.rel))
      .map((v) => ({ path: v.rel, dirty: v.dirty, active: v === active }))
  const git = async () => {
    const { branch, head, staged, changes, untracked, conflicts } = await api.gitStatus(root)
    const filter = (rows: typeof staged) =>
      rows.filter((f) => safe(f.path) && (!f.oldPath || safe(f.oldPath)))
    return {
      branch,
      head,
      staged: filter(staged),
      changes: filter(changes),
      untracked: filter(untracked),
      conflicts: filter(conflicts),
    }
  }
  async function range(text: string) {
    const lines = text.split('\n')
    return {
      content: lines.slice(line - 1, line - 1 + limit).join('\n'),
      line,
      total: lines.length,
      truncated: lines.length >= line + limit,
      version: await version(text),
    }
  }
  switch (name) {
    case 'get_workspace':
      return {
        root,
        tabs: permissions.includes('editor') ? listed() : undefined,
        branch: gitEnabled !== false && permissions.includes('git') ? (await git()).branch : undefined,
      }
    case 'list_tabs':
      return listed()
    case 'get_context':
    case 'get_editor':
    case 'get_selection': {
      const state = active && getEditorView(tabs().activeGroupId)?.state
      if (!active || !state || state.doc !== getEditorState(active.id)?.doc) {
        check(name === 'get_context')
        return { root, tabs: listed() }
      }
      const { doc } = state,
        { from, to, head } = state.selection.main
      const pos = (n: number) => ({ line: doc.lineAt(n).number, column: n - doc.lineAt(n).from + 1 })
      const text = doc.toString()
      return {
        root,
        path: active.rel,
        dirty: active.dirty,
        source: 'editor',
        cursor: pos(head),
        selection: {
          from: pos(from),
          to: pos(to),
          text: doc.sliceString(from, Math.min(to, from + budget.mcpSelectionChars())),
          truncated: to - from > budget.mcpSelectionChars(),
        },
        ...(name === 'get_editor' ? await range(text) : { version: await version(text) }),
        git: name === 'get_context' && gitEnabled !== false && permissions.includes('git') ? await git() : undefined,
      }
    }
    case 'open_file':
    case 'reveal_range':
      await tabs().openAt(root, path, line, column, a.length, { caret: !a.length, temporary: false })
      check(file(root, path))
      return { path, line, column }
    case 'show_diff':
      await tabs().openDiff(root, path, staged)
      return { path }
    case 'save_file': {
      const tab = file(root, path),
        doc = tab && getEditorState(tab.id)?.doc
      check(tab && doc && !tab.diskChanged && !tab.readOnly && (await version(doc.toString())) === a.version)
      check((await api.statFile(root, path)).mtime === tab.mtime)
      await live(req)
      check(file(root, path) === tab && getEditorState(tab.id)?.doc === doc)
      return { saved: await tabs().save(tab.id, { skipFormatting: true }) }
    }
    case 'search': {
      const result = await api.searchFiles(root, a.query, {
        caseSensitive: false,
        wholeWord: false,
        regex: a.regex ?? false,
        include: a.include,
        exclude: a.exclude,
        maxResults: Math.min(offset + limit + 1, 2000),
      })
      const matches = result.files
        .filter((f) => safe(f.file))
        .flatMap((f) => f.matches.map((m) => ({ path: f.file, ...m })))
      return {
        matches: matches.slice(offset, offset + limit),
        next: matches.length > offset + limit ? offset + limit : null,
        truncated: result.truncated,
      }
    }
    case 'get_file_info':
      return {
        ...(await api.statFile(root, path)),
        dirty: permissions.includes('editor') ? file(root, path)?.dirty : undefined,
      }
    case 'get_symbols': {
      const { outlineFor } = await import('../editor/outline'),
        { resolveLang, loadLanguage } = await import('../editor/languages')
      const tab = file(root, path)
      let state = tab && permissions.includes('editor') ? getEditorState(tab.id) : null
      if (!state) {
        const language = await loadLanguage(path)
        if (!language) return { supported: false }
        check((await api.statFile(root, path)).size <= budget.largeFileBytes())
        const { EditorState } = await import('@codemirror/state')
        state = EditorState.create({ doc: await disk(root, path), extensions: [language] })
      }
      return outlineFor(state, resolveLang(path)?.key ?? null)
    }
    case 'git_status':
      return git()
    case 'git_diff': {
      const status = await git()
      check([...status.changes, ...status.staged, ...status.untracked].some((f) => f.path === path))
      return api.gitDiff(root, path, staged)
    }
    case 'git_log': {
      if (a.sha) {
        check(/^[0-9a-f]{40,64}$/.test(a.sha))
        return api.gitGraphDetail(root, req.id, a.sha)
      }
      const result = await api.gitGraphPage(root, req.id, {
        scope: 'current',
        remote: false,
        ascending: false,
        search: '',
        offset,
        limit,
        snapshot: null,
        light: true,
      })
      return { commits: result.commits, hasMore: result.hasMore }
    }
    case 'git_blame':
      return (await api.gitBlame(root, path)).ranges.filter(
        (r) => line >= r.startLine && line < r.startLine + r.lineCount && safe(r.origPath),
      )
    case 'propose_edit': {
      check(new Set(a.edits.map((v) => v.path)).size === a.edits.length)
      const rows: Review[] = []
      for (const e of a.edits) {
        const tab = file(root, e.path)
        const before = tab?.dirty
          ? permissions.includes('editor')
            ? getEditorState(tab.id)?.doc.toString()
            : undefined
          : await disk(root, e.path)
        check(
          before !== undefined &&
            before.length < budget.mcpReviewChars() &&
            e.content.length < budget.mcpReviewChars() &&
            (await version(before)) === e.version &&
            compareDiskText(before, e.content),
        )
        rows.push({ ...e, id: req.id, root, session, client: req.client, before, state: 'pending' })
      }
      await live(req)
      const old = useMcp.getState().reviews
      const pending = old.filter((v) => v.state === 'pending')
      check(pending.length + rows.length <= budget.mcpReviewFiles())
      useMcp.setState({
        reviews: [...rows, ...pending, ...old.filter((v) => v.state !== 'pending').slice(0, 50)],
      })
      useUi.getState().toast(t('mcp.review'), 'info')
      return { id: req.id, state: 'pending' }
    }
    case 'get_edit_status':
      return useMcp
        .getState()
        .reviews.filter((v) => v.root === root && v.session === session && v.id === a.id)
        .map(({ path, state }) => ({ path, state }))
    case 'apply_edit': {
      const applied: string[] = []
      for (const edit of a.edits) {
        try {
          await apply(root, edit, () => live(req))
          applied.push(edit.path)
        } catch {
          return { error: 'Unavailable or stale', applied, failed: edit.path }
        }
      }
      return { applied, source: 'editor' }
    }
    case 'list_commands':
      return projectScripts(root, api)
    case 'run_command': {
      const script = (await projectScripts(root, api))?.scripts.find((s) => s.command === a.command)
      await live(req)
      for (const id of jobs.keys()) if (!useTerminal.getState().tabs.some((v) => v.id === id)) jobs.delete(id)
      const ui = useUi.getState()
      check(script && !ui.confirmReq && !ui.unsavedReq && jobs.size < 16)
      check(
        await ui.confirm({
          title: t('mcp.run'),
          message: [req.client, root, script.command, script.body].join('\n'),
          danger: true,
        }),
      )
      check(
        (await projectScripts(root, api))?.scripts.some(
          (s) => s.command === script.command && s.body === script.body,
        ),
      )
      await live(req)
      const id = useTerminal.getState().open(root, '', script.command, true)
      check(id)
      track(id, req)
      return { id }
    }
    case 'get_command_result': {
      const j = jobs.get(a.id),
        tab = useTerminal.getState().tabs.find((v) => v.id === a.id)
      check(
        j &&
          tab &&
          tab.root === root &&
          j.session === session &&
          j.root === root &&
          j.generation === tab.generation,
      )
      return { exited: tab.exited, exitCode: tab.exitCode, output: j.output }
    }
    case 'get_agent_tasks':
      return Object.values(useAgent.getState().chats)
        .filter((c) => c.root === root)
        .map((c) => ({ id: c.id, status: c.status }))
    case 'create_agent_draft': {
      const id = useAgent.getState().newChat(root, path ? [{ rel: path, isDir: false }] : [])
      check(id)
      useAgent.getState().setChatDraft(id, { text: a.text })
      return { id, sent: false }
    }
    default:
      throw Error()
  }
}
export async function reply(req: Request) {
  try {
    const result = await execute(req)
    await api.mcpReply(req.id, result ?? {})
  } catch {
    await api
      .mcpReply(req.id, { error: 'Unavailable, denied or stale. Refresh context and retry.' })
      .catch(() => {})
  }
}
