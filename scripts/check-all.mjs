import { spawn } from 'node:child_process'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const NODE = process.execPath

const guards = [
  ['icons:check', 'scripts/build-ui-icons.mjs', ['--check']],
  ['i18n', 'scripts/i18n-check.mjs', []],
  ['i18n:scan', 'scripts/i18n-scan.mjs', []],
  ['check:workflows', 'scripts/check-workflows.mjs', []],
  ['check:overlays', 'scripts/overlay-guards.mjs', []],
]

async function run(label, script, args = []) {
  const started = performance.now()
  const command = script === 'cargo' ? 'cargo' : NODE
  const argv = script === 'cargo' ? args : [script, ...args]
  const code = await new Promise(resolveCode => {
    const child = spawn(command, argv, { cwd: ROOT, stdio: 'inherit' })
    child.on('error', error => {
      console.error(`[check] ${label}: ${error.message}`)
      resolveCode(1)
    })
    child.on('close', status => resolveCode(status ?? 1))
  })
  console.error(`[check] ${label}${code ? ' failed' : ''} ${Math.round(performance.now() - started)} ms`)
  return code
}

export async function runChecks(mode, execute = run) {
  async function docs() {
    const tests = await execute('docs tests', '--test', [
      'scripts/ai-docs.test.mjs', 'scripts/clean-local-acceptance.test.mjs', 'scripts/check-all.test.mjs',
    ])
    return tests || execute('check:docs', 'scripts/check-ai-docs.mjs')
  }

  const changed = () => execute('test:changed', 'node_modules/vitest/vitest.mjs', [
    'run', '--dir', 'src', '--changed', '--passWithNoTests',
  ])

  if (mode === '--changed') return changed()
  if (mode === '--docs') return docs()
  const results = await Promise.all(guards.map(args => execute(...args)))
  if (results.some(Boolean)) return 1

  // Let documentation checks overlap TypeScript, but keep Cargo and tsc apart.
  const typecheck = execute('typecheck', 'node_modules/typescript/bin/tsc', ['--noEmit'])
  if (mode === '--fast') return (await typecheck) || changed()
  if (mode !== '--verify') return typecheck
  const [types, documentation] = await Promise.all([typecheck, docs()])
  return types || documentation || execute('check:rust', 'cargo', ['check', '--manifest-path', 'src-tauri/Cargo.toml'])
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const started = performance.now()
  process.exitCode = await runChecks(process.argv[2])
  console.error(`[check] total ${Math.round(performance.now() - started)} ms`)
}
