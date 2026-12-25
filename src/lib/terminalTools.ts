import type { Terminal } from '@xterm/xterm'
import { budget } from './memoryBudget'
import { relFromAbsolute } from './paths'
import { validCommand } from './projectShortcuts'

export type ProjectScript = { command: string; body: string }
const locks = [
  ['pnpm-lock.yaml', 'pnpm'], ['yarn.lock', 'yarn'], ['bun.lock', 'bun'],
  ['bun.lockb', 'bun'], ['package-lock.json', 'npm'],
] as const

/** Script bodies are displayed as untrusted text. Only a portable script name goes to the shell. */
export async function projectScripts(root: string, api: Pick<typeof import('./ipc').api, 'statFile' | 'readFile'>) {
  const manifest = 'package.json'
  let stat
  try { stat = await api.statFile(root, manifest) } catch { return null }
  if (stat.size > budget.packageManifestBytes()) return null
  const file = await api.readFile(root, manifest)
  if (file.binary || file.size > budget.packageManifestBytes()) return null
  const pkg = JSON.parse(file.content.replace(/^\uFEFF/, ''))
  if (!pkg?.scripts || typeof pkg.scripts !== 'object' || Array.isArray(pkg.scripts)) return null
  const declared = typeof pkg.packageManager === 'string' ? pkg.packageManager.split('@')[0] : ''
  let manager: string = declared
  if (!locks.some(([, name]) => name === manager)) {
    const present = await Promise.all(locks.map(([name, runner]) =>
      api.statFile(root, name).then(() => runner, () => null)))
    manager = present.find(Boolean) ?? 'npm'
  }
  const scripts: ProjectScript[] = []
  let partial = false
  for (const [name, body] of Object.entries(pkg.scripts)) {
    const command = manager + ' run ' + name
    if (scripts.length >= budget.projectScripts()) { partial = true; break }
    if (typeof body !== 'string' || !/^[a-zA-Z0-9_][\w:./-]*$/.test(name) || !validCommand(command)) {
      partial = true
      continue
    }
    scripts.push({ command, body })
  }
  return { scripts, partial }
}

export type TerminalExcerpt = { text: string; clipped: boolean }

type OutputBuffer = {
  baseY: number
  cursorY: number
  getLine: (index: number) => { translateToString: (trim: boolean) => string; isWrapped: boolean } | undefined
}

export function outputTail(buffer: OutputBuffer, start?: number): TerminalExcerpt {
  const end = buffer.baseY + buffer.cursorY
  const limit = budget.terminalSnapshotChars()
  const first = Math.max(0, start ?? 0, end - budget.terminalSnapshotRows() + 1)
  const lines: string[] = []
  let wrapped = false
  let size = 0
  let index = end
  for (; index >= first && size < limit; index--) {
    const line = buffer.getLine(index)
    if (!line) continue
    const value = line.translateToString(!wrapped) + (wrapped || !lines.length ? '' : '\n')
    lines.push(value)
    size += value.length
    wrapped = line.isWrapped
  }
  const text = lines.reverse().join('').trimEnd()
  let offset = Math.max(0, text.length - limit)
  if (offset && /[\uDC00-\uDFFF]/.test(text[offset])) offset++
  return { text: text.slice(offset), clipped: offset > 0 || index >= Math.max(start ?? 0, 0) || start === -1 }
}

export function looksLikeError(text: string): boolean {
  return /(?:^|\s)(?:error(?:\s+TS\d+|\[E\d+\])?:|fatal:|[A-Za-z]+Error:|Traceback \(most recent call last\)|ERR_[A-Z0-9_]+|npm (?:ERR!|error)|command not found|failed to compile|exit code [1-9]\d*)/im.test(text)
}

/** Track positions only. Never retain keystrokes or a second transcript, including for password prompts. */
export function trackTerminalOutput(term: Terminal, report: (failed: boolean) => void, visible: () => boolean) {
  let marker: ReturnType<Terminal['registerMarker']> | undefined
  let finished = false
  let timer: ReturnType<typeof setTimeout> | undefined
  const reset = () => {
    clearTimeout(timer)
    marker?.dispose()
    marker = undefined
    finished = false
    report(false)
  }
  const submit = () => {
    reset()
    if (term.buffer.active.type === 'normal') marker = term.registerMarker()
  }
  // Shell integration is optional. Take a definitive exit status over a heuristic when available.
  const hooks = [133, 633].map(code => term.parser.registerOscHandler(code, data => {
    if (data === 'C' && (!marker || finished)) submit()
    const match = /^D;(\d+)(?:;|$)/.exec(data)
    if (match && marker) {
      finished = true
      clearTimeout(timer)
      report(Number(match[1]) !== 0)
    }
    return false
  }))
  return {
    submit,
    reset,
    read: () => outputTail(term.buffer.active, term.buffer.active.type === 'normal' ? marker?.line : undefined),
    written() {
      if (!marker || finished) return
      clearTimeout(timer)
      timer = setTimeout(() => {
        if (marker && !finished && visible() && term.buffer.active.type === 'normal') {
          report(looksLikeError(outputTail(term.buffer.active, marker.line).text))
        }
      }, 600)
    },
    dispose() {
      clearTimeout(timer)
      marker?.dispose()
      marker = undefined
      hooks.forEach(item => item.dispose())
    },
  }
}

export type SourceLocation = { rel: string; line: number; column: number }

/** Resolve common JS, TypeScript, Rust and Python locations within the terminal's startup project. */
export function sourceLocations(text: string, root: string, startup: string): SourceLocation[] {
  const found = new Map<string, SourceLocation>()
  const pattern = /(?:^|[\s("'`])((?:[a-zA-Z]:[\\/][^\r\n"'`<>():]*?|[^\s"'`<>():]+?)\.[\w-]+)(?::(\d+)(?::(\d+))?|\((\d+),\s*(\d+)\)|", line (\d+))/g
  for (const match of text.matchAll(pattern)) {
    const path = match[1].replaceAll('\\', '/')
    const line = Number(match[2] ?? match[4] ?? match[6])
    const column = Number(match[3] ?? match[5] ?? 1)
    if (!line || !column || line > 2 ** 31 || column > 2 ** 31) continue
    const relative = /^(?:[a-zA-Z]:)?\//.test(path)
      ? relFromAbsolute(root, path)
      : [startup, path.replace(/^\.\//, '')].filter(Boolean).join('/')
    if (!relative || relative.includes(':') || /[\0-\x1f]/.test(relative) ||
      relative.split('/').some(part => !part || part === '..' || part === '.')) continue
    found.set(relative + ':' + line + ':' + column, { rel: relative, line, column })
    if (found.size === 8) break
  }
  return [...found.values()]
}
