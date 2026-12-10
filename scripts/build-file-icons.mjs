// Generates src/assets/fileIcons.generated.ts: several "by file name / extension" icon mappings.
//
// Design notes:
// - Each set is an SVG sprite (symbol + use), so at runtime one icon costs a single <svg><use/></svg>
// - The output is plain static TS with no icon package as a runtime dependency
// - Six sets:
//   material    -- colorful icons extracted from material-icon-theme
//   minimal     -- monochrome line icons hand-drawn in scripts/icon-themes/minimal.mjs
//   vscode      -- colorful icons from the community vscode-icons extension
//   catppuccin  -- Catppuccin Icons outlines with a fixed readable palette
//   devicon     -- language/framework brand marks with neutral fallbacks
//   fluent      -- Microsoft Fluent System Icons grouped by file category
//
// Usage: node scripts/build-file-icons.mjs
import { readFileSync, writeFileSync, mkdirSync, existsSync } from 'node:fs'
import { createRequire } from 'node:module'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import * as minimalTheme from './icon-themes/minimal.mjs'
import { EXT_WHITELIST, NAME_WHITELIST, FOLDER_WHITELIST, resolveMaps } from './icon-themes/mappings.mjs'
import { loadIconify, readIconifyIcon, readSvgFile } from './icon-themes/iconify.mjs'
import vscodeTheme from './icon-themes/vscode.mjs'
import catppuccinTheme from './icon-themes/catppuccin.mjs'
import deviconTheme from './icon-themes/devicon.mjs'
import fluentTheme from './icon-themes/fluent.mjs'

const require = createRequire(import.meta.url)
const __dirname = dirname(fileURLToPath(import.meta.url))
const projectRoot = resolve(__dirname, '..')
const pkgDir = resolve(projectRoot, 'node_modules/material-icon-theme')

// ---------------------------------------------------------------- material

// Hand-drawn in the theme's folder+motive language (teal prompt for Codex, blue graph for CodeGraph);
// drop when upstream material-icon-theme ships real icons for these names.
const MATERIAL_EXTRA_FOLDER_SPRITES = {
  'codex-folder':
    '<path id="folder" fill="#26a69a" d="m6.922 3.768-.644-.536A1 1 0 0 0 5.638 3H2a1 1 0 0 0-1 1v8a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1V5a1 1 0 0 0-1-1H7.562a1 1 0 0 1-.64-.232"/><path id="motive" fill="#e0f2f1" d="M6.9 8.1 8.7 9.9 6.9 11.7l-.9-.9 1.2-1.2-1.2-1.2zm3 4.4h3.1v1.2H9.9z"/>',
  'codegraph-folder':
    '<path id="folder" fill="#42a5f5" d="m6.922 3.768-.644-.536A1 1 0 0 0 5.638 3H2a1 1 0 0 0-1 1v8a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1V5a1 1 0 0 0-1-1H7.562a1 1 0 0 1-.64-.232"/><circle cx="7.6" cy="7.8" r="1.2" fill="#e3f2fd"/><circle cx="12.9" cy="9.9" r="1.2" fill="#e3f2fd"/><circle cx="8.7" cy="12.3" r="1.2" fill="#e3f2fd"/><path d="m8.7 8.2 3.2 1.3m-3.5.9 2.4 1.4m-3.3-3.6.1 2.5" fill="none" stroke="#e3f2fd" stroke-width="1.05"/>',
}
const MATERIAL_FOLDER_EXTRA = {
  '.codex': { icon: 'codex-folder' },
  '.codegraph': { icon: 'codegraph-folder' },
}

/**
 * Take the inner content of the <svg>.
 * The root viewBox must be preserved (icons are drawn on 16/24/32/512... canvases)
 * along with fill (some icons use fill="none", which is what makes their backing path transparent).
 */
function readIconSvg(iconDefinitions, name) {
  const def = iconDefinitions[name]
  if (!def?.iconPath) return null
  const path = resolve(pkgDir, def.iconPath.replace('./../', ''))
  if (!existsSync(path)) return null
  const svg = readFileSync(path, 'utf8')

  const svgTag = svg.match(/<svg([^>]*)>/)
  if (!svgTag) return null
  const attrs = svgTag[1]
  const viewBox = (attrs.match(/viewBox="([^"]+)"/) || [])[1] || '0 0 16 16'
  const rootFill = (attrs.match(/\sfill="([^"]+)"/) || [])[1]

  let inner = svg.replace(/^[\s\S]*?<svg[^>]*>/, '').replace(/<\/svg>\s*$/, '')
  // Drop the transparent full-canvas background (some icons use it as a placeholder; left in place it turns into a black box)
  inner = inner.replace(/<path d="M0 0h(?:16|24|32)v(?:16|24|32)H0z"\s*\/>/g, '')

  inner = inner
    .replace(/\s+/g, ' ')
    .replace(/>\s+</g, '><')
    .replace(/fill-rule="evenodd"\s*/g, '')
    .trim()

  // The root fill has to be inherited explicitly by the child nodes
  if (rootFill && rootFill !== 'none') {
    inner = `<g fill="${rootFill}">${inner}</g>`
  } else if (rootFill === 'none') {
    inner = `<g fill="none">${inner}</g>`
  }

  return { inner, viewBox }
}

function buildMaterial(manifest) {
  const { iconDefinitions, fileExtensions, fileNames, folderNames, folderNamesExpanded } = manifest
  const iconNames = new Set(['file', 'folder', 'folder-open'])

  const ext = {}
  for (const name of EXT_WHITELIST) {
    const icon = fileExtensions[name]
    if (icon) {
      ext[name] = icon
      iconNames.add(icon)
    }
  }

  const names = {}
  for (const name of NAME_WHITELIST) {
    const icon = fileNames[name]
    if (icon) {
      names[name] = icon
      iconNames.add(icon)
    }
  }

  const folder = {}
  const folderOpen = {}
  for (const name of FOLDER_WHITELIST) {
    const icon = folderNames[name]
    const openIcon = folderNamesExpanded[name]
    if (icon) {
      folder[name] = icon
      iconNames.add(icon)
    }
    if (openIcon) {
      folderOpen[name] = openIcon
      iconNames.add(openIcon)
    }
  }
  for (const [name, spec] of Object.entries(MATERIAL_FOLDER_EXTRA)) {
    folder[name] = spec.icon
    folderOpen[name] = folderNamesExpanded[name] ?? spec.icon
    iconNames.add(spec.icon)
  }

  const sprite = {}
  const viewBoxes = {}
  let missing = 0
  for (const name of [...iconNames].sort()) {
    const extra = MATERIAL_EXTRA_FOLDER_SPRITES[name]
    if (extra) {
      sprite[name] = extra
      viewBoxes[name] = '0 0 16 16'
      continue
    }
    const parsed = readIconSvg(iconDefinitions, name)
    if (!parsed) {
      missing += 1
      continue
    }
    sprite[name] = parsed.inner
    viewBoxes[name] = parsed.viewBox
  }

  return {
    set: {
      viewBoxes,
      sprite,
      ext,
      names,
      folder,
      folderOpen,
      defaultFile: 'file',
      defaultFolder: 'folder',
      defaultFolderOpen: 'folder-open',
      mono: false,
    },
    missing,
  }
}

// ---------------------------------------------------------------- minimal

function buildMinimal() {
  const sprite = {}
  const viewBoxes = {}
  // Add one common stroke wrapper: glyphs only carry geometry, color comes from currentColor
  for (const [name, inner] of Object.entries(minimalTheme.GLYPHS)) {
    sprite[name] =
      '<g fill="none" stroke="currentColor" stroke-width="1.25" ' +
      `stroke-linecap="round" stroke-linejoin="round">${inner}</g>`
    viewBoxes[name] = minimalTheme.VIEW_BOX
  }

  return {
    viewBoxes,
    sprite,
    ext: minimalTheme.EXT_GLYPHS,
    names: minimalTheme.NAME_GLYPHS,
    folder: minimalTheme.FOLDER_GLYPHS,
    // Special folders reuse the same glyph when expanded; only plain folders switch to folder-open
    folderOpen: minimalTheme.FOLDER_GLYPHS,
    defaultFile: minimalTheme.DEFAULT_FILE,
    defaultFolder: minimalTheme.DEFAULT_FOLDER,
    defaultFolderOpen: minimalTheme.DEFAULT_FOLDER_OPEN,
    mono: true,
  }
}

// ---------------------------------------------------------------- iconify

function recolor(body, colorMap) {
  return body.replace(/#[0-9a-fA-F]{6}/g, (hex) => colorMap[hex.toLowerCase()] ?? hex)
}

function buildIconify(theme) {
  const data = loadIconify(theme.package)
  const maps = resolveMaps(theme)
  const iconNames = new Set([
    theme.defaultFile,
    theme.defaultFolder,
    theme.defaultFolderOpen,
    ...Object.values(maps.ext),
    ...Object.values(maps.names),
    ...Object.values(maps.folder),
    ...Object.values(maps.folderOpen),
  ])

  const sprite = {}
  const viewBoxes = {}
  for (const name of [...iconNames].sort()) {
    const extra = theme.extra?.[name]
    if (extra) {
      sprite[name] = extra.body
      viewBoxes[name] = extra.viewBox
      continue
    }
    const parsed = readIconifyIcon(data, name, theme.iconSize ?? 16)
    if (!parsed) throw new Error(`${theme.id}: missing Iconify icon "${name}"`)
    const body = theme.colorMap ? recolor(parsed.body, theme.colorMap) : parsed.body
    sprite[name] = body
    viewBoxes[name] = parsed.viewBox
  }

  return {
    viewBoxes,
    sprite,
    ...maps,
    defaultFile: theme.defaultFile,
    defaultFolder: theme.defaultFolder,
    defaultFolderOpen: theme.defaultFolderOpen,
    mono: theme.mono,
  }
}

// ---------------------------------------------------------------- fluent

function buildFluent(theme) {
  const maps = resolveMaps(theme)
  const iconNames = new Set([
    theme.defaultFile,
    theme.defaultFolder,
    theme.defaultFolderOpen,
    ...Object.values(maps.ext),
    ...Object.values(maps.names),
    ...Object.values(maps.folder),
    ...Object.values(maps.folderOpen),
  ])
  const iconDir = resolve(projectRoot, 'node_modules', theme.package, 'icons')
  const sprite = {}
  const viewBoxes = {}

  for (const name of [...iconNames].sort()) {
    const spec = theme.icons[name]
    if (!spec) throw new Error(`${theme.id}: no SVG mapping for "${name}"`)
    const parsed = readSvgFile(resolve(iconDir, `${spec.file}.svg`), spec.color)
    if (!parsed) throw new Error(`${theme.id}: unreadable SVG "${spec.file}.svg"`)
    sprite[name] = parsed.inner
    viewBoxes[name] = parsed.viewBox
  }

  return {
    viewBoxes,
    sprite,
    ...maps,
    defaultFile: theme.defaultFile,
    defaultFolder: theme.defaultFolder,
    defaultFolderOpen: theme.defaultFolderOpen,
    mono: theme.mono,
  }
}

// ---------------------------------------------------------------- validate / emit

function validateSet(id, set) {
  if (typeof set.mono !== 'boolean') throw new Error(`${id}: mono must be a boolean`)
  for (const key of [set.defaultFile, set.defaultFolder, set.defaultFolderOpen]) {
    if (!set.sprite[key]) throw new Error(`${id}: default icon "${key}" is missing`)
  }
  for (const kind of ['ext', 'names', 'folder', 'folderOpen']) {
    for (const [key, icon] of Object.entries(set[kind])) {
      if (!set.sprite[icon]) throw new Error(`${id}.${kind}.${key} -> missing icon "${icon}"`)
    }
  }
}

const manifestPath = resolve(pkgDir, 'dist/material-icons.json')
let material
let missing = 0
if (existsSync(manifestPath)) {
  const built = buildMaterial(require(manifestPath))
  material = built.set
  missing = built.missing
} else {
  // Without node_modules fall back to emitting minimal only, so an existing output is not wiped
  console.warn('warning: material-icon-theme not found, the material icon set will be empty')
  material = { viewBoxes: {}, sprite: {}, ext: {}, names: {}, folder: {}, folderOpen: {}, mono: false }
}

const sets = [
  ['material', material],
  ['minimal', buildMinimal()],
  ['vscode', buildIconify(vscodeTheme)],
  ['catppuccin', buildIconify(catppuccinTheme)],
  ['devicon', buildIconify(deviconTheme)],
  ['fluent', buildFluent(fluentTheme)],
]

for (const [id, set] of sets) validateSet(id, set)

const ids = sets.map(([id]) => id)
const serializeSets = (entries) =>
  entries
    .map(
      ([id, s]) => `  ${JSON.stringify(id)}: {
    viewBoxes: ${JSON.stringify(s.viewBoxes)},
    sprite: ${JSON.stringify(s.sprite)},
    ext: ${JSON.stringify(s.ext)},
    names: ${JSON.stringify(s.names)},
    folder: ${JSON.stringify(s.folder)},
    folderOpen: ${JSON.stringify(s.folderOpen)},
    defaultFile: ${JSON.stringify(s.defaultFile)},
    defaultFolder: ${JSON.stringify(s.defaultFolder)},
    defaultFolderOpen: ${JSON.stringify(s.defaultFolderOpen)},
    mono: ${s.mono},
  },`,
    )
    .join('\n')

const out = `// Generated by scripts/build-file-icons.mjs; do not edit by hand.
// Icon sources: material-icon-theme (MIT) https://github.com/material-extensions/vscode-material-icon-theme
//               vscode-icons (MIT) https://github.com/vscode-icons/vscode-icons
//               catppuccin/vscode-icons (MIT) https://github.com/catppuccin/vscode-icons
//               devicon (MIT) https://github.com/devicons/devicon
//               fluentui-system-icons (MIT) https://github.com/microsoft/fluentui-system-icons
//               minimal is hand-drawn in this repo (scripts/icon-themes/minimal.mjs)
/* eslint-disable */

export type IconSetId = ${ids.map((id) => `'${id}'`).join(' | ')}

export type IconSet = {
  viewBoxes: Record<string, string>
  sprite: Record<string, string>
  ext: Record<string, string>
  names: Record<string, string>
  folder: Record<string, string>
  folderOpen: Record<string, string>
  defaultFile: string
  defaultFolder: string
  defaultFolderOpen: string
  /** Monochrome sets follow the active theme's text/accent colors */
  mono: boolean
}

export const ICON_SETS: Record<IconSetId, IconSet> = {
${serializeSets(sets)}
}

/** Display order in dropdowns / menus */
export const ICON_SET_ORDER: IconSetId[] = [${ids.map((id) => `'${id}'`).join(', ')}]
`

const outPath = resolve(projectRoot, 'src/assets/fileIcons.generated.ts')
mkdirSync(dirname(outPath), { recursive: true })
writeFileSync(outPath, out)

const sizes = sets
  .map(([id, s]) => {
    const bytes = Object.values(s.sprite).reduce((acc, inner) => acc + inner.length, 0)
    return `${id}: ${Object.keys(s.sprite).length} symbols / ${(bytes / 1024).toFixed(1)} KB`
  })
  .join('  ')
console.log(`file icons → ${sizes}  ts=${(out.length / 1024).toFixed(1)} KB  missing=${missing}`)
// 730KB: the workspace-coverage expansion (Cursor-parity folder/config names) costs ~70KB of static
// strings over the old 650KB cap; trim mappings before raising this further.
if (out.length > 730 * 1024) console.warn(`warning: fileIcons.generated.ts is ${(out.length / 1024).toFixed(1)} KB, above the 730 KB budget`)
