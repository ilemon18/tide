/** Shared metadata, routing and generated-index helpers for Tide's AI docs. */
import { closeSync, openSync, readSync, readdirSync, statSync } from 'node:fs'
import { join } from 'node:path'

export const GENERATED_ROUTES_BEGIN = '<!-- BEGIN GENERATED ROUTES -->'
export const GENERATED_ROUTES_END = '<!-- END GENERATED ROUTES -->'

/** Total resident context plus the area docs selected by one routing fixture. */
export const FIXTURE_LIMIT = 24 * 1024
export const BUNDLE_TARGET = 16 * 1024

export function fixtureBudgetError(name, bundleBytes) {
  if (bundleBytes <= FIXTURE_LIMIT) return null
  return `routing fixture '${name}' bundle is ${(bundleBytes / 1024).toFixed(2)}KB (hard limit ${FIXTURE_LIMIT / 1024}KB)`
}

/** Paths that exercise precise routing, including one legitimate cross-domain change. */
export const ROUTING_FIXTURES = Object.freeze([
  {
    name: 'Agent browser window',
    paths: ['src-tauri/src/browser.rs'],
    expected: ['browser.md'],
  },
  {
    name: 'Agent composer',
    paths: ['src/components/AgentComposer.tsx'],
    expected: ['agent-composer.md'],
  },
  {
    name: 'Agent mention candidates',
    paths: ['src/lib/agentMentions.ts', 'src/lib/agentMentions.test.ts'],
    expected: ['agent-composer.md'],
  },
  {
    name: 'Workspace entry metadata',
    paths: ['src/lib/workspaceEntries.ts', 'src/lib/workspaceEntries.test.ts'],
    expected: ['file-tree.md'],
  },
  {
    name: 'File tree empty states',
    paths: ['src/components/FileTree.test.tsx'],
    expected: ['file-tree.md'],
  },
  { name: 'Git workflow dialogs', paths: ['src/components/GitDialogs.tsx', 'src/components/GitSettings.tsx', 'src-tauri/src/commands/project_tools.rs'], expected: ['git-ui.md'] },
  {
    name: 'Git file menu tests',
    paths: ['src/components/GitPanel.test.tsx'],
    expected: ['git.md'],
  },
  {
    name: 'Inline blame hover',
    paths: ['src/store/commitHover.ts', 'src/store/commitHover.test.ts',
      'src/components/CommitHoverCard.tsx', 'src/components/CommitHoverCard.test.tsx',
      'src/editor/blame.ts', 'src/editor/blame.test.ts',
      'src/store/blame.ts', 'src/store/blame.test.ts',
      'src-tauri/src/commands/blame.rs'],
    expected: ['editor.md', 'git.md'],
  },
  {
    name: 'Agent composer settings migration',
    paths: [
      'src/components/AgentComposer.tsx',
      'src/store/settings.ts',
      'src-tauri/src/commands/theme.rs',
    ],
    expected: ['agent-composer.md', 'runtime.md', 'settings.md'],
  },
  {
    name: 'Agent history',
    paths: ['src-tauri/src/agent/store.rs'],
    expected: ['agent-storage.md'],
  },
  {
    name: 'Standalone Agent history page',
    paths: ['src/components/AgentHistoryPage.tsx', 'src/components/AgentHistoryPage.test.tsx'],
    expected: ['agent-storage.md'],
  },
  {
    name: 'History page navigation',
    paths: ['src/store/ui.ts'],
    expected: ['runtime.md'],
  },
  {
    name: 'Agent chat transcript',
    paths: ['src/components/AgentChat.tsx'],
    expected: ['agent.md'],
  },
  {
    name: 'Shared agent state',
    paths: ['src/store/agent.ts'],
    expected: ['agent.md'],
  },
  {
    name: 'Settings view surfaces',
    paths: ['src/components/SettingsView.tsx'],
    expected: ['settings.md', 'updates.md'],
  },
  {
    name: 'Settings page structure',
    paths: [
      'src/components/SettingsControls.tsx',
      'src/lib/settingsSections.ts',
      'src/store/settings.ts',
    ],
    expected: ['settings.md'],
  },
  {
    name: 'Themes and fonts',
    paths: ['src/components/ThemeMenu.tsx', 'src/lib/fonts.ts', 'src/theme/palettes.ts'],
    expected: ['themes.md'],
  },
  {
    name: 'Configurable shortcuts',
    paths: ['src/lib/shortcuts.ts', 'src/lib/commandRegistry.ts', 'src/components/ShortcutSettings.tsx'],
    expected: ['runtime.md'],
  },
  {
    name: 'Settings migration',
    paths: ['src/store/settings.ts', 'src-tauri/src/commands/theme.rs'],
    expected: ['runtime.md', 'settings.md'],
  },
  {
    name: 'Project tasks and diagnostics',
    paths: ['src/store/tasks.ts', 'src/components/TasksPanel.test.tsx', 'src/lib/problemParser.ts'],
    expected: ['tasks.md'],
  },
  {
    name: 'Project task processes',
    paths: ['src-tauri/src/commands/tasks.rs'],
    expected: ['tasks.md', 'terminal.md'],
  },
  {
    name: 'Editor',
    paths: ['src/components/EditorArea.tsx', 'src/store/tabs.test.ts'],
    expected: ['editor.md'],
  },
  {
    name: 'Markdown preview',
    paths: [
      'src/components/MarkdownPreview.tsx',
      'src/components/MarkdownRenderer.tsx',
      'src/lib/markdown.ts',
      'src/editor/markdownDocs.ts',
    ],
    expected: ['markdown.md'],
  },
  {
    name: 'Git and watcher',
    paths: ['src/store/git.ts', 'src/store/watcher.ts'],
    expected: ['file-tree.md', 'git.md'],
  },
  {
    name: 'Update backend',
    paths: ['src-tauri/src/update.rs'],
    expected: ['updates.md'],
  },
  {
    name: 'Locale catalog',
    paths: ['src/i18n/messages/en.ts'],
    expected: ['i18n.md'],
  },
  {
    name: 'Configuration transfer and backup',
    paths: ['src/components/ConfigSettings.tsx', 'src/lib/configBackup.ts', 'src-tauri/src/commands/config.rs'],
    expected: ['configuration.md'],
  },
  {
    name: 'Breadcrumb sibling picker',
    paths: ['src/components/BreadcrumbMenu.tsx', 'src/components/BreadcrumbMenu.test.tsx'],
    expected: ['file-tree.md'],
  },
  {
    name: 'Release history generation and delivery',
    paths: ['scripts/release-history.mjs', 'changes/releases.json', 'src/components/ReleaseNotes.tsx'],
    expected: ['release.md', 'updates.md'],
  },
  {
    name: 'Release archival and workflow',
    paths: [
      'scripts/archive-release-history.cjs',
      '.github/workflows/release.yml',
      'changes/unreleased.md',
    ],
    expected: ['release.md'],
  },
  {
    name: 'Local HTML preview',
    paths: ['src/components/GoLive.tsx', 'src/store/goLive.ts', 'src-tauri/src/live_preview.rs'],
    expected: ['live-preview.md'],
  },
  {
    name: 'Guard and CI workflow',
    paths: ['scripts/check-ai-docs.mjs', '.github/workflows/ci.yml'],
    expected: ['checks.md'],
  },
  {
    name: 'Skill wrapper contract',
    paths: ['.claude/skills/verify/SKILL.md'],
    expected: ['checks.md'],
  },
])

/** Candidate order is part of the metadata search contract, including no-hit behavior. */
export const QUERY_FIXTURES = Object.freeze([
  { query: 'history', expected: ['agent-storage.md'] },
  { query: 'Agent 历史恢复', expected: ['agent-storage.md', 'agent.md'] },
  { query: '历史分页', expected: ['agent-storage.md'] },
  { query: ' COMPOSER ', expected: ['agent-composer.md'] },
  { query: 'settings', expected: ['settings.md'] },
  { query: '诊断', expected: ['tasks.md'] },
  { query: 'Git watcher', expected: ['git.md', 'file-tree.md', 'git-extensions.md', 'git-tools.md', 'git-ui.md'] },
  { query: 'skill', expected: ['checks.md'] },
  { query: 'quantumzebra', expected: [] },
])

function decodeScalar(value) {
  const trimmed = value.trim()
  if (trimmed.startsWith('"') && trimmed.endsWith('"')) {
    try {
      return JSON.parse(trimmed)
    } catch {
      return trimmed.slice(1, -1)
    }
  }
  if (trimmed.startsWith("'") && trimmed.endsWith("'")) return trimmed.slice(1, -1)
  return trimmed
}

/**
 * Parse the deliberately small area-doc frontmatter contract:
 * a scalar summary, repository-relative scope globs and optional keyword aliases.
 */
export function parseAreaMetadata(text) {
  const frontmatter = /^---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/.exec(text)
  if (!frontmatter) return { error: 'missing frontmatter' }

  const fields = new Map()
  const scope = []
  const keywords = []
  let activeList = null

  for (const [index, raw] of frontmatter[1].split(/\r?\n/).entries()) {
    if (!raw.trim()) continue
    const listItem = /^\s+-\s*(.*?)\s*$/.exec(raw)
    if (listItem) {
      if (activeList !== 'scope' && activeList !== 'keywords') {
        return { error: `frontmatter line ${index + 2} has a list item outside scope/keywords` }
      }
      const item = decodeScalar(listItem[1])
      if (!item || /[\r\n]/.test(item)) return { error: activeList + ' contains an empty or multiline entry' }
      const list = activeList === 'scope' ? scope : keywords
      list.push(item)
      continue
    }

    const field = /^([A-Za-z][\w-]*):\s*(.*?)\s*$/.exec(raw)
    if (!field || /^\s/.test(raw)) {
      return { error: `invalid frontmatter line ${index + 2}` }
    }
    const [, key, rawValue] = field
    if (fields.has(key)) return { error: `duplicate frontmatter field '${key}'` }
    fields.set(key, rawValue)
    activeList = rawValue === '' ? key : null
  }

  if (!fields.has('summary')) return { error: 'missing non-empty summary' }
  const summary = decodeScalar(fields.get('summary'))
  if (!summary || /[\r\n]/.test(summary)) return { error: 'missing non-empty summary' }

  if (!fields.has('scope')) return { error: 'missing non-empty scope' }
  if (fields.get('scope') !== '') return { error: 'scope must be a block list' }
  if (scope.length === 0) return { error: 'missing non-empty scope' }

  const uniqueScope = new Set()
  for (const glob of scope) {
    if (uniqueScope.has(glob)) return { error: `duplicate scope '${glob}'` }
    uniqueScope.add(glob)
  }

  if (fields.has('keywords')) {
    if (fields.get('keywords') !== '' || keywords.length === 0) {
      return { error: 'keywords must be a non-empty block list' }
    }
    const unique = new Set()
    for (const keyword of keywords) {
      const normalized = normalizeQuery(keyword)
      if (!normalized) return { error: 'keywords contains an empty entry' }
      if (unique.has(normalized)) return { error: "duplicate keyword '" + keyword + "'" }
      unique.add(normalized)
    }
    return { summary, scope, keywords }
  }
  // Older metadata remains readable; the repository guard requires aliases on current area docs.
  return { summary, scope }
}

/** Parse the deliberately small skill frontmatter contract. */
function parseSkillFrontmatter(text) {
  const match = /^---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/.exec(text)
  if (!match) return null
  const fields = {}
  for (const line of match[1].split(/\r?\n/)) {
    const field = /^([A-Za-z][\w-]*):\s*(.*?)\s*$/.exec(line)
    if (field) fields[field[1]] = field[2]
  }
  return { fields, body: text.slice(match[0].length) }
}

/**
 * A wrapper only restates canonical metadata and points at the canonical skill.
 * It must not become a second procedure or drift from the canonical description.
 */
export function skillWrapperIssue(wrapperText, canonicalText) {
  const wrapper = parseSkillFrontmatter(wrapperText)
  const canonical = parseSkillFrontmatter(canonicalText)
  if (!wrapper) return 'missing frontmatter'
  if (!canonical) return 'canonical skill is missing frontmatter'
  if (!canonical.fields.name || !canonical.fields.description) {
    return 'canonical skill frontmatter is incomplete'
  }
  if (!wrapper.fields.name) return 'missing a skill name'
  if (wrapper.fields.name !== canonical.fields.name) {
    return `skill name '${wrapper.fields.name}' must match canonical '${canonical.fields.name}'`
  }
  if (!wrapper.fields.description) return 'missing a skill description'
  if (wrapper.fields.description !== canonical.fields.description) {
    return 'skill description must match the canonical skill verbatim'
  }

  const body = wrapper.body.trim()
  if (!body) return 'wrapper body is empty'
  if (body.length > 1200) return 'wrapper body must stay under 1200 characters'
  if (/\n\s*\n/.test(body)) return 'wrapper body must be one paragraph'
  if (/^#{1,6}\s/m.test(body)) return 'wrapper body must not contain headings'
  if (/^\s*(?:[-*]|\d+\.)\s/m.test(body)) return 'wrapper body must not contain steps'
  if (/```/.test(body)) return 'wrapper body must not contain code blocks'
  const links = body.match(/\]\([^)]*\)/g) ?? []
  if (links.length !== 1) return 'wrapper body must contain exactly one canonical link'
  if (body.split(/\r?\n/).filter((line) => line.trim()).length > 4) {
    return 'wrapper body must stay within four lines'
  }
  return null
}

/**
 * Compile a POSIX glob used by area-doc scope. `*` and `?` stay within one path
 * segment; `**` spans segments and must occupy a complete segment.
 */
export function compileScopeGlob(glob) {
  if (typeof glob !== 'string' || glob.length === 0) return { error: 'scope glob is empty' }
  if (glob.includes('\\')) return { error: `scope '${glob}' must use POSIX '/' separators` }
  if (glob.startsWith('/')) return { error: `scope '${glob}' must be repository-relative` }
  if (glob.endsWith('/')) return { error: `scope '${glob}' must name a file pattern, not a directory` }

  const segments = glob.split('/')
  for (const segment of segments) {
    if (!segment) return { error: `scope '${glob}' contains an empty segment` }
    if (segment === '.' || segment === '..') {
      return { error: `scope '${glob}' must not traverse outside the repository` }
    }
  }

  let source = '^'
  for (let index = 0; index < glob.length; index += 1) {
    const char = glob[index]
    if (char === '*') {
      if (glob[index + 1] === '*') {
        const previous = glob[index - 1]
        const next = glob[index + 2]
        if ((previous && previous !== '/') || (next && next !== '/')) {
          return { error: `scope '${glob}' must use '**' as a complete segment` }
        }
        if (next === '/') {
          source += '(?:[^/]+/)*'
          index += 2
        } else {
          source += '.*'
          index += 1
        }
      } else {
        source += '[^/]*'
      }
      continue
    }
    if (char === '?') {
      source += '[^/]'
      continue
    }
    if (char === '[') {
      const close = glob.indexOf(']', index + 1)
      if (close === -1) return { error: `scope '${glob}' has an unterminated character class` }
      let body = glob.slice(index + 1, close)
      if (!body) return { error: `scope '${glob}' has an empty character class` }
      if (body.startsWith('!')) body = `^${body.slice(1)}`
      source += `[${body.replace(/\\/g, '\\\\')}]`
      index = close
      continue
    }
    source += /[\\^$.*+?()[\]{}|]/.test(char) ? `\\${char}` : char
  }
  source += '$'

  try {
    return { regexp: new RegExp(source) }
  } catch {
    return { error: `scope '${glob}' is not a valid glob` }
  }
}

export function scopeMatchesPath(glob, path) {
  const compiled = compileScopeGlob(glob)
  return !compiled.error && compiled.regexp.test(path)
}

/** Read only a bounded frontmatter prefix; routing never needs the document body. */
export function readAreaMetadataFile(file) {
  const maxBytes = 16 * 1024
  const buffer = Buffer.allocUnsafe(maxBytes)
  const descriptor = openSync(file, 'r')
  let bytesRead = 0
  try {
    bytesRead = readSync(descriptor, buffer, 0, maxBytes, 0)
  } finally {
    closeSync(descriptor)
  }
  return parseAreaMetadata(buffer.subarray(0, bytesRead).toString('utf8'))
}

/** Resolve the exact set of area docs whose scope matches any changed path. */
export function resolveAreaDocsForPaths(docs, paths) {
  return docs
    .filter((doc) =>
      paths.some((path) => doc.scope.some((glob) => scopeMatchesPath(glob, path))),
    )
    .map((doc) => doc.doc)
    .sort((a, b) => a.localeCompare(b))
}

/** Shared discovery for route/sync; only bounded frontmatter metadata is returned. */
export function readAreaDocs(dir) {
  return readdirSync(dir).sort((a, b) => a.localeCompare(b))
    .filter((doc) => doc.endsWith('.md') && doc !== 'context.md' && statSync(join(dir, doc)).isFile())
    .map((doc) => {
      const file = join(dir, doc)
      const metadata = readAreaMetadataFile(file)
      if (metadata.error) throw new Error(doc + ': ' + metadata.error)
      return { doc, file, ...metadata }
    })
}

/** Explain every path hit; shared files deliberately retain all matching documents. */
export function explainPathRoutes(docs, paths) {
  return docs.map((doc) => ({
    ...doc,
    matches: paths.flatMap((path) => doc.scope.filter((glob) => scopeMatchesPath(glob, path))
      .map((glob) => ({ path, glob }))),
  })).filter((doc) => doc.matches.length > 0).sort((a, b) => a.doc.localeCompare(b.doc))
}

function normalizeQuery(value) {
  return value.normalize('NFKC').toLowerCase().replace(/\s+/gu, ' ').trim()
}

function containsTerm(query, term) {
  // Latin terms match complete words (plan must not match planet); CJK aliases match phrases.
  if (/^[a-z0-9 -]+$/.test(term)) {
    const escaped = term.replace(/[.*+?^$(){}|[\]\\]/g, '\\$&')
    return new RegExp('(?:^|[^a-z0-9])' + escaped + '(?=$|[^a-z0-9])', 'u').test(query)
  }
  return query.includes(term)
}

/** Metadata-only candidate search. Scores rank results; they never truncate path contracts. */
export function queryAreaDocs(docs, query) {
  const normalized = normalizeQuery(query)
  if (!normalized) return []
  const stopWords = new Set(['and', 'the', 'for', 'with', 'from'])
  return docs.map((doc) => {
    const keywords = (doc.keywords ?? []).filter((word) => containsTerm(normalized, normalizeQuery(word)))
    const summary = [...new Set(normalizeQuery(doc.summary).match(/[a-z]{3,}/g) ?? [])]
      .filter((word) => !stopWords.has(word) && containsTerm(normalized, word))
    return { ...doc, keywordsMatched: keywords, summaryMatched: summary,
      score: keywords.length * 4 + summary.length }
  }).filter((doc) => doc.score > 0)
    .sort((a, b) => b.score - a.score || a.doc.localeCompare(b.doc))
}

/** Keep positional paths compatible; -- ends option parsing for dash-prefixed filenames. */
export function parseRouteArgs(args) {
  const paths = []
  let query = null
  let explain = false
  let positional = false
  for (let index = 0; index < args.length; index += 1) {
    const arg = args[index]
    if (positional) paths.push(arg)
    else if (arg === '--') positional = true
    else if (arg === '--explain') explain = true
    else if (arg === '--query') {
      if (query !== null || !args[index + 1]?.trim() || args[index + 1].startsWith('--')) {
        return { error: '--query requires one non-empty query and cannot be repeated' }
      }
      query = args[++index]
    } else if (arg.startsWith('--')) return { error: 'Unknown option: ' + arg }
    else if (arg) paths.push(arg)
  }
  if (query !== null && paths.length) return { error: 'Use either paths or --query, not both' }
  if (query === null && !paths.length) return { error: 'Supply paths or --query' }
  return { paths, query, explain }
}

/** Advisory only: repeated long prose deserves review, never automatic deletion. */
export function duplicateParagraphs(docs) {
  const seen = new Map()
  for (const { doc, text } of docs) {
    const body = text.replace(/^---\r?\n[\s\S]*?\r?\n---\r?\n/, '')
    for (const paragraph of body.split(/\r?\n\s*\r?\n/)) {
      const normalized = paragraph.replace(/\s+/g, ' ').trim()
      if (normalized.length < 180 || normalized.startsWith('#') || normalized.startsWith('|')) continue
      if (!seen.has(normalized)) seen.set(normalized, new Set())
      seen.get(normalized).add(doc)
    }
  }
  return [...seen].filter(([, docs]) => docs.size > 1)
    .map(([text, docs]) => ({ text, docs: [...docs].sort() }))
}

export function roughTokens(bytes) {
  return Math.ceil(bytes / 4)
}

export function renderRouteTable(entries) {
  const rows = [...entries]
    .sort((a, b) => a.doc.localeCompare(b.doc))
    .map(({ doc, summary }) => `| [${doc}](./${doc}) | ${summary.replace(/\|/g, '\\|')} |`)
  return ['| Doc | Summary |', '|---|---|', ...rows].join('\n')
}

/**
 * Replace only the generated route region. Returns an error instead of touching a
 * malformed or missing marker pair.
 */
export function syncGeneratedRoutes(contextText, entries) {
  const begin = contextText.indexOf(GENERATED_ROUTES_BEGIN)
  const end = contextText.indexOf(GENERATED_ROUTES_END)
  if (begin === -1 || end === -1) {
    return { error: 'missing generated-route markers' }
  }
  if (contextText.indexOf(GENERATED_ROUTES_BEGIN, begin + 1) !== -1) {
    return { error: 'duplicate BEGIN generated-route marker' }
  }
  if (contextText.indexOf(GENERATED_ROUTES_END, end + 1) !== -1) {
    return { error: 'duplicate END generated-route marker' }
  }
  if (end < begin) return { error: 'generated-route markers are out of order' }

  const region = `${GENERATED_ROUTES_BEGIN}\n${renderRouteTable(entries)}\n${GENERATED_ROUTES_END}`
  return { text: `${contextText.slice(0, begin)}${region}${contextText.slice(end + GENERATED_ROUTES_END.length)}` }
}

export function isGeneratedRouteTableCurrent(contextText, entries) {
  const result = syncGeneratedRoutes(contextText, entries)
  return !result.error && result.text === contextText
}
