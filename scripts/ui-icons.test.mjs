import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'
import { buildUiIconOutputs, loadIconSet, validateSvgMaster } from './build-ui-icons.mjs'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')

const svg = (inner, attrs = '') =>
  `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"${attrs}>${inner}</svg>`

test('the visual prompt catalog covers every manifest id and stages only ignored references', () => {
  const manifest = loadIconSet(root)
  const prompts = JSON.parse(readFileSync(join(root, 'assets/icons/prompts/ui.json'), 'utf8'))
  assert.deepEqual(prompts.map((job) => job.name), manifest.icons.map((entry) => `ui-${entry.id}`))
  for (const [index, job] of prompts.entries()) {
    const id = manifest.icons[index].id
    assert.equal(job.out, `assets/icons/.generated/${id}.png`)
    assert.equal(job.transparent, true)
    assert.equal(job.transparentMode, 'native')
    assert.ok(job.prompt.trim())
  }
})

test('generated modules are deterministic and match the checked-in files', () => {
  const first = buildUiIconOutputs(root)
  const second = buildUiIconOutputs(root)
  assert.deepEqual(first, second)
  for (const output of first) {
    assert.equal(readFileSync(join(root, output.path), 'utf8'), output.content, `${output.path} is stale`)
  }
})

test('generated modules contain only theme-aware geometry and keep GitHub out of the icon set', () => {
  const outputs = buildUiIconOutputs(root)
  for (const output of outputs) {
    assert.doesNotMatch(output.content, /#[0-9a-f]{3,8}\b|rgba?\(/i)
  }
  const site = outputs.find((output) => output.consumer === 'site').content
  assert.match(site, /"star":/)
  assert.match(site, /"arrow-right":/)
  assert.doesNotMatch(site, /github/)
})

test('SVG master validation accepts geometry and rejects unsafe or fixed-color content', () => {
  assert.equal(validateSvgMaster('ok', svg('<path d="M4 4h16"/>')), '<path d="M4 4h16"/>')
  assert.throws(() => validateSvgMaster('wrong-viewbox', svg('<path d="M4 4h16"/>').replace('0 0 24 24', '0 0 16 16')), /viewBox/)
  assert.throws(() => validateSvgMaster('fixed-color', svg('<path d="M4 4h16" stroke="#111827"/>')), /currentColor/)
  assert.throws(() => validateSvgMaster('script', svg('<script>alert(1)</script>')), /not allowed/)
  assert.throws(() => validateSvgMaster('style', svg('<path d="M4 4h16" style="stroke:red"/>')), /not allowed/)
  assert.throws(() => validateSvgMaster('stroke-width', svg('<path d="M4 4h16" stroke-width="2"/>')), /not allowed/)
  assert.throws(() => validateSvgMaster('text', svg('<path d="M4 4h16"/>label')), /text content/)
})
