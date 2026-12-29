import { create } from 'zustand'
import { api, errorText, type SearchFile } from '../lib/ipc'
import { useUi } from './ui'
import { activeRoot } from './workspace'
import { useTabs } from './tabs'
import { useGit } from './git'
import { t, tp } from '../i18n'
import { budget } from '../lib/memoryBudget'
import { shortcutChars, type SearchScope } from '../lib/projectShortcuts'

export type SearchEntry = SearchScope & {
  root: string
  query: string
  caseSensitive: boolean
  regex: boolean
  wholeWord: boolean
}

type SearchStore = {
  recent: SearchEntry[]
  omitted: string[]
  recall: (entry: SearchEntry) => void
  applyScope: (scope: SearchScope) => void
  clearRecent: () => void
  omitFile: (file: string) => void
  restoreFiles: () => void
  query: string
  replacement: string
  caseSensitive: boolean
  regex: boolean
  wholeWord: boolean
  /** Files to include: `;`-separated globs and folder paths, like VS Code's files-to-include box */
  include: string
  /** Files to exclude: `;`-separated globs and folder paths */
  exclude: string
  showFilters: boolean
  showReplace: boolean
  searchError: string | null
  results: SearchFile[]
  total: number
  scanned: number
  truncated: boolean
  /** A scan is actually running */
  running: boolean
  /** A rescan is queued behind typed input or a replacement. */
  pending: boolean
  /** Keep writes serialized even if the panel is closed and reopened. */
  replacing: string | null
  expanded: Record<string, boolean>

  setQuery: (query: string) => void
  setReplacement: (value: string) => void
  toggleOption: (key: 'caseSensitive' | 'regex' | 'wholeWord') => void
  setInclude: (value: string) => void
  setExclude: (value: string) => void
  toggleFilters: () => void
  toggleReplace: () => void
  /**
   * Explorer's folder search: puts `./<rel>` into the include box and runs right away. `replace` swaps the
   * whole list for that folder; `add` keeps existing entries (globs included) and appends the folder once.
   */
  searchInFolder: (rel: string, mode?: 'replace' | 'add') => void
  toggleExpanded: (key: string) => void
  run: () => Promise<void>
  replaceAll: () => Promise<void>
  /** Replace every match in one result file (no confirm: one explicit click) */
  replaceInFile: (file: string) => Promise<void>
  /** Replace a single match of one result file */
  replaceMatchInFile: (file: string, line: number, column: number) => Promise<void>
  /** Drop results but keep the query conditions: called when leaving the search view */
  dropResults: () => void
  clear: () => void
}

/** Separators the include / exclude boxes split on; `;` is the canonical one (the Rust side matches). */
const ENTRY_SEPARATORS = /[;；,\n]/

/** Split an include / exclude box value into trimmed, non-empty entries. */
function splitIncludeEntries(value: string): string[] {
  return value
    .split(ENTRY_SEPARATORS)
    .map((entry) => entry.trim())
    .filter(Boolean)
}

/** Join entries back into the canonical `; `-separated box value. */
function joinIncludeEntries(entries: string[]): string {
  return entries.join('; ')
}

/** Compare folder entries without the optional `./` prefix or trailing slash: `./docs/`, `docs` are one folder. */
function entryKey(entry: string): string {
  return entry.replace(/^\.\//, '').replace(/\/+$/, '')
}

let debounce: ReturnType<typeof setTimeout> | null = null
let runId = 0
const searchSession = crypto.randomUUID()

function invalidateScan() {
  const previous = runId++
  if (useSearch.getState().running) {
    void api.cancelSearch([searchSession, previous]).catch(() => {})
  }
  return runId
}

/** Single entry after conditions change: typed input is debounced, toggles re-run at once */
function scheduleRun() {
  if (debounce) clearTimeout(debounce)
  debounce = setTimeout(() => {
    debounce = null
    void useSearch.getState().run()
  }, 250)
}

/**
 * Kill old results as soon as conditions change; otherwise the 250ms debounce still shows the previous results
 * (or an empty list + "no matches"), which looks finished. runId moves on to void in-flight responses;
 * pending = true means another search is queued.
 */
function clearResults(pending: boolean) {
  invalidateScan()
  if (!pending && debounce) {
    clearTimeout(debounce)
    debounce = null
  }
  useSearch.setState({
    searchError: null,
    results: [],
    total: 0,
    scanned: 0,
    truncated: false,
    running: false,
    omitted: [],
    pending,
  })
}

const markStale = () => clearResults(true)

function canReplace(state: SearchStore) {
  return !state.running && !state.pending && !state.replacing && !state.searchError && !!state.query.trim()
}

async function finishReplacement(root: string) {
  useSearch.setState({ replacing: null })
  // A new query owns its own timer. Closing the panel cancels the pending rescan.
  const state = useSearch.getState()
  if (state.pending && !debounce && activeRoot()?.id === root) await state.run()
}

export const useSearch = create<SearchStore>((set, get) => ({
  recent: [],
  omitted: [],
  recall: ({ root, query, include, exclude, caseSensitive, regex, wholeWord }) => {
    if (activeRoot()?.id !== root) return
    markStale()
    set({ query, include, exclude, caseSensitive, regex, wholeWord, showFilters: !!(include || exclude), expanded: {} })
    void get().run()
  },
  applyScope: ({ include, exclude }) => {
    markStale()
    set({ include, exclude, showFilters: true, expanded: {} })
    void get().run()
  },
  clearRecent: () => {
    const root = activeRoot()?.id
    set({ recent: get().recent.filter(entry => entry.root !== root) })
  },
  omitFile: file => {
    const { results, omitted, running, pending } = get()
    if (running || pending || !results.some(item => item.file === file)) return
    const kept = results.filter(item => item.file !== file)
    set({ results: kept, omitted: [...omitted, file], total: kept.reduce((sum, item) => sum + item.matches.length, 0) })
  },
  restoreFiles: () => {
    markStale()
    void get().run()
  },
  query: '',
  replacement: '',
  caseSensitive: false,
  regex: false,
  wholeWord: false,
  include: '',
  exclude: '',
  showFilters: false,
  showReplace: false,
  searchError: null,
  results: [],
  total: 0,
  scanned: 0,
  truncated: false,
  running: false,
  pending: false,
  replacing: null,
  expanded: {},

  setQuery: (query) => {
    set({ query })
    // Clearing the input skips the debounce: drop results now, without a flash of "searching"
    if (!query.trim()) {
      clearResults(false)
      return
    }
    markStale()
    scheduleRun()
  },

  setInclude: (include) => {
    set({ include })
    markStale()
    scheduleRun()
  },

  setExclude: (exclude) => {
    set({ exclude })
    markStale()
    scheduleRun()
  },

  toggleFilters: () => set({ showFilters: !get().showFilters }),

  setReplacement: (replacement) => set({ replacement }),

  toggleOption: (key) => {
    set({ [key]: !get()[key] } as never)
    markStale()
    void get().run()
  },

  toggleReplace: () => set({ showReplace: !get().showReplace }),

  searchInFolder: (rel, mode = 'replace') => {
    const path = rel.replace(/\/+$/, '')
    // The include box carries the folders like VS Code's files-to-include field; no separate scope state.
    const entry = path ? `./${path}` : ''
    if (mode === 'add') {
      // Stack onto the current list: existing globs and folders stay, the new folder is appended once.
      // The project root adds nothing: it already covers everything below it.
      if (entry) {
        const entries = splitIncludeEntries(get().include)
        const key = entryKey(entry)
        if (!entries.some((existing) => entryKey(existing) === key)) entries.push(entry)
        set({ include: joinIncludeEntries(entries), showFilters: true })
      } else {
        set({ showFilters: true })
      }
    } else {
      set({ include: entry, showFilters: true })
    }
    markStale()
    void get().run()
  },

  toggleExpanded: (key) => {
    const open = get().expanded[key] ?? true
    set({ expanded: { ...get().expanded, [key]: !open } })
  },

  run: async () => {
    const { query, caseSensitive, regex, wholeWord, include, exclude } = get()
    // A manual run consumes the queued one, so it does not run twice
    if (debounce) {
      clearTimeout(debounce)
      debounce = null
    }
    if (!query.trim()) {
      set({ searchError: null, results: [], total: 0, scanned: 0, truncated: false, running: false, pending: false })
      return
    }

    const root = activeRoot()
    if (!root) {
      set({ searchError: null, results: [], total: 0, scanned: 0, truncated: false, running: false, pending: false })
      return
    }
    if (root.id === get().replacing) {
      set({ pending: true })
      return
    }

    const current = invalidateScan()
    set({ running: true, pending: false, searchError: null })

    try {
      const response = await api.searchFiles(root.id, query, {
        scan: [searchSession, current],
        caseSensitive,
        regex,
        wholeWord,
        include: include.trim() || null,
        exclude: exclude.trim() || null,
        maxResults: budget.searchResults(),
      })
      if (current !== runId || activeRoot()?.id !== root.id) return
      const entry = { root: root.id, query, caseSensitive, regex, wholeWord, include, exclude }
      const { recent, omitted } = get()
      const hidden = new Set(omitted)
      const files = hidden.size ? response.files.filter(item => !hidden.has(item.file)) : response.files
      // Coalesce incremental typing. Keep separate scopes and matching modes for the same query.
      const history = recent.filter((item, index) => !(item.root === entry.root &&
        item.include === include && item.exclude === exclude && item.caseSensitive === caseSensitive &&
        item.regex === regex && item.wholeWord === wholeWord &&
        (item.query === query || (index === 0 && query.startsWith(item.query)))))
      set({
        recent: query.length + include.length + exclude.length <= shortcutChars
          ? [entry, ...history].slice(0, budget.searchHistory()) : recent,
        results: files,
        total: hidden.size ? files.reduce((sum, item) => sum + item.matches.length, 0) : response.total,
        scanned: response.scanned,
        truncated: response.truncated,
        running: false,
      })
    } catch (e) {
      if (current !== runId || activeRoot()?.id !== root.id) return
      const searchError = errorText(e) || t('common.unknownError')
      set({ running: false, searchError })
      const rootId = root.id
      useUi.getState().toast(searchError, 'error', undefined, () => {
        if (runId !== current || activeRoot()?.id !== rootId || get().searchError !== searchError) return false
        void get().run()
        return true
      })
    }
  },

  replaceAll: async () => {
    const { query, replacement, caseSensitive, regex, wholeWord, results } = get()
    if (!canReplace(get()) || results.length === 0) return

    const root = activeRoot()
    if (!root) return

    const partitionDirty = (files: string[]) => {
      const openTabs = useTabs.getState().tabs
      const clean: string[] = []
      const dirty: string[] = []
      for (const file of files) {
        const tab = openTabs.find((t) => t.kind === 'file' && t.root === root.id && t.rel === file)
        if (tab?.dirty) dirty.push(file)
        else clean.push(file)
      }
      return { clean, dirty }
    }

    const initial = partitionDirty(results.map(result => result.file))
    if (initial.clean.length === 0) {
      if (initial.dirty.length > 0) {
        useUi.getState().toast(tp('toast.replacedDirty', initial.dirty.length), 'info')
      }
      return
    }

    const ok = await useUi.getState().confirm({
      title: t('dialog.replaceAll.title'),
      message: t('dialog.replaceAll.message', {
        query,
        replacement,
        count: initial.clean.length,
      }),
      confirmText: t('dialog.replaceAll.confirm'),
      danger: true,
    })
    if (!ok || !canReplace(get()) || get().results !== results || activeRoot()?.id !== root.id || get().replacement !== replacement) return

    // Changes while confirming can shrink the approved file set, never enlarge it.
    const { clean: targets, dirty } = partitionDirty(initial.clean)
    dirty.push(...initial.dirty)
    if (targets.length === 0) {
      if (dirty.length > 0) {
        useUi.getState().toast(tp('toast.replacedDirty', dirty.length), 'info')
      }
      return
    }

    // Clear old results now: during write + full rescan the listed line numbers are invalid, no clicking
    set({ replacing: root.id, pending: true, results: [], total: 0, expanded: {} })

    try {
      const res = await api.replaceInFiles(
        root.id,
        query,
        {
          caseSensitive,
          regex,
          wholeWord,
          maxResults: budget.searchResults(),
        },
        replacement,
        targets,
      )
      // Silent reload preserves edits made during the write and pauses auto-save on conflict.
      for (const file of targets) {
        const tab = useTabs
          .getState()
          .tabs.find((t) => t.kind === 'file' && t.root === root.id && t.rel === file)
        if (tab?.dirty) dirty.push(file)
        await useTabs.getState().reload(root.id, file, { silent: true })
      }
      // Replace rewrites files: refresh git state / file tree marks too
      useGit.getState().scheduleRefresh(root.id)
      useUi
        .getState()
        .toast(tp('toast.replaced', res.replacedFiles, { matches: res.replacedMatches }), 'success')
      if (dirty.length > 0) {
        useUi
          .getState()
          .toast(tp('toast.replacedDirty', dirty.length), 'info')
      }
    } catch (e) {
      useUi.getState().toast(errorText(e), 'error')
    } finally {
      await finishReplacement(root.id)
    }
  },

  replaceInFile: async (file) => {
    await replaceInOneFile(file)
  },

  replaceMatchInFile: async (file, line, column) => {
    await replaceInOneFile(file, { line, column })
  },

  dropResults: () => {
    if (debounce) {
      clearTimeout(debounce)
      debounce = null
    }
    invalidateScan()
    set({
      omitted: [],
      searchError: null,
      results: [],
      total: 0,
      scanned: 0,
      truncated: false,
      running: false,
      pending: false,
      expanded: {},
    })
  },

  clear: () => {
    if (debounce) clearTimeout(debounce)
    debounce = null
    invalidateScan()
    set({
      omitted: [],
      query: '',
      searchError: null,
      results: [],
      total: 0,
      scanned: 0,
      truncated: false,
      running: false,
      pending: false,
      expanded: {},
    })
  },
}))
/**
 * Replace inside one result file: the whole file, or a single match at a known line / column.
 *
 * Writes go to disk (the backend owns matching rules), so an open tab with unsaved edits is skipped
 * instead: the editor buffer would win the next save and silently undo the replacement.
 */
async function replaceInOneFile(file: string, single?: { line: number; column: number }) {
  const state = useSearch.getState()
  const { query, replacement, caseSensitive, regex, wholeWord } = state
  const root = activeRoot()
  if (!root || !canReplace(state)) return
  const result = state.results.find(item => item.file === file)
  if (!result || (single && !result.matches.some(m => m.line === single.line && m.column === single.column))) return

  const open = useTabs
    .getState()
    .tabs.find((tab) => tab.kind === 'file' && tab.root === root.id && tab.rel === file)
  if (open?.dirty) {
    useUi.getState().toast(tp('toast.replacedDirty', 1), 'info')
    return
  }

  const options = {
    caseSensitive,
    regex,
    wholeWord,
    maxResults: budget.searchResults(),
  }
  useSearch.setState({ replacing: root.id, pending: true })
  try {
    const res = single
      ? await api.replaceMatch(
          root.id,
          file,
          query,
          options,
          replacement,
          single.line,
          single.column,
        )
      : await api.replaceInFiles(root.id, query, options, replacement, [file])

    if (res.replacedMatches === 0) return
    // Line numbers below this point moved: reload the tab, refresh git marks, then rescan
    await useTabs.getState().reload(root.id, file, { silent: true })
    useGit.getState().scheduleRefresh(root.id)
  } catch (e) {
    useUi.getState().toast(errorText(e), 'error')
  } finally {
    await finishReplacement(root.id)
  }
}
