import { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { api, errorCode, errorText, type GitGraphCommit, type GitGraphDetail, type GitGraphPage, type GitGraphRef, type GitFile, type GitActions } from '../lib/ipc'
import { useT, currentLocale } from '../i18n'
import { useGit } from '../store/git'
import { useTabs } from '../store/tabs'
import { useUi } from '../store/ui'
import { useWorkspace } from '../store/workspace'
import { gitGraphNavigation as navigation, trimGitGraphPages, prioritizeGitRefs, displayGitGraphRefs, gitGraphViewportChanged, resizeGitGraphColumn, gitGraphColumnBounds, gitGraphPaneSize, gitGraphPaneBounds, type GitGraphNavigation as ViewState } from '../lib/gitGraphState'
import { budget, lightMemory } from '../lib/memoryBudget'
import { layoutGitGraph } from '../lib/gitGraphLayout'
import { copyText } from '../lib/clipboard'
import { reportGitError } from '../lib/gitErrors'
import { Icon } from './Icon'
import { GitGraphFiles } from './GitGraphFiles'
import { useSettings } from '../store/settings'
import { GitRepositoryDialog } from './GitRepositoryDialog'
import { GitTagsDialog } from './GitTagsDialog'
import { GitActionsDialog } from './GitActionsDialog'
import { GitDialogs, type GitDialog } from './GitDialogs'
import { GitSettings } from './GitSettings'
import { runGitAction } from '../lib/gitActions'
import { GitAvatar } from './GitAvatar'
import { gitCommitDay } from '../lib/gitGraphFiles'
import { type GraphLayoutRow } from '../lib/gitGraphLayout'
import { branchMutation } from '../store/git'
import { Splitter } from './Splitter'
import { ContextMenu, type MenuItem } from './ContextMenu'
import { GitPatchPreview } from './GitPatchPreview'
import { GitBlameView } from './GitBlameView'
import { GitHistoryDialogs, type GitHistoryDialog } from './GitHistoryDialogs'
import { Checkbox } from './Checkbox'
import { Picker } from './Picker'
import { settingsInput, settingsPicker } from './SettingsControls'
import { onMemoryReclaim } from '../lib/memory'
import { listen } from '@tauri-apps/api/event'
import { openGitGT } from '../lib/gitgt'

const ROW_HEIGHT = 28
const control = `${settingsInput} h-7 shrink-0 text-xs`
const dropdown = `${settingsPicker} h-7 shrink-0 text-xs`
const iconButton = 'flex h-7 w-7 shrink-0 items-center justify-center rounded text-muted hover:bg-hover hover:text-fg disabled:opacity-40'

const graphColors = ['var(--c-accent)', 'var(--c-success)', 'var(--c-warning)', 'var(--c-fg)']
function graphTextFontSize() {
  const root = typeof document === 'undefined' ? null : getComputedStyle(document.documentElement)
  return Math.max(8, (Number.parseFloat(root?.getPropertyValue('--ui-fs') ?? '') || 13) - 2)
}
function measureGraphText(text: string, fontSize: number, weight = 400) {
  const width = Array.from(text).reduce((total, char) => total + fontSize * (
    /[^\u0000-\u00ff]/.test(char) ? 1 : /[ilI1.,:;'|!`]/.test(char) ? 0.32 : /[MW@#%&]/.test(char) ? 0.82 : 0.58
  ), 0)
  return width * (weight >= 600 ? 1.04 : 1)
}
function measureRefBadge(ref: GitGraphRef, fontSize: number) {
  const markers = [ref.ahead ? `↑${ref.ahead}` : '', ref.behind ? `↓${ref.behind}` : ''].filter(Boolean)
  return measureGraphText(ref.name, fontSize) + markers.reduce((width, marker) => width + 4 + measureGraphText(marker, fontSize, 600), 0) + 10
}
function measureOverflowBadge(count: number, fontSize: number) { return measureGraphText(`+${count}`, fontSize, 600) + 10 }
const graphDateFormatterCache = new Map<string, { full: Intl.DateTimeFormat; time: Intl.DateTimeFormat }>()
const graphDateCache = new WeakMap<GitGraphCommit, Map<string, { full: string; time: string }>>()
function graphDateLabels(commit: GitGraphCommit, locale: string, timeZone: string) {
  const cacheKey = `${locale}\0${timeZone}`
  let labels = graphDateCache.get(commit)
  const cached = labels?.get(cacheKey)
  if (cached) return cached
  let formatters = graphDateFormatterCache.get(cacheKey)
  if (!formatters) {
    formatters = {
      full: new Intl.DateTimeFormat(locale, { timeZone, year: 'numeric', month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' }),
      time: new Intl.DateTimeFormat(locale, { timeZone, hour: '2-digit', minute: '2-digit' }),
    }
    graphDateFormatterCache.set(cacheKey, formatters)
  }
  const date = new Date(commit.time * 1000)
  const result = { full: formatters.full.format(date), time: formatters.time.format(date) }
  if (!labels) { labels = new Map(); graphDateCache.set(commit, labels) }
  labels.set(cacheKey, result)
  return result
}
const GraphNode = memo(function GraphNode({ row, width, ascending, head, working = false }: { row: GraphLayoutRow; width: number; ascending: boolean; head: string; working?: boolean }) {
  const color = working ? 'var(--c-muted)' : graphColors[row.lane % graphColors.length]
  return <svg width={width} height={ROW_HEIGHT} aria-hidden="true" className="overflow-hidden"><g transform={ascending ? `translate(0 ${ROW_HEIGHT}) scale(1 -1)` : undefined}>
    {row.incoming ? <path d={`M ${12 + row.lane * 14} 0 V 14`} stroke={color} strokeWidth="1.5" /> : null}
    {row.edges.map((edge, index) => <path key={index} d={`M ${12 + edge.from * 14} ${edge.fromNode ? 14 : 0} L ${12 + edge.from * 14} 14 C ${12 + edge.from * 14} 21 ${12 + edge.to * 14} 21 ${12 + edge.to * 14} 28`} fill="none" stroke={working ? color : graphColors[edge.from % graphColors.length]} strokeWidth="1.5" strokeDasharray={edge.dashed ? '3 2' : undefined} />)}
    <circle cx={12 + row.lane * 14} cy="14" r={working || row.commit.sha === head ? 4 : 3} fill={working || row.commit.sha === head ? 'var(--c-bg)' : color} stroke={color} strokeWidth="2" />
  </g></svg>
})

function RefName({ name }: { name: string }) {
  return <span className="min-w-0 flex-1 truncate">{name}</span>
}

const RefBadge = memo(function RefBadge({ ref, current }: { ref: GitGraphRef; current: boolean }) {
  const ahead = ref.ahead ?? 0, behind = ref.behind ?? 0
  const tracking = `${ahead ? ` ↑${ahead}` : ''}${behind ? ` ↓${behind}` : ''}`
  const aheadStyle = current ? 'font-bold text-accent-fg' : 'font-semibold text-accent'
  const behindStyle = current ? 'font-bold text-accent-fg' : 'font-semibold text-warning'
  const style = ref.kind === 'local'
    ? current ? 'border-accent bg-accent text-accent-fg font-semibold' : 'border-accent/40 bg-accent/15 text-accent'
    : ref.kind === 'remote'
      ? ref.remoteHead ? 'border-accent/30 bg-accent/10 text-accent/90' : 'border-success/45 bg-success/10 text-success'
      : 'border-warning/70 bg-panel-alt/60 text-muted'
  const shrink = ref.kind === 'tag' ? 4 : ref.kind === 'remote' ? (ref.remoteHead ? 2 : 3) : current ? 0.5 : 1
  return <span title={`${ref.name}${tracking}`} style={{ flex: `0 ${shrink} auto` }} className={`inline-flex min-w-0 items-center gap-1 truncate rounded border px-1 py-px text-2xs ${style}`}><RefName name={ref.name} />{ahead ? <span className={`shrink-0 tabular-nums ${aheadStyle}`}>↑{ahead}</span> : null}{behind ? <span className={`shrink-0 tabular-nums ${behindStyle}`}>↓{behind}</span> : null}</span>
})

export function GitGraphView({ root }: { root: string }) {
  const t = useT()
  const saved = navigation.get(root)
  const graphScope = useSettings(s => s.gitGraphScope), graphRemote = useSettings(s => s.gitGraphRemote)
  const graphAscending = useSettings(s => s.gitGraphAscending), graphTags = useSettings(s => s.gitGraphTags)
  const graphScopeRef = useRef(graphScope)
  const [scope, setScopeState] = useState<ViewState['scope']>(saved?.scope === 'branch' ? 'branch' : graphScope)
  const [remote, setRemoteState] = useState(graphRemote), [ascending, setAscendingState] = useState(graphAscending), [tags, setTagsState] = useState(graphTags)
  const setScope = (next: ViewState['scope']) => {
    setScopeState(next)
    if (next === 'all' || next === 'current') useSettings.getState().patch({ gitGraphScope: next })
  }
  const setRemote = (value: boolean) => { if (value === remote) return; preserveGraphPosition(true); setRemoteState(value); useSettings.getState().patch({ gitGraphRemote: value }) }
  const setAscending = (value: boolean) => { setAscendingState(value); useSettings.getState().patch({ gitGraphAscending: value }) }
  const setTags = (value: boolean) => { if (value === tags) return; preserveGraphPosition(false); setTagsState(value); useSettings.getState().patch({ gitGraphTags: value }) }
  const [columnWidths, setColumnWidths] = useState<number[] | null>(saved?.columns?.length === 5 ? resizeGitGraphColumn(saved.columns, 0, 0) : null)
  const header = useRef<HTMLDivElement>(null)
  const [refsAvailableWidth, setRefsAvailableWidth] = useState<number | null>(null)
  const searchInput = useRef<HTMLInputElement>(null)
  const [branch, setBranch] = useState(saved?.branch ?? ''), [suspended, setSuspended] = useState(false)
  const [info, setInfo] = useState<GitGraphPage | null>(null)
  const [search, setSearch] = useState(saved?.search ?? '')
  const [selected, setSelected] = useState(saved?.selected ?? ''), [pages, setPages] = useState<GitGraphPage[]>([])
  const [loading, setLoading] = useState(false), [error, setError] = useState(''), [reload, setReload] = useState(0)
  const [detail, setDetail] = useState<GitGraphDetail | null>(null), [files, setFiles] = useState<GitFile[]>([]), [moreFiles, setMoreFiles] = useState(false)
  const [file, setFile] = useState(''), [parent, setParent] = useState<string | null>(null), [patch, setPatch] = useState(''), [diffError, setDiffError] = useState('')
  const [view, setView] = useState<'unified' | 'split' | 'blame'>('unified'), [height, setHeight] = useState(gitGraphPaneSize('history', saved?.history)), [width, setWidth] = useState(gitGraphPaneSize('detailsWidth', saved?.detailsWidth)), [filesHeight, setFilesHeight] = useState(gitGraphPaneSize('filesHeight', saved?.filesHeight))
  const [viewport, setViewport] = useState({ top: 0, height: 300 }), [menu, setMenu] = useState<{ x: number; y: number; commit: GitGraphCommit } | null>(null)
  const viewportRef = useRef(viewport)
  const [repositoryDialog, setRepositoryDialog] = useState<'push' | 'branches' | null>(null)
  const [workflowDialog, setWorkflowDialog] = useState<GitDialog | null>(null)
  const [settingsOpen, setSettingsOpen] = useState(false)
  const [actions, setActions] = useState<GitActions | null>(null), [actionsMenu, setActionsMenu] = useState<{ x: number; y: number } | null>(null), [actionsDialog, setActionsDialog] = useState(false)
  const [tagsDialog, setTagsDialog] = useState<{ browse: boolean; target?: string } | null>(null)
  const [fileMode, setFileMode] = useState<'list' | 'tree'>(saved?.fileMode ?? 'list')
  const [toolsMenu, setToolsMenu] = useState<{ x: number; y: number } | null>(null)
  const [extraRefs, setExtraRefs] = useState<{ id: string; kind: 'branch' | 'tag'; x: number; y: number; names: string } | null>(null)
  const extraRefsTimer = useRef<number | null>(null)
  const [dialog, setDialog] = useState<GitHistoryDialog | null>(null), [returnBranch, setReturnBranch] = useState(saved?.returnBranch ?? '')
  const fileDetails = useRef<HTMLDivElement>(null)
  const table = useRef<HTMLDivElement>(null), container = useRef<HTMLDivElement>(null), copyId = useRef(''), queryId = useRef(''), generation = useRef(0), filesOffset = useRef(0), filesId = useRef(''), filesVersion = useRef(0), stateRef = useRef<ViewState>(saved ?? { scope: 'all', branch: '', returnBranch: '', remote: true, ascending: false, tags: true, search: '', selected: '', offset: 0 })
  const pendingLocateSha = useRef('')
  const graphQueryRef = useRef('')
  const graphRefLayoutCache = useRef(new WeakMap<GitGraphRef[], { key: string; value: ReturnType<typeof displayGitGraphRefs> }>())
  const clearExtraRefsTimer = () => { if (extraRefsTimer.current !== null) { window.clearTimeout(extraRefsTimer.current); extraRefsTimer.current = null } }
  const showExtraRefs = (anchor: HTMLElement, hidden: GitGraphRef[], id: string, kind: 'branch' | 'tag') => {
    clearExtraRefsTimer()
    const rect = anchor.getBoundingClientRect(), width = Math.min(420, window.innerWidth - 16), height = Math.min(280, window.innerHeight - 16)
    const x = Math.max(8, Math.min(rect.left, window.innerWidth - width - 8))
    const below = rect.bottom + 6
    const y = below + height <= window.innerHeight - 8 ? below : Math.max(8, rect.top - height - 6)
    setExtraRefs({ id, kind, x, y, names: hidden.map(ref => ref.name).join('\n') })
  }
  const hideExtraRefsSoon = () => { clearExtraRefsTimer(); extraRefsTimer.current = window.setTimeout(() => setExtraRefs(null), 140) }
  useEffect(() => () => { if (extraRefsTimer.current !== null) window.clearTimeout(extraRefsTimer.current) }, [])
  const sidebarVisible = useSettings(s => s.sidebarVisible), activityView = useUi(s => s.activityView), activeRoot = useWorkspace(s => s.activeRootId)
  const commitOpen = sidebarVisible && activityView === 'git' && activeRoot === root
  const busy = useGit(s => s.busy)
  const status = useGit(s => s.statuses[root])
  const validRoot = useWorkspace(state => state.roots.some(item => item.id === root && item.isGitRepo)) && status?.isRepo !== false
  useEffect(() => { if (!validRoot) { const tabs = useTabs.getState(); const id = tabs.tabs.find(tab => tab.root === root && tab.kind === 'git-graph')?.id; if (id) void tabs.close(id, true) } }, [root, validRoot])
  useEffect(() => {
    if (graphScopeRef.current !== graphScope) {
      graphScopeRef.current = graphScope
      setScopeState(graphScope)
    }
  }, [graphScope])
  useEffect(() => setRemoteState(graphRemote), [graphRemote])
  useEffect(() => setAscendingState(graphAscending), [graphAscending])
  useEffect(() => setTagsState(graphTags), [graphTags])
  const diffEpoch = useTabs(s => s.diffEpoch[root] ?? 0) + useGit(s => s.revisions[root] ?? 0)
  const historyEpoch = useGit(s => s.historyRevisions[root] ?? 0)
  const workingDiffEpoch = selected === '*' ? diffEpoch : 0
  const pageSize = budget.gitGraphPage()
  const workingFiles = useMemo(
    () => (status
      ? [...status.conflicts, ...status.staged, ...status.changes, ...status.untracked]
        .filter((item, index, list) => list.findIndex(other => other.path === item.path) === index)
      : []),
    [status],
  )
  const hasWorking = workingFiles.length > 0
  const prevHeadRef = useRef<string | undefined>(status?.head)
  useEffect(() => {
    prevHeadRef.current = status?.head
    // Reset only when switching repositories; status?.head transitions are handled below.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [root])
  useEffect(() => {
    const head = status?.head
    if (head === undefined) return
    const previous = prevHeadRef.current
    prevHeadRef.current = head
    if (previous !== undefined && previous !== head) {
      setReload(value => value + 1)
    }
  }, [status?.head])
  const workingCommit: GitGraphCommit = { sha: '*', parents: info?.head ? [info.head] : [], subject: t('git.graph.working'), author: '', email: '', time: 0 }
  const layout = useMemo(() => {
    const commits = pages.flatMap(page => page.commits)
    const connectWorking = hasWorking && !search.trim() && !ascending && pages[0]?.offset === 0 && commits.some(commit => commit.sha === info?.head)
    return layoutGitGraph(connectWorking ? [workingCommit, ...commits] : commits, ascending, Boolean(search.trim()), ascending ? Boolean(pages.at(-1)?.hasMore) : (pages[0]?.offset ?? 0) > 0)
  }, [pages, ascending, search, hasWorking, info?.head])
  const rows = useMemo(() => layout.filter(row => row.commit.sha !== '*'), [layout])
  const rowCountRef = useRef(rows.length)
  rowCountRef.current = rows.length
  const workingRow = layout.find(row => row.commit.sha === '*') ?? { commit: workingCommit, lane: 0, incoming: false, edges: [], width: 1 }
  const metadata = info
  useEffect(() => { if (metadata?.branch) setReturnBranch(metadata.branch) }, [metadata?.branch])
  useEffect(() => {
    const sha = pendingLocateSha.current
    if (!sha || !rows.length || !scrollToCommit(sha)) return
    pendingLocateSha.current = ''
  }, [rows, hasWorking, search])
  const refs = useMemo(() => { const refs = new Map<string, GitGraphRef[]>(); for (const ref of prioritizeGitRefs(pages.flatMap(page => page.refs), remote, tags, metadata?.branch ?? '')) { const list = refs.get(ref.sha) ?? []; list.push(ref); refs.set(ref.sha, list)
  } return refs }, [pages, remote, tags, metadata?.branch])
  const selectedCommit = rows.find(row => row.commit.sha === selected)?.commit
  const scrollToCommit = (sha: string) => {
    if (sha === '*') {
      const node = table.current
      if (node && typeof node.scrollTo === 'function') node.scrollTo({ top: 0, behavior: 'smooth' })
      else if (node) node.scrollTop = 0
      setSelected('*')
      return true
    }
    const index = rows.findIndex(row => row.commit.sha === sha)
    if (index < 0) return false
    const top = (index + Number(hasWorking && !search)) * ROW_HEIGHT
    if (typeof table.current?.scrollTo === 'function') table.current.scrollTo({ top, behavior: 'smooth' })
    else if (table.current) table.current.scrollTop = top
    setSelected(sha)
    return true
  }
  function preserveGraphPosition(waitForReload: boolean) {
    const target = selected === '*' && hasWorking && !search
      ? '*'
      : rows.some(row => row.commit.sha === selected) ? selected
        : metadata?.head && rows.some(row => row.commit.sha === metadata.head) ? metadata.head
          : rows[0]?.commit.sha ?? (selected && selected !== '*' ? selected : metadata?.head ?? '')
    if (!target) return
    if (target === '*') {
      pendingLocateSha.current = ''
      setSelected('*')
      if (!waitForReload) scrollToCommit('*')
      return
    }
    setSelected(target)
    if (waitForReload) pendingLocateSha.current = target
    else if (scrollToCommit(target)) pendingLocateSha.current = ''
    else pendingLocateSha.current = target
  }
  stateRef.current = { history: height, detailsWidth: width, filesHeight, fileMode, tags, columns: columnWidths ?? undefined, scope, branch, returnBranch, remote, ascending, search, selected, offset: pages[0]?.offset ?? saved?.offset ?? 0 }
  const load = useCallback(async (offset: number, append = false, reset = false) => {
    if (suspended) return
    const version = ++generation.current
    if (queryId.current) void api.gitCancelRead(queryId.current).catch(() => {})
    const id = `graph:${crypto.randomUUID()}`; queryId.current = id
    setLoading(true); setError('')
    try {
      const page = await api.gitGraphPage(root, id, { scope, branch: scope === 'branch' ? branch : null, total: append ? info?.total : null, remote, ascending, search: search.trim(), offset, limit: pageSize,
        snapshot: append ? info?.snapshot ?? null : null, light: lightMemory() })
      if (version !== generation.current) return
      if (!append && pendingLocateSha.current) {
        const target = page.commits.find(commit => commit.sha === pendingLocateSha.current)
          ?? page.commits.find(commit => commit.sha === page.head)
          ?? page.commits[0]
        pendingLocateSha.current = target?.sha ?? ''
        if (target) setSelected(target.sha)
      }
      if (!append) setInfo({ ...page, commits: [], refs: [] })
      setPages(current => trimGitGraphPages(append ? [...current, page] : [page]))
      setSelected(current => current || page.commits.find(commit => commit.sha === page.head)?.sha || page.commits[0]?.sha || '')
      if (append && pages.length >= budget.gitGraphPages() && table.current) table.current.scrollTop = Math.max(0, table.current.scrollTop - pages[0].commits.length * ROW_HEIGHT)
      else if (!append && reset && table.current) table.current.scrollTop = 0
      if (page.branch) setReturnBranch(current => current || page.branch)
    } catch (error) { if (version === generation.current && errorCode(error) !== 'git.readCancelled') setError(errorText(error)) }
    finally { if (version === generation.current) setLoading(false) }
  }, [root, scope, branch, remote, ascending, search, pageSize, pages, info, suspended])
  useEffect(() => {
    if (suspended) return
    const graphQuery = [root, scope, branch, remote, ascending, search].join('\u0000')
    const reset = graphQueryRef.current !== graphQuery
    const timer = setTimeout(() => {
      graphQueryRef.current = graphQuery
      // Keep the last bounded page visible while a changed query is loading. The result replaces it on success.
      void load(0, false, reset)
    }, search ? 250 : 0)
    return () => { clearTimeout(timer); generation.current++; if (queryId.current) void api.gitCancelRead(queryId.current).catch(() => {}) }
    // Pages are owned by this query; loading a page must not start a new query.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [root, scope, branch, remote, ascending, search, reload, historyEpoch, suspended])
  useEffect(() => () => { if (useWorkspace.getState().roots.some(item => item.id === root)) navigation.set(root, stateRef.current); else navigation.delete(root); if (copyId.current) { void api.gitCancelRead(copyId.current).catch(() => {}); copyId.current = '' }; generation.current++; if (queryId.current) void api.gitCancelRead(queryId.current).catch(() => {}) }, [root])
  useEffect(() => {
    const jump = (event: Event) => {
      const target = (event as CustomEvent<{ root: string; sha: string; showRemote?: boolean; showTags?: boolean }>).detail;
      if (target.root !== root) return;
      pendingLocateSha.current = target.sha === '*' ? '' : target.sha
      if (target.showRemote) { setRemoteState(true); useSettings.getState().patch({ gitGraphRemote: true }) }
      if (target.showTags) { setTagsState(true); useSettings.getState().patch({ gitGraphTags: true }) }
      setSearch(target.sha === '*' ? '' : target.sha)
      setSelected(target.sha)
      setReload(value => value + 1)
    };
    window.addEventListener('git:graph-jump', jump);
    return () => window.removeEventListener('git:graph-jump', jump);
  }, [root]);
  useEffect(() => {
    const release = onMemoryReclaim(() => {
      generation.current++; filesVersion.current++; if (copyId.current) { void api.gitCancelRead(copyId.current).catch(() => {}); copyId.current = '' }
      if (queryId.current) void api.gitCancelRead(queryId.current).catch(() => {})
      if (filesId.current) void api.gitCancelRead(filesId.current).catch(() => {})
      setSuspended(document.visibilityState === 'hidden' || !document.hasFocus());
      setPages([]); clearExtraRefsTimer(); setExtraRefs(null); setMenu(null); setInfo(null); setDetail(null); setFiles([]); setPatch(''); setMoreFiles(false); setLoading(false);
      if (document.hasFocus()) setReload(value => value + 1);
    });
    const wake = () => { if (document.visibilityState !== 'hidden') setSuspended(false) };
    wake();
    window.addEventListener('focus', wake);
    document.addEventListener('visibilitychange', wake);
    window.addEventListener('pointerdown', wake, true);
    const unlisten = listen('app:shown', wake);
    return () => { release(); window.removeEventListener('focus', wake); document.removeEventListener('visibilitychange', wake); window.removeEventListener('pointerdown', wake, true); void unlisten.then(fn => fn()) };
  }, [root])
  useEffect(() => {
    const node = table.current; if (!node) return
    const observer = new ResizeObserver(() => {
      const next = { top: node.scrollTop, height: node.clientHeight }
      const changed = gitGraphViewportChanged(viewportRef.current, next, rowCountRef.current)
      viewportRef.current = next
      if (changed) setViewport(next)
    })
    observer.observe(node); return () => observer.disconnect()
  }, [])
  useEffect(() => {
    const node = header.current?.children[1] as HTMLElement | undefined
    if (!node) return
    const update = () => setRefsAvailableWidth(Math.max(0, node.getBoundingClientRect().width - 92))
    update()
    if (typeof ResizeObserver === 'undefined') return
    const observer = new ResizeObserver(update)
    observer.observe(node)
    return () => observer.disconnect()
  }, [columnWidths, validRoot])
  useEffect(() => {
    if (suspended || !selected || selected === '*') {
      setDetail(null)
      if (suspended || !selected) { setFiles([]); setFile('') }
      return
    }
    let alive = true; const id = `detail:${crypto.randomUUID()}`
    setDetail(selectedCommit ? { ...selectedCommit, authorTime: selectedCommit.time, body: '' } : null)
    setFiles([]); setFile(''); setParent(selectedCommit?.parents[0] ?? null)
    const timer = setTimeout(() => void api.gitGraphDetail(root, id, selected).then(detail => {
      if (!alive) return
      setDetail(current => current?.sha === detail.sha ? detail : current)
      if (!selectedCommit) setParent(detail.parents[0] ?? null)
    }).catch(error => { if (alive && errorCode(error) !== 'git.readCancelled') reportGitError(error, root, t('git.graph.title')) }), 100)
    return () => { alive = false; clearTimeout(timer); void api.gitCancelRead(id).catch(() => {}) }
  }, [root, selected, selectedCommit, suspended])
  useEffect(() => {
    if (suspended || selected !== '*') return
    setFiles(workingFiles)
    setFile(current => (current && workingFiles.some(item => item.path === current) ? current : workingFiles[0]?.path ?? ''))
  }, [selected, suspended, workingFiles])
  const loadFiles = useCallback(async (append = false) => {
    const sha = detail?.sha
    if (!sha || suspended) return;
    const version = ++filesVersion.current;
    if (filesId.current) void api.gitCancelRead(filesId.current).catch(() => {});
    const id = `files:${crypto.randomUUID()}`; filesId.current = id;
    const offset = append ? filesOffset.current : 0;
    try {
      const page = await api.gitGraphFiles(root, id, sha, parent, offset, pageSize);
      if (version !== filesVersion.current) return;
      filesOffset.current = offset + page.files.length;
      setFiles(current => append ? [...current, ...page.files].slice(-pageSize * budget.gitGraphPages()) : page.files);
      setMoreFiles(page.hasMore); setFile(current => current || page.files[0]?.path || '');
    } catch (error) { if (version === filesVersion.current && errorCode(error) !== 'git.readCancelled') reportGitError(error, root, t('git.graph.title')) }
  }, [root, detail?.sha, parent, pageSize, suspended, t]);
  useEffect(() => {
    const sha = detail?.sha
    if (!sha || selected === '*' || sha !== selected) {
      if (selected !== '*') { setFiles([]); setFile('') }
      setMoreFiles(false); filesOffset.current = 0
      return
    }
    setFiles([]); setFile(''); setMoreFiles(false); filesOffset.current = 0;
    void loadFiles();
    return () => { filesVersion.current++; if (filesId.current) void api.gitCancelRead(filesId.current).catch(() => {}) };
  }, [detail?.sha, loadFiles, selected]);
  useEffect(() => {
    setPatch(''); setDiffError('')
    if (suspended || !file || !selected || view === 'blame') return
    let alive = true; const id = `diff:${crypto.randomUUID()}`
    const read = selected === '*' ? api.gitDiffFull(root, file, false, true, true) : api.gitGraphDiff(root, id, selected, parent, file)
    void read.then(diff => { if (alive) { setPatch(diff.patch); if (diff.truncated) setDiffError(t('diff.previewTooLarge')); else if (diff.binary) setDiffError(t('diff.binary')) } })
      .catch(error => { if (alive && errorCode(error) !== 'git.readCancelled') setDiffError(errorText(error)) })
    return () => { alive = false; void api.gitCancelRead(id).catch(() => {}) }
  }, [root, selected, parent, file, view === 'blame', workingDiffEpoch, suspended])
  const openAction = (commit: GitGraphCommit, action: GitHistoryDialog['action']) => {
    if (!metadata || busy) return; if (metadata.branch && action !== 'return') setReturnBranch(metadata.branch);
    if (action === 'tag') { setTagsDialog({ browse: false, target: commit.sha }); setMenu(null); return }
    const ref = refs.get(commit.sha)?.find(ref => ref.kind === 'local') ?? refs.get(commit.sha)?.find(ref => ref.kind === 'remote')
    setDialog({ root, commit, action, head: metadata.head, branch: action === 'return' ? returnBranch : metadata.branch || status?.branch || '', initialName: action === 'checkout-as' && ref ? ref.kind === 'remote' ? ref.name.slice(ref.name.indexOf('/') + 1) : ref.name : '', source: action === 'checkout-as' && ref && ref.kind !== 'tag' ? { name: ref.name, kind: ref.kind } : undefined }); setMenu(null)
  }
  const graphLocale = currentLocale(), graphTimeZone = Intl.DateTimeFormat().resolvedOptions().timeZone
  const date = (commit: GitGraphCommit) => graphDateLabels(commit, graphLocale, graphTimeZone).full
  const shortDate = (commit: GitGraphCommit) => {
    const day = gitCommitDay(commit.time), labels = graphDateLabels(commit, graphLocale, graphTimeZone)
    return day ? t(`git.graph.${day}`, { time: labels.time }) : labels.full
  }
  const locateCurrentBranch = () => {
    const sha = metadata?.head
    if (!sha) return
    const index = rows.findIndex(row => row.commit.sha === sha)
    if (scope === 'all' && !search && index >= 0 && table.current) {
      const top = (index + Number(hasWorking)) * ROW_HEIGHT
      if (typeof table.current.scrollTo === 'function') table.current.scrollTo({ top, behavior: 'smooth' })
      else table.current.scrollTop = top
      setSelected(sha)
      return
    }
    pendingLocateSha.current = sha
    setScope('all')
    setBranch('')
    setSearch('')
    setSelected(sha)
    setReload(value => value + 1)
  }
  const scrollToTop = () => {
    const node = table.current
    if (node && typeof node.scrollTo === 'function') node.scrollTo({ top: 0, behavior: 'smooth' })
    else if (node) node.scrollTop = 0
  }
  const projectTool = async (action: 'remote' | 'folder' | 'terminal') => { try { if (action === 'remote') await api.gitOpenRemote(root); else if (action === 'folder') await api.gitOpenDirectory(root); else await api.gitOpenTerminal(root) } catch (error) { reportGitError(error, root, t('git.graph.title')) } }
  const resetPrimary = async () => {
    try { const preview = await api.gitReturnPreview(root, returnBranch || metadata?.branch || null); if (!await useUi.getState().confirm({ title: t('git.graph.resetPrimary'), message: t('git.graph.resetPrimaryConfirm', { branch: preview.branch }), danger: true })) return
      await branchMutation(root, 'reset-primary', () => api.gitResetReturn(root, preview), true); setReload(value => value + 1)
    } catch (error) { reportGitError(error, root, t('git.graph.resetPrimary')) }
  }
  const copyMessage = async (commit: GitGraphCommit) => {
    if (copyId.current) void api.gitCancelRead(copyId.current).catch(() => {})
    const id = `copy-message:${crypto.randomUUID()}`; copyId.current = id
    try { const message = await api.gitRebaseMessage(root, id, commit.sha); if (copyId.current === id) await copyText(message, t('git.graph.copyMessage')) }
    catch (error) { if (copyId.current === id && errorCode(error) !== 'git.readCancelled') reportGitError(error, root, t('git.graph.copyMessage')) }
    finally { if (copyId.current === id) copyId.current = '' }
  }
  const menuItems: MenuItem[] = menu ? [
    { label: t('git.graph.checkout'), disabled: Boolean(busy), onClick: () => openAction(menu.commit, 'checkout') },
    { label: t('git.checkoutAs'), disabled: Boolean(busy), onClick: () => openAction(menu.commit, 'checkout-as') },
    { label: t('git.graph.merge'), disabled: Boolean(busy) || !metadata?.branch, onClick: () => openAction(menu.commit, 'merge') },
    { label: t('git.graph.rebase'), disabled: Boolean(busy) || !metadata?.branch, onClick: () => openAction(menu.commit, 'rebase') },
    { label: t('git.graph.interactive'), disabled: Boolean(busy) || !metadata?.branch, onClick: () => openAction(menu.commit, 'interactive') },
    { type: 'separator' },
    { label: t('git.graph.tag'), disabled: Boolean(busy), onClick: () => openAction(menu.commit, 'tag') },
    { label: t('git.graph.branch'), disabled: Boolean(busy), onClick: () => openAction(menu.commit, 'branch') },
    { label: t('git.graph.reset'), danger: true, disabled: Boolean(busy) || !metadata?.branch, onClick: () => openAction(menu.commit, 'reset') },
    { label: t('git.graph.revert'), disabled: Boolean(busy), onClick: () => openAction(menu.commit, 'revert') },
    { label: t('git.graph.pick'), disabled: Boolean(busy), onClick: () => openAction(menu.commit, 'cherry-pick') },
    ...(status?.operation ? [{ type: 'separator' } as MenuItem, { label: t('git.menu.continue'), disabled: Boolean(busy), onClick: () => void useGit.getState().continueOperation(root, status.pendingMessage) }, { label: t('git.menu.abort'), danger: true, disabled: Boolean(busy), onClick: () => void useGit.getState().abortOperation(root) }] : []),
    { type: 'separator' },
    { label: t('git.graph.copy'), onClick: () => void copyText([menu.commit.subject, menu.commit.sha, `${menu.commit.author} <${menu.commit.email}>`, date(menu.commit)].join('\n'), t('git.graph.copy')) },
    { label: t('git.graph.copyMessage'), onClick: () => void copyMessage(menu.commit) },
    { label: t('git.graph.copySha'), onClick: () => void copyText(menu.commit.sha, t('git.graph.copySha')) },
    { label: t('git.graph.copyCommitId'), onClick: () => void copyText(menu.commit.sha.slice(0, 8), t('git.graph.copyCommitId')) },
  ] : []
  const start = Math.max(0, Math.floor(viewport.top / ROW_HEIGHT) - 12), end = Math.min(rows.length, Math.ceil((viewport.top + viewport.height) / ROW_HEIGHT) + 12)
  const graphWidth = useMemo(() => Math.max(76, Math.min(240, Math.max(1, ...rows.map(row => row.width)) * 14 + 20)), [rows])
  const refFontSize = graphTextFontSize()
  const refBadgeLimit = budget.gitGraphRefBadges(), refBadgeWidth = refsAvailableWidth ?? Infinity
  const graphRefLayout = (rowRefs: GitGraphRef[]) => {
    const key = `${refBadgeLimit}:${refBadgeWidth}:${refFontSize}`
    const cached = graphRefLayoutCache.current.get(rowRefs)
    if (cached?.key === key) return cached.value
    const value = displayGitGraphRefs(
      rowRefs,
      refBadgeLimit,
      refBadgeWidth,
      ref => measureRefBadge(ref, refFontSize),
      count => measureOverflowBadge(count, refFontSize),
    )
    graphRefLayoutCache.current.set(rowRefs, { key, value })
    return value
  }
  const columns = columnWidths ? columnWidths.map((width, index) => index === 4 ? `minmax(${width}px,1fr)` : `${width}px`).join(' ') : `${graphWidth}px minmax(260px,1fr) 90px 180px 170px`
  const resizeColumn = (index: number, delta: number) => setColumnWidths(current => {
    const widths = current ?? Array.from(header.current?.children ?? []).map(cell => cell.getBoundingClientRect().width)
    return resizeGitGraphColumn(widths, index, delta)
  })
  const closeDialog = useCallback(() => setDialog(null), [])
  if (!validRoot) return null
  return <div ref={container} className="absolute inset-0 flex min-h-0 flex-col bg-bg" data-git-graph>
    <div className="flex h-14 shrink-0 items-center overflow-x-auto gap-1 border-b border-line-soft bg-panel px-1">
      {[
        { label: t('git.graph.commitLabel'), icon: 'sidebar-left' as const, disabled: false, run: () => { useWorkspace.getState().setActiveRoot(root); useUi.getState().setActivityView('git'); useSettings.getState().patch({ sidebarVisible: !commitOpen }) } },
        { label: t('git.graph.pullLabel'), icon: 'git-pull' as const, disabled: Boolean(busy || status?.operation), run: () => void useGit.getState().pull(root) },
        { label: t('git.graph.pushLabel'), icon: 'git-push' as const, disabled: Boolean(busy || status?.operation), run: () => setRepositoryDialog('push') },
        { label: t('git.graph.fetchLabel'), icon: 'git-fetch' as const, disabled: Boolean(busy), run: () => void useGit.getState().fetch(root) },
        { label: t('git.graph.branchLabel'), icon: 'git' as const, disabled: Boolean(busy || status?.operation || !metadata?.head), run: () => setRepositoryDialog('branches') },
        { label: t('git.graph.stashLabel'), icon: 'git-stash' as const, disabled: Boolean(busy || status?.operation) || !hasWorking, run: () => setWorkflowDialog({ kind: 'stash', root, current: metadata?.branch ?? '' }) },
        { label: t('git.graph.resetLabel'), icon: 'rotate-ccw' as const, disabled: Boolean(busy || !metadata?.head), run: () => void resetPrimary() },
        { label: t('git.graph.refreshLabel'), icon: 'refresh' as const, disabled: loading, run: () => { setReload(value => value + 1); void useGit.getState().refresh(root, true) } },
        { label: t('git.graph.tagLabel'), icon: 'git-tag' as const, disabled: Boolean(busy || !metadata?.head), run: () => setTagsDialog({ browse: false }) },
      ].map((action, index) => <button key={action.label} className={`flex h-11 min-w-12 shrink-0 flex-col items-center justify-center gap-1 rounded px-1 hover:bg-hover hover:text-fg disabled:opacity-40 ${index === 1 || index === 4 ? 'ml-4' : ''} ${index === 0 && commitOpen ? 'bg-row-selected text-fg' : 'text-muted'}`} aria-pressed={index === 0 ? commitOpen : undefined} aria-label={action.label} data-tip={action.label} disabled={action.disabled} onClick={action.run}><Icon name={action.icon} size={22} /><span className="text-2xs leading-none">{action.label}</span></button>)}
      <div className="ml-auto flex shrink-0 items-center gap-0.5">
        <button className="flex h-7 shrink-0 items-center gap-1 rounded px-2 text-xs text-muted hover:bg-hover hover:text-fg disabled:opacity-40" aria-label={t('git.actions.title')} onClick={event => { const rect = event.currentTarget.getBoundingClientRect(); void (actions ? Promise.resolve(actions) : api.gitActions()).then(config => { setActions(config); setActionsMenu({ x: rect.left, y: rect.bottom + 4 }) }).catch(error => reportGitError(error, root, t('git.actions.title'))) }}><Icon name="play" size={13} />{t('git.actions.title')}<Icon name="chevron-down" size={10} /></button>
        <button className={iconButton} aria-label={t('git.tags.title')} data-tip={t('git.tags.title')} onClick={() => setTagsDialog({ browse: true })}><Icon name="git-tag" size={15} /></button>
        <button className={iconButton} aria-label={t('git.graph.tools')} data-tip={t('git.graph.tools')} onClick={event => { const rect = event.currentTarget.getBoundingClientRect(); setToolsMenu({ x: rect.right, y: rect.bottom + 4 }) }}><Icon name="more" size={14} /></button>
      </div>
    </div>
    <div className="flex h-10 shrink-0 items-center gap-2 overflow-x-auto border-b border-line-soft bg-panel px-1">
      <div className="relative w-[240px] flex-none">
        <input ref={searchInput} value={search} onChange={event => { setSelected(''); setSearch(event.target.value) }} placeholder={t('git.graph.search')} aria-label={t('git.graph.search')} className={`${control} pr-7`} />
        {search ? <button type="button" aria-label={t('git.graph.clearSearch')} data-tip={t('git.graph.clearSearch')} className="absolute right-1 top-1/2 flex h-5 w-5 -translate-y-1/2 items-center justify-center rounded text-muted hover:bg-hover hover:text-fg" onMouseDown={event => event.preventDefault()} onClick={() => { setSelected(''); setSearch(''); searchInput.current?.focus() }}><Icon name="close" size={12} /></button> : null}
      </div>
      <button type="button" className={iconButton} aria-label={t('git.graph.locateBranch')} data-tip={t('git.graph.locateBranch')} disabled={!metadata?.head} onClick={locateCurrentBranch}><Icon name="locate" size={15} /></button>
      <div className="ml-auto flex shrink-0 items-center gap-2">
      <button type="button" className={iconButton} aria-label={t('git.graph.backToTop')} data-tip={t('git.graph.backToTop')} onClick={scrollToTop}><Icon name="arrow-up" size={15} /></button>
      <Picker label={t('git.graph.graph')} hideLabel className={`${dropdown} max-w-[240px]`} value={scope === 'branch' ? `branch:${branch}` : scope}
        onPick={value => { if (value.startsWith('branch:')) { setSelected(''); setBranch(value.slice(7)); setScope('branch') } else { setSelected(''); setBranch(''); setScope(value as typeof scope) } }}
        options={[{ id: 'all', label: t('git.graph.all') }, { id: 'current', label: t('git.graph.current') },
          ...(metadata?.branches ?? (branch ? [branch] : [])).map(name => ({ id: `branch:${name}`, label: name, contextItems: [{ label: t('git.copyBranchName'), onClick: () => void copyText(name, t('git.copyBranchName')) }] }))]} />
      <Picker label={t('git.graph.date')} className={dropdown} hideLabel value={ascending ? 'old' : 'new'} onPick={value => setAscending(value === 'old')} options={[{ id: 'new', label: t('git.graph.newest') }, { id: 'old', label: t('git.graph.oldest') }]} />
      <label className="flex shrink-0 cursor-pointer items-center gap-1.5 whitespace-nowrap text-xs text-muted"><Checkbox label={t('git.graph.remote')} checked={remote} onChange={setRemote} />{t('git.graph.remote')}</label>
      <label className="flex shrink-0 cursor-pointer items-center gap-1.5 whitespace-nowrap text-xs text-muted"><Checkbox label={t('git.graph.tags')} checked={tags} onChange={setTags} />{t('git.graph.tags')}</label>
      </div>
    </div>
    <div className="flex min-h-[150px] flex-col" style={{ height: `${height * 100}%` }}>
      <div ref={table} className="min-h-0 flex-1 overflow-auto" onScroll={event => {
        if (extraRefs) { clearExtraRefsTimer(); setExtraRefs(null) }
        const node = event.currentTarget, next = { top: node.scrollTop, height: node.clientHeight }
        const viewportChanged = gitGraphViewportChanged(viewportRef.current, next, rows.length)
        viewportRef.current = next
        if (viewportChanged) setViewport(next)
        const last = pages.at(-1);
        if (!loading && last?.hasMore && node.scrollTop + node.clientHeight >= node.scrollHeight - ROW_HEIGHT * 6) void load(last.offset + last.commits.length, true);
      }}>
        <div className="min-w-[820px]" style={columnWidths ? { minWidth: Math.max(820, columnWidths.reduce((sum, width) => sum + width, 0)) } : undefined}>
          <div ref={header} className="sticky top-0 z-10 grid h-7 items-center border-b border-line-soft bg-panel text-2xs font-semibold text-muted" style={{ gridTemplateColumns: columns }}>{[t('git.graph.graph'), t('git.graph.message'), t('git.graph.commitId'), t('git.graph.author'), t('git.graph.date')].map((label, index) => <span key={label} className="relative min-w-0 px-2"><span className="block truncate">{label}</span>{index < 4 ? <div role="separator" aria-orientation="vertical" aria-label={t('git.graph.resizeColumn', { column: label })} aria-valuenow={columnWidths?.[index]} aria-valuemin={gitGraphColumnBounds.minWidths[index]} aria-valuemax={gitGraphColumnBounds.maxWidth} tabIndex={0} className="absolute inset-y-0 -right-1 z-20 flex w-2 justify-center outline-none focus-visible:bg-accent/30" onPointerDownCapture={event => event.currentTarget.focus()} onDoubleClick={() => setColumnWidths(null)} onKeyDown={event => { if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') { event.preventDefault(); resizeColumn(index, (event.key === 'ArrowRight' ? 1 : -1) * (event.shiftKey ? 50 : 10)) } }}><Splitter direction="v" tone="editor" onDrag={delta => resizeColumn(index, delta)} /></div> : null}</span>)}</div>
          {hasWorking && !search ? <div className={`grid h-7 cursor-pointer items-center text-xs ${selected === '*' ? 'bg-row-selected' : 'hover:bg-hover'}`} style={{ gridTemplateColumns: columns }} onClick={() => { setSelected('*'); setFiles(workingFiles); setFile(current => (current && workingFiles.some(item => item.path === current) ? current : workingFiles[0]?.path ?? '')) }}><GraphNode row={workingRow} width={columnWidths?.[0] ?? graphWidth} ascending={false} head={metadata?.head ?? ''} working /><span className="font-semibold">{workingCommit.subject}</span></div> : null}
          <div className="relative" style={{ height: rows.length * ROW_HEIGHT }}><div className="absolute inset-x-0" style={{ top: start * ROW_HEIGHT }}>
            {rows.slice(start, end).map(row => {
              const rowRefs = refs.get(row.commit.sha) ?? []
              const { visible: visibleRefs, hiddenBranches, hiddenTags } = graphRefLayout(rowRefs)
              return <div key={row.commit.sha} role="row" aria-selected={selected === row.commit.sha} tabIndex={0}
                className={`grid h-7 cursor-pointer items-center text-xs ${selected === row.commit.sha ? 'bg-row-selected text-fg' : 'text-fg/90 hover:bg-hover'} ${row.commit.sha === metadata?.head ? 'font-semibold' : ''}`} style={{ gridTemplateColumns: columns }}
                onClick={() => setSelected(row.commit.sha)} onDoubleClick={() => openAction(row.commit, 'checkout')}
                onKeyDown={event => { if (event.key === 'Enter') setSelected(row.commit.sha) }}
                onContextMenu={event => { event.preventDefault(); setSelected(row.commit.sha); setMenu({ x: event.clientX, y: event.clientY, commit: row.commit }) }}>
                <GraphNode row={row} width={columnWidths?.[0] ?? graphWidth} ascending={ascending} head={metadata?.head ?? ''} />
                {rowRefs.length ? <div className="flex min-w-0 items-center gap-1 overflow-hidden pr-2">
                  <div className="flex min-w-0 shrink items-center gap-1 overflow-hidden" style={{ flex: '0 1 auto', maxWidth: 'calc(100% - 84px)' }}>
                    {visibleRefs.map(ref => <RefBadge key={`${ref.kind}:${ref.name}`} ref={ref} current={Boolean(ref.head || (ref.kind === 'local' && ref.name === metadata?.branch))} />)}
                    {hiddenBranches.length > 0 ? <span role="note" tabIndex={0} className="shrink-0 cursor-help rounded border border-success/55 bg-success/10 px-1 text-2xs font-medium tabular-nums text-success hover:border-success/75 hover:bg-success/15 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-success" aria-label={t('git.graph.moreRefs', { count: hiddenBranches.length })} aria-describedby={extraRefs?.id === row.commit.sha && extraRefs.kind === 'branch' ? `git-ref-overflow-${row.commit.sha}-branch` : undefined} onPointerEnter={event => showExtraRefs(event.currentTarget, hiddenBranches, row.commit.sha, 'branch')} onPointerLeave={hideExtraRefsSoon} onFocus={event => showExtraRefs(event.currentTarget, hiddenBranches, row.commit.sha, 'branch')} onBlur={hideExtraRefsSoon} onKeyDown={event => { if (event.key === 'Escape') setExtraRefs(null) }}>+{hiddenBranches.length}</span> : null}
                    {hiddenTags.length > 0 ? <span role="note" tabIndex={0} className="shrink-0 cursor-help rounded border border-warning/70 bg-warning/5 px-1 text-2xs font-medium tabular-nums text-muted hover:border-warning/90 hover:bg-warning/10 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-warning" aria-label={t('git.graph.moreRefs', { count: hiddenTags.length })} aria-describedby={extraRefs?.id === row.commit.sha && extraRefs.kind === 'tag' ? `git-ref-overflow-${row.commit.sha}-tag` : undefined} onPointerEnter={event => showExtraRefs(event.currentTarget, hiddenTags, row.commit.sha, 'tag')} onPointerLeave={hideExtraRefsSoon} onFocus={event => showExtraRefs(event.currentTarget, hiddenTags, row.commit.sha, 'tag')} onBlur={hideExtraRefsSoon} onKeyDown={event => { if (event.key === 'Escape') setExtraRefs(null) }}>+{hiddenTags.length}</span> : null}
                  </div>
                  <span className="min-w-[80px] flex-1 truncate" title={row.commit.subject}>{row.commit.subject}</span>
                </div> : <span className="min-w-0 truncate" title={row.commit.subject}>{row.commit.subject}</span>}
                <span className="truncate px-2 font-mono text-muted">{row.commit.sha.slice(0, 8)}</span><span className="truncate px-2" title={`${row.commit.author} <${row.commit.email}>`}>{row.commit.author} <span className="text-muted">&lt;{row.commit.email}&gt;</span></span><span className="truncate px-2 text-muted" title={date(row.commit)}>{shortDate(row.commit)}</span>
              </div>
            })}
          </div></div>
          {error ? <div className="p-4 text-xs text-danger">{error}</div> : !loading && !rows.length ? <div className="p-4 text-xs text-muted">{t('git.graph.empty')}</div> : null}
        </div>
      </div>
      <div className="flex h-7 shrink-0 items-center gap-2 border-t border-line-soft px-3 text-2xs text-muted"><span className="tabular-nums">{pages[0]?.offset ?? 0}–{(pages[0]?.offset ?? 0) + rows.length}</span>
        {(pages[0]?.offset ?? 0) > 0 ? <button className="hover:text-fg" disabled={loading} onClick={() => void load(Math.max(0, pages[0].offset - pageSize), false, true)}>{t('git.graph.previous')}</button> : null}
        {pages.at(-1)?.hasMore ? <button className="ml-auto hover:text-fg" disabled={loading} onClick={() => void load((pages.at(-1)?.offset ?? 0) + (pages.at(-1)?.commits.length ?? 0), true)}>{loading ? t('diff.loading') : t('git.graph.more')}</button> : loading ? <span className="ml-auto">{t('diff.loading')}</span> : null}
      </div>
    </div>
    <Splitter direction="h" tone="editor" onDrag={delta => setHeight(value => gitGraphPaneSize('history', value + delta / (container.current?.clientHeight || 1)))} />
    <div className="flex min-h-0 flex-1">
      <div ref={fileDetails} className="flex min-h-0 min-w-[180px] flex-col border-r border-line-soft" style={{ width: `${width * 100}%` }}>
        <div className="flex min-h-[60px] shrink-0 flex-col" style={{ height: `${filesHeight * 100}%` }}>
          <div className="flex h-7 shrink-0 items-center border-b border-line-soft bg-panel px-2"><Picker label={t('git.graph.fileView')} hideLabel value={fileMode} onPick={value => setFileMode(value as typeof fileMode)} options={[{ id: 'list', label: t('git.graph.fileList') }, { id: 'tree', label: t('git.graph.fileTree') }]} /></div>
          <GitGraphFiles root={root} files={files} tree={fileMode === 'tree'} selected={file} onSelect={setFile} />
          {moreFiles ? <button className="shrink-0 px-3 py-1 text-left text-xs text-muted hover:text-fg" onClick={() => void loadFiles(true)}>{t('git.graph.more')}</button> : null}
        </div>
        <div role="separator" aria-orientation="horizontal" aria-label={t('git.graph.resizeFileDetails')} aria-valuenow={Math.round(filesHeight * 100)} aria-valuemin={gitGraphPaneBounds.filesHeight.min * 100} aria-valuemax={gitGraphPaneBounds.filesHeight.max * 100} tabIndex={0} className="shrink-0 outline-none focus-visible:bg-accent/30" onPointerDownCapture={event => event.currentTarget.focus()} onDoubleClick={() => setFilesHeight(gitGraphPaneSize('filesHeight'))} onKeyDown={event => { if (event.key === 'ArrowUp' || event.key === 'ArrowDown') { event.preventDefault(); setFilesHeight(value => gitGraphPaneSize('filesHeight', value + (event.key === 'ArrowDown' ? 0.03 : -0.03))) } }}><Splitter direction="h" tone="editor" onDrag={delta => setFilesHeight(value => gitGraphPaneSize('filesHeight', value + delta / (fileDetails.current?.clientHeight || 1)))} /></div>
        <div className="min-h-[40px] flex-1 select-text overflow-auto p-3 text-xs">{detail ? <><div className="mb-3 flex items-start gap-3"><GitAvatar email={detail.email} name={detail.author} /><p className="min-w-0 flex-1 break-words font-semibold">{detail.subject}</p></div><p className="break-all font-mono text-muted"><span className="text-fg">{detail.sha.slice(0, 8)}</span>{detail.sha.slice(8)}</p><p className="mt-2 break-words">{detail.author} &lt;{detail.email}&gt;</p><p className="mt-1 text-muted">{date(detail)}</p><div className="mt-2 flex flex-wrap items-center gap-1"><span className="text-muted">{t('git.graph.parent')}:</span>{detail.parents.map(sha => <button key={sha} className="font-mono text-accent hover:underline" onClick={() => { setSearch(sha); setSelected(sha) }}>{sha.slice(0, 8)}</button>)}</div><pre className="mt-3 whitespace-pre-wrap break-words font-sans">{detail.body}</pre></> : <p className="text-muted">{selected === '*' ? t('git.graph.working') : t('git.graph.select')}</p>}</div>
      </div>
      <Splitter direction="v" onDrag={delta => setWidth(value => gitGraphPaneSize('detailsWidth', value + delta / (container.current?.clientWidth || 1)))} />
      <div className="flex min-h-0 min-w-0 flex-1 flex-col"><div className="flex h-7 shrink-0 items-center gap-2 border-b border-line-soft bg-panel px-3 text-xs"><span className="min-w-0 flex-1 truncate text-muted" title={file}>{file}</span>
        {detail && detail.parents.length > 1 ? <Picker label={t('git.graph.parent')} hideLabel className={dropdown} value={parent ?? ''} onPick={setParent} options={detail.parents.map((sha, index) => ({ id: sha, label: `${index + 1}: ${sha.slice(0, 8)}` }))} /> : null}
        <Picker label={t('diff.view')} hideLabel value={view} onPick={value => setView(value as typeof view)} options={[{ id: 'unified', label: t('diff.unified') }, { id: 'split', label: t('diff.split') }, { id: 'blame', label: t('diff.blame') }]} />
      </div>{!suspended && file && view === 'blame' ? <GitBlameView root={root} rel={file} sha={selected === '*' ? null : files.find(item => item.path === file)?.status === 'D' ? parent : selected} /> : diffError ? <div className="p-4 text-xs text-danger">{diffError}</div> : <GitPatchPreview patch={patch} split={view === 'split'} />}</div>
    </div>
    {extraRefs ? createPortal(<div id={`git-ref-overflow-${extraRefs.id}-${extraRefs.kind}`} role="tooltip" className="fixed z-[var(--z-tooltip)] max-h-[280px] overflow-auto whitespace-pre-wrap break-all rounded-[var(--r-control)] border border-line-soft bg-panel-alt px-2 py-1.5 text-2xs leading-5 text-fg shadow-popup" style={{ left: extraRefs.x, top: extraRefs.y, maxWidth: Math.min(420, window.innerWidth - 16) }} onPointerEnter={clearExtraRefsTimer} onPointerLeave={hideExtraRefsSoon}>{extraRefs.names}</div>, document.body) : null}
    {toolsMenu ? (
      <ContextMenu
        x={toolsMenu.x}
        y={toolsMenu.y}
        maxHeight={Math.max(180, window.innerHeight - 16)}
        items={[
          { label: t('git.openRemote'), onClick: () => void projectTool('remote') },
          { label: t('git.settings.title'), onClick: () => setSettingsOpen(true) },
          { type: 'separator' },
          { label: t('git.graph.openGitFolder'), onClick: () => void projectTool('folder') },
          { label: t('git.graph.openGitTerminal'), onClick: () => void projectTool('terminal') },
        ]}
        footer={
          <button
            type="button"
            role="menuitem"
            onClick={() => {
              setToolsMenu(null)
              void openGitGT()
            }}
            className="flex w-full items-center justify-between gap-2 rounded-[var(--r-row)] px-2 py-1.5 text-left text-xs text-muted transition-colors duration-fast hover:bg-hover hover:text-accent"
          >
            <span className="truncate">{t('git.about.menuNotice')}</span>
            <Icon name="external" size={12} className="shrink-0" />
          </button>
        }
        onClose={() => setToolsMenu(null)}
      />
    ) : null}
    {menu ? <ContextMenu x={menu.x} y={menu.y} items={menuItems} onClose={() => setMenu(null)} /> : null}
    {actionsMenu && actions ? <ContextMenu {...actionsMenu} items={[...actions.actions.map(action => ({ label: action.name, disabled: Boolean(busy), onClick: () => { void runGitAction(root, action) } })), { type: 'separator' }, { label: t('git.actions.edit'), onClick: () => setActionsDialog(true) }]} onClose={() => setActionsMenu(null)} /> : null}
    {actionsDialog && actions ? <GitActionsDialog root={root} config={actions} onSaved={setActions} onClose={() => setActionsDialog(false)} /> : null}
    {tagsDialog && metadata ? <GitTagsDialog root={root} head={metadata.head} initialTarget={tagsDialog.target} browse={tagsDialog.browse} onClose={() => setTagsDialog(null)} onChanged={() => setReload(value => value + 1)} /> : null}
    {repositoryDialog ? <GitRepositoryDialog root={root} mode={repositoryDialog} onClose={() => setRepositoryDialog(null)} onChanged={() => setReload(value => value + 1)} /> : null}
    {workflowDialog ? <GitDialogs dialog={workflowDialog} onClose={() => setWorkflowDialog(null)} /> : null}
    {settingsOpen ? <GitSettings root={root} onClose={() => setSettingsOpen(false)} /> : null}
    {dialog ? <GitHistoryDialogs dialog={dialog} onClose={closeDialog} onChanged={() => setReload(value => value + 1)} /> : null}
  </div>
}
export default GitGraphView
