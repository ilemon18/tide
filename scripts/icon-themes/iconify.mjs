// Helpers shared by the file-icon generator. Everything here is build-time only: the generated
// sprite is plain SVG markup, so the icon packages never ship inside the app bundle.
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const require = createRequire(import.meta.url)

export function projectRoot() {
  return resolve(dirname(fileURLToPath(import.meta.url)), '../..')
}

export function loadIconify(packageName) {
  const path = require.resolve(`${packageName}/icons.json`)
  return JSON.parse(readFileSync(path, 'utf8'))
}

function aliasIcon(data, name, seen = new Set()) {
  const alias = data.aliases?.[name]
  if (!alias?.parent || seen.has(name)) return null
  seen.add(name)
  const parent = data.icons[alias.parent] ?? aliasIcon(data, alias.parent, seen)
  if (!parent) return null
  const rotated = alias.rotate ? ` rotate(${alias.rotate} ${(parent.width ?? data.width ?? 16) / 2} ${(parent.height ?? data.height ?? 16) / 2})` : ''
  const flip = alias.hFlip || alias.vFlip
    ? ` translate(${alias.hFlip ? (parent.width ?? data.width ?? 16) : 0} ${alias.vFlip ? (parent.height ?? data.height ?? 16) : 0}) scale(${alias.hFlip ? -1 : 1} ${alias.vFlip ? -1 : 1})`
    : ''
  const transform = `${flip}${rotated}`.trim()
  return {
    ...parent,
    body: transform ? `<g transform="${transform}">${parent.body}</g>` : parent.body,
  }
}

/** Resolve an Iconify icon and its viewBox; aliases inherit their parent's geometry. */
export function readIconifyIcon(data, name, fallbackSize = 16) {
  const icon = data.icons?.[name] ?? aliasIcon(data, name)
  if (!icon) return null
  const width = icon.width ?? data.width ?? fallbackSize
  const height = icon.height ?? data.height ?? fallbackSize
  const left = icon.left ?? data.left ?? 0
  const top = icon.top ?? data.top ?? 0
  const viewBox = `${left} ${top} ${width} ${height}`
  return { body: icon.body.trim(), viewBox, width, height }
}

/** Read a Fluent SVG file; `color` is applied to the group because Fluent paths inherit fill. */
export function readSvgFile(path, color) {
  const svg = readFileSync(path, 'utf8')
  const svgTag = svg.match(/<svg([^>]*)>/)
  if (!svgTag) return null
  const attrs = svgTag[1]
  const viewBox = (attrs.match(/viewBox="([^"]+)"/) || [])[1] || '0 0 16 16'
  let inner = svg
    .replace(/^[\s\S]*?<svg[^>]*>/, '')
    .replace(/<\/svg>\s*$/, '')
    .replace(/\s+/g, ' ')
    .replace(/>\s+</g, '><')
    .trim()
  if (color) inner = `<g fill="${color}">${inner}</g>`
  return { inner, viewBox }
}

/** Prefix internal ids so gradients / masks from different symbols cannot collide. */
export function scopeSvgIds(markup, prefix) {
  return markup
    .replace(/\bid="([^"]+)"/g, (_m, id) => `id="${prefix}-${id}"`)
    .replace(/url\(#([^)]+)\)/g, (_m, id) => `url(#${prefix}-${id})`)
    .replace(/href="#([^"]+)"/g, (_m, id) => `href="#${prefix}-${id}"`)
}
