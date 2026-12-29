import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { inflateSync } from 'node:zlib'
import { dmgConfigIssues, dmgLayoutIssues, dmgWorkflowIssues } from './dmg-contract.mjs'
import { renderDmgBackground } from './make-dmg-background.mjs'

const configUrl = new URL('../src-tauri/tauri.conf.json', import.meta.url)
const dmg = JSON.parse(readFileSync(configUrl, 'utf8')).bundle.macOS.dmg
const png = readFileSync(new URL(dmg.background, configUrl))
const workflow = readFileSync(new URL('../.github/workflows/release-compile.yml', import.meta.url), 'utf8')

test('committed DMG artwork matches the configured layout and its generator', () => {
  assert.deepEqual(dmgConfigIssues(dmg, (path) => readFileSync(new URL(path, configUrl))), [])
  assert.deepEqual(renderDmgBackground(dmg), png, 'regenerate with node scripts/make-dmg-background.mjs')

  const compressed = []
  for (let offset = 8; offset < png.length;) {
    const length = png.readUInt32BE(offset)
    if (png.toString('ascii', offset + 4, offset + 8) === 'IDAT') {
      compressed.push(png.subarray(offset + 8, offset + 8 + length))
    }
    offset += length + 12
  }
  const raw = inflateSync(Buffer.concat(compressed))
  const stride = dmg.windowSize.width * 4 + 1
  assert.equal(raw.length, stride * dmg.windowSize.height)
  for (let y = 0; y < dmg.windowSize.height; y++) {
    assert.equal(raw[y * stride], 0, 'rows use the unfiltered PNG encoding')
    for (let x = 0; x < dmg.windowSize.width; x++) {
      assert.equal(raw[y * stride + x * 4 + 4], 255, 'Finder background is opaque')
    }
  }
  const pixel = (x, y) => [...raw.subarray(y * stride + x * 4 + 1, y * stride + x * 4 + 4)]
  const centerX = (dmg.appPosition.x + dmg.applicationFolderPosition.x) / 2
  assert.deepEqual(pixel(centerX, dmg.appPosition.y), [40, 105, 153], 'arrow points between the native icons')
  assert.deepEqual(pixel(dmg.appPosition.x, dmg.appPosition.y), pixel(dmg.applicationFolderPosition.x, dmg.applicationFolderPosition.y), 'artwork leaves native icon positions clear')
})

test('missing and invalid DMG layouts fail before reading the background', () => {
  for (const invalid of [
    undefined,
    { ...dmg, background: undefined },
    { ...dmg, windowSize: { width: 0, height: 400 } },
    { ...dmg, windowSize: { width: 660.5, height: 400 } },
    { ...dmg, appPosition: { x: -1, y: 170 } },
    { ...dmg, applicationFolderPosition: { x: dmg.windowSize.width, y: 170 } },
    { ...dmg, applicationFolderPosition: { x: 480, y: dmg.windowSize.height } },
    { ...dmg, appPosition: dmg.applicationFolderPosition },
    { ...dmg, appPosition: dmg.applicationFolderPosition, applicationFolderPosition: dmg.appPosition },
    { ...dmg, applicationFolderPosition: { x: 480, y: 180 } },
  ]) {
    assert.ok(dmgLayoutIssues(invalid).length > 0)
    let reads = 0
    assert.ok(dmgConfigIssues(invalid, () => { reads++; return png }).length > 0)
    assert.equal(reads, 0)
  }
})

test('missing, malformed and stale background resources prevent release preflight', () => {
  assert.match(dmgConfigIssues(dmg, () => { throw new Error('ENOENT') })[0], /cannot read.*ENOENT/)
  for (const invalid of [Buffer.alloc(0), Buffer.alloc(png.length), png.subarray(0, 32), png.subarray(0, png.length - 12)]) {
    assert.match(dmgConfigIssues(dmg, () => invalid)[0], /not a complete PNG/)
  }
  assert.match(dmgConfigIssues({ ...dmg, windowSize: { width: 800, height: 500 } }, () => png)[0], /dimensions.*do not match/)
})

test('cache warming cannot package and each platform finishes before publication', () => {
  const release = readFileSync(new URL('../.github/workflows/release.yml', import.meta.url), 'utf8')
  const triggers = release.split(/^on:/m)[1].split(/^\S/m)[0]
  assert.match(triggers, /^\s*push:\s+tags: \["v\*"\]\s*$/)
  assert.doesNotMatch(workflow, /^\s*push:/m)
  assert.match(release, /platform: \$\{\{ toJSON\(matrix\) \}\}/)
  assert.match(release, /\n  release:\s+name: [^\n]+\s+needs: \[version, build\]/)
  assert.match(workflow, /target: .*fromJSON\(inputs\.platform\)\.rust_targets/)
  assert.match(workflow, /\n  bundle:\s+name: [^\n]+\s+needs: compile\s+if: inputs\.version != ''/)
  const compile = workflow.split('\n  bundle:')[0]
  const symbols = compile.split(/^      - /m).find(step => step.includes('name: symbols-'))
  assert.ok(symbols?.includes("if: inputs.version != '' && runner.os == 'macOS'"))
  assert.ok(symbols.includes('name: symbols-${{ inputs.version }}-${{ matrix.target }}'))
  assert.ok(symbols.includes('release/tide.dSYM'))
  assert.ok(compile.includes('test -n "$binary_uuid" && test "$binary_uuid" = "$symbols_uuid"'))
  assert.ok(release.includes('pattern: "{release-notes,tide-macos-*,tide-win-*}"'))
  for (const command of ['pnpm install --frozen-lockfile', 'pnpm tauri build --no-bundle']) {
    const step = compile.split(/^      - /m).find(block => block.includes(command))
    assert.ok(step?.includes("if: inputs.version != '' || steps.rust.outputs.cache-hit != 'true'"))
    if (command === 'pnpm tauri build --no-bundle') {
      assert.ok(step.includes("CARGO_PROFILE_RELEASE_PANIC: ${{ runner.os == 'Windows' && 'abort' || 'unwind' }}"))
    }
  }
})

test('release builds opt into Finder layout only on macOS before invoking Tauri', () => {
  assert.deepEqual(dmgWorkflowIssues(workflow), [])
  const optIn = 'export TAURI_BUNDLER_DMG_IGNORE_CI=true'
  for (const invalid of [
    workflow.replace('binary-aarch64-apple-darwin/tide', 'binary-x86_64-apple-darwin/tide'),
    workflow.replace('-verify_arch arm64 x86_64', '-verify_arch x86_64'),
    workflow.replace('pnpm tauri bundle', 'pnpm tauri build'),
    workflow.replace(optIn, ''),
    workflow.replace(optIn, '# ' + optIn),
    workflow.replace(optIn, 'export TAURI_BUNDLER_DMG_IGNORE_CI=false'),
    workflow.replace('if [ "${RUNNER_OS}" = "macOS" ]; then', 'if [ "${RUNNER_OS}" = "Windows" ]; then'),
    workflow.replace(optIn, '').replace('          pnpm tauri bundle "${args[@]}"', '          pnpm tauri bundle "${args[@]}"\n          ' + optIn),
    workflow.replace('      - name: Build release installers', '      - name: Another step'),
    workflow.replaceAll('set -euo pipefail', 'set -uo pipefail'),
  ]) {
    assert.ok(dmgWorkflowIssues(invalid).length > 0)
  }
})
