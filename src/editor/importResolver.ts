import { api } from '../lib/ipc'
import { dirname } from '../lib/paths'

export type ImportLinkContext = {
  /** Workspace root (absolute path) */
  root: string
  /** This file's path relative to root */
  rel: string
}

/** File reads are injected so resolver tests can use an in-memory workspace. */
export type ImportFileIo = {
  isFile: (root: string, rel: string) => Promise<boolean>
  readText: (root: string, rel: string) => Promise<string | null>
}

/** Extensions tried in order when completing */
const EXTS = [
  'ts',
  'tsx',
  'mts',
  'cts',
  'js',
  'jsx',
  'mjs',
  'cjs',
  'json',
  'vue',
  'svelte',
  'css',
  'scss',
  'less',
  'html',
  'md',
  'py',
]

/** Only these extensions are renamed into each other (TS ESM style: `./x.js` really means `x.ts`) */
const SWAPPABLE = new Set(['ts', 'tsx', 'mts', 'cts', 'js', 'jsx', 'mjs', 'cjs'])

/** Resolution caches: repeated clicks on the same import skip IPC; short TTL tolerates newly created files. */
const CACHE_TTL = 10_000
const CACHE_MAX = 600
const existsCache = new Map<string, { ok: boolean; at: number }>()
const jsonCache = new Map<string, { doc: Record<string, unknown> | null; at: number }>()
const aliasCache = new Map<string, { rules: AliasRule[]; at: number }>()
const resolveCache = new Map<string, { rel: string | null; at: number }>()

/** Drop every resolver cache (called when the window hides or loses focus for a while). */
export function clearImportResolverCache() {
  existsCache.clear()
  jsonCache.clear()
  aliasCache.clear()
  resolveCache.clear()
}

function cacheKey(root: string, rel: string): string {
  return `${root}\0${rel}`
}

function boundedSet<T>(map: Map<string, T>, key: string, value: T) {
  if (map.size >= CACHE_MAX) map.clear()
  map.set(key, value)
}

function fresh(entry: { at: number } | undefined, now: number): boolean {
  return Boolean(entry && now - entry.at < CACHE_TTL)
}

/** Only relative paths, aliases and package names can point at workspace files. URLs and Node builtins cannot. */
export function isLinkableSpecifier(spec: string): boolean {
  const clean = cleanSpecifier(spec)
  if (!clean || /\s/.test(clean)) return false
  if (clean.startsWith('/') || clean.startsWith('#') || clean.startsWith('//')) return false
  // `node:fs`, `https://…`, `data:…` and similar schemes never resolve to a workspace file.
  if (/^[a-z][a-z0-9+.-]*:/i.test(clean)) return false
  return true
}

function cleanSpecifier(spec: string): string {
  return spec.replace(/[?#].*$/, '').trim()
}

/** Normalize `a/./b/../c` segment by segment, returning null when it escapes the workspace root. */
function normalize(parts: string[]): string | null {
  const out: string[] = []
  for (const raw of parts) {
    const value = raw.replace(/\\/g, '/')
    if (!value) continue
    if (value.startsWith('/') || /^[a-z]:/i.test(value)) return null
    for (const part of value.split('/')) {
      if (!part || part === '.') continue
      if (part === '..') {
        if (out.length === 0) return null
        out.pop()
        continue
      }
      out.push(part)
    }
  }
  return out.join('/')
}

function joinRel(dir: string, name: string): string {
  return dir ? `${dir}/${name}` : name
}

/** specifier → base path relative to the workspace root (without extension completion) */
export function baseRel(fromRel: string, spec: string): string | null {
  const clean = cleanSpecifier(spec)
  if (!clean) return null
  // `@/x` and `~/x` both map to `src/x` unless a project alias overrides them.
  if (clean.startsWith('@/') || clean.startsWith('~/')) {
    return normalize(['src', clean.slice(2)])
  }
  if (/^\.{1,2}(\/|$)/.test(clean)) {
    return normalize([dirname(fromRel), clean])
  }
  return null
}

/** Extension / index combinations tried in order */
export function candidateRels(base: string): string[] {
  const out: string[] = []
  const push = (value: string) => {
    if (!out.includes(value)) out.push(value)
  }
  push(base)
  if (!base) {
    for (const suffix of EXTS) push(`index.${suffix}`)
    return out
  }
  const ext = /\.([a-z0-9]+)$/i.exec(base)
  if (ext) {
    if (!SWAPPABLE.has(ext[1].toLowerCase())) return out
    const stem = base.slice(0, base.length - ext[0].length)
    for (const suffix of EXTS) push(`${stem}.${suffix}`)
  } else {
    for (const suffix of EXTS) push(`${base}.${suffix}`)
    for (const suffix of EXTS) push(`${base}/index.${suffix}`)
  }
  return out
}

async function fileExists(io: ImportFileIo, root: string, rel: string): Promise<boolean> {
  const key = cacheKey(root, rel)
  const now = Date.now()
  const cached = existsCache.get(key)
  if (fresh(cached, now)) return cached!.ok
  let ok = false
  try {
    ok = await io.isFile(root, rel)
  } catch {
    ok = false
  }
  boundedSet(existsCache, key, { ok, at: now })
  return ok
}

async function firstExisting(
  io: ImportFileIo,
  root: string,
  bases: string[],
): Promise<string | null> {
  const seen = new Set<string>()
  for (const base of bases) {
    for (const rel of candidateRels(base)) {
      if (seen.has(rel)) continue
      seen.add(rel)
      if (await fileExists(io, root, rel)) return rel
    }
  }
  return null
}

function record(value: unknown): Record<string, unknown> | null {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null
}

function stringValue(value: unknown): string | null {
  return typeof value === 'string' ? value : null
}

function stringList(value: unknown): string[] {
  if (typeof value === 'string') return [value]
  if (!Array.isArray(value)) return []
  return value.filter((item): item is string => typeof item === 'string')
}

/** Remove comments and trailing commas while preserving string contents. */
function stripJsonComments(text: string): string {
  let out = ''
  let i = 0
  let inString = false
  let escaped = false
  while (i < text.length) {
    const ch = text[i]
    const next = text[i + 1]
    if (inString) {
      out += ch
      if (escaped) escaped = false
      else if (ch === '\\') escaped = true
      else if (ch === '"') inString = false
      i += 1
      continue
    }
    if (ch === '"') {
      inString = true
      out += ch
      i += 1
      continue
    }
    if (ch === '/' && next === '/') {
      i += 2
      while (i < text.length && text[i] !== '\n') i += 1
      continue
    }
    if (ch === '/' && next === '*') {
      i += 2
      while (i < text.length && !(text[i] === '*' && text[i + 1] === '/')) i += 1
      i += 2
      continue
    }
    out += ch
    i += 1
  }
  return out
}

function stripTrailingCommas(text: string): string {
  let out = ''
  let i = 0
  let inString = false
  let escaped = false
  while (i < text.length) {
    const ch = text[i]
    if (inString) {
      out += ch
      if (escaped) escaped = false
      else if (ch === '\\') escaped = true
      else if (ch === '"') inString = false
      i += 1
      continue
    }
    if (ch === '"') {
      inString = true
      out += ch
      i += 1
      continue
    }
    if (ch === ',') {
      let j = i + 1
      while (j < text.length && /\s/.test(text[j])) j += 1
      if (text[j] === '}' || text[j] === ']') {
        i += 1
        continue
      }
    }
    out += ch
    i += 1
  }
  return out
}

export function parseJsonc(text: string): Record<string, unknown> | null {
  try {
    const parsed: unknown = JSON.parse(stripTrailingCommas(stripJsonComments(text.replace(/^\uFEFF/, ''))))
    return record(parsed)
  } catch {
    return null
  }
}

async function readJson(
  io: ImportFileIo,
  root: string,
  rel: string,
): Promise<Record<string, unknown> | null> {
  const key = cacheKey(root, rel)
  const now = Date.now()
  const cached = jsonCache.get(key)
  if (fresh(cached, now)) return cached!.doc
  let doc: Record<string, unknown> | null = null
  try {
    const text = await io.readText(root, rel)
    doc = text === null ? null : parseJsonc(text)
  } catch {
    doc = null
  }
  boundedSet(jsonCache, key, { doc, at: now })
  return doc
}

type AliasRule = { pattern: string; targets: string[] }

function configCandidates(value: string, baseDir: string): string[] {
  if (value.startsWith('.') || value.startsWith('/')) {
    const direct = normalize([baseDir, value])
    if (!direct) return []
    if (direct.endsWith('.json')) return [direct]
    return [direct, `${direct}.json`, `${direct}/tsconfig.json`]
  }
  // Package-provided extends (`@tsconfig/strictest`) are read from node_modules, never executed.
  const direct = normalize([baseDir, 'node_modules', value])
  if (!direct) return []
  if (direct.endsWith('.json')) return [direct]
  return [direct, `${direct}.json`, `${direct}/tsconfig.json`]
}

async function firstConfig(
  io: ImportFileIo,
  root: string,
  candidates: string[],
): Promise<string | null> {
  for (const rel of candidates) {
    if (await fileExists(io, root, rel)) return rel
  }
  return null
}

function mergeRules(...lists: AliasRule[][]): AliasRule[] {
  const byPattern = new Map<string, AliasRule>()
  for (const list of lists) for (const rule of list) byPattern.set(rule.pattern, rule)
  return [...byPattern.values()]
}

async function configRules(
  io: ImportFileIo,
  root: string,
  configRel: string,
  seen: Set<string>,
): Promise<AliasRule[]> {
  if (seen.has(configRel)) return []
  seen.add(configRel)
  const doc = await readJson(io, root, configRel)
  if (!doc) return []

  const dir = dirname(configRel)
  const inherited: AliasRule[] = []
  const extendsList = stringList(doc.extends)
  for (const value of extendsList) {
    const parent = await firstConfig(io, root, configCandidates(value, dir))
    if (parent) inherited.push(...(await configRules(io, root, parent, seen)))
  }

  const referenced: AliasRule[] = []
  const references = Array.isArray(doc.references) ? doc.references : []
  for (const raw of references) {
    const path = stringValue(record(raw)?.path)
    if (!path) continue
    const target = await firstConfig(io, root, configCandidates(path, dir))
    if (target) referenced.push(...(await configRules(io, root, target, seen)))
  }

  const compiler = record(doc.compilerOptions)
  if (!compiler) return mergeRules(inherited, referenced)

  const baseDir =
    typeof compiler.baseUrl === 'string'
      ? normalize([dir, compiler.baseUrl])
      : dir
  const paths = record(compiler.paths)
  if (baseDir === null || !paths) return mergeRules(inherited, referenced)

  const own: AliasRule[] = []
  for (const [pattern, rawTargets] of Object.entries(paths)) {
    const targets: string[] = []
    for (const raw of stringList(rawTargets)) {
      const target = normalize([baseDir, raw])
      if (target && !targets.includes(target)) targets.push(target)
    }
    if (targets.length > 0) own.push({ pattern, targets })
  }
  return mergeRules(inherited, referenced, own)
}

async function projectAliases(
  ctx: ImportLinkContext,
  io: ImportFileIo,
): Promise<AliasRule[]> {
  const dir = dirname(ctx.rel)
  const key = cacheKey(ctx.root, dir)
  const now = Date.now()
  const cached = aliasCache.get(key)
  if (fresh(cached, now)) return cached!.rules

  let search = dir
  let rules: AliasRule[] = []
  while (true) {
    const configs: AliasRule[][] = []
    // tsconfig wins when both exist because it is merged last.
    for (const name of ['jsconfig.json', 'tsconfig.json']) {
      const configRel = joinRel(search, name)
      if (!(await fileExists(io, ctx.root, configRel))) continue
      configs.push(await configRules(io, ctx.root, configRel, new Set()))
    }
    if (configs.length > 0) {
      rules = mergeRules(...configs)
      if (rules.length > 0) break
    }
    if (!search) break
    search = dirname(search)
  }

  boundedSet(aliasCache, key, { rules, at: now })
  return rules
}

function aliasCapture(pattern: string, spec: string): string | null {
  const star = pattern.indexOf('*')
  if (star < 0) return pattern === spec ? '' : null
  const prefix = pattern.slice(0, star)
  const suffix = pattern.slice(star + 1)
  if (!spec.startsWith(prefix) || !spec.endsWith(suffix)) return null
  if (spec.length < prefix.length + suffix.length) return null
  return spec.slice(prefix.length, spec.length - suffix.length)
}

async function resolveAlias(
  ctx: ImportLinkContext,
  spec: string,
  io: ImportFileIo,
): Promise<string | null> {
  const rules = await projectAliases(ctx, io)
  type Match = { rule: AliasRule; capture: string; rank: number }
  const matches: Match[] = []
  for (const rule of rules) {
    const capture = aliasCapture(rule.pattern, spec)
    if (capture === null) continue
    const star = rule.pattern.indexOf('*')
    matches.push({
      rule,
      capture,
      // TypeScript picks the pattern with the longest prefix before `*`; exact aliases win outright.
      rank: star < 0 ? Number.MAX_SAFE_INTEGER : star * 10_000 + rule.pattern.length,
    })
  }
  matches.sort((a, b) => b.rank - a.rank)
  for (const match of matches) {
    const bases: string[] = []
    for (const target of match.rule.targets) {
      const resolved = normalize([target.replace('*', match.capture)])
      if (resolved !== null && !bases.includes(resolved)) bases.push(resolved)
    }
    const found = await firstExisting(io, ctx.root, bases)
    if (found) return found
  }
  return null
}

export type PackageSpecifier = { name: string; subpath: string; exportKey: string }

export function packageSpecifier(spec: string): PackageSpecifier | null {
  const clean = cleanSpecifier(spec)
  if (!clean || clean.startsWith('.') || clean.startsWith('/') || clean.startsWith('~')) return null
  if (clean.startsWith('#') || /^[a-z][a-z0-9+.-]*:/i.test(clean)) return null
  const parts = clean.split('/')
  let name: string
  let rest: string[]
  if (clean.startsWith('@')) {
    if (parts.length < 2) return null
    name = `${parts[0]}/${parts[1]}`
    rest = parts.slice(2)
  } else {
    name = parts[0]
    rest = parts.slice(1)
  }
  if (!/^(?:@[a-z0-9][a-z0-9._-]*\/)?[a-z0-9][a-z0-9._-]*$/i.test(name)) return null
  const subpath = normalize(rest)
  if (subpath === null) return null
  return { name, subpath, exportKey: subpath ? `./${subpath}` : '.' }
}

async function findPackageRoot(
  ctx: ImportLinkContext,
  name: string,
  io: ImportFileIo,
): Promise<string | null> {
  let dir = dirname(ctx.rel)
  while (true) {
    const packageRoot = joinRel(dir, `node_modules/${name}`)
    if (await fileExists(io, ctx.root, `${packageRoot}/package.json`)) return packageRoot
    if (!dir) break
    dir = dirname(dir)
  }
  return null
}

const CONDITION_ORDER = ['import', 'module', 'default', 'browser', 'node', 'require', 'types', 'typings']

function exportTargets(value: unknown, capture: string): string[] {
  if (typeof value === 'string') {
    return value.startsWith('./') ? [value.replace('*', capture)] : []
  }
  if (Array.isArray(value)) {
    return value.flatMap((item) => exportTargets(item, capture))
  }
  const map = record(value)
  if (!map) return []
  if (Object.keys(map).some((key) => key.startsWith('.'))) return []
  const out: string[] = []
  const used = new Set<string>()
  for (const condition of CONDITION_ORDER) {
    if (!(condition in map)) continue
    used.add(condition)
    out.push(...exportTargets(map[condition], capture))
  }
  for (const [condition, target] of Object.entries(map)) {
    if (!used.has(condition)) out.push(...exportTargets(target, capture))
  }
  return out
}

function subpathExport(value: Record<string, unknown>, exportKey: string): string[] {
  if (Object.hasOwn(value, exportKey)) return exportTargets(value[exportKey], '')
  let best: { key: string; capture: string; rank: number } | null = null
  for (const key of Object.keys(value)) {
    if (!key.includes('*')) continue
    const capture = aliasCapture(key, exportKey)
    if (capture === null) continue
    const rank = key.indexOf('*') * 10_000 + key.length
    if (!best || rank > best.rank) best = { key, capture, rank }
  }
  return best ? exportTargets(value[best.key], best.capture) : []
}

function packageExports(exportsValue: unknown, exportKey: string): string[] {
  if (exportsValue === undefined || exportsValue === null) return []
  if (exportKey === '.') {
    const map = record(exportsValue)
    if (map && Object.keys(map).some((key) => key.startsWith('.'))) {
      return subpathExport(map, '.')
    }
    return exportTargets(exportsValue, '')
  }
  const map = record(exportsValue)
  if (!map || !Object.keys(map).some((key) => key.startsWith('.'))) return []
  return subpathExport(map, exportKey)
}

function packageBase(packageRoot: string, value: string): string | null {
  const clean = value.replace(/^\.\//, '')
  const base = normalize([packageRoot, clean])
  // `exports` targets are relative to the package root; never let one reach a sibling package.
  if (!base || (base !== packageRoot && !base.startsWith(`${packageRoot}/`))) return null
  return base
}

async function resolvePackage(
  ctx: ImportLinkContext,
  spec: string,
  io: ImportFileIo,
): Promise<string | null> {
  const parsed = packageSpecifier(spec)
  if (!parsed) return null
  const packageRoot = await findPackageRoot(ctx, parsed.name, io)
  if (!packageRoot) return null
  const doc = await readJson(io, ctx.root, `${packageRoot}/package.json`)
  const bases: string[] = []

  if (doc) {
    for (const target of packageExports(doc.exports, parsed.exportKey)) {
      const base = packageBase(packageRoot, target)
      if (base && !bases.includes(base)) bases.push(base)
    }
    // Package-level entry fields describe the root import only; a subpath must resolve to that subpath.
    if (!parsed.subpath) {
      for (const field of ['module', 'main', 'types', 'typings']) {
        const value = stringValue(doc[field])
        if (!value) continue
        const base = packageBase(packageRoot, value)
        if (base && !bases.includes(base)) bases.push(base)
      }
    }
  }

  const direct = parsed.subpath
    ? normalize([packageRoot, parsed.subpath])
    : packageRoot
  if (direct && !bases.includes(direct)) bases.push(direct)
  return firstExisting(io, ctx.root, bases)
}

async function resolveUncached(
  ctx: ImportLinkContext,
  spec: string,
  io: ImportFileIo,
): Promise<string | null> {
  if (/^\.{1,2}(\/|$)/.test(spec)) {
    const base = baseRel(ctx.rel, spec)
    return base === null ? null : firstExisting(io, ctx.root, [base])
  }

  const aliased = await resolveAlias(ctx, spec, io)
  if (aliased) return aliased

  const packaged = await resolvePackage(ctx, spec, io)
  if (packaged) return packaged

  // Preserve the built-in `@/` and `~/` → `src/` fallback when no project alias overrides them.
  const fallback = baseRel(ctx.rel, spec)
  return fallback === null ? null : firstExisting(io, ctx.root, [fallback])
}

const defaultIo: ImportFileIo = {
  isFile: async (root, rel) => {
    try {
      return (await api.pathInfo(`${root}/${rel}`)).isFile
    } catch {
      return false
    }
  },
  readText: async (root, rel) => {
    try {
      const payload = await api.readFile(root, rel)
      return payload.binary ? null : payload.content
    } catch {
      return null
    }
  },
}

/** Resolve a specifier to a path inside the workspace; null when not found. */
export async function resolveSpecifier(
  ctx: ImportLinkContext,
  spec: string,
  io: ImportFileIo = defaultIo,
): Promise<string | null> {
  const clean = cleanSpecifier(spec)
  if (!clean || !isLinkableSpecifier(clean)) return null
  // Resolution depends on the importing directory, not the file: files in one folder share the result.
  const key = cacheKey(ctx.root, `${dirname(ctx.rel)}\0${clean}`)
  const now = Date.now()
  const cached = resolveCache.get(key)
  if (fresh(cached, now)) return cached!.rel
  const rel = await resolveUncached(ctx, clean, io)
  boundedSet(resolveCache, key, { rel, at: now })
  return rel
}
