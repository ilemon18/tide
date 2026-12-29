import { useEffect, useMemo, useState } from 'react'
import { api, errorText } from '../lib/ipc'
import { lightMemory } from '../lib/memoryBudget'
import { jumpToGitCommit } from '../lib/gitGraphState'
import { useTabs } from '../store/tabs'
import { MAX_RESULTS } from '../lib/quickOpenSearch'

export type Source = 'text' | 'git' | 'chats'
export type Scope = 'all' | 'files' | 'symbols' | 'commands' | Source
export type Result = {
  id: string
  title: string
  detail: string
  run: () => unknown
  icon?: React.ReactNode
  tooltip?: string
  match?: { start: number; length: number }
}

// Rust keeps a generation watermark per window/session. Share one session across picker mounts.
let session = ''
let generation = 0

async function read(source: Source, root: string, query: string, limit: number, id: string, scan: number): Promise<Result[]> {
  if (source === 'text') {
    const page = await api.searchFiles(root, query, {
      scan: [id, scan], caseSensitive: false, regex: false, wholeWord: false, maxResults: limit,
    })
    return page.files.flatMap(({ file, matches }) => matches.map(match => ({
      id: JSON.stringify([file, match.line, match.column]),
      title: match.preview, match: { start: match.previewStart, length: match.previewLength },
      detail: file + ':' + match.line,
      run: () => useTabs.getState().openAt(root, file, match.line, match.column, match.length),
    })))
  }
  if (source === 'git') {
    const page = await api.gitGraphPage(root, id, {
      scope: 'all', remote: true, ascending: false, search: query, offset: 0, limit, snapshot: null, light: lightMemory(),
    })
    return page.commits.map(commit => ({
      id: commit.sha, title: commit.subject, detail: commit.author + ' · ' + commit.sha.slice(0, 8),
      run: () => {
        jumpToGitCommit(root, commit.sha)
        useTabs.getState().openGitGraph(root)
      },
    }))
  }
  const range = { offset: 0, limit }
  const page = await api.agentChatList(root, { query, pending: range, archived: range })
  return [...(page.pending?.chats ?? []), ...(page.archived?.chats ?? [])].slice(0, limit).map(chat => ({
    id: chat.id, title: chat.title, detail: chat.provider,
    run: async () => {
      const { useAgent } = await import('../store/agent')
      await useAgent.getState().resumeChat(chat.id, root)
    },
  }))
}

/** Each source publishes independently. Never expose a previous query while debouncing. */
export function useEverywhereResults(source: Source, root: string, lifetime: symbol | undefined, query: string, scope: Scope) {
  const limit = scope === 'all' ? 4 : MAX_RESULTS
  const request = useMemo(() => root && (query || scope === 'git' || scope === 'chats')
    ? { source, root, query, limit } : null, [source, root, lifetime, query, limit, scope])
  const [answer, setAnswer] = useState<{ request: typeof request; rows: Result[]; error?: string }>()
  useEffect(() => {
    if (!request) return
    let alive = true
    let id = ''
    let scan = 0
    const timer = window.setTimeout(() => {
      if (request.source === 'text') {
        id = session ||= crypto.randomUUID()
        scan = ++generation
      } else if (request.source === 'git') id = crypto.randomUUID()
      void read(request.source, request.root, request.query, request.limit, id, scan).then(
        rows => { if (alive) setAnswer({ request, rows }) },
        error => { if (alive) setAnswer({ request, rows: [], error: errorText(error) }) },
      )
    }, 240)
    return () => {
      alive = false
      clearTimeout(timer)
      if (!id) return
      if (request.source === 'text') void api.cancelSearch([id, scan]).catch(() => {})
      if (request.source === 'git') void api.gitCancelRead(id).catch(() => {})
    }
  }, [request])
  return answer?.request === request ? { ...answer, pending: false } : { rows: [], pending: !!request, error: undefined }
}
