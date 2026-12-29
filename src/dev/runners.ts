export const runners = {
  Vitest: 'npx --no-install vitest run --reporter=json',
  Jest: 'npx --no-install jest --json --runInBand',
  Cargo: 'cargo test -- --format=pretty',
  Pytest: 'python -m pytest -v --tb=short',
  Go: 'go test -json ./...',
}
export type Runner = keyof typeof runners
export type Result = { file: string; name: string; status: 'passed' | 'failed' | 'skipped'; detail: string }
export function parseResults(runner: Runner, output: string): Result[] {
  const rows: Result[] = []
  const clean = output.replace(/\x1b\[[0-9;]*m/g, '')
  if (runner === 'Vitest' || runner === 'Jest') {
    const start = clean.search(/\{\s*"(?:num|success|testResults|startTime)/)
    if (start < 0) return []
    try {
      const report = JSON.parse(clean.slice(start, clean.lastIndexOf('}') + 1))
      for (const suite of report.testResults) {
        if (typeof suite.name !== 'string' || !Array.isArray(suite.assertionResults)) continue
        for (const test of suite.assertionResults) {
          if (typeof test?.fullName !== 'string') continue
          rows.push({
            file: suite.name,
            name: test.fullName,
            status: test.status === 'failed' ? 'failed' : test.status === 'passed' ? 'passed' : 'skipped',
            detail: test.failureMessages?.join('\n') ?? '',
          })
        }
      }
    } catch {
      return []
    }
  } else {
    let file = ''
    for (const line of clean.split(/\r?\n/)) {
      if (runner === 'Go') {
        try {
          const { Action, Package, Test } = JSON.parse(line)
          if (typeof Test === 'string' && typeof Package === 'string' && ['pass', 'fail', 'skip'].includes(Action))
            rows.push({
              file: Package,
              name: Test,
              status: Action === 'fail' ? 'failed' : Action === 'pass' ? 'passed' : 'skipped',
              detail: '',
            })
        } catch {
          /* compiler output */
        }
        continue
      }
      if (line.trim().startsWith('Running ')) file = line.trim().slice(8).split(' (')[0]
      const match =
        runner === 'Cargo'
          ? /^test (.+) \.\.\. (ok|FAILED|ignored)/.exec(line)
          : /^(.+?\.py)::(.+?) (PASSED|FAILED|ERROR|SKIPPED|XFAIL|XPASS)\b/.exec(line)
      if (!match) continue
      const [, path, name, status] = runner === 'Cargo' ? ['', file, match[1], match[2]] : match
      rows.push({
        file: path,
        name,
        status: /FAILED|ERROR/.test(status) ? 'failed' : /ok|PASSED/.test(status) ? 'passed' : 'skipped',
        detail: '',
      })
    }
  }
  return rows.slice(0, 2000)
}

// Never interpolate arbitrary output into a shell command.
export function filtered(runner: Runner, tests: Result[]) {
  const command = runners[runner]
  if (!tests.length || tests.length > 100 || tests.some((t) => !/^[\w ./:@-]{1,256}$/.test(t.name))) return null
  const names = tests.map((t) => t.name.replaceAll('.', '\\.'))
  if (runner === 'Go' && names.some((n) => n.includes('/'))) return null
  if (runner === 'Go') return command + ' -run "^(' + names.join('|') + ')$"'
  if (runner === 'Cargo')
    return tests.map((t) => t.name).every((n) => !n.startsWith('-') && !n.includes(' '))
      ? command + ' --exact ' + tests.map((t) => t.name).join(' ')
      : null
  if (runner === 'Pytest')
    return tests.every((t) => /^[\w./-]+\.py$/.test(t.file) && !t.file.startsWith('-') && !t.file.includes('..'))
      ? command + tests.map((t) => ' "' + t.file + '::' + t.name + '"').join('')
      : null
  return command + ' -t "^(' + names.join('|') + ')$"'
}
export type Profile = { name: string; command: string; cwd: string; env: string }
export function environment(text: string) {
  const lines = text.split(/\r?\n/).filter((line) => line.trim())
  if (!lines.every((line) => /^[a-zA-Z_]\w*=/.test(line))) return null
  return Object.fromEntries(
    lines.map((line) => [line.slice(0, line.indexOf('=')), line.slice(line.indexOf('=') + 1)]),
  )
}
