import { relFromAbsolute } from './paths'

export type AgentFileLink = { rel: string; line?: number; col?: number }

/** Resolve model-produced links against the chat root; native reads still authorize/canonicalize. */
export function resolveAgentFileLink(root: string, href: string): AgentFileLink | null {
  if (!root || !href.trim()) return null
  const raw = href.trim()
  // Only file references, never URL schemes, network shares or same-document anchors.
  if (raw.startsWith('#') || raw.startsWith('//')) return null
  const fragment = /#L(\d+)(?:C(\d+))?$/.exec(raw)
  let path: string
  try { path = decodeURIComponent(raw.split(/[?#]/, 1)[0]) } catch { return null }
  if (!path || /[\u0000-\u001f\u007f]/.test(path) || path.startsWith('//')) return null
  const scheme = /^([A-Za-z][A-Za-z0-9+.-]*):/.exec(path)
  if (scheme && !/^[A-Za-z]:[\\/]/.test(path) &&
    !(scheme[1].includes('.') && /:\d+(?::\d+)?$/.test(path))) return null
  const location = /:(\d+)(?::(\d+))?$/.exec(path)
  if (location) path = path.slice(0, location.index)
  const absolute = path.startsWith('/') || /^[A-Za-z]:[\\/]/.test(path)
  if (!absolute && /^[A-Za-z][A-Za-z0-9+.-]*:/.test(path)) return null
  if (absolute) {
    const relative = relFromAbsolute(root, path)
    if (relative === null) return null
    path = relative
  } else if (path.includes('\\')) return null
  const parts: string[] = []
  for (const part of path.split('/')) {
    if (!part || part === '.') continue
    if (part === '..') {
      if (!parts.length) return null
      parts.pop()
    } else parts.push(part)
  }
  if (!parts.length) return null
  const position = fragment ?? location
  if (!position) return { rel: parts.join('/') }
  const line = Number(position[1])
  const col = Number(position[2] ?? 1)
  if (!Number.isSafeInteger(line) || line < 1 || !Number.isSafeInteger(col) || col < 1) return null
  return { rel: parts.join('/'), line, col }
}

const audioTypes = new Map([
  ['wav', 'audio/wav'], ['mp3', 'audio/mpeg'], ['m4a', 'audio/mp4'], ['aac', 'audio/aac'],
  ['ogg', 'audio/ogg'], ['opus', 'audio/ogg'], ['flac', 'audio/flac'], ['weba', 'audio/webm'],
])

export function agentAudioType(rel: string) {
  const ext = /\.([a-z0-9]+)$/i.exec(rel)?.[1]
  return ext && audioTypes.get(ext.toLowerCase())
}

/** Extensions that identify a bare `name.ext` span as a file without a directory prefix. */
const BARE_FILE_EXTENSIONS = new Set([
  ...audioTypes.keys(),
  'astro', 'bash', 'bat', 'c', 'cc', 'cfg', 'cjs', 'cmd', 'conf', 'cpp', 'cs', 'css', 'cts', 'csv',
  'dart', 'erl', 'ex', 'exs', 'fish', 'fs', 'fsx', 'gif', 'go', 'gradle', 'graphql', 'gql', 'h', 'hbs',
  'hh', 'hpp', 'htm', 'html', 'ico', 'ini', 'ipynb', 'java', 'jpeg', 'jpg', 'js', 'json', 'json5',
  'jsonc', 'jsx', 'kt', 'kts', 'less', 'lock', 'lua', 'md', 'mdx', 'mjs', 'mod', 'mts', 'pdf', 'php',
  'pl', 'pm', 'png', 'prisma', 'properties', 'proto', 'ps1', 'py', 'r', 'rb', 'rs', 'sass', 'scala',
  'scss', 'sh', 'sql', 'svelte', 'sum', 'svg', 'swift', 'tf', 'tfvars', 'toml', 'ts', 'tsx', 'txt',
  'vue', 'webp', 'xml', 'yaml', 'yml', 'zig', 'zsh',
])

/** Extensionless filenames that still read as files rather than prose or identifiers. */
const NAMED_FILES = new Set([
  '.dockerignore', '.editorconfig', '.env', '.gitattributes', '.gitignore', '.gitmodules', '.npmrc',
  '.nvmrc', '.prettierrc', 'brewfile', 'changelog', 'dockerfile', 'gemfile', 'justfile', 'license',
  'makefile', 'notice', 'procfile', 'readme', 'rakefile',
])

const CODE_LOCATION = /(?::\d+(?::\d+)?|#L\d+(?:C\d+)?)$/
const CODE_UNSAFE = /["'`()\[\]{}<>|*;,!?=&$]/
const CODE_EXTENSION = /^[A-Za-z][A-Za-z0-9]{0,9}$/

/** Inline code must look like a filename before it can become a link. */
function looksLikeCodeFilePath(raw: string): boolean {
  if (!raw || raw !== raw.trim() || /\s/.test(raw) || CODE_UNSAFE.test(raw)) return false
  const located = CODE_LOCATION.test(raw)
  const path = located ? raw.replace(CODE_LOCATION, '') : raw
  if (!path || path.endsWith('/') || path.endsWith('\\')) return false
  const drive = /^[A-Za-z]:[\\/]/.test(path)
  if (!drive && (path.includes(':') || path.includes('\\'))) return false
  const base = path.slice(Math.max(path.lastIndexOf('/'), path.lastIndexOf('\\')) + 1)
  if (!base) return false
  if (NAMED_FILES.has(base.toLowerCase())) return true
  const dot = base.lastIndexOf('.')
  if (dot <= 0 || !CODE_EXTENSION.test(base.slice(dot + 1))) return false
  // A directory prefix or a line/column suffix already identifies a path. A bare name only counts
  // with a code/config extension, so dotted lookups such as `console.log` stay plain code.
  return located || /[\\/]/.test(path) || BARE_FILE_EXTENSIONS.has(base.slice(dot + 1).toLowerCase())
}

/** Resolve inline-code file references against the chat root without requiring a Markdown link. */
export function resolveAgentCodeFileLink(root: string, code: string): AgentFileLink | null {
  if (!root || !looksLikeCodeFilePath(code)) return null
  return resolveAgentFileLink(root, code)
}

/** Resolve a bare inline-code filename against an indexed workspace: root match first, then a unique nested match. */
export function resolveIndexedBareFile(files: readonly string[], name: string): string | null {
  if (!name || name.includes('/') || name.includes('\\')) return null
  let nested: string | null = null
  let ambiguous = false
  for (const file of files) {
    if (file === name) return name
    if (!ambiguous && file.endsWith(`/${name}`)) {
      if (nested === null) nested = file
      else ambiguous = true
    }
  }
  return ambiguous ? null : nested
}
