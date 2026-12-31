import { IconButton } from './Button'
import { PanelError, PanelLoading } from './PanelState'
import { TideEmptyState } from './TideMark'
import { memo, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type MouseEvent, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { api, errorCode, errorText, type GitGraphCommit, type GitGraphDetail, type GitGraphPage, type GitGraphRef, type GitFile, type GitRefVisibility } from '../lib/ipc'
import { useT, currentLocale } from '../i18n'
import { useGit } from '../store/git'
import { useTabs } from '../store/tabs'
import { useUi } from '../store/ui'
import { useWorkspace } from '../store/workspace'
import { gitGraphNavigation as navigation, gitGraphJumpFilterCandidates, gitGraphJumpReferenceAllowed, jumpToGitCommit, trimGitGraphPages, prioritizeGitRefs, displayGitGraphRefs, gitGraphViewportChanged, gitGraphViewportRange, gitGraphWorkingFiles, resizeGitGraphColumn, gitGraphColumnBounds, gitGraphPaneSize, gitGraphPaneBounds, type GitGraphJumpRef, type GitGraphNavigation as ViewState } from '../lib/gitGraphState'
import { budget, lightMemory } from '../lib/memoryBudget'
import { useMemoryProfile } from '../lib/useMemoryProfile'
import { graphColumnWidthForLanes, graphLaneX, graphNodeCenterY, createGraphPathWindow, layoutGitGraphWithState, type GraphLaneSlots } from '../lib/gitGraphLayout'
import { gitLaneColor, readGitLaneForegrounds, readGitTrackingForegrounds } from '../lib/gitGraphColors'
import { copyText } from '../lib/clipboard'
import { reportGitError } from '../lib/gitErrors'
import { Icon } from './Icon'
import { GitGraphFiles } from './GitGraphFiles'
import { useSettings } from '../store/settings'
import { GitRepositoryDialog } from './GitRepositoryDialog'
import { GitTagsDialog } from './GitTagsDialog'
import { GitActionsMenuButton } from './GitActionsMenuButton'
import { GitDialogs, type GitDialog } from './GitDialogs'
import { GitAvatar } from './GitAvatar'
import { gitCommitDay } from '../lib/gitGraphFiles'
import { type GraphLayoutRow } from '../lib/gitGraphLayout'
import { branchMutation } from '../store/git'
import { Splitter } from './Splitter'
import { ContextMenu, type MenuItem } from './ContextMenu'
import { usePreviewExpansion, PreviewLimit } from './GitPreviewExpansion'
import { GitPatchPreview } from './GitPatchPreview'
import { GitBlameView } from './GitBlameView'
import { GitHistoryDialogs, type GitHistoryDialog } from './GitHistoryDialogs'
import { RefVisibilityCheckbox } from './RefVisibilityCheckbox'
import { Picker, type PickerOption } from './Picker'
import { onMemoryReclaim } from '../lib/memory'
import { listen } from '@tauri-apps/api/event'
import { openGitGT } from '../lib/gitgt'
import { isWindows } from '../lib/paths'

const ROW_HEIGHT = 28
const OVERSCAN = 12
const WINDOWS = isWindows()
const control = 'ui-field h-7 w-full shrink-0 text-xs'
const dropdown = 'ui-field ui-picker flex h-7 min-w-0 shrink-0 items-center justify-between gap-2 text-xs enabled:hover:bg-hover'
type GitGraphPageDirection = 'replace' | 'append' | 'prepend'
type HistoryFailure = {
  key: string
  message: string
  request?: [number, GitGraphPageDirection, boolean, number, boolean, boolean]
}
type GitGraphViewPage = Omit<GitGraphPage, 'layoutLanes'> & {
  layoutLanes?: GraphLaneSlots
  layoutContinuation?: boolean
  layoutAscending?: boolean
  layoutFiltered?: boolean
}
type GraphScrollAnchor = { sha: string; offset: number; center?: boolean; ready: boolean }
type GitGraphScopeLocation =
  | { kind: 'head'; expandScope?: boolean }
  | { kind: 'branch'; ref: GitGraphJumpRef }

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
const GraphCell = memo(function GraphCell() {
  return <div data-git-graph-cell aria-hidden="true" className="h-full min-w-0" />
})

const GraphLayer = memo(function GraphLayer({ rows, width, ascending, head, visibleStart, visibleEnd, showWorkingNode }: {
  rows: GraphLayoutRow[]
  width: number
  ascending: boolean
  head: string
  visibleStart: number
  visibleEnd: number
  showWorkingNode: boolean
}) {
  const pathsFor = useMemo(() => createGraphPathWindow(rows, ascending, ROW_HEIGHT), [rows, ascending])
  const paths = useMemo(
    () => pathsFor(visibleStart, visibleEnd, showWorkingNode),
    [pathsFor, visibleStart, visibleEnd, showWorkingNode],
  )
  const visibleNodes = useMemo(() => {
    const nodes = rows.slice(visibleStart, visibleEnd).map((row, index) => ({ row, index: visibleStart + index }))
    if (showWorkingNode && visibleStart === 1 && rows[0]) nodes.unshift({ row: rows[0], index: 0 })
    return nodes
  }, [rows, visibleStart, visibleEnd, showWorkingNode])
  if (!rows.length) return null
  const height = rows.length * ROW_HEIGHT
  return <div data-git-graph-layer className="pointer-events-none absolute left-0 top-0 z-0 min-w-0 overflow-hidden" style={{ width, height }}>
    <svg data-git-graph-svg width={width} height={height} aria-hidden="true" className="block overflow-hidden" strokeLinecap="round" strokeLinejoin="round">
      {paths.map(path => <path key={path.id} data-git-graph-path={path.id} d={path.d} fill="none" stroke={path.working ? 'var(--c-muted)' : gitLaneColor(path.colorLane)} strokeWidth="1.5" strokeDasharray={path.dashed ? '3 2' : undefined} />)}
      {visibleNodes.map(({ row, index }) => {
        const working = row.commit.sha === '*'
        const color = working ? 'var(--c-muted)' : gitLaneColor(row.colorLane)
        const isHead = !working && row.commit.sha === head
        return <g key={`node-${row.commit.sha}`} data-git-graph-row={row.commit.sha}>
          <circle data-git-lane={row.lane} data-git-color-lane={row.colorLane} data-git-sha={row.commit.sha} cx={graphLaneX(row.lane)} cy={index * ROW_HEIGHT + graphNodeCenterY(ROW_HEIGHT)} r={working || isHead ? 4 : 3} fill={working || isHead ? 'var(--c-bg)' : color} stroke={color} strokeWidth="2" />
        </g>
      })}
    </svg>
  </div>
})

function RefName({ name }: { name: string }) {
  return <span className="min-w-0 flex-1 truncate">{name}</span>
}

const RefBadge = memo(function RefBadge({ ref, current, lane, foreground, trackingForegrounds }: {
  ref: GitGraphRef
  current: boolean
  lane: number
  foreground: string
  trackingForegrounds: { ahead: string; behind: string }
}) {
  const t = useT()
  const ahead = ref.ahead ?? 0, behind = ref.behind ?? 0
  const tracking = [
    ahead ? t('git.graph.aheadCount', { count: ahead }) : '',
    behind ? t('git.graph.behindCount', { count: behind }) : '',
  ].filter(Boolean).join(', ')
  const laneColor = gitLaneColor(lane)
  const branch = ref.kind === 'local' || ref.kind === 'remote'
  const style = {
    flex: `0 ${ref.kind === 'tag' || ref.kind === 'remote-tag' ? 4 : ref.kind === 'remote' ? (ref.remoteHead ? 2 : 3) : current ? 0.5 : 1} auto`,
    ...(branch ? {
      '--git-ref-color': laneColor,
      '--git-ref-fg': foreground,
      color: current
        ? foreground
        : ref.kind === 'remote' && ref.remoteHead
          ? 'color-mix(in srgb, var(--git-ref-color) 65%, var(--c-fg))'
          : ref.kind === 'remote'
            ? 'color-mix(in srgb, var(--git-ref-color) 55%, var(--c-fg))'
            : 'color-mix(in srgb, var(--git-ref-color) 70%, var(--c-fg))',
      borderColor: current
        ? 'var(--git-ref-color)'
        : ref.kind === 'remote' && ref.remoteHead
          ? 'color-mix(in srgb, var(--git-ref-color) 75%, transparent)'
          : ref.kind === 'remote'
            ? 'color-mix(in srgb, var(--git-ref-color) 55%, transparent)'
            : 'color-mix(in srgb, var(--git-ref-color) 85%, transparent)',
      backgroundColor: current
        ? 'var(--git-ref-color)'
        : ref.kind === 'remote' && ref.remoteHead
          ? 'color-mix(in srgb, var(--git-ref-color) 12%, transparent)'
          : ref.kind === 'remote'
            ? 'color-mix(in srgb, var(--git-ref-color) 7%, transparent)'
            : 'color-mix(in srgb, var(--git-ref-color) 16%, transparent)',
    } : {}),
  } as CSSProperties
  const badgeStyle = ref.kind === 'tag' || ref.kind === 'remote-tag'
    ? 'border-fg/25 bg-fg/5 text-fg/70'
    : current ? 'font-semibold' : 'font-medium'
  const shrink = ref.kind === 'tag' || ref.kind === 'remote-tag' ? 4 : ref.kind === 'remote' ? (ref.remoteHead ? 2 : 3) : current ? 0.5 : 1
  return <span title={[ref.name, tracking].filter(Boolean).join(' · ')} style={{ ...style, flex: `0 ${shrink} auto` }} className={`inline-flex min-w-0 items-center gap-1 truncate rounded border px-1 py-px text-2xs ${badgeStyle}`}>
    <RefName name={ref.name} />
    {ahead ? <span title={t('git.graph.aheadCount', { count: ahead })} style={{ color: trackingForegrounds.ahead }} className="inline-flex shrink-0 items-center rounded border border-fg/25 bg-success px-1 text-2xs font-semibold tabular-nums">↑{ahead}</span> : null}
    {behind ? <span title={t('git.graph.behindCount', { count: behind })} style={{ color: trackingForegrounds.behind }} className="inline-flex shrink-0 items-center rounded border border-fg/25 bg-warning px-1 text-2xs font-semibold tabular-nums">↓{behind}</span> : null}
  </span>
})

type GraphViewport = { top: number; height: number }
type ViewportChannel = { current: GraphViewport; publish?: (next: GraphViewport) => void }

// Keep scrolling local to the virtual rows and SVG. The parent still owns paging and jump anchors.
function GraphWindow({ channel, count, children }: {
  channel: ViewportChannel
  count: number
  children: (range: { start: number; end: number }) => ReactNode
}) {
  const [viewport, setViewport] = useState(channel.current)
  useLayoutEffect(() => {
    channel.publish = setViewport
    return () => { delete channel.publish }
  }, [channel])
  return children(gitGraphViewportRange(viewport, count, ROW_HEIGHT, OVERSCAN, WINDOWS))
}

export function GitGraphView({ root }: { root: string }) {
  useMemoryProfile()
  const t = useT()
  const saved = navigation.get(root)
  const graphScope = useSettings(s => s.gitGraphScope), graphRemoteMode = useSettings(s => s.gitGraphRemoteMode ?? 'all')
  const graphAscending = useSettings(s => s.gitGraphAscending), graphTagMode = useSettings(s => s.gitGraphTagMode ?? 'all')
  const graphScopeRef = useRef(graphScope)
  const [scope, setScopeState] = useState<ViewState['scope']>(saved?.scope === 'branch' ? 'branch' : graphScope)
  const [remoteMode, setRemoteModeState] = useState<GitRefVisibility>(saved?.remoteMode ?? (saved?.remote === false ? 'none' : graphRemoteMode))
  const [ascending, setAscendingState] = useState(graphAscending), [tagMode, setTagModeState] = useState<GitRefVisibility>(saved?.tagMode ?? (saved?.tags === false ? 'none' : graphTagMode))
  const remote = remoteMode !== 'none', tags = tagMode !== 'none'
  const setScope = (next: ViewState['scope'], preservePosition = true) => {
    if (preservePosition && next !== scope) preserveGraphPosition(true)
    setScopeState(next)
    if (next === 'all' || next === 'current') useSettings.getState().patch({ gitGraphScope: next })
  }
  const setRemoteMode = (value: GitRefVisibility, preservePosition = true) => { if (value === remoteMode) return; if (preservePosition) preserveGraphPosition(true); setRemoteModeState(value); useSettings.getState().patch({ gitGraphRemote: value !== 'none', gitGraphRemoteMode: value }) }
  const setAscending = (value: boolean) => { if (value === ascending) return; preserveGraphPosition(true); setAscendingState(value); useSettings.getState().patch({ gitGraphAscending: value }) }
  const setTagMode = (value: GitRefVisibility, preservePosition = true) => { if (value === tagMode) return; if (preservePosition) preserveGraphPosition(true); setTagModeState(value); useSettings.getState().patch({ gitGraphTags: value !== 'none', gitGraphTagMode: value }) }
  const [columnWidths, setColumnWidths] = useState<number[] | null>(saved?.columns?.length === 5 ? resizeGitGraphColumn(saved.columns, 0, 0) : null)
  const header = useRef<HTMLDivElement>(null)
  const [refsAvailableWidth, setRefsAvailableWidth] = useState<number | null>(null)
  const searchInput = useRef<HTMLInputElement>(null)
  const [branch, setBranch] = useState(saved?.branch ?? ''), [suspended, setSuspended] = useState(false)
  const [info, setInfo] = useState<GitGraphPage | null>(null)
  const [search, setSearch] = useState(saved?.search ?? '')
  const [composition, setComposition] = useState<string | null>(null)
  const runPendingQuery = useRef<(() => void) | null>(null)
  const [displayedQuery, setDisplayedQuery] = useState('')
  const [selected, setSelected] = useState(saved?.selected ?? ''), [pages, setPages] = useState<GitGraphViewPage[]>([])
  const [reading, setLoading] = useState(false), [failure, setFailure] = useState<HistoryFailure | null>(null), [reload, setReload] = useState(0)
  const [loadedDetail, setDetail] = useState<GitGraphDetail | null>(null)
  const detail = loadedDetail?.sha === selected ? loadedDetail : null
  const [chosenParent, setParent] = useState<string | null>(null)
  const parent = chosenParent && detail?.parents.includes(chosenParent) ? chosenParent : detail?.parents[0] ?? null
  const [filePage, setFilePage] = useState<{ key: string; files: GitFile[]; more: boolean } | null>(null)
  const [fileError, setFileError] = useState('')
  const [readingFiles, setReadingFiles] = useState(false)
  const [chosenFile, setFile] = useState('')
  const [preview, setPreview] = useState<{ key: string; patch: string; error?: string; binary?: boolean; truncated?: boolean } | null>(null)
  const [previewRetry, setPreviewRetry] = useState(0)
  const [view, setView] = useState<'unified' | 'split' | 'blame'>('unified'), [height, setHeight] = useState(gitGraphPaneSize('history', saved?.history)), [width, setWidth] = useState(gitGraphPaneSize('detailsWidth', saved?.detailsWidth)), [filesHeight, setFilesHeight] = useState(gitGraphPaneSize('filesHeight', saved?.filesHeight))
  const [menu, setMenu] = useState<{ x: number; y: number; commit: GitGraphCommit } | null>(null)
  const viewportRef = useRef<ViewportChannel>({ current: { top: 0, height: 300 } }).current
  const [repositoryDialog, setRepositoryDialog] = useState<'push' | 'branches' | null>(null)
  const [workflowDialog, setWorkflowDialog] = useState<GitDialog | null>(null)
  const [resetMenu, setResetMenu] = useState<{ x: number; y: number } | null>(null)
  const [tagsDialog, setTagsDialog] = useState<{ browse: boolean; target?: string } | null>(null)
  const [fileMode, setFileMode] = useState<'list' | 'tree'>(saved?.fileMode ?? 'list')
  const [toolsMenu, setToolsMenu] = useState<{ x: number; y: number } | null>(null)
  const [extraRefs, setExtraRefs] = useState<{ id: string; kind: 'branch' | 'tag'; x: number; y: number; names: string } | null>(null)
  const extraRefsTimer = useRef<number | null>(null)
  const [dialog, setDialog] = useState<GitHistoryDialog | null>(null), [returnBranch, setReturnBranch] = useState(saved?.returnBranch ?? '')
  const fileDetails = useRef<HTMLDivElement>(null)
  const table = useRef<HTMLDivElement>(null), container = useRef<HTMLDivElement>(null), copyId = useRef(''), queryId = useRef(''), generation = useRef(0), filesOffset = useRef(0), filesId = useRef(''), filesVersion = useRef(0), stateRef = useRef<ViewState>(saved ?? { scope: graphScope, branch: '', returnBranch: '', remote: graphRemoteMode !== 'none', remoteMode: graphRemoteMode, ascending: graphAscending, tags: graphTagMode !== 'none', tagMode: graphTagMode, search: '', selected: '', offset: 0 })
  const pendingLocateSha = useRef(saved?.targetSha ?? '')
  const pendingExplicitLocateSha = useRef(saved?.explicitTarget ? saved.targetSha ?? '' : '')
  const pendingJumpRef = useRef<GitGraphJumpRef | null>(saved?.targetRef ?? null)
  const pendingScopeLocation = useRef<GitGraphScopeLocation | null>(null)
  const pendingGraphScroll = useRef<GraphScrollAnchor | null>(saved?.targetSha
    ? { sha: saved.targetSha, offset: 0, ready: false }
    : null)
  const pendingPrependRows = useRef<{ rows: number; generation: number } | null>(null)
  const pendingBottomScroll = useRef(false)
  const graphQueryRef = useRef('')
  const pendingBottomQueryEffect = useRef('')
  const resolvedJumpPage = useRef<{ key: string; page: GitGraphPage } | null>(null)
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
  const activityView = useUi(s => s.activityView), activeRoot = useWorkspace(s => s.activeRootId)
  const gitEnabled = useSettings(s => s.gitEnabled !== false)
  const commitOpen = gitEnabled && activityView === 'git' && activeRoot === root
  const busy = useGit(s => s.busy)
  const status = useGit(s => s.statuses[root])
  const branchState = useGit(s => s.branches[root])
  const graphThemeKey = useSettings(s => `${s.appearance}:${s.themeLight}:${s.themeDark}`)
  const laneForegrounds = useMemo(() => readGitLaneForegrounds(), [graphThemeKey])
  const trackingForegrounds = useMemo(() => readGitTrackingForegrounds(), [graphThemeKey])
  const loadBranches = useGit(s => s.loadBranches)
  const storedIdentity = useGit(s => s.identities[root]?.effective)
  const temporaryIdentity = useGit(s => s.temporaryIdentityRoot === root ? s.temporaryIdentity : null)
  const identityEmail = (temporaryIdentity?.email ?? storedIdentity?.email ?? '').trim().toLowerCase()
  const loadIdentity = useGit(s => s.loadIdentity)
  const validRoot = useWorkspace(state => state.roots.some(item => item.id === root && item.isGitRepo)) && status?.isRepo !== false
  useEffect(() => { if (!validRoot) { const tabs = useTabs.getState(); const id = tabs.tabs.find(tab => tab.root === root && tab.kind === 'git-graph')?.id; if (id) void tabs.close(id, true) } }, [root, validRoot])
  useEffect(() => { void loadBranches(root); void loadIdentity(root) }, [root, loadBranches, loadIdentity])
  useEffect(() => {
    if (graphScopeRef.current !== graphScope) {
      graphScopeRef.current = graphScope
      setScopeState(graphScope)
    }
  }, [graphScope])
  useEffect(() => setRemoteModeState(graphRemoteMode), [graphRemoteMode])
  useEffect(() => setAscendingState(graphAscending), [graphAscending])
  useEffect(() => setTagModeState(graphTagMode), [graphTagMode])
  const diffEpoch = useTabs(s => s.diffEpoch[root] ?? 0) + useGit(s => s.revisions[root] ?? 0)
  const historyEpoch = useGit(s => s.historyRevisions[root] ?? 0)
  const graphQuery = [root, scope, branch, remoteMode, tagMode, ascending, search].join('\u0000')
  const requestKey = JSON.stringify([graphQuery, reload, historyEpoch])
  const error = failure?.key === requestKey ? failure : null
  // Keep resident rows visible while typing, but never page a new query with the old snapshot.
  const outdated = requestKey !== displayedQuery
  const loading = reading || (!suspended && outdated && !error)
  const pagingBlocked = loading || !!error || suspended
  const workingDiffEpoch = selected === '*' ? diffEpoch : 0
  const pageSize = budget.gitGraphPage()
  const workingFiles = useMemo(() => status ? gitGraphWorkingFiles(status) : [], [status])
  const hasWorking = workingFiles.length > 0
  const previousGraphState = useRef({ root, head: status?.head, branch: status?.branch, ahead: status?.ahead, behind: status?.behind })
  useEffect(() => {
    previousGraphState.current = { root, head: status?.head, branch: status?.branch, ahead: status?.ahead, behind: status?.behind }
  }, [root])
  useEffect(() => {
    const current = { root, head: status?.head, branch: status?.branch, ahead: status?.ahead, behind: status?.behind }
    const previous = previousGraphState.current
    previousGraphState.current = current
    if (previous.root !== root || previous.head === undefined || current.head === undefined) return
    if (previous.head === current.head && previous.branch === current.branch) {
      // A fetch may update tracking counts while the user is reviewing an unrelated commit.
      if (previous.ahead !== current.ahead || previous.behind !== current.behind) preserveGraphPosition(true)
      return
    }
    pendingLocateSha.current = current.head
    pendingExplicitLocateSha.current = ''
    pendingJumpRef.current = null
    pendingGraphScroll.current = current.head
      ? { sha: current.head, offset: 0, ready: false }
      : null
    setSelected(current.head)
    setReload(value => value + 1)
    if (search) setSearch('')
  }, [root, status?.head, status?.branch, status?.ahead, status?.behind, search])
  const workingCommit = useMemo<GitGraphCommit>(() => ({ sha: '*', parents: info?.head ? [info.head] : [], subject: t('git.graph.working'), author: '', email: '', time: 0 }), [info?.head, t])
  const displayedAscending = pages[0]?.layoutAscending ?? ascending
  const displayedSearching = pages[0]?.layoutFiltered ?? Boolean(search.trim())
  const residentLayout = useMemo(() => {
    const commits = pages.flatMap(page => page.commits)
    const filtered = displayedSearching
    const boundaryPage = displayedAscending ? pages.at(-1) : pages[0]
    const pageLanes = boundaryPage?.layoutLanes ?? []
    const completeOldestBoundary = displayedAscending && !filtered && (pages[0]?.offset ?? 0) === 0
    const residentShas = completeOldestBoundary ? new Set(commits.map(commit => commit.sha)) : null
    const initialLanes = residentShas
      ? pageLanes.filter(lane => !lane || residentShas.has(lane.sha))
      : pageLanes
    const continuation = boundaryPage?.layoutContinuation
      ?? (displayedAscending ? Boolean(boundaryPage?.hasMore) : (boundaryPage?.offset ?? 0) > 0 && boundaryPage?.layoutLanes === undefined)
    const selectedBranchHead = scope === 'branch'
      ? branchState?.branches.find(item => item.kind === 'local' && item.name === branch)?.sha ?? ''
      : ''
    const baselineCandidate = filtered ? '' : pages[0]?.baseline ?? info?.baseline ?? (scope === 'branch' ? selectedBranchHead : info?.head ?? '')
    const baseline = baselineCandidate
    const workingScopeMatches = scope !== 'branch' || branch === info?.branch
    const workingBaselineMatches = workingScopeMatches && baseline === info?.head
    const connectWorking = hasWorking && !filtered && !displayedAscending && (pages[0]?.offset ?? 0) === 0 && Boolean(info?.head && workingBaselineMatches)
    const result = layoutGitGraphWithState(connectWorking ? [workingCommit, ...commits] : commits, displayedAscending, filtered, continuation, initialLanes, baseline)
    // A synthetic working row may reserve a lane for HEAD outside the resident history.
    const reusable = !displayedAscending && (!connectWorking || commits.some(commit => commit.sha === baseline))
    return { ...result, baseline, reusable }
  }, [pages, displayedAscending, displayedSearching, hasWorking, info?.head, info?.branch, info?.baseline, branchState, scope, branch, workingCommit])
  const layout = residentLayout.rows
  const rows = useMemo(() => layout.filter(row => row.commit.sha !== '*'), [layout])
  const renderWorking = hasWorking && !displayedSearching
  const layoutHasWorking = layout.length !== rows.length
  const workingRow = useMemo(() => layout.find(row => row.commit.sha === '*') ?? { commit: workingCommit, lane: 0, colorLane: 0, incoming: false, incomingEdges: [], edges: [], width: 1 }, [layout, workingCommit])
  const graphRows = useMemo(() => renderWorking && !layoutHasWorking ? [workingRow, ...layout] : layout, [layout, layoutHasWorking, renderWorking, workingRow])
  const rowCountRef = useRef(rows.length)
  rowCountRef.current = rows.length
  const metadata = info
  useEffect(() => { if (metadata?.branch) setReturnBranch(metadata.branch) }, [metadata?.branch])
  const scrollToGraphAnchor = useCallback((anchor: GraphScrollAnchor) => {
    const node = table.current
    if (!node) return false
    let top = anchor.offset
    if (anchor.sha !== '*') {
      const index = rows.findIndex(row => row.commit.sha === anchor.sha)
      if (index < 0) return false
      top = (index + Number(renderWorking)) * ROW_HEIGHT + (anchor.center ? -Math.max(0, (node.clientHeight - ROW_HEIGHT) / 2) : anchor.offset)
    } else if (!renderWorking) {
      return false
    }
    const nextTop = Math.max(0, top)
    if (typeof node.scrollTo === 'function') node.scrollTo({ top: nextTop, behavior: 'auto' })
    else node.scrollTop = nextTop
    const next = { top: nextTop, height: node.clientHeight }
    viewportRef.current = next
    viewportRef.publish?.(next)
    setSelected(anchor.sha)
    return true
  }, [rows, renderWorking])
  useLayoutEffect(() => {
    const anchor = pendingGraphScroll.current
    if (!anchor?.ready || !scrollToGraphAnchor(anchor)) return
    pendingGraphScroll.current = null
    if (pendingLocateSha.current === anchor.sha) {
      pendingLocateSha.current = ''
      pendingExplicitLocateSha.current = ''
      pendingJumpRef.current = null
    }
    const saved = navigation.get(root)
    if (saved?.targetSha === anchor.sha || saved?.explicitTarget) navigation.set(root, { ...saved, targetSha: undefined, targetRef: undefined, explicitTarget: false })
  }, [rows, layout, hasWorking, search, renderWorking, root, scrollToGraphAnchor])
  const refs = useMemo(() => { const refs = new Map<string, GitGraphRef[]>(); for (const ref of prioritizeGitRefs(pages.flatMap(page => page.refs), remoteMode, tagMode, metadata?.branch ?? '')) { const list = refs.get(ref.sha) ?? []; list.push(ref); refs.set(ref.sha, list)
  } return refs }, [pages, remoteMode, tagMode, metadata?.branch])
  const selectedCommit = useMemo(() => rows.find(row => row.commit.sha === selected)?.commit, [rows, selected])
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
    const top = (index + Number(renderWorking)) * ROW_HEIGHT
    if (typeof table.current?.scrollTo === 'function') table.current.scrollTo({ top, behavior: 'smooth' })
    else if (table.current) table.current.scrollTop = top
    setSelected(sha)
    return true
  }
  const beginScopeLocation = (location: GitGraphScopeLocation) => {
    const explicitTarget = pendingExplicitLocateSha.current
    if (explicitTarget) {
      // Keep a deliberate ref jump ahead of the automatic scope-tip location.
      // The new scope may reveal that ref or relax the minimum filters later.
      pendingScopeLocation.current = null
      pendingLocateSha.current = explicitTarget
      pendingGraphScroll.current = { sha: explicitTarget, offset: 0, ready: false }
      resolvedJumpPage.current = null
      setSelected(explicitTarget)
      return
    }
    pendingScopeLocation.current = location
    pendingLocateSha.current = ''
    pendingExplicitLocateSha.current = ''
    pendingJumpRef.current = null
    pendingGraphScroll.current = null
    resolvedJumpPage.current = null
    setSelected('')
  }
  function preserveGraphPosition(waitForReload: boolean, includeWorking = true) {
    if (pendingScopeLocation.current) return
    const pendingAnchor = pendingGraphScroll.current
    if (pendingLocateSha.current || (pendingAnchor && !pendingAnchor.ready)) {
      const target = pendingLocateSha.current || pendingAnchor?.sha || ''
      if (target) {
        if (!pendingAnchor || pendingAnchor.sha !== target) {
          pendingGraphScroll.current = { sha: target, offset: 0, ready: false }
        }
        setSelected(target)
      }
      return
    }
    const node = table.current
    const top = node?.scrollTop ?? 0
    const height = node?.clientHeight ?? viewportRef.current.height
    const leadingRows = Number(renderWorking)
    const selectedIndex = selected && selected !== '*'
      ? rows.findIndex(row => row.commit.sha === selected)
      : -1
    const selectedTop = (selectedIndex + leadingRows) * ROW_HEIGHT
    const selectedVisible = selectedIndex >= 0 && selectedTop + ROW_HEIGHT > top && selectedTop < top + height
    const viewportIndex = Math.max(0, Math.min(rows.length - 1, Math.floor(top / ROW_HEIGHT) - leadingRows))
    const viewportRow = rows[viewportIndex]
    const keepWorking = includeWorking && renderWorking && top < ROW_HEIGHT
    // Match GitGT's anchor priority: a selected commit stays anchored before
    // the working-tree marker is considered.
    const target = selectedIndex >= 0
      ? selected
      : keepWorking
        ? '*'
        : viewportRow?.commit.sha ?? (selected && selected !== '*' ? selected : metadata?.head ?? '')
    if (!target) return
    const anchor: GraphScrollAnchor = target === '*'
      ? { sha: '*', offset: top, ready: !waitForReload }
      : selectedIndex >= 0
        ? { sha: target, offset: selectedVisible ? top - selectedTop : 0, center: !selectedVisible, ready: !waitForReload }
        : { sha: target, offset: viewportRow ? top - (viewportIndex + leadingRows) * ROW_HEIGHT : 0, ready: !waitForReload }
    pendingGraphScroll.current = anchor
    pendingLocateSha.current = target === '*' ? '' : target
    pendingExplicitLocateSha.current = ''
    pendingJumpRef.current = null
    setSelected(target)
    if (!waitForReload && scrollToGraphAnchor(anchor)) {
      pendingGraphScroll.current = null
      pendingLocateSha.current = ''
    }
  }
  stateRef.current = { history: height, detailsWidth: width, filesHeight, fileMode, tags, tagMode, columns: columnWidths ?? undefined, scope, branch, returnBranch, remote, remoteMode, ascending, search, selected, targetSha: pendingLocateSha.current || undefined, targetRef: pendingJumpRef.current ?? undefined, explicitTarget: Boolean(pendingExplicitLocateSha.current), offset: pages[0]?.offset ?? saved?.offset ?? 0 }
  const load = useCallback(async (offset: number, direction: GitGraphPageDirection = 'replace', reset = false, limit = pageSize, returnToStart = false, returnToEnd = false) => {
    if (suspended) return
    pendingBottomScroll.current = returnToEnd
    const version = ++generation.current
    if (direction !== 'prepend') pendingPrependRows.current = null
    if (queryId.current) void api.gitCancelRead(queryId.current).catch(() => {})
    const id = `graph:${crypto.randomUUID()}`; queryId.current = id
    setLoading(true); setFailure(null)
    try {
      const extending = direction !== 'replace'
      const includeLayoutSeed = direction === 'replace' || (!ascending && direction === 'prepend') || (ascending && direction === 'append')
      const scopeLocation = direction === 'replace' ? pendingScopeLocation.current : null
      let scopeTarget = ''
      if (scopeLocation) {
        if (scopeLocation.kind === 'branch') {
          scopeTarget = branchState?.branches.find(
            item => item.kind === scopeLocation.ref.kind && item.name === scopeLocation.ref.name,
          )?.sha ?? ''
        } else {
          scopeTarget = status?.head ?? info?.head ?? ''
        }
        if (version !== generation.current) return
        pendingScopeLocation.current = null
        if (scopeTarget) {
          pendingLocateSha.current = scopeTarget
          pendingExplicitLocateSha.current = ''
          pendingJumpRef.current = null
        }
      }
      const query = { scope, branch: scope === 'branch' ? branch : null, total: extending ? info?.total : null, remote, relatedRemotes: remoteMode === 'local', tags, remoteTags: tagMode === 'all', ascending, search: search.trim(), offset, limit, toEnd: direction === 'replace' && returnToEnd,
        snapshot: extending ? info?.snapshot ?? null : null, light: lightMemory(), locate: direction === 'replace' ? pendingLocateSha.current || null : null,
        includeLocateTarget: direction === 'replace' && scope === 'all' && Boolean(pendingLocateSha.current) && pendingExplicitLocateSha.current === pendingLocateSha.current,
        includeLayoutSeed }
      const queryKey = JSON.stringify([historyEpoch, reload, query])
      const cachedJumpPage = resolvedJumpPage.current
      let page: GitGraphPage
      if (cachedJumpPage?.key === queryKey) {
        page = cachedJumpPage.page
        resolvedJumpPage.current = null
      } else {
        resolvedJumpPage.current = null
        page = await api.gitGraphPage(root, id, query)
      }
      if (version !== generation.current) return
      if (scopeLocation?.kind === 'branch') {
        // The page reads refs and history from the same snapshot. Prefer its branch baseline
        // over the cached branch list, then locate that tip when oldest-first paging omitted it.
        if (page.baseline) {
          scopeTarget = page.baseline
          pendingLocateSha.current = scopeTarget
        }
        if (scopeTarget && !page.commits.some(commit => commit.sha === scopeTarget)) {
          const branchId = `graph:${crypto.randomUUID()}`
          queryId.current = branchId
          const branchPage = await api.gitGraphPage(root, branchId, {
            ...query,
            total: null,
            snapshot: null,
            offset: 0,
            locate: scopeTarget,
            includeLayoutSeed: true,
          })
          if (version !== generation.current) return
          if (branchPage.commits.some(commit => commit.sha === scopeTarget)) page = branchPage
        }
      }
      const explicitTarget = direction === 'replace' && pendingExplicitLocateSha.current === pendingLocateSha.current
        ? pendingExplicitLocateSha.current
        : ''
      const locationTarget = scopeTarget || ''
      const targetToLocate = explicitTarget || locationTarget
      const jumpRef = explicitTarget
        ? pendingJumpRef.current ?? undefined
        : undefined
      if (targetToLocate) {
        const targetIsPresent = page.commits.some(commit => commit.sha === targetToLocate)
        const referenceIsAllowed = !jumpRef || gitGraphJumpReferenceAllowed(
          { scope, branch, remoteMode, tagMode, search: search.trim(), currentBranch: page.branch || info?.branch || '' },
          jumpRef,
          targetToLocate,
          page.refs,
        )
        if (!targetIsPresent || !referenceIsAllowed) {
          const filters = { scope, branch, remoteMode, tagMode, search: search.trim() }
          const preserveScope = scopeLocation?.kind === 'branch' || Boolean(scopeLocation && !scopeLocation.expandScope)
          for (const candidate of gitGraphJumpFilterCandidates(filters, jumpRef, preserveScope)) {
            const candidateQuery = {
              ...query,
              scope: candidate.scope,
              branch: candidate.scope === 'branch' ? candidate.branch : null,
              total: null,
              remote: candidate.remoteMode !== 'none',
              relatedRemotes: candidate.remoteMode === 'local',
              tags: candidate.tagMode !== 'none',
              remoteTags: candidate.tagMode === 'all',
              search: candidate.search,
              offset: 0,
              snapshot: null,
              locate: targetToLocate,
              includeLocateTarget: Boolean(explicitTarget) && candidate.scope === 'all',
              includeLayoutSeed: true,
            }
            const candidateId = `graph:${crypto.randomUUID()}`
            queryId.current = candidateId
            const candidatePage = await api.gitGraphPage(root, candidateId, candidateQuery)
            if (version !== generation.current) return
            if (!candidatePage.commits.some(commit => commit.sha === targetToLocate)) continue
            if (jumpRef && !gitGraphJumpReferenceAllowed(
              { ...candidate, currentBranch: candidatePage.branch || info?.branch || '' },
              jumpRef,
              targetToLocate,
              candidatePage.refs,
            )) continue

            resolvedJumpPage.current = {
              key: JSON.stringify([historyEpoch, reload, candidateQuery]),
              page: candidatePage,
            }
            if (explicitTarget) {
              navigation.set(root, {
                ...stateRef.current,
                scope: candidate.scope,
                branch: candidate.branch,
                remote: candidate.remoteMode !== 'none',
                remoteMode: candidate.remoteMode,
                tags: candidate.tagMode !== 'none',
                tagMode: candidate.tagMode,
                search: candidate.search,
                selected: explicitTarget,
                targetSha: explicitTarget,
                targetRef: jumpRef,
                explicitTarget: true,
              })
            } else {
              pendingLocateSha.current = targetToLocate
              pendingExplicitLocateSha.current = ''
              pendingJumpRef.current = null
            }
            setScope(candidate.scope, false)
            setBranch(candidate.branch)
            setRemoteMode(candidate.remoteMode, false)
            setTagMode(candidate.tagMode, false)
            setSearch(candidate.search)
            return
          }
        }
      }
      const selectedBranchTip = scope === 'branch'
        ? page.baseline || branchState?.branches.find(item =>
          (item.kind === 'local' && item.name === branch) ||
          (item.kind === 'remote' && `refs/remotes/${item.name}` === branch),
        )?.sha || ''
        : ''
      const carriedTarget = pendingLocateSha.current || pendingGraphScroll.current?.sha || ''
      const filteredTip = scope === 'branch' ? selectedBranchTip : page.head || info?.head || ''
      if (
        direction === 'replace' &&
        !search.trim() &&
        !explicitTarget &&
        carriedTarget &&
        carriedTarget !== '*' &&
        !page.commits.some(commit => commit.sha === carriedTarget) &&
        filteredTip &&
        filteredTip !== carriedTarget &&
        !page.commits.some(commit => commit.sha === filteredTip)
      ) {
        // A prior viewport anchor may be outside the new revision set. Locate
        // this scope's tip so oldest-first history does not stay on the oldest page.
        const locateId = `graph:${crypto.randomUUID()}`
        queryId.current = locateId
        const branchPage = await api.gitGraphPage(root, locateId, { ...query, locate: filteredTip, includeLocateTarget: false })
        if (version !== generation.current) return
        if (branchPage.commits.some(commit => commit.sha === filteredTip)) page = branchPage
      }
      let initialHeadTarget = ''
      if (
        direction === 'replace' &&
        !pendingLocateSha.current &&
        !pendingGraphScroll.current &&
        ascending &&
        offset === 0 &&
        !returnToEnd &&
        !search.trim() &&
        !returnToStart
      ) {
        initialHeadTarget = scope === 'branch'
          ? page.baseline || selectedBranchTip || page.head
          : page.head
        if (initialHeadTarget && !page.commits.some(commit => commit.sha === initialHeadTarget)) {
          const locateId = `graph:${crypto.randomUUID()}`
          queryId.current = locateId
          const locatedPage = await api.gitGraphPage(root, locateId, { ...query, locate: initialHeadTarget })
          if (version !== generation.current) return
          if (locatedPage.commits.some(commit => commit.sha === initialHeadTarget)) page = locatedPage
        }
      }
      if (direction === 'prepend') {
        const boundary = pages[0]?.offset ?? offset + limit
        let cursor = page.offset + page.commits.length
        while (cursor < boundary && page.commits.length > 0) {
          const partLimit = Math.min(pageSize, boundary - cursor)
          const partId = `graph:${crypto.randomUUID()}`
          queryId.current = partId
          const part = await api.gitGraphPage(root, partId, { ...query, includeLayoutSeed: false, offset: cursor, limit: partLimit })
          if (version !== generation.current) return
          if (part.offset !== cursor || !part.commits.length) break
          const partRows = part.commits.length
          page = trimGitGraphPages([{
            ...page,
            commits: [...page.commits, ...part.commits],
            refs: [...page.refs, ...part.refs],
            hasMore: part.hasMore,
          }], 'start')[0]
          cursor += partRows
        }
        if (cursor !== boundary) return
      }
      if (direction === 'replace') {
        const anchor = pendingGraphScroll.current
        if (anchor?.sha === '*') {
          pendingGraphScroll.current = { ...anchor, ready: true }
        } else {
          const requested = pendingLocateSha.current || anchor?.sha || initialHeadTarget
          const branchBaseline = scope === 'branch'
            ? page.commits.find(commit => commit.sha === page.baseline)?.sha
              ?? selectedBranchTip
            : ''
          const branchBaselineCommit = branchBaseline
            ? page.commits.find(commit => commit.sha === branchBaseline)
            : undefined
          const target = (requested && page.commits.find(commit => commit.sha === requested))
            ?? branchBaselineCommit
            ?? page.commits.find(commit => commit.sha === page.head)
            ?? page.commits[0]
          if (target && (requested || anchor || pendingLocateSha.current)) {
            pendingLocateSha.current = target.sha
            if (pendingExplicitLocateSha.current !== target.sha) {
              pendingExplicitLocateSha.current = ''
              pendingJumpRef.current = null
            }
            pendingGraphScroll.current = {
              sha: target.sha,
              offset: anchor?.sha === target.sha ? anchor.offset : 0,
              center: anchor?.sha === target.sha ? anchor.center : false,
              ready: true,
            }
            setSelected(target.sha)
          } else if (!page.commits.length && (anchor || pendingLocateSha.current)) {
            pendingLocateSha.current = ''
            pendingExplicitLocateSha.current = ''
            pendingJumpRef.current = null
            pendingGraphScroll.current = null
            setSelected('')
            const saved = navigation.get(root)
            if (saved?.explicitTarget) navigation.set(root, { ...saved, targetSha: undefined, targetRef: undefined, explicitTarget: false })
          }
        }
      }
      const { layoutSeed, layoutLanes: serverLayoutLanes, ...pageWithoutSeed } = page
      let layoutPage: GitGraphViewPage = {
        ...pageWithoutSeed,
        layoutAscending: ascending,
        layoutFiltered: Boolean(search.trim()),
      }
      const layoutSeedCount = ascending
        ? Math.max(0, (page.total ?? page.offset + page.commits.length) - page.offset - page.commits.length)
        : page.offset
      const pageBaseline = page.baseline ?? info?.baseline ?? info?.head ?? ''
      if (layoutSeed !== undefined) {
        const seedCommits: GitGraphCommit[] = layoutSeed.map(commit => ({ ...commit, subject: '', author: '', email: '', time: 0 }))
        const seeded = layoutGitGraphWithState(seedCommits, false, Boolean(search.trim()), false, [], search.trim() ? '' : pageBaseline)
        layoutPage = { ...layoutPage, layoutLanes: seeded.lanes, layoutContinuation: false }
      } else if (serverLayoutLanes !== undefined) {
        layoutPage = { ...layoutPage, layoutLanes: serverLayoutLanes, layoutContinuation: false }
      } else if (!ascending && page.offset === 0) {
        layoutPage = { ...layoutPage, layoutLanes: [], layoutContinuation: false }
      } else if (!ascending && direction === 'append' && pages.length > 0) {
        const firstPage = pages[0]
        const initial = firstPage.layoutLanes ?? []
        const continues = firstPage.layoutContinuation ?? (firstPage.offset > 0 && firstPage.layoutLanes === undefined)
        const filtered = Boolean(search.trim())
        const baseline = filtered ? '' : firstPage.baseline ?? info?.baseline ?? info?.head ?? ''
        const preceding = residentLayout.reusable && filtered === displayedSearching && baseline === residentLayout.baseline
          ? residentLayout
          : layoutGitGraphWithState(pages.flatMap(resident => resident.commits), false, filtered, continues, initial, baseline)
        layoutPage = { ...layoutPage, layoutLanes: preceding.lanes, layoutContinuation: continues }
      } else if (includeLayoutSeed) {
        layoutPage = { ...layoutPage, layoutLanes: [], layoutContinuation: layoutSeedCount > 0 }
      }
      if (direction === 'replace') {
        setDisplayedQuery(requestKey)
        setInfo({ ...pageWithoutSeed, commits: [], refs: [] })
      }
      if (direction === 'prepend') {
        pendingPrependRows.current = { rows: page.commits.length, generation: version }
      }
      setPages(current => direction === 'prepend'
        ? trimGitGraphPages([layoutPage, ...current], 'start')
        : direction === 'append' ? trimGitGraphPages([...current, layoutPage]) : [layoutPage])
      if (direction === 'replace' && !page.commits.length) setSelected('')
      else setSelected(current => returnToEnd
        ? page.commits.at(-1)?.sha ?? ''
        : current || page.commits.find(commit => commit.sha === page.head)?.sha || page.commits[0]?.sha || '')
      if (direction === 'append' && pages.length >= budget.gitGraphPages() && table.current) {
        table.current.scrollTop = Math.max(0, table.current.scrollTop - pages[0].commits.length * ROW_HEIGHT)
      } else if (direction === 'replace' && reset && !pendingGraphScroll.current && !returnToEnd && table.current) {
        table.current.scrollTop = 0
        const next = { top: 0, height: table.current.clientHeight }
        viewportRef.current = next
        viewportRef.publish?.(next)
      }
      if (page.branch) setReturnBranch(current => current || page.branch)
    } catch (error) {
      if (version !== generation.current) return
      if (returnToEnd) pendingBottomScroll.current = false
      if (errorCode(error) !== 'git.readCancelled') {
        setFailure({
          key: requestKey, message: errorText(error),
          request: errorCode(error) === 'git.graphChanged' ? undefined : [offset, direction, reset, limit, returnToStart, returnToEnd],
        })
      }
    }
    finally { if (version === generation.current) setLoading(false) }
  }, [root, scope, branch, remote, remoteMode, tags, tagMode, ascending, search, pageSize, pages, residentLayout, displayedSearching, info, suspended, hasWorking, branchState, status?.head, status?.branch, reload, historyEpoch])
  const loadPreviousPage = () => {
    const first = pages[0]
    if (pagingBlocked || !first || first.offset <= 0) return
    const offset = Math.max(0, first.offset - pageSize)
    void load(offset, 'prepend', false, first.offset - offset)
  }
  useEffect(() => {
    if (suspended) return
    const reset = graphQueryRef.current !== graphQuery
    const run = () => {
      clearTimeout(timer)
      runPendingQuery.current = null
      if (pendingBottomQueryEffect.current === requestKey) {
        pendingBottomQueryEffect.current = ''
        graphQueryRef.current = graphQuery
        return
      }
      if (pendingBottomQueryEffect.current) pendingBottomQueryEffect.current = ''
      graphQueryRef.current = graphQuery
      // Keep the last bounded page visible while a changed query is loading. The result replaces it on success.
      void load(0, 'replace', reset)
    }
    const timer = setTimeout(run, search ? 250 : 0)
    runPendingQuery.current = run
    return () => { clearTimeout(timer); runPendingQuery.current = null; generation.current++; if (queryId.current) void api.gitCancelRead(queryId.current).catch(() => {}) }
    // Pages are owned by this query; loading a page must not start a new query.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [root, scope, branch, remoteMode, tagMode, ascending, search, reload, historyEpoch, suspended])
  useEffect(() => () => { if (useWorkspace.getState().roots.some(item => item.id === root)) navigation.set(root, stateRef.current); else navigation.delete(root); resolvedJumpPage.current = null; if (copyId.current) { void api.gitCancelRead(copyId.current).catch(() => {}); copyId.current = '' }; generation.current++; if (queryId.current) void api.gitCancelRead(queryId.current).catch(() => {}) }, [root])
  useEffect(() => {
    const jump = (event: Event) => {
      const target = (event as CustomEvent<{ root: string; sha: string; ref?: GitGraphJumpRef }>).detail;
      if (target.root !== root) return;
      pendingScopeLocation.current = null
      pendingLocateSha.current = target.sha === '*' ? '' : target.sha
      pendingExplicitLocateSha.current = target.sha === '*' ? '' : target.sha
      pendingJumpRef.current = target.sha === '*' ? null : target.ref ?? null
      pendingGraphScroll.current = { sha: target.sha, offset: 0, ready: false }
      resolvedJumpPage.current = null
      navigation.set(root, {
        ...stateRef.current,
        selected: target.sha,
        targetSha: target.sha === '*' ? undefined : target.sha,
        targetRef: target.sha === '*' ? undefined : target.ref,
        explicitTarget: target.sha !== '*',
      })
      setSelected(target.sha)
      setReload(value => value + 1)
    };
    window.addEventListener('git:graph-jump', jump);
    return () => window.removeEventListener('git:graph-jump', jump);
  }, [root]);
  useEffect(() => {
    const release = onMemoryReclaim(level => {
      // An idle window can still be visible. Release the mounted graph only when hidden.
      if (level !== 'hidden') return
      generation.current++; filesVersion.current++; if (copyId.current) { void api.gitCancelRead(copyId.current).catch(() => {}); copyId.current = '' }
      if (queryId.current) void api.gitCancelRead(queryId.current).catch(() => {})
      if (filesId.current) void api.gitCancelRead(filesId.current).catch(() => {})
      setSuspended(document.visibilityState === 'hidden' || !document.hasFocus());
      setPages([]); clearExtraRefsTimer(); setExtraRefs(null); setMenu(null); setInfo(null); setDetail(null); setFilePage(null); setPreview(null); setLoading(false);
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
      const changed = gitGraphViewportChanged(viewportRef.current, next, rowCountRef.current, ROW_HEIGHT, OVERSCAN, WINDOWS)
      viewportRef.current = next
      if (changed) viewportRef.publish?.(next)
    })
    observer.observe(node); return () => observer.disconnect()
  }, [])
  useLayoutEffect(() => {
    const pending = pendingPrependRows.current
    if (!pending) return
    pendingPrependRows.current = null
    const node = table.current
    if (pending.generation !== generation.current || !node) return
    node.scrollTop += pending.rows * ROW_HEIGHT
    const next = { top: node.scrollTop, height: node.clientHeight }
    viewportRef.current = next
    viewportRef.publish?.(next)
  }, [pages])
  useLayoutEffect(() => {
    if (!pendingBottomScroll.current) return
    pendingBottomScroll.current = false
    const node = table.current
    if (!node) return
    node.scrollTop = Math.max(0, node.scrollHeight - node.clientHeight)
    const next = { top: node.scrollTop, height: node.clientHeight }
    viewportRef.current = next
    viewportRef.publish?.(next)
  }, [pages])
  useEffect(() => {
    const node = header.current?.children[1] as HTMLElement | undefined
    if (!node) return
    const update = () => setRefsAvailableWidth(Math.max(0, node.getBoundingClientRect().width - 92))
    update()
    if (typeof ResizeObserver === 'undefined') return
    const observer = new ResizeObserver(update)
    observer.observe(node)
    return () => observer.disconnect()
  }, [validRoot])
  useEffect(() => {
    setParent(null)
    if (suspended || !selected || selected === '*') {
      setDetail(null)
      return
    }
    let alive = true; const id = `detail:${crypto.randomUUID()}`
    setDetail(current => current?.sha === selected ? current : null)
    const timer = setTimeout(() => void api.gitGraphDetail(root, id, selected).then(detail => {
      if (alive && detail.sha === selected) setDetail(detail)
    }).catch(error => { if (alive && errorCode(error) !== 'git.readCancelled') reportGitError(error, root, t('git.graph.title')) }), 100)
    return () => { alive = false; clearTimeout(timer); void api.gitCancelRead(id).catch(() => {}) }
  }, [root, selected, suspended])
  useEffect(() => {
    if (suspended || !selected || selected === '*' || selectedCommit?.sha !== selected) return
    setDetail(current => current?.sha === selected ? current : { ...selectedCommit, authorTime: selectedCommit.time, body: '' })
  }, [selected, selectedCommit, suspended])
  // Never request the previous file at a new revision while its own list is loading.
  const fileKey = JSON.stringify([root, selected, parent])
  const currentPage = filePage?.key === fileKey ? filePage : null
  const files = selected === '*' ? workingFiles : currentPage?.files ?? []
  const file = useMemo(() => files.some(item => item.path === chosenFile)
    ? chosenFile : files[0]?.path ?? '', [files, chosenFile])
  const loadFiles = useCallback(async (append = false) => {
    const sha = detail?.sha
    if (!sha || suspended) return
    const version = ++filesVersion.current
    if (filesId.current) void api.gitCancelRead(filesId.current).catch(() => {})
    const id = `files:${crypto.randomUUID()}`
    filesId.current = id
    const offset = append ? filesOffset.current : 0
    setReadingFiles(true)
    setFileError('')
    try {
      const page = await api.gitGraphFiles(root, id, sha, parent, offset, pageSize)
      if (version !== filesVersion.current) return
      filesOffset.current = offset + page.files.length
      setFilePage(current => ({
        key: fileKey, more: page.hasMore,
        files: append && current?.key === fileKey
          ? [...current.files, ...page.files].slice(-pageSize * budget.gitGraphPages()) : page.files,
      }))
    } catch (error) {
      if (version === filesVersion.current && errorCode(error) !== 'git.readCancelled') setFileError(errorText(error))
    } finally {
      if (version === filesVersion.current) setReadingFiles(false)
    }
  }, [root, detail?.sha, parent, pageSize, suspended, fileKey])
  useEffect(() => {
    setFilePage(null)
    setFile('')
    setFileError('')
    setReadingFiles(false)
    filesOffset.current = 0
    if (!detail?.sha || suspended) return
    void loadFiles()
    return () => { filesVersion.current++; if (filesId.current) void api.gitCancelRead(filesId.current).catch(() => {}) }
  }, [detail?.sha, loadFiles, suspended])
  const expansion = usePreviewExpansion(JSON.stringify([root, selected, parent, file, suspended]))
  const previewKey = JSON.stringify([root, selected, parent, file, expansion.expanded])
  const { patch = '', truncated, binary, error: diffError = '' } = preview?.key === previewKey ? preview : {}
  useEffect(() => {
    if (suspended || !file || !selected || view === 'blame') {
      setPreview(null)
      return
    }
    let alive = true; const id = `diff:${crypto.randomUUID()}`
    const read = selected === '*' ? api.gitDiffFull(root, file, false, true, true, ...expansion.args) : api.gitGraphDiff(root, id, selected, parent, file, ...expansion.args)
    void read.then(diff => {
      if (!alive) return
      setPreview({ key: previewKey, patch: diff.patch, truncated: diff.truncated, binary: diff.binary })
    }).catch(error => {
      if (alive && errorCode(error) !== 'git.readCancelled') {
        setPreview({ key: previewKey, patch: '', error: errorText(error) })
      }
    })
    return () => { alive = false; void api.gitCancelRead(id).catch(() => {}) }
  }, [root, selected, parent, file, view === 'blame', workingDiffEpoch, suspended, previewKey, previewRetry])
  const openAction = (commit: GitGraphCommit, action: GitHistoryDialog['action']) => {
    if (!metadata || busy) return; if (metadata.branch && action !== 'return') setReturnBranch(metadata.branch);
    if (action === 'tag') { setTagsDialog({ browse: false, target: commit.sha }); setMenu(null); return }
    const ref = refs.get(commit.sha)?.find(ref => ref.kind === 'local') ?? refs.get(commit.sha)?.find(ref => ref.kind === 'remote')
    setDialog({ root, commit, action, head: metadata.head, branch: action === 'return' ? returnBranch : metadata.branch || status?.branch || '', initialName: action === 'checkout-as' && ref ? ref.kind === 'remote' ? ref.name.slice(ref.name.indexOf('/') + 1) : ref.name : '', source: action === 'checkout-as' && ref && (ref.kind === 'local' || ref.kind === 'remote') ? { name: ref.name, kind: ref.kind } : undefined }); setMenu(null)
  }
  const graphLocale = currentLocale()
  const [graphTimeZone, setGraphTimeZone] = useState(() => Intl.DateTimeFormat().resolvedOptions().timeZone)
  useEffect(() => {
    const refresh = () => setGraphTimeZone(Intl.DateTimeFormat().resolvedOptions().timeZone)
    window.addEventListener('focus', refresh)
    return () => window.removeEventListener('focus', refresh)
  }, [])
  const date = useCallback((commit: GitGraphCommit) => graphDateLabels(commit, graphLocale, graphTimeZone).full, [graphLocale, graphTimeZone])
  const shortDate = (commit: GitGraphCommit) => {
    const day = gitCommitDay(commit.time), labels = graphDateLabels(commit, graphLocale, graphTimeZone)
    return day ? t(`git.graph.${day}`, { time: labels.time }) : labels.full
  }
  const clearSearchAndLocateHead = () => {
    setComposition(null)
    beginScopeLocation({
      kind: 'head',
      expandScope: true,
    })
    setSearch('')
  }
  const changeSearch = (value: string) => {
    if (value === search) return
    if (!value) return clearSearchAndLocateHead()
    pendingScopeLocation.current = null
    preserveGraphPosition(true, !value.trim())
    setSearch(value)
  }
  const retryHistory = () => {
    if (!error) return
    if (error.request) void load(...error.request)
    else {
      preserveGraphPosition(true)
      setReload(value => value + 1)
    }
  }
  const locateSearchResult = (sha: string) => {
    pendingScopeLocation.current = null
    pendingLocateSha.current = sha
    pendingExplicitLocateSha.current = ''
    pendingJumpRef.current = null
    pendingGraphScroll.current = { sha, offset: 0, ready: false }
    resolvedJumpPage.current = null
    setSelected('')
    setSearch('')
  }
  const locateCurrentBranch = () => {
    const sha = metadata?.head
    if (!sha) return
    if (scrollToCommit(sha)) return
    jumpToGitCommit(root, sha)
  }
  const scrollToTop = () => {
    const node = table.current
    if (!node || loading) return
    pendingScopeLocation.current = null
    pendingGraphScroll.current = null
    pendingLocateSha.current = ''
    pendingExplicitLocateSha.current = ''
    pendingJumpRef.current = null
    if ((pages[0]?.offset ?? 0) > 0) {
      setSelected('')
      void load(0, 'replace', true, pageSize, true)
      return
    }
    if (typeof node.scrollTo === 'function') node.scrollTo({ top: 0, behavior: 'smooth' })
    else node.scrollTop = 0
    const next = { top: 0, height: node.clientHeight }
    viewportRef.current = next
    viewportRef.publish?.(next)
  }
  const scrollToBottom = () => {
    const node = table.current
    if (!node || loading || suspended) return
    pendingBottomQueryEffect.current = requestKey
    graphQueryRef.current = graphQuery
    pendingScopeLocation.current = null
    pendingGraphScroll.current = null
    pendingLocateSha.current = ''
    pendingExplicitLocateSha.current = ''
    pendingJumpRef.current = null
    setSelected('')
    void load(0, 'replace', true, pageSize, false, true)
  }
  const projectTool = async (action: 'remote' | 'folder' | 'terminal') => { try { if (action === 'remote') await api.gitOpenRemote(root); else if (action === 'folder') await api.gitOpenDirectory(root); else await api.gitOpenTerminal(root) } catch (error) { reportGitError(error, root, t('git.graph.title')) } }
  const undoLastCommit = () => useGit.getState().undoLastCommit(root)
  const openResetMenu = (event: MouseEvent<HTMLButtonElement>) => {
    const rect = event.currentTarget.getBoundingClientRect()
    setResetMenu({ x: rect.left, y: rect.bottom + 4 })
  }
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
    { label: t('git.graph.merge'), tone: 'info', disabled: Boolean(busy) || !metadata?.branch, onClick: () => openAction(menu.commit, 'merge') },
    { label: t('git.graph.rebase'), tone: 'info', disabled: Boolean(busy) || !metadata?.branch, onClick: () => openAction(menu.commit, 'rebase') },
    { label: t('git.graph.interactive'), tone: 'info', disabled: Boolean(busy) || !metadata?.branch, onClick: () => openAction(menu.commit, 'interactive') },
    { type: 'separator' },
    { label: t('git.graph.tag'), disabled: Boolean(busy), onClick: () => openAction(menu.commit, 'tag') },
    { label: t('git.graph.branch'), disabled: Boolean(busy), onClick: () => openAction(menu.commit, 'branch') },
    { label: t('git.graph.reset'), danger: true, disabled: Boolean(busy) || !metadata?.branch, onClick: () => openAction(menu.commit, 'reset') },
    { label: t('git.graph.revert'), disabled: Boolean(busy), onClick: () => openAction(menu.commit, 'revert') },
    { label: t('git.graph.pick'), tone: 'success', disabled: Boolean(busy), onClick: () => openAction(menu.commit, 'cherry-pick') },
    ...(status?.operation ? [{ type: 'separator' } as MenuItem, { label: t('git.menu.continue'), disabled: Boolean(busy), onClick: () => void useGit.getState().continueOperation(root, status.pendingMessage) }, { label: t('git.menu.abort'), danger: true, disabled: Boolean(busy), onClick: () => void useGit.getState().abortOperation(root) }] : []),
    { type: 'separator' },
    { label: t('git.graph.copy'), onClick: () => void copyText([menu.commit.subject, menu.commit.sha, `${menu.commit.author} <${menu.commit.email}>`, date(menu.commit)].join('\n'), t('git.graph.copy')) },
    { label: t('git.graph.copyMessage'), onClick: () => void copyMessage(menu.commit) },
    { label: t('git.graph.copySha'), onClick: () => void copyText(menu.commit.sha, t('git.graph.copySha')) },
    { label: t('git.graph.copyCommitId'), onClick: () => void copyText(menu.commit.sha.slice(0, 8), t('git.graph.copyCommitId')) },
  ] : []
  const allLabel = t('git.graph.all'), relatedLabel = t('git.graph.related'), currentLabel = t('git.graph.current')
  const copyBranchLabel = t('git.copyBranchName')
  const branches = branchState?.branches, fallbackBranches = metadata?.branches
  const graphBranchOptions = useMemo(() => {
    const upstreamNames = new Set<string>()
    const options: PickerOption[] = [
      { id: 'all', label: allLabel },
      { id: 'related', label: relatedLabel },
      { id: 'current', label: currentLabel },
    ]
    const add = (name: string, remote: boolean) => {
      const option = {
        id: remote ? `branch:refs/remotes/${name}` : `branch:${name}`,
        label: name,
        contextItems: [{ label: copyBranchLabel, onClick: () => void copyText(name, copyBranchLabel) }],
      }
      options.push(option)
    }
    if (!branches) {
      for (const name of fallbackBranches ?? (branch ? [branch] : [])) add(name, false)
    } else {
      for (const item of branches) {
        if (item.kind !== 'local') continue
        add(item.name, false)
        if (item.upstream) upstreamNames.add(item.upstream)
      }
      for (const item of branches) {
        if (item.kind === 'remote' && upstreamNames.has(item.name)) add(item.name, true)
      }
    }
    return options
  }, [branches, fallbackBranches, branch, allLabel, relatedLabel, currentLabel, copyBranchLabel])
  const graphScopeValue = scope === 'branch' ? `branch:${branch}` : scope === 'all' && remoteMode === 'local' ? 'related' : scope
  const graphScopeTip = useMemo(() => graphBranchOptions.find(option => option.id === graphScopeValue)?.label ?? branch,
    [graphBranchOptions, graphScopeValue, branch])
  const graphWidth = useMemo(() => graphColumnWidthForLanes(Math.max(1, ...rows.map(row => row.width))), [rows])
  const refFontSize = useSettings(state => Math.max(8, (state.uiFontSize || 13) - 2))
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
  const selectedDetails = useMemo(() => detail ? (
    <>
      <div className="mb-3 flex items-start gap-3"><GitAvatar email={detail.email} name={detail.author} /><p className="min-w-0 flex-1 break-words font-semibold">{detail.subject}</p></div>
      <p className="break-all font-mono text-muted"><span className="text-fg">{detail.sha.slice(0, 8)}</span>{detail.sha.slice(8)}</p>
      <p className={`mt-2 break-words ${identityEmail && detail.email.trim().toLowerCase() === identityEmail ? 'font-semibold text-accent' : ''}`}>{detail.author} &lt;{detail.email}&gt;</p>
      <p className="mt-1 text-muted">{date(detail)}</p>
      <div className="mt-2 flex flex-wrap items-center gap-1"><span className="text-muted">{t('git.graph.parent')}:</span>{detail.parents.map(sha => <button key={sha} className="font-mono text-accent hover:underline" onClick={() => { pendingLocateSha.current = sha; pendingGraphScroll.current = { sha, offset: 0, ready: false }; setSearch(''); setSelected(sha); setReload(value => value + 1) }}>{sha.slice(0, 8)}</button>)}</div>
      <pre className="mt-3 whitespace-pre-wrap break-words font-sans">{detail.body}</pre>
    </>
  ) : null, [detail, identityEmail, date, t])
  if (!validRoot) return null
  return <div ref={container} className="absolute inset-0 flex min-h-0 flex-col bg-bg" data-git-graph>
    <div className="flex h-14 shrink-0 items-center overflow-x-auto gap-1 border-b border-line-soft bg-panel px-1">
      {[
        { label: t('git.graph.commitLabel'), icon: 'sidebar-left' as const, disabled: !gitEnabled, run: () => { useWorkspace.getState().setActiveRoot(root); useUi.getState().setActivityView('git') } },
        { label: t('git.graph.pullLabel'), icon: 'git-pull' as const, disabled: Boolean(busy || status?.operation), run: () => void useGit.getState().pull(root) },
        { label: t('git.graph.pushLabel'), icon: 'git-push' as const, disabled: Boolean(busy || status?.operation), run: () => setRepositoryDialog('push') },
        { label: t('git.graph.fetchLabel'), icon: 'git-fetch' as const, disabled: Boolean(busy), run: () => void useGit.getState().fetch(root) },
        { label: t('git.graph.branchLabel'), icon: 'git' as const, disabled: Boolean(busy || status?.operation || !metadata?.head), run: () => setRepositoryDialog('branches') },
        { label: t('git.graph.stashLabel'), icon: 'git-stash' as const, disabled: Boolean(busy || status?.operation) || !hasWorking, run: () => setWorkflowDialog({ kind: 'stash', root, current: metadata?.branch ?? '' }) },
        { label: t('git.graph.resetLabel'), icon: 'rotate-ccw' as const, disabled: Boolean(busy || !metadata?.head), run: () => {} },
        { label: t('git.graph.refreshLabel'), icon: 'refresh' as const, disabled: loading, run: () => { setReload(value => value + 1); void useGit.getState().refresh(root, true) } },
        { label: t('git.graph.tagLabel'), icon: 'git-tag' as const, disabled: Boolean(busy || !metadata?.head), run: () => setTagsDialog({ browse: false }) },
      ].map((action, index) => <button key={action.label} className={`flex h-11 min-w-12 shrink-0 flex-col items-center justify-center gap-1 rounded px-1 hover:bg-hover hover:text-fg disabled:opacity-40 ${index === 1 || index === 4 ? 'ml-4' : ''} ${index === 0 && commitOpen ? 'bg-row-selected text-fg' : 'text-muted'}`} aria-pressed={index === 0 ? commitOpen : undefined} aria-label={action.label} data-tip={action.label} disabled={action.disabled} onClick={event => action.label === t('git.graph.resetLabel') ? openResetMenu(event) : action.run()}><Icon name={action.icon} size={22} /><span className="text-2xs leading-none">{action.label}</span></button>)}
      <div className="ml-auto flex shrink-0 items-center gap-0.5">
        <GitActionsMenuButton root={root} />
        <IconButton size="sm" label={t('git.graph.stashLabel')} disabled={Boolean(busy)} onClick={() => setWorkflowDialog({ kind: 'popStash', root, current: metadata?.branch ?? '' })}><Icon name="git-stash" size={15} /></IconButton>
        <IconButton size="sm" label={t('git.tags.title')} onClick={() => setTagsDialog({ browse: true })}><Icon name="git-tag" size={15} /></IconButton>
        <IconButton size="sm" label={t('git.graph.tools')} onClick={event => { const rect = event.currentTarget.getBoundingClientRect(); setToolsMenu({ x: rect.right, y: rect.bottom + 4 }) }}><Icon name="more" /></IconButton>
      </div>
    </div>
    <div className="flex min-h-10 shrink-0 items-center gap-2 overflow-x-auto border-b border-line-soft bg-panel px-2 py-1" style={{ containerType: 'inline-size' }}>
      <div className="relative min-w-[120px] max-w-[280px] flex-[0_1_clamp(120px,22cqi,280px)]">
        <input ref={searchInput} value={composition ?? search} maxLength={512}
          onCompositionStart={event => setComposition(event.currentTarget.value)}
          onCompositionEnd={event => { setComposition(null); changeSearch(event.currentTarget.value) }}
          onChange={event => composition !== null ? setComposition(event.target.value) : changeSearch(event.target.value)}
          onKeyDown={event => {
            if (event.nativeEvent.isComposing || event.keyCode === 229 || composition !== null) return
            if (event.key === 'Enter') {
              event.preventDefault()
              if (error) retryHistory()
              else runPendingQuery.current?.()
            } else if (event.key === 'Escape' && search) {
              event.preventDefault()
              event.stopPropagation()
              clearSearchAndLocateHead()
            }
          }}
          placeholder={t('git.graph.search')} aria-label={t('git.graph.search')} aria-busy={loading}
          data-tip={search || t('git.graph.search')} autoComplete="off" autoCorrect="off" autoCapitalize="none"
          spellCheck={false} className={`${control} pr-7 ${loading && search ? 'pl-6' : ''}`} />
        {loading && search && <span className="pointer-events-none absolute inset-y-0 left-1.5 flex items-center text-accent">
          <Icon name="spinner" size={13} className="motion-safe:animate-spin" />
        </span>}
        {search ? <button type="button" aria-label={t('git.graph.clearSearch')} data-tip={t('git.graph.clearSearch')} className="absolute right-1 top-1/2 flex h-5 w-5 -translate-y-1/2 items-center justify-center rounded text-muted hover:bg-hover hover:text-fg" onMouseDown={event => event.preventDefault()} onClick={() => { clearSearchAndLocateHead(); searchInput.current?.focus() }}><Icon name="close" size={12} /></button> : null}
      </div>
      <IconButton size="sm" label={t('git.graph.locateBranch')} disabled={!metadata?.head} onClick={locateCurrentBranch}><Icon name="locate" size={15} /></IconButton>
      <IconButton size="sm" label={t('git.graph.backToTop')} disabled={pagingBlocked} onClick={scrollToTop}><Icon name="arrow-up" size={15} /></IconButton>
      <div className="ml-auto flex shrink-0 items-center gap-1.5">
        <Picker label={t('git.graph.graph')} hideLabel className={`${dropdown} w-[clamp(120px,16cqi,190px)] !min-w-[120px] !max-w-[190px]`} tip={graphScopeTip} value={graphScopeValue}
          onPick={value => {
            let nextScope: ViewState['scope'] = scope
            let nextBranch = branch
            let nextRemoteMode = remoteMode
            let location: GitGraphScopeLocation
            if (value.startsWith('branch:')) {
              nextBranch = value.slice(7)
              nextScope = 'branch'
              const isRemote = nextBranch.startsWith('refs/remotes/')
              location = {
                kind: 'branch',
                ref: {
                  name: isRemote ? nextBranch.slice('refs/remotes/'.length) : nextBranch,
                  kind: isRemote ? 'remote' : 'local',
                },
              }
            } else {
              nextBranch = ''
              nextScope = value === 'related' ? 'all' : value as ViewState['scope']
              if (value === 'related' || value === 'all') nextRemoteMode = value === 'related' ? 'local' : 'all'
              location = {
                kind: 'head',
                expandScope: true,
              }
            }
            const sameScopeQuery = scope === nextScope && branch === nextBranch && remoteMode === nextRemoteMode
            beginScopeLocation(location)
            setBranch(nextBranch)
            setScope(nextScope, false)
            if (remoteMode !== nextRemoteMode) setRemoteMode(nextRemoteMode, false)
            if (sameScopeQuery) setReload(revision => revision + 1)
          }} options={graphBranchOptions} />
        <RefVisibilityCheckbox label={t('git.graph.remote')} value={remoteMode} onChange={setRemoteMode} />
        <RefVisibilityCheckbox label={t('git.graph.tags')} value={tagMode} onChange={setTagMode} />
      </div>
    </div>
    <div className="flex min-h-[150px] flex-col" style={{ height: `${height * 100}%` }}>
      {error && <div className="max-h-[40%] shrink-0 overflow-auto px-3 py-1">
        <PanelError message={error.message} onRetry={retryHistory} />
      </div>}
      <div ref={table} aria-busy={loading} className={`min-h-0 flex-1 overflow-auto ${!rows.length ? 'flex flex-col' : ''}`} onScroll={event => {
        if (extraRefs) { clearExtraRefsTimer(); setExtraRefs(null) }
        const node = event.currentTarget, next = { top: node.scrollTop, height: node.clientHeight }
        const viewportChanged = gitGraphViewportChanged(viewportRef.current, next, rows.length, ROW_HEIGHT, OVERSCAN, WINDOWS)
        viewportRef.current = next
        if (viewportChanged) viewportRef.publish?.(next)
        const first = pages[0]
        const last = pages.at(-1)
        if (!pagingBlocked && first && first.offset > 0 && next.top <= ROW_HEIGHT * 6) loadPreviousPage()
        else if (!pagingBlocked && last?.hasMore && next.top + next.height >= node.scrollHeight - ROW_HEIGHT * 6) void load(last.offset + last.commits.length, 'append')
      }}>
        <div className="min-w-[820px] shrink-0" style={columnWidths ? { minWidth: Math.max(820, columnWidths.reduce((sum, width) => sum + width, 0)) } : undefined}>
          <div ref={header} role="row" className="sticky top-0 z-10 grid h-7 items-center border-b border-line-soft bg-panel text-2xs font-semibold text-muted" style={{ gridTemplateColumns: columns }}>{[t('git.graph.graph'), t('git.graph.message'), t('git.graph.commitId'), t('git.graph.author'), t('git.graph.date')].map((label, index) => <span key={label} role="columnheader" aria-sort={index === 4 ? (ascending ? 'ascending' : 'descending') : undefined} className={`relative min-w-0 ${index === 4 ? 'h-full p-0' : 'px-2'}`}>{index === 4 ? <button type="button" className="absolute inset-0 flex min-w-0 items-center justify-between gap-1 rounded px-2 text-left text-muted hover:bg-hover hover:text-fg focus-visible:outline focus-visible:outline-1 focus-visible:outline-accent" aria-label={t(ascending ? 'git.graph.oldest' : 'git.graph.newest')} data-tip={t(ascending ? 'git.graph.oldest' : 'git.graph.newest')} onClick={() => setAscending(!ascending)}><span className="min-w-0 truncate" title={label}>{label}</span><Icon name={ascending ? 'arrow-down' : 'arrow-up'} /></button> : <span className="block truncate">{label}</span>}{index < 4 ? <div role="separator" aria-orientation="vertical" aria-label={t('git.graph.resizeColumn', { column: label })} aria-valuenow={columnWidths?.[index]} aria-valuemin={gitGraphColumnBounds.minWidths[index]} aria-valuemax={gitGraphColumnBounds.maxWidth} tabIndex={0} className="absolute inset-y-0 -right-1 z-20 flex w-2 justify-center outline-none focus-visible:bg-accent/30" onPointerDownCapture={event => event.currentTarget.focus()} onDoubleClick={() => setColumnWidths(null)} onKeyDown={event => { if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') { event.preventDefault(); resizeColumn(index, (event.key === 'ArrowRight' ? 1 : -1) * (event.shiftKey ? 50 : 10)) } }}><Splitter direction="v" tone="editor" onDrag={delta => resizeColumn(index, delta)} /></div> : null}</span>)}</div>
          <div className="relative" style={{ height: (renderWorking ? ROW_HEIGHT : 0) + rows.length * ROW_HEIGHT }}>
          {renderWorking ? <div data-git-working-row role="row" className={`grid h-7 cursor-pointer items-center text-xs ${selected === '*' ? 'bg-row-selected' : 'hover:bg-hover'}`} style={{ gridTemplateColumns: columns }} onClick={() => setSelected('*')}><GraphCell /><span className="font-semibold">{workingCommit.subject}</span></div> : null}
          <GraphWindow channel={viewportRef} count={rows.length}>{({ start, end }) => <>
            <div className="relative" style={{ height: rows.length * ROW_HEIGHT }}><div className="absolute inset-x-0" style={{ top: start * ROW_HEIGHT }}>
              {rows.slice(start, end).map(row => {
                const rowRefs = refs.get(row.commit.sha) ?? []
                const showDetachedHead = row.commit.sha === metadata?.head && !metadata?.branch && !rowRefs.some(ref => ref.name === 'HEAD')
                const displayedRefs: GitGraphRef[] = showDetachedHead
                  ? [{ name: 'HEAD', kind: 'local', sha: row.commit.sha, head: true, ahead: 0, behind: 0 }, ...rowRefs]
                  : rowRefs
                const isCurrentAuthor = Boolean(identityEmail && row.commit.email.trim().toLowerCase() === identityEmail)
                const { visible: visibleRefs, hiddenBranches, hiddenTags } = graphRefLayout(displayedRefs)
                return <div key={row.commit.sha} role="row" aria-current={row.commit.sha === metadata?.head ? 'true' : undefined} aria-selected={selected === row.commit.sha} tabIndex={0}
                  className={`grid h-7 cursor-pointer items-center text-xs ${selected === row.commit.sha ? 'bg-row-selected text-fg' : 'text-fg/90 hover:bg-hover'} ${row.commit.sha === metadata?.head ? 'font-semibold' : ''}`} style={{ gridTemplateColumns: columns }}
                  onClick={() => setSelected(row.commit.sha)} onDoubleClick={() => { if (!outdated) displayedSearching ? locateSearchResult(row.commit.sha) : openAction(row.commit, 'checkout') }}
                  onKeyDown={event => {
                    if (event.target !== event.currentTarget || event.nativeEvent.isComposing) return
                    if (event.key === 'Enter' || event.key === ' ') {
                      event.preventDefault()
                      setSelected(row.commit.sha)
                    }
                  }}
                  onContextMenu={event => { event.preventDefault(); setSelected(row.commit.sha); setMenu({ x: event.clientX, y: event.clientY, commit: row.commit }) }}>
                  <GraphCell />
                  {displayedRefs.length ? <div className="flex min-w-0 items-center gap-1 overflow-hidden pr-2">
                    <div className="flex min-w-0 shrink items-center gap-1 overflow-hidden" style={{ flex: '0 1 auto', maxWidth: 'calc(100% - 84px)' }}>
                      {visibleRefs.map(ref => <RefBadge
                        key={`${ref.kind}:${ref.name}`}
                        ref={ref}
                        current={ref.kind === 'local' && Boolean(ref.head || ref.name === metadata?.branch)}
                        lane={row.colorLane}
                        foreground={laneForegrounds[row.colorLane % laneForegrounds.length]}
                        trackingForegrounds={trackingForegrounds}
                      />)}
                      {hiddenBranches.length > 0 ? <span role="note" tabIndex={0} className="shrink-0 cursor-help rounded border border-success/55 bg-success/10 px-1 text-2xs font-medium tabular-nums text-success hover:border-success/75 hover:bg-success/15 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-success" aria-label={t('git.graph.moreRefs', { count: hiddenBranches.length })} aria-describedby={extraRefs?.id === row.commit.sha && extraRefs.kind === 'branch' ? `git-ref-overflow-${row.commit.sha}-branch` : undefined} onPointerEnter={event => showExtraRefs(event.currentTarget, hiddenBranches, row.commit.sha, 'branch')} onPointerLeave={hideExtraRefsSoon} onFocus={event => showExtraRefs(event.currentTarget, hiddenBranches, row.commit.sha, 'branch')} onBlur={hideExtraRefsSoon} onKeyDown={event => { if (event.key === 'Escape') setExtraRefs(null) }}>+{hiddenBranches.length}</span> : null}
                      {hiddenTags.length > 0 ? <span role="note" tabIndex={0} className="shrink-0 cursor-help rounded border border-warning/70 bg-warning/5 px-1 text-2xs font-medium tabular-nums text-muted hover:border-warning/90 hover:bg-warning/10 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-warning" aria-label={t('git.graph.moreRefs', { count: hiddenTags.length })} aria-describedby={extraRefs?.id === row.commit.sha && extraRefs.kind === 'tag' ? `git-ref-overflow-${row.commit.sha}-tag` : undefined} onPointerEnter={event => showExtraRefs(event.currentTarget, hiddenTags, row.commit.sha, 'tag')} onPointerLeave={hideExtraRefsSoon} onFocus={event => showExtraRefs(event.currentTarget, hiddenTags, row.commit.sha, 'tag')} onBlur={hideExtraRefsSoon} onKeyDown={event => { if (event.key === 'Escape') setExtraRefs(null) }}>+{hiddenTags.length}</span> : null}
                    </div>
                    <span className="min-w-[80px] flex-1 truncate" title={row.commit.subject}>{row.commit.subject}</span>
                  </div> : <span className="min-w-0 truncate" title={row.commit.subject}>{row.commit.subject}</span>}
                  <span className="truncate px-2 font-mono text-muted">{row.commit.sha.slice(0, 8)}</span><span className={`truncate px-2 ${isCurrentAuthor ? 'font-semibold text-accent' : ''}`} title={`${row.commit.author} <${row.commit.email}>`}>{row.commit.author} <span className={isCurrentAuthor ? 'text-accent/75' : 'text-muted'}>&lt;{row.commit.email}&gt;</span></span><span className="truncate px-2 text-muted" title={date(row.commit)}>{shortDate(row.commit)}</span>
                </div>
              })}
            </div>
            </div>
            <GraphLayer rows={graphRows} width={columnWidths?.[0] ?? graphWidth} ascending={displayedAscending} head={metadata?.head ?? ''} visibleStart={start + Number(renderWorking)} visibleEnd={end + Number(renderWorking)} showWorkingNode={renderWorking} />
          </>}</GraphWindow>
          </div>
        </div>
        {!error && pages.length > 0 && !rows.length && !renderWorking && (
          <TideEmptyState className="sticky left-0" label={t('git.graph.empty')} />
        )}
      </div>
      <div className="flex h-7 shrink-0 items-center gap-2 border-t border-line-soft px-3 text-2xs text-muted"><span className="tabular-nums">{rows.length ? (pages[0]?.offset ?? 0) + 1 : 0}–{(pages[0]?.offset ?? 0) + rows.length}</span>
        {(pages[0]?.offset ?? 0) > 0 ? <button className="hover:text-fg" disabled={pagingBlocked} onClick={() => { pendingLocateSha.current = ''; pendingExplicitLocateSha.current = ''; pendingJumpRef.current = null; pendingGraphScroll.current = null; setSelected(''); const offset = Math.max(0, pages[0].offset - pageSize); void load(offset, 'replace', true, pages[0].offset - offset) }}>{t('git.graph.previous')}</button> : null}
        {pages.some(page => page.commits.length > 0) ? <><IconButton size="sm" className="ml-auto" label={t('git.graph.backToBottom')} disabled={pagingBlocked} onClick={scrollToBottom}><Icon name="arrow-down" size={13} /></IconButton>{pages.at(-1)?.hasMore ? <button className="hover:text-fg" disabled={pagingBlocked} onClick={() => void load((pages.at(-1)?.offset ?? 0) + (pages.at(-1)?.commits.length ?? 0), 'append')}>{loading ? t('diff.loading') : t('git.graph.more')}</button> : loading ? <span>{t('diff.loading')}</span> : null}</> : loading ? <span className="ml-auto">{t('diff.loading')}</span> : null}
      </div>
    </div>
    <Splitter direction="h" tone="editor" resize={{ label: t('layout.resize', { panel: t('git.graph.title') }), value: height * 100, reset: () => setHeight(gitGraphPaneSize('history')) }} onDrag={delta => setHeight(value => gitGraphPaneSize('history', value + delta / (container.current?.clientHeight || 1)))} />
    <div className="flex min-h-0 flex-1">
      <div ref={fileDetails} className="flex min-h-0 min-w-[180px] flex-col border-r border-line-soft" style={{ width: `${width * 100}%` }}>
        <div className="flex min-h-[60px] shrink-0 flex-col" style={{ height: `${filesHeight * 100}%` }}>
          <div className="flex h-7 shrink-0 items-center border-b border-line-soft bg-panel px-2"><Picker label={t('git.graph.fileView')} hideLabel value={fileMode} onPick={value => setFileMode(value as typeof fileMode)} options={[{ id: 'list', label: t('git.graph.fileList') }, { id: 'tree', label: t('git.graph.fileTree') }]} /></div>
          <GitGraphFiles root={root} revision={fileKey} files={files} tree={fileMode === 'tree'} selected={file} onSelect={setFile} />
          {fileError ? <div className="max-h-full overflow-auto px-3 py-1">
            <PanelError message={fileError} onRetry={() => void loadFiles(!!currentPage)} />
          </div> : currentPage?.more ? (
            <button className="shrink-0 px-3 py-1 text-left text-xs text-muted hover:text-fg" disabled={readingFiles}
              onClick={() => void loadFiles(true)}>{readingFiles ? t('common.loading') : t('git.graph.more')}</button>
          ) : readingFiles ? <PanelLoading /> : null}
        </div>
        <div role="separator" aria-orientation="horizontal" aria-label={t('git.graph.resizeFileDetails')} aria-valuenow={Math.round(filesHeight * 100)} aria-valuemin={gitGraphPaneBounds.filesHeight.min * 100} aria-valuemax={gitGraphPaneBounds.filesHeight.max * 100} tabIndex={0} className="shrink-0 outline-none focus-visible:bg-accent/30" onPointerDownCapture={event => event.currentTarget.focus()} onDoubleClick={() => setFilesHeight(gitGraphPaneSize('filesHeight'))} onKeyDown={event => { if (event.key === 'ArrowUp' || event.key === 'ArrowDown') { event.preventDefault(); setFilesHeight(value => gitGraphPaneSize('filesHeight', value + (event.key === 'ArrowDown' ? 0.03 : -0.03))) } }}><Splitter direction="h" tone="editor" onDrag={delta => setFilesHeight(value => gitGraphPaneSize('filesHeight', value + delta / (fileDetails.current?.clientHeight || 1)))} /></div>
        <div className="min-h-[40px] flex-1 select-text overflow-auto p-3 text-xs">{detail ? selectedDetails : selected === '*' ? <p className="text-muted">{t('git.graph.working')}</p> : <TideEmptyState className="h-full" label={t('git.graph.select')} />}</div>
      </div>
      <Splitter direction="v" resize={{ label: t('layout.resize', { panel: t('git.graph.title') }), value: width * 100, reset: () => setWidth(gitGraphPaneSize('detailsWidth')) }} onDrag={delta => setWidth(value => gitGraphPaneSize('detailsWidth', value + delta / (container.current?.clientWidth || 1)))} />
      <div className="flex min-h-0 min-w-0 flex-1 flex-col"><div className="flex h-7 shrink-0 items-center gap-2 border-b border-line-soft bg-panel px-3 text-xs"><span className="min-w-0 flex-1 truncate text-muted" title={file}>{file}</span>
        {detail && detail.parents.length > 1 ? <Picker label={t('git.graph.parent')} hideLabel className={dropdown} value={parent ?? ''} onPick={setParent} options={detail.parents.map((sha, index) => ({ id: sha, label: `${index + 1}: ${sha.slice(0, 8)}` }))} /> : null}
        <Picker label={t('diff.view')} hideLabel value={view} onPick={value => setView(value as typeof view)} options={[{ id: 'unified', label: t('diff.unified') }, { id: 'split', label: t('diff.split') }, { id: 'blame', label: t('diff.blame') }]} />
      </div>{!suspended && file && view === 'blame' ? <GitBlameView root={root} rel={file} sha={selected === '*' ? null : files.find(item => item.path === file)?.status === 'D' ? parent : selected} />
        : file && preview?.key !== previewKey ? <PanelLoading label={t('diff.loading')} />
        : truncated ? <PreviewLimit expansion={expansion} />
        : binary ? <div className="p-4 text-xs text-muted">{t('diff.binary')}</div>
        : diffError ? <div className="overflow-auto p-4"><PanelError message={diffError} onRetry={() => {
          setPreview(null)
          setPreviewRetry(value => value + 1)
        }} /></div>
        : <GitPatchPreview patch={patch} expansion={expansion} split={view === 'split'} />}</div>
    </div>
    {extraRefs ? createPortal(<div id={`git-ref-overflow-${extraRefs.id}-${extraRefs.kind}`} role="tooltip" className="fixed z-[var(--z-tooltip)] max-h-[280px] overflow-auto whitespace-pre-wrap break-all rounded-[var(--r-control)] border border-line-soft bg-panel-alt px-2 py-1.5 text-2xs leading-5 text-fg shadow-popup" style={{ left: extraRefs.x, top: extraRefs.y, maxWidth: Math.min(420, window.innerWidth - 16) }} onPointerEnter={clearExtraRefsTimer} onPointerLeave={hideExtraRefsSoon}>{extraRefs.names}</div>, document.body) : null}
    {toolsMenu ? (
      <ContextMenu
        x={toolsMenu.x}
        y={toolsMenu.y}
        maxHeight={Math.max(180, window.innerHeight - 16)}
        items={[
          { label: t('git.openRemote'), onClick: () => void projectTool('remote') },
          { label: t('git.settings.title'), onClick: () => useTabs.getState().openGitSettings(root) },
          { type: 'separator' },
          { label: t('git.graph.resetPrimary'), danger: true, disabled: Boolean(busy || !metadata?.head), onClick: () => void resetPrimary() },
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
    {resetMenu ? <ContextMenu x={resetMenu.x} y={resetMenu.y} items={[
      { label: t('git.undoLastCommit'), disabled: Boolean(busy || !metadata?.head), onClick: () => void undoLastCommit() },
      { label: t('git.resetAll'), danger: true, disabled: Boolean(busy || !metadata?.head), onClick: () => void useGit.getState().resetAll(root) },
    ]} onClose={() => setResetMenu(null)} /> : null}
    {menu ? <ContextMenu x={menu.x} y={menu.y} items={menuItems} onClose={() => setMenu(null)} /> : null}
    {tagsDialog && metadata ? <GitTagsDialog root={root} head={metadata.head} initialTarget={tagsDialog.target} browse={tagsDialog.browse} onClose={() => setTagsDialog(null)} onChanged={() => setReload(value => value + 1)} /> : null}
    {repositoryDialog ? <GitRepositoryDialog root={root} mode={repositoryDialog} onClose={() => setRepositoryDialog(null)} onChanged={() => setReload(value => value + 1)} /> : null}
    {workflowDialog ? <GitDialogs dialog={workflowDialog} onClose={() => setWorkflowDialog(null)} /> : null}
    {dialog ? <GitHistoryDialogs dialog={dialog} onClose={closeDialog} onChanged={() => setReload(value => value + 1)} /> : null}
  </div>
}
export default GitGraphView
