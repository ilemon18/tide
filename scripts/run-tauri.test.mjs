import { test } from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdtempSync, readdirSync, readFileSync, writeFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { developmentVersion, tauriArguments } from './run-tauri.mjs'

const tauriDir = new URL('../src-tauri/', import.meta.url)
const config = name => JSON.parse(readFileSync(new URL(name, tauriDir), 'utf8'))
const production = config('tauri.conf.json')

test('isolates development and debug builds from the installed app identity', () => {
  const development = config('tauri.dev.conf.json')

  assert.equal(development.productName, 'Tide Dev')
  assert.notEqual(development.identifier, production.identifier)
  assert.deepEqual(tauriArguments(['dev']), ['dev', '--config', 'src-tauri/tauri.dev.conf.json'])
  assert.deepEqual(tauriArguments(['build', '--debug']), ['build', '--debug', '--config', 'src-tauri/tauri.dev.conf.json'])
  assert.deepEqual(tauriArguments(['build']), ['build'])
})

test('no build claims file types and macOS still accepts explicit Dock drops', () => {
  for (const name of readdirSync(tauriDir)) {
    if (!/^tauri(?:\.\w+)?\.conf\.json$/.test(name) || name === 'tauri.macos.conf.json') continue
    assert.deepEqual(config(name).bundle?.fileAssociations ?? [], [], name)
  }
  const drops = config('tauri.macos.conf.json').bundle.fileAssociations
  for (const entry of drops) {
    assert.equal(entry.rank, 'None')
    assert.deepEqual(entry.ext, [])
    assert.equal(entry.mimeType, undefined)
    assert.equal(entry.exportedType, undefined)
  }
  assert.deepEqual(drops.flatMap(entry => entry.contentTypes).sort(), ['public.folder', 'public.text'])
})

test('the Windows release installer limits legacy association cleanup to the current user', () => {
  const { installerHooks } = config('tauri.windows.conf.json').bundle.windows.nsis
  const [hook, uninstall] = readFileSync(new URL(installerHooks, tauriDir), 'utf8').split('!macro NSIS_HOOK_POSTUNINSTALL')
  assert.match(hook, /^!macro NSIS_HOOK_POSTINSTALL$/m)
  assert.ok(hook.includes(`!if "\${BUNDLEID}" == "${production.identifier}"`))
  const legacy = hook.match(/^!define TIDE_LEGACY_EXTENSIONS "([^"]+)"/m)?.[1].split(' ')
  for (const ext of ['js', 'java', 'bat', 'cmd', 'ps1']) assert.ok(legacy?.includes(ext), ext)
  assert.match(hook, /^!define TIDE_LEGACY_PROGID "Tide Text Document"$/m)
  const edits = hook.split(/\r?\n/).map(line => line.trim()).filter(line => /^(?:Write|Delete)Reg/i.test(line))
  for (const line of edits) {
    assert.match(line, /^(?:WriteRegStr|DeleteRegValue|DeleteRegKey \/ifempty) HKCU /)
    assert.doesNotMatch(line, /\\UserChoice|\\OpenWithList/i)
  }
  assert.deepEqual(edits.filter(line => line.startsWith('Write')), [
    'WriteRegStr HKCU "Software\\Classes\\.$TideExt" "" "$TideBackup"',
  ])
  assert.ok(edits.some(line => line.endsWith('\\FileExts\\.$TideExt\\OpenWithProgids" "${TIDE_LEGACY_PROGID}"')))
  assert.ok(uninstall.includes('$UpdateMode != 1'))
  assert.ok(uninstall.includes('"$INSTDIR\\${MAINBINARYNAME}.exe" "%1"'))
  assert.ok(uninstall.includes('"Software\\Classes\\${BUNDLEID}.Editor\\Capabilities"'))
  assert.deepEqual(uninstall.split(/\r?\n/).map(line => line.trim()).filter(line => /^(?:Write|Delete)Reg/i.test(line)), [
    'DeleteRegValue HKCU "Software\\RegisteredApplications" "${PRODUCTNAME}"',
    'DeleteRegKey HKCU "Software\\Classes\\${BUNDLEID}.Editor"',
  ])
})

test('development stamps the newest reachable version, ignoring other branches and invalid tags', () => {
  const root = mkdtempSync(join(tmpdir(), 'tide-dev-version-'))
  const git = (...args) => execFileSync('git', args, { cwd: root, stdio: 'pipe', encoding: 'utf8' }).trim()
  try {
    writeFileSync(join(root, 'package.json'), '{"version":"0.0.1"}')
    git('init')
    git('config', 'user.name', 'Fixture')
    git('config', 'user.email', 'fixture@example.com')
    git('commit', '--allow-empty', '-m', 'Initial')
    git('tag', 'v0.0.9')
    git('tag', 'v0.0.17-beta.2')
    git('tag', 'v0.0.17-beta.10')
    git('tag', 'v0.0.17')
    git('tag', 'v99.invalid')
    git('tag', 'v99.01.0')
    git('tag', 'v99.1.0-beta.01')
    const head = git('rev-parse', 'HEAD')
    git('checkout', '-b', 'future')
    git('commit', '--allow-empty', '-m', 'Future')
    git('tag', 'v9.0.0')
    git('checkout', '--detach', head)
    assert.equal(developmentVersion(root), '0.0.17')
  } finally { rmSync(root, { recursive: true, force: true }) }
})

test('development falls back to package metadata without reachable tags or Git', () => {
  const root = mkdtempSync(join(tmpdir(), 'tide-dev-fallback-'))
  try {
    writeFileSync(join(root, 'package.json'), '{"version":"1.2.3"}')
    assert.equal(developmentVersion(root), '1.2.3')
    execFileSync('git', ['init'], { cwd: root, stdio: 'pipe' })
    execFileSync('git', ['-c', 'user.name=Fixture', '-c', 'user.email=fixture@example.com', 'commit', '--allow-empty', '-m', 'Initial'], { cwd: root, stdio: 'pipe' })
    assert.equal(developmentVersion(root), '1.2.3')
  } finally { rmSync(root, { recursive: true, force: true }) }
})
