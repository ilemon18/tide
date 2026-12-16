// Generates the app and website icon modules from assets/icons/manifest.json and assets/icons/ui/*.svg.
// Usage: node scripts/build-ui-icons.mjs [--check]
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const ICONS_DIR = join(ROOT, 'assets', 'icons')
const OUTPUTS = [
  ['src/assets/uiIcons.generated.ts', 'app'],
  ['site/src/uiIcons.generated.ts', 'site'],
]

const SVG_ROOT_ATTRIBUTES = new Set([
  'xmlns',
  'viewBox',
  'width',
  'height',
  'fill',
  'stroke',
  'stroke-width',
  'stroke-linecap',
  'stroke-linejoin',
])
const SHAPE_ATTRIBUTES = new Set([
  'd',
  'cx',
  'cy',
  'r',
  'x',
  'y',
  'width',
  'height',
  'rx',
  'ry',
  'x1',
  'y1',
  'x2',
  'y2',
  'points',
  'fill',
  'stroke',
  'stroke-dasharray',
])
const SHAPES = new Set(['path', 'circle', 'rect', 'line', 'polyline', 'polygon'])

function parseAttributes(raw) {
  const attrs = {}
  for (const match of raw.matchAll(/([A-Za-z_:][\w:.-]*)\s*=\s*"([^"]*)"/g)) {
    attrs[match[1]] = match[2]
  }
  return attrs
}

function assertCurrentColor(attrs, id) {
  for (const key of ['fill', 'stroke']) {
    if (key in attrs && attrs[key] !== 'none' && attrs[key] !== 'currentColor')
      throw new Error(`${id}: ${key} must be currentColor or none`)
  }
  if ('stroke-dasharray' in attrs && !/^[\d.\s-]+$/.test(attrs['stroke-dasharray']))
    throw new Error(`${id}: invalid stroke-dasharray`)
}

export function validateSvgMaster(id, source) {
  if (typeof source !== 'string') throw new Error(`${id}: SVG source must be a string`)
  const trimmed = source.trim().match(/^<svg\b([^>]*)>([\s\S]*)<\/svg>$/)
  if (!trimmed) throw new Error(`${id}: expected one outer <svg> element`)

  const rootAttrs = parseAttributes(trimmed[1])
  if (rootAttrs.viewBox !== '0 0 24 24') throw new Error(`${id}: viewBox must be 0 0 24 24`)
  for (const key of Object.keys(rootAttrs)) {
    if (!SVG_ROOT_ATTRIBUTES.has(key)) throw new Error(`${id}: root attribute "${key}" is not allowed`)
  }
  assertCurrentColor(rootAttrs, id)

  const inner = trimmed[2].trim()
  if (!inner) throw new Error(`${id}: SVG has no geometry`)
  if (/<!|<\?/.test(inner)) throw new Error(`${id}: declarations and comments are not allowed`)

  for (const match of inner.matchAll(/<(\/?)([A-Za-z][\w:-]*)\b([^>]*)>/g)) {
    const [, closing, tag, rawAttrs] = match
    const name = tag.toLowerCase()
    if (!SHAPES.has(name)) throw new Error(`${id}: element <${name}> is not allowed`)
    if (closing) throw new Error(`${id}: shape elements must be self-closing`)
    if (!/\/\s*$/.test(rawAttrs)) throw new Error(`${id}: <${name}> must be self-closing`)
    const attrs = parseAttributes(rawAttrs)
    for (const key of Object.keys(attrs)) {
      if (!SHAPE_ATTRIBUTES.has(key)) throw new Error(`${id}: attribute "${key}" is not allowed`)
    }
    assertCurrentColor(attrs, id)
    const remainder = rawAttrs.replace(/([A-Za-z_:][\w:.-]*)\s*=\s*"[^"]*"/g, '').replace(/\/|\s/g, '')
    if (remainder) throw new Error(`${id}: unparsed content in <${name}>`)
  }
  if (inner.replace(/<[^>]+>/g, '').trim()) throw new Error(`${id}: text content is not allowed`)
  return inner.replace(/(<\/?[^>]+>)\s+/g, '$1').trim()
}

export function loadIconSet(root = ROOT) {
  const iconsDir = join(root, 'assets', 'icons')
  const manifest = JSON.parse(readFileSync(join(iconsDir, 'manifest.json'), 'utf8'))
  if (manifest.schemaVersion !== 1) throw new Error('manifest schemaVersion must be 1')
  if (manifest.viewBox !== '0 0 24 24') throw new Error('manifest viewBox must be 0 0 24 24')
  if (!Array.isArray(manifest.icons)) throw new Error('manifest icons must be an array')

  const ids = new Set()
  const masters = new Map()
  const mastersDir = join(iconsDir, 'ui')
  const files = readdirSync(mastersDir).filter((name) => name.endsWith('.svg')).sort()
  const fileIds = new Set(files.map((name) => name.slice(0, -4)))
  for (const entry of manifest.icons) {
    if (!entry || typeof entry.id !== 'string' || !/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(entry.id))
      throw new Error(`invalid icon id: ${JSON.stringify(entry?.id)}`)
    if (ids.has(entry.id)) throw new Error(`duplicate icon id: ${entry.id}`)
    if (typeof entry.description !== 'string' || !entry.description.trim())
      throw new Error(`${entry.id}: description is required`)
    if (!Array.isArray(entry.consumers) || entry.consumers.length === 0)
      throw new Error(`${entry.id}: consumers are required`)
    if (entry.consumers.some((consumer) => consumer !== 'app' && consumer !== 'site'))
      throw new Error(`${entry.id}: unknown consumer`)
    if (!fileIds.has(entry.id)) throw new Error(`${entry.id}: missing assets/icons/ui/${entry.id}.svg`)
    ids.add(entry.id)
    const source = readFileSync(join(mastersDir, `${entry.id}.svg`), 'utf8')
    masters.set(entry.id, { ...entry, inner: validateSvgMaster(entry.id, source) })
  }
  const orphans = [...fileIds].filter((id) => !ids.has(id))
  if (orphans.length) throw new Error(`orphan icon masters: ${orphans.join(', ')}`)
  return { ...manifest, icons: manifest.icons.map((entry) => masters.get(entry.id)) }
}

function renderAppModule(manifest) {
  const icons = manifest.icons.filter((entry) => entry.consumers.includes('app'))
  const names = icons.map((entry) => entry.id)
  return [
    '// Generated by scripts/build-ui-icons.mjs from assets/icons. Do not edit by hand.',
    `export const UI_ICON_NAMES = ${JSON.stringify(names, null, 2)} as const`,
    '',
    'export type IconName = (typeof UI_ICON_NAMES)[number]',
    '',
    'export const UI_ICONS: Record<IconName, string> = {',
    ...icons.map((entry) => `  ${JSON.stringify(entry.id)}: ${JSON.stringify(entry.inner)},`),
    '}',
    '',
  ].join('\n')
}

function renderSiteModule(manifest) {
  const icons = manifest.icons.filter((entry) => entry.consumers.includes('site'))
  const names = icons.map((entry) => entry.id)
  return [
    '// Generated by scripts/build-ui-icons.mjs from assets/icons. Do not edit by hand.',
    `export const SITE_ICON_NAMES = ${JSON.stringify(names, null, 2)} as const`,
    '',
    'export type SiteIconName = (typeof SITE_ICON_NAMES)[number]',
    '',
    'export const SITE_ICONS: Record<SiteIconName, string> = {',
    ...icons.map((entry) => `  ${JSON.stringify(entry.id)}: ${JSON.stringify(entry.inner)},`),
    '}',
    '',
  ].join('\n')
}

export function buildUiIconOutputs(root = ROOT) {
  const manifest = loadIconSet(root)
  const renderers = { app: renderAppModule, site: renderSiteModule }
  return OUTPUTS.map(([path, consumer]) => ({
    path,
    consumer,
    content: renderers[consumer](manifest),
  }))
}

function main() {
  const check = process.argv.includes('--check')
  const outputs = buildUiIconOutputs()
  const stale = []
  for (const output of outputs) {
    const absolute = join(ROOT, output.path)
    if (check) {
      if (!existsSync(absolute) || readFileSync(absolute, 'utf8') !== output.content) stale.push(output.path)
      continue
    }
    mkdirSync(dirname(absolute), { recursive: true })
    writeFileSync(absolute, output.content)
  }
  if (stale.length) {
    console.error(`Stale generated icon files: ${stale.join(', ')}`)
    console.error('Run node scripts/build-ui-icons.mjs')
    process.exitCode = 1
    return
  }
  console.log(check ? 'UI icon modules are current' : 'Generated UI icon modules')
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) main()
