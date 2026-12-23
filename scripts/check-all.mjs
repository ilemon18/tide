// Runs the frontend guards behind `pnpm check` without spawning a nested package manager per script.
// The five read-only guards run concurrently; typecheck waits for them so memory-heavy work stays single.
import { spawn } from 'node:child_process'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const NODE = process.execPath

function run(label, script, args) {
  return new Promise((done) => {
    const child = spawn(NODE, [join(ROOT, script), ...args], { cwd: ROOT, stdio: ['ignore', 'pipe', 'pipe'] })
    let stdout = ''
    let stderr = ''
    child.stdout.on('data', (chunk) => { stdout += chunk })
    child.stderr.on('data', (chunk) => { stderr += chunk })
    child.on('error', (error) => done({ label, code: 1, stdout, stderr: stderr + error.message + '\n' }))
    child.on('close', (code, signal) => done({
      label,
      code: code ?? 1,
      stdout,
      stderr: signal ? stderr + `terminated by ${signal}\n` : stderr,
    }))
  })
}

const guards = [
  ['icons:check', 'scripts/build-ui-icons.mjs', ['--check']],
  ['i18n', 'scripts/i18n-check.mjs', []],
  ['i18n:scan', 'scripts/i18n-scan.mjs', []],
  ['check:workflows', 'scripts/check-workflows.mjs', []],
  ['check:overlays', 'scripts/overlay-guards.mjs', []],
]

const results = await Promise.all(guards.map(([label, script, args]) => run(label, script, args)))
let failed = false
for (const result of results) {
  if (result.stdout) process.stdout.write(result.stdout)
  if (result.stderr) process.stderr.write(result.stderr)
  if (result.code !== 0) {
    failed = true
    console.error(`[check] ${result.label} failed`)
  }
}
if (failed) process.exit(1)

const typecheck = await run('typecheck', 'node_modules/typescript/bin/tsc', ['--noEmit'])
if (typecheck.stdout) process.stdout.write(typecheck.stdout)
if (typecheck.stderr) process.stderr.write(typecheck.stderr)
if (typecheck.code !== 0) console.error('[check] typecheck failed')
process.exit(typecheck.code)
