import { ICON_SET_ORDER, ICON_SETS, type IconSetId } from '../assets/fileIcons.generated'
import { extname } from './paths'
import type { MessageKey } from '../i18n'

/** Icon set ids stored in settings. `none` means file names only. */
export type IconThemeId = IconSetId | 'none'

export const DEFAULT_ICON_THEME: IconThemeId = 'material'

type IconThemeText = { labelKey: MessageKey; hintKey: MessageKey }

/** Exhaustive text map: adding a generated set without copy fails type checking. */
const ICON_THEME_TEXT: Record<IconThemeId, IconThemeText> = {
  material: { labelKey: 'icons.material', hintKey: 'icons.materialHint' },
  minimal: { labelKey: 'icons.minimal', hintKey: 'icons.minimalHint' },
  vscode: { labelKey: 'icons.vscode', hintKey: 'icons.vscodeHint' },
  catppuccin: { labelKey: 'icons.catppuccin', hintKey: 'icons.catppuccinHint' },
  devicon: { labelKey: 'icons.devicon', hintKey: 'icons.deviconHint' },
  fluent: { labelKey: 'icons.fluent', hintKey: 'icons.fluentHint' },
  classic: { labelKey: 'icons.classic', hintKey: 'icons.classicHint' },
  pastel: { labelKey: 'icons.pastel', hintKey: 'icons.pastelHint' },
  none: { labelKey: 'icons.none', hintKey: 'icons.noneHint' },
}

/** Display order for the settings card grid. */
export const ICON_THEME_ORDER: IconThemeId[] = [...ICON_SET_ORDER, 'none']

export const ICON_THEME_OPTIONS: ({ id: IconThemeId } & IconThemeText)[] =
  ICON_THEME_ORDER.map((id) => ({ id, ...ICON_THEME_TEXT[id] }))

export function isIconThemeId(value: unknown): value is IconThemeId {
  return value === 'none' || ICON_SET_ORDER.includes(value as IconSetId)
}

/** Resolve which icon to use (key names come from the generation script). */
export function resolveIconName(
  name: string,
  isDir: boolean,
  isOpen: boolean,
  set: IconSetId = 'material',
): string {
  const icons = ICON_SETS[set]
  const lower = name.toLowerCase()
  if (isDir) {
    const open = isOpen ? icons.folderOpen[lower] : undefined
    if (open) return open
    const direct = icons.folder[lower]
    if (direct) return direct
    // Folder chains (".agents/skills") resolve per segment, shallowest first: the top-most branded
    // directory wins, so a compacted chain keeps the icon of the folder it starts with.
    if (lower.includes('/')) {
      for (const segment of lower.split('/')) {
        if (!segment || segment === lower) continue
        const segOpen = isOpen ? icons.folderOpen[segment] : undefined
        if (segOpen) return segOpen
        const seg = icons.folder[segment]
        if (seg) return seg
      }
    }
    return isOpen ? icons.defaultFolderOpen : icons.defaultFolder
  }
  return icons.names[lower] ?? icons.ext[extname(lower)] ?? icons.defaultFile
}
